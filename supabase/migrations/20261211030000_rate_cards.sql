-- Transporter rate cards and quoted prices on loads.
-- Each transporter keeps a standard rate and can add special rates for named clients.
-- Clients never read rate cards directly: they get one estimate at a time from quote_price(),
-- for the transporter they picked, so they can't compare transporters side by side.

create table if not exists public.rate_cards (
  id uuid primary key default gen_random_uuid(),
  transporter_id uuid not null references public.companies on delete cascade,
  client_id uuid references public.companies on delete cascade,      -- null = standard rate for everyone else
  per_km numeric(10,2) not null default 0 check (per_km >= 0),
  minimum numeric(12,2) not null default 0 check (minimum >= 0),
  per_tonne numeric(10,2) not null default 0 check (per_tonne >= 0),
  notes text,
  updated_at timestamptz not null default now()
);
create unique index if not exists rate_cards_one_per_client
  on public.rate_cards (transporter_id, coalesce(client_id, '00000000-0000-0000-0000-000000000000'::uuid));

alter table public.rate_cards enable row level security;

drop policy if exists rate_cards_read on public.rate_cards;
create policy rate_cards_read on public.rate_cards for select to authenticated using (
  public.my_role() = 'admin'
  or (public.my_role() = 'dispatcher' and transporter_id = public.my_company())
);
drop policy if exists rate_cards_write on public.rate_cards;
create policy rate_cards_write on public.rate_cards for all to authenticated using (
  public.my_role() = 'admin'
  or (public.my_role() = 'dispatcher' and transporter_id = public.my_company())
) with check (
  public.my_role() = 'admin'
  or (public.my_role() = 'dispatcher' and transporter_id = public.my_company()
      and (client_id is null or exists (select 1 from companies where id = client_id and kind = 'client')))
);

alter table public.loads
  add column if not exists distance_km numeric(8,1),
  add column if not exists quoted_price numeric(12,2),
  add column if not exists price_note text;     -- which rate was used, or "Agreed price"

-- Straight-line distance in km, used to sanity-check the road distance the app sends.
create or replace function public.km_between(lat1 float8, lng1 float8, lat2 float8, lng2 float8) returns float8
language sql immutable as
$$ select 6371 * 2 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
        + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))) $$;

-- Price for one transporter, client, distance and weight. Clients can only ask for their own company.
create or replace function public.quote_price(p_transporter uuid, p_client uuid, p_km numeric, p_tonnes numeric)
returns table (price numeric, rate_note text)
language plpgsql stable security definer set search_path = public as
$$
declare
  rc rate_cards;
  r text := public.my_role();
  c uuid := p_client;
begin
  if r is null or r = 'driver' then return; end if;
  if r = 'client' then c := public.my_company(); end if;
  if r = 'dispatcher' and p_transporter is distinct from public.my_company() then return; end if;
  select * into rc from rate_cards where transporter_id = p_transporter and client_id = c;
  if not found then select * into rc from rate_cards where transporter_id = p_transporter and client_id is null; end if;
  if not found then return; end if;
  price := round(greatest(rc.minimum, rc.per_km * coalesce(p_km, 0) + rc.per_tonne * coalesce(p_tonnes, 0)), 2);
  rate_note := case when rc.client_id is null then 'Standard rate' else 'Your agreed rate' end;
  return next;
end $$;
revoke all on function public.quote_price(uuid, uuid, numeric, numeric) from public, anon;
grant execute on function public.quote_price(uuid, uuid, numeric, numeric) to authenticated;

-- Prices are set by the database, not by the app: clients always get the rate card price.
-- The control room or admin may type an agreed price instead.
create or replace function public.price_load() returns trigger
language plpgsql security definer set search_path = public as
$$
declare
  straight float8 := public.km_between(new.pickup_lat, new.pickup_lng, new.drop_lat, new.drop_lng);
  q record;
  r text := public.my_role();
  agreed boolean := r in ('admin', 'dispatcher') and new.price_note = 'Agreed price' and new.quoted_price is not null;
begin
  -- Road distance must be plausible: between the straight line and 3x it. Otherwise estimate 1.3x.
  if new.distance_km is null or new.distance_km < straight * 0.95 or new.distance_km > greatest(straight * 3, straight + 30) then
    new.distance_km := round((straight * 1.3)::numeric, 1);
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
create trigger loads_price before insert or update of pickup_lat, pickup_lng, drop_lat, drop_lng, distance_km, weight_t, quoted_price, price_note, transporter_id, client_id
  on public.loads for each row execute function public.price_load();
