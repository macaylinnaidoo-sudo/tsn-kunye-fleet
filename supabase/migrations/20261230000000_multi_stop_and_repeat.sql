-- Multi-stop and repeat loads (feature 9).
--
-- Stops: a load keeps its first pickup and final drop-off (pickup_* and drop_*), and may have up to 8 stops on the way
-- in loads.via, in driving order: [{ "kind": "pickup" | "drop", "name": "...", "lat": -26.1, "lng": 28.0, "note": "..." }].
-- The distance and price cover the whole route: pickup, each stop, then the drop-off, leg by leg from the route cache
-- (straight line x 1.3 for a leg not looked up yet). The driver marks arriving at and leaving each stop; those are
-- job events with the stop's number (stop_arrived, stop_done).
--
-- Repeat loads: a booking can repeat on chosen weekdays (for example every Monday and Thursday at 07:00) until a
-- date. repeat_loads_run() books the next 7 days of repeats as ordinary loads, as the user who runs it, so every
-- normal booking rule applies. The office and client apps run it when they open; a repeat that fails keeps the reason.

-- ---------- Stops ----------
alter table public.loads add column if not exists via jsonb not null default '[]';
alter table public.load_events add column if not exists stop_no int;
alter table public.load_events drop constraint if exists load_events_type_check;
alter table public.load_events add constraint load_events_type_check check (type in
  ('assigned', 'arrived_pickup', 'departed_pickup', 'arrived_drop', 'departed_drop', 'delivered', 'note', 'stop_arrived', 'stop_done'));

-- Refuses stops that are not a short list of real places in southern Africa.
create or replace function public.check_via(v jsonb) returns void
language plpgsql immutable set search_path = public as
$$
declare s jsonb;
begin
  if v is null or jsonb_typeof(v) <> 'array' then raise exception 'Stops must be a list'; end if;
  if jsonb_array_length(v) > 8 then raise exception 'A load can have at most 8 stops on the way'; end if;
  for s in select * from jsonb_array_elements(v) loop
    if jsonb_typeof(s) <> 'object' or coalesce(s->>'kind', '') not in ('pickup', 'drop') then raise exception 'Each stop is a pickup or a drop-off'; end if;
    if length(trim(coalesce(s->>'name', ''))) = 0 or length(s->>'name') > 300 or length(coalesce(s->>'note', '')) > 500 then raise exception 'Each stop needs an address'; end if;
    if jsonb_typeof(s->'lat') <> 'number' or jsonb_typeof(s->'lng') <> 'number'
       or (s->>'lat')::float8 not between -35 and -8 or (s->>'lng')::float8 not between 10 and 41 then
      raise exception 'Stop "%" is not on the map in southern Africa', s->>'name';
    end if;
  end loop;
end $$;

-- Distance, driving time and where the figure came from for a whole route, leg by leg.
create or replace function public.route_total(p_lat1 float8, p_lng1 float8, p_lat2 float8, p_lng2 float8, p_via jsonb,
  out km numeric, out minutes int, out source text, out straight float8)
language plpgsql stable security definer set search_path = public as
$$
declare
  pts float8[][] := array[[p_lat1, p_lng1]];
  s jsonb;
  rc route_cache;
  i int;
  srcs text[] := '{}';
  mins int := 0;
  all_mins boolean := true;
  leg float8;
begin
  for s in select * from jsonb_array_elements(coalesce(p_via, '[]')) loop
    pts := pts || array[[(s->>'lat')::float8, (s->>'lng')::float8]];
  end loop;
  pts := pts || array[[p_lat2, p_lng2]];
  km := 0; straight := 0;
  for i in 1 .. array_length(pts, 1) - 1 loop
    leg := public.km_between(pts[i][1], pts[i][2], pts[i + 1][1], pts[i + 1][2]);
    straight := straight + leg;
    select * into rc from route_cache
     where pickup_key = public.route_key(pts[i][1], pts[i][2]) and drop_key = public.route_key(pts[i + 1][1], pts[i + 1][2]);
    if found then
      km := km + rc.km; srcs := srcs || rc.source;
      if rc.minutes is null then all_mins := false; else mins := mins + rc.minutes; end if;
    else
      km := km + round((leg * 1.3)::numeric, 1); srcs := srcs || 'estimate'::text; all_mins := false;
    end if;
  end loop;
  km := round(km, 1);
  minutes := case when all_mins then mins end;
  -- The weakest source of any leg describes the whole route.
  source := case when 'estimate' = any(srcs) then 'estimate' when 'car' = any(srcs) then 'car' else coalesce(srcs[1], 'estimate') end;
