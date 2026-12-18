-- Tracking link for receivers (feature 10).
-- The control room or the client makes a link for one load (fleet.tsnkunye.co.za/track/<token>) and sends it to
-- whoever receives the goods. The page needs no login and shows only what a receiver needs: where the load is in its
-- trip, roughly when it arrives, and the truck on a map while it is on the way to them.
-- It never shows the driver's name or phone, the truck's registration, the price, or the addresses of other stops.
--
-- Nothing here is callable without a login (security rule H: anon can call no database function). The page asks the
-- 'track' edge function, which calls track_load() with the service role.
-- The link stops working when it is turned off, when the load is cancelled, or 3 days after delivery.

create table if not exists public.load_tracking (
  load_id uuid primary key references public.loads on delete cascade,
  token text not null unique,
  created_by uuid references public.profiles default auth.uid(),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
alter table public.load_tracking enable row level security;

-- Who may share a load: the transporter's control room (and company admin) or the client company. Not drivers.
create or replace function public.can_share_tracking(p_load uuid) returns boolean
language sql stable security definer set search_path = public as
$$
  select exists (select 1 from public.loads l where l.id = p_load and (
    public.my_role() = 'admin'
    or (public.my_role() = 'dispatcher' and l.transporter_id = public.my_company())
    or (public.my_role() = 'client' and l.client_id = public.my_company())))
$$;
revoke all on function public.can_share_tracking(uuid) from public, anon;
grant execute on function public.can_share_tracking(uuid) to authenticated;

drop policy if exists tracking_read on public.load_tracking;
create policy tracking_read on public.load_tracking for select to authenticated using (public.can_share_tracking(load_id));

-- Makes (or with p_renew, replaces) the link for a load and returns its token. 64 random hex characters.
create or replace function public.tracking_link(p_load uuid, p_renew boolean default false) returns text
language plpgsql security definer set search_path = public as
$$
declare
  t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  cur public.load_tracking;
begin
  if not public.can_share_tracking(p_load) then raise exception 'You cannot share this load'; end if;
  if exists (select 1 from public.loads where id = p_load and status = 'cancelled') then raise exception 'This load is cancelled'; end if;
  select * into cur from public.load_tracking where load_id = p_load;
  if found and cur.revoked_at is null and not p_renew then return cur.token; end if;
  insert into public.load_tracking (load_id, token, created_by) values (p_load, t, auth.uid())
  on conflict (load_id) do update set token = excluded.token, created_by = excluded.created_by, created_at = now(), revoked_at = null;
  return t;
end $$;
revoke all on function public.tracking_link(uuid, boolean) from public, anon;
grant execute on function public.tracking_link(uuid, boolean) to authenticated;

create or replace function public.tracking_off(p_load uuid) returns void
language plpgsql security definer set search_path = public as
$$
begin
  if not public.can_share_tracking(p_load) then raise exception 'You cannot share this load'; end if;
  update public.load_tracking set revoked_at = now() where load_id = p_load and revoked_at is null;
end $$;
revoke all on function public.tracking_off(uuid) from public, anon;
grant execute on function public.tracking_off(uuid) to authenticated;

-- What the public page shows. Service role only (the 'track' edge function). Null when the link is unknown, turned
-- off or expired.
create or replace function public.track_load(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare
  tr public.load_tracking;
  l public.loads;
  co public.companies;
  ev jsonb;
  done_at timestamptz;
  loc record;
  pos jsonb := null;
  eta int := null;
  via jsonb;
  left_stops int := 0;
  rest_km float8;
  i int;
  plat float8; plng float8;
begin
  if p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into tr from public.load_tracking where token = p_token and revoked_at is null;
  if not found then return null; end if;
  select * into l from public.loads where id = tr.load_id;
  if not found then return null; end if;
  if l.status = 'cancelled' then return jsonb_build_object('status', 'cancelled', 'ref', l.ref); end if;
  select max(at) into done_at from public.load_events where load_id = l.id and type = 'delivered';
  if done_at is not null and done_at < now() - interval '3 days' then return null; end if;
  select * into co from public.companies where id = l.transporter_id;
  select coalesce(jsonb_agg(jsonb_build_object('type', e.type, 'at', e.at) order by e.at), '[]') into ev
    from public.load_events e where e.load_id = l.id and e.type in ('arrived_pickup', 'departed_pickup', 'arrived_drop', 'delivered');
  via := coalesce(l.via, '[]');
  -- Stops still to do before this receiver (names and places of other stops are not shown).
  for i in 1 .. jsonb_array_length(via) loop
    if not exists (select 1 from public.load_events where load_id = l.id and type = 'stop_done' and stop_no = i) then left_stops := left_stops + 1; end if;
  end loop;
  if l.status in ('in_transit', 'at_drop') and l.driver_id is not null then
    select lat, lng, updated_at into loc from public.driver_locations where driver_id = l.driver_id and updated_at > now() - interval '2 hours';
    if found then
      pos := jsonb_build_object('lat', round(loc.lat::numeric, 3), 'lng', round(loc.lng::numeric, 3), 'at', loc.updated_at);
      if l.status = 'in_transit' then
        -- Rough arrival time: road distance about 1.3 x the straight line through the stops left, 65 km/h, 30 min a stop.
        rest_km := 0; plat := loc.lat; plng := loc.lng;
        for i in 1 .. jsonb_array_length(via) loop
          if not exists (select 1 from public.load_events where load_id = l.id and type = 'stop_done' and stop_no = i) then
            rest_km := rest_km + public.km_between(plat, plng, (via->(i-1)->>'lat')::float8, (via->(i-1)->>'lng')::float8);
            plat := (via->(i-1)->>'lat')::float8; plng := (via->(i-1)->>'lng')::float8;
          end if;
        end loop;
        rest_km := rest_km + public.km_between(plat, plng, l.drop_lat, l.drop_lng);
        eta := round(rest_km * 1.3 / 65 * 60 + left_stops * 30);
      end if;
    end if;
  end if;
  return jsonb_build_object(
    'ref', l.ref, 'po_number', l.po_number, 'status', l.status, 'goods', l.goods,
    'pickup_name', l.pickup_name, 'pickup_at', l.pickup_at,
    'drop_name', l.drop_name, 'drop_lat', l.drop_lat, 'drop_lng', l.drop_lng,
    'stops_before', left_stops, 'events', ev, 'position', pos, 'eta_min', eta, 'delivered_at', done_at,
    'transporter', jsonb_build_object('name', co.name, 'brand_color', co.brand_color, 'brand_logo', co.brand_logo));
end $$;
revoke all on function public.track_load(text) from public, anon, authenticated;
grant execute on function public.track_load(text) to service_role;
