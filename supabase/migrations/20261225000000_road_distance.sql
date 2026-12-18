-- Dependable road distance.
-- The server works out the road distance (edge function "route": truck route first, then car route), keeps it in
-- route_cache, and the price trigger uses that cached distance. The app can no longer pick its own distance:
-- a load gets the cached road distance, or else the straight line x 1.3, marked as an estimate.

create table if not exists public.route_cache (
  pickup_key text not null,           -- lat,lng rounded to 3 decimals (about 100 m)
  drop_key text not null,
  km numeric(8,1) not null check (km > 0),
  minutes int,
  source text not null,               -- 'truck' (Valhalla truck route), 'car' (OSRM), 'ors' (OpenRouteService HGV)
  created_at timestamptz not null default now(),
  primary key (pickup_key, drop_key)
);
alter table public.route_cache enable row level security;   -- no policies: server only
revoke all on public.route_cache from anon, authenticated;

alter table public.loads
  add column if not exists distance_source text,   -- 'truck', 'car', 'ors', 'estimate' or 'manual'
  add column if not exists duration_min int;

create or replace function public.route_key(lat float8, lng float8) returns text
language sql immutable set search_path = public as
$$ select to_char(round(lat::numeric, 3), 'FM990.000') || ',' || to_char(round(lng::numeric, 3), 'FM990.000') $$;
revoke all on function public.route_key(float8, float8) from public, anon, authenticated;

create or replace function public.price_load() returns trigger
language plpgsql security definer set search_path = public as
$$
declare
  straight float8 := public.km_between(new.pickup_lat, new.pickup_lng, new.drop_lat, new.drop_lng);
  rc route_cache;
  q record;
  r text := public.my_role();
  agreed boolean := r in ('admin', 'dispatcher') and new.price_note = 'Agreed price' and new.quoted_price is not null;
  moved boolean := tg_op = 'INSERT' or new.pickup_lat is distinct from old.pickup_lat or new.pickup_lng is distinct from old.pickup_lng
                   or new.drop_lat is distinct from old.drop_lat or new.drop_lng is distinct from old.drop_lng;
begin
  if moved then
    -- The road distance comes from the server's route lookup, never from the app.
    select * into rc from route_cache
     where pickup_key = public.route_key(new.pickup_lat, new.pickup_lng) and drop_key = public.route_key(new.drop_lat, new.drop_lng);
    if found then
      new.distance_km := rc.km; new.duration_min := rc.minutes; new.distance_source := rc.source;
    else
      new.distance_km := round((straight * 1.3)::numeric, 1); new.duration_min := null; new.distance_source := 'estimate';
    end if;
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
drop trigger if exists loads_price on public.loads;
create trigger loads_price before insert or update of pickup_lat, pickup_lng, drop_lat, drop_lng, distance_km, distance_source, duration_min, weight_t, quoted_price, price_note, transporter_id, client_id
  on public.loads for each row execute function public.price_load();
revoke all on function public.price_load() from public, anon, authenticated;

-- Old loads: say where their distance came from as best we can.
alter table public.loads disable trigger loads_price;
update public.loads set distance_source = 'estimate'
 where distance_source is null and distance_km is not null
   and abs(distance_km - round((public.km_between(pickup_lat, pickup_lng, drop_lat, drop_lng) * 1.3)::numeric, 1)) < 0.2;
update public.loads set distance_source = 'car' where distance_source is null and distance_km is not null;
alter table public.loads enable trigger loads_price;