end $$;
revoke all on function public.route_total(float8, float8, float8, float8, jsonb) from public, anon, authenticated;

create or replace function public.price_load() returns trigger
language plpgsql security definer set search_path = public as
$$
declare
  rt record;
  straight float8;
  q record;
  r text := public.my_role();
  agreed boolean := r in ('admin', 'dispatcher') and new.price_note = 'Agreed price' and new.quoted_price is not null;
  moved boolean := tg_op = 'INSERT' or new.pickup_lat is distinct from old.pickup_lat or new.pickup_lng is distinct from old.pickup_lng
                   or new.drop_lat is distinct from old.drop_lat or new.drop_lng is distinct from old.drop_lng or new.via is distinct from old.via;
begin
  if moved then perform public.check_via(new.via); end if;
  select * into rt from public.route_total(new.pickup_lat, new.pickup_lng, new.drop_lat, new.drop_lng, new.via);
  straight := rt.straight;
  if moved then
    -- The road distance comes from the server's route lookup, never from the app.
    new.distance_km := rt.km; new.duration_min := rt.minutes; new.distance_source := rt.source;
  elsif new.distance_km is distinct from old.distance_km then
    -- The control room may correct the distance by hand, within reason.
    if r in ('admin', 'dispatcher') and new.distance_km between straight * 0.95 and greatest(straight * 3, straight + 30) then
      new.distance_source := 'manual';
    else
      new.distance_km := old.distance_km;
    end if;
  else
    new.distance_source := old.distance_source; new.duration_min := old.duration_min;
  end if;
  if tg_op = 'UPDATE' and r = 'driver' then return new; end if;
  if agreed then return new; end if;
  if tg_op = 'UPDATE' and r in ('admin', 'dispatcher') and new.quoted_price is not distinct from old.quoted_price
     and new.distance_km is not distinct from old.distance_km and new.weight_t is not distinct from old.weight_t then
    return new;
  end if;
  select * into q from public.quote_price(new.transporter_id, new.client_id, new.distance_km, new.weight_t);
  new.quoted_price := q.price;
  new.price_note := q.rate_note;
  return new;
end $$;
revoke all on function public.price_load() from public, anon, authenticated;
drop trigger if exists loads_price on public.loads;
create trigger loads_price before insert or update of pickup_lat, pickup_lng, drop_lat, drop_lng, via, distance_km, distance_source, duration_min, weight_t, quoted_price, price_note, transporter_id, client_id
  on public.loads for each row execute function public.price_load();

-- The driver arrives at or leaves a stop on the way. Like driver_step(): safe to send twice, works from the phone's
-- saved queue. Returns 'done', 'repeat' or 'stale' (the job is not on the road any more, or that stop is not on it).
create or replace function public.driver_stop(p_load uuid, p_stop int, p_type text, p_at timestamptz,
  p_lat double precision, p_lng double precision, p_ref uuid) returns text
language plpgsql set search_path = public as
$$
declare
  l public.loads;
begin
  if public.my_role() <> 'driver' then raise exception 'Only drivers send job steps'; end if;
  if p_type not in ('stop_arrived', 'stop_done') then raise exception 'Unknown stop step'; end if;
  if p_ref is not null and exists (select 1 from public.load_events where client_ref = p_ref) then return 'repeat'; end if;
  select * into l from public.loads where id = p_load and driver_id = auth.uid() for update;
  if not found or l.status <> 'in_transit' or p_stop < 1 or p_stop > jsonb_array_length(l.via) then return 'stale'; end if;
  if exists (select 1 from public.load_events where load_id = p_load and stop_no = p_stop and type = p_type) then return 'stale'; end if;
  insert into public.load_events (load_id, type, stop_no, lat, lng, at, client_ref) values (p_load, p_type, p_stop, p_lat, p_lng, coalesce(p_at, now()), p_ref);
  return 'done';
end $$;
revoke all on function public.driver_stop(uuid, int, text, timestamptz, double precision, double precision, uuid) from public, anon;
grant execute on function public.driver_stop(uuid, int, text, timestamptz, double precision, double precision, uuid) to authenticated;

-- ---------- Repeat loads ----------
create table if not exists public.load_repeats (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  created_by uuid not null references public.profiles default auth.uid(),
  template jsonb not null,                       -- the booking, as the load row (no date, no status)
  weekdays int[] not null check (array_length(weekdays, 1) between 1 and 7 and weekdays <@ array[0,1,2,3,4,5,6]),
  pickup_time time not null,
  starts_on date not null default current_date,
  ends_on date,
  made_until date,                               -- loads are booked up to and including this day
  active boolean not null default true,
  last_error text,
  created_at timestamptz not null default now()
);
create index if not exists load_repeats_company on public.load_repeats (company_id) where active;
alter table public.loads add column if not exists repeat_id uuid references public.load_repeats on delete set null;
alter table public.load_repeats enable row level security;
drop policy if exists repeats_read on public.load_repeats;
create policy repeats_read on public.load_repeats for select to authenticated
  using (company_id = public.my_company() and public.my_role() in ('dispatcher', 'client'));
drop policy if exists repeats_insert on public.load_repeats;
create policy repeats_insert on public.load_repeats for insert to authenticated
  with check (company_id = public.my_company() and created_by = auth.uid() and public.my_role() in ('dispatcher', 'client'));
drop policy if exists repeats_update on public.load_repeats;
create policy repeats_update on public.load_repeats for update to authenticated
  using (company_id = public.my_company() and public.my_role() in ('dispatcher', 'client'))
  with check (company_id = public.my_company());
drop policy if exists repeats_delete on public.load_repeats;
create policy repeats_delete on public.load_repeats for delete to authenticated
  using (company_id = public.my_company() and public.my_role() in ('dispatcher', 'client'));
drop policy if exists admin_all_repeats on public.load_repeats;
create policy admin_all_repeats on public.load_repeats for all to authenticated using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

-- Only the company and booking fields of a template can change; who made it and the dates it ran stay put.
create or replace function public.guard_repeat_update() returns trigger
language plpgsql set search_path = public as
$$
begin
  if auth.uid() is null or public.my_role() = 'admin' then return new; end if;
  new.company_id := old.company_id; new.created_by := old.created_by; new.created_at := old.created_at;
  if new.made_until is distinct from old.made_until and new.made_until < old.made_until then new.made_until := old.made_until; end if;
  return new;
end $$;
revoke all on function public.guard_repeat_update() from public, anon, authenticated;
drop trigger if exists load_repeats_guard on public.load_repeats;
create trigger load_repeats_guard before update on public.load_repeats for each row execute function public.guard_repeat_update();

-- Books the coming week of every active repeat of the caller's company. Runs as the caller (not security definer),
-- so the usual load rules apply: a client can only book as itself, a control room only for its own company.
-- Returns how many loads it booked.
create or replace function public.repeat_loads_run() returns int
language plpgsql set search_path = public as
$$
declare
  r public.load_repeats;
  t jsonb;
  d date;
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  upto date;
  made int := 0;
  n int;
begin
  if public.my_role() not in ('dispatcher', 'client') then return 0; end if;
  for r in select * from public.load_repeats where company_id = public.my_company() and active order by created_at loop
    upto := least(today + 6, coalesce(r.ends_on, today + 6));
    if r.ends_on is not null and r.ends_on < today then
      update public.load_repeats set active = false where id = r.id;
      continue;
    end if;
    t := r.template;
    n := 0;
    begin
      for d in select g::date from generate_series(greatest(coalesce(r.made_until + 1, r.starts_on), r.starts_on, today), upto, interval '1 day') g loop
        continue when not (extract(dow from d)::int = any(r.weekdays));
        insert into public.loads (transporter_id, client_id, customer_id, goods, weight_t, po_number, notes,
          pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, via, quoted_price, price_note, pickup_at, status, repeat_id)
        values ((t->>'transporter_id')::uuid, (t->>'client_id')::uuid, (t->>'customer_id')::uuid, t->>'goods', (t->>'weight_t')::numeric,
          t->>'po_number', t->>'notes', t->>'pickup_name', (t->>'pickup_lat')::float8, (t->>'pickup_lng')::float8,
          t->>'drop_name', (t->>'drop_lat')::float8, (t->>'drop_lng')::float8, coalesce(t->'via', '[]'),
          (t->>'quoted_price')::numeric, t->>'price_note', (d + r.pickup_time) at time zone 'Africa/Johannesburg', 'requested', r.id);
        n := n + 1;
      end loop;
      if upto >= coalesce(r.made_until, upto) then
        update public.load_repeats set made_until = upto, last_error = null where id = r.id;
      end if;
      made := made + n;
    exception when others then
      -- One repeat that can no longer be booked (customer archived, limits) does not stop the others.
      update public.load_repeats set last_error = left(sqlerrm, 300) where id = r.id;
    end;
  end loop;
  return made;
end $$;
revoke all on function public.repeat_loads_run() from public, anon;
grant execute on function public.repeat_loads_run() to authenticated;
revoke all on function public.check_via(jsonb) from public, anon, authenticated;
