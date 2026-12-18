-- Fuel log: every diesel fill per truck, with the slip, and the truck's real consumption.
--
-- How it works:
--  * The driver logs a fill in the app (litres, rand, odometer, slip photo), or the office adds one.
--  * The odometer on a fill also counts as an odometer reading for the maintenance schedule.
--  * Real consumption is worked out between full-tank fills: litres put in after the first full fill,
--    divided by the km driven to the last full fill. It is compared with the planned litres per 100 km
--    (truck_details.l_per_100km, used for trip costing) and flagged when it is 15% or more over.
--  * A fill well above the official diesel price for the day, or bigger than any truck tank, is flagged for a look.

create table if not exists public.fuel_fills (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  truck_id uuid not null references public.trucks on delete cascade,
  driver_id uuid references public.profiles on delete set null,
  filled_at timestamptz not null default now(),
  litres numeric(7,2) not null check (litres > 0 and litres <= 2000),
  amount numeric(10,2) check (amount is null or (amount >= 0 and amount <= 100000)),
  odometer_km int check (odometer_km is null or odometer_km between 0 and 5000000),
  full_tank boolean not null default true,
  station text check (station is null or length(station) <= 80),
  slip_path text check (slip_path is null or length(slip_path) <= 300),
  note text check (note is null or length(note) <= 200),
  source text not null default 'driver' check (source in ('driver', 'office', 'import')),
  created_by uuid references public.profiles on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists fuel_fills_truck on public.fuel_fills (truck_id, filled_at desc);
create index if not exists fuel_fills_company on public.fuel_fills (company_id, filled_at desc);
alter table public.fuel_fills enable row level security;
drop policy if exists fuel_read on public.fuel_fills;
create policy fuel_read on public.fuel_fills for select to authenticated using (
  public.is_fleet_manager(company_id) or driver_id = auth.uid());
-- Drivers add their own fills for a truck of their company; the office adds and corrects any of its company's.
drop policy if exists fuel_insert on public.fuel_fills;
create policy fuel_insert on public.fuel_fills for insert to authenticated with check (
  exists (select 1 from public.trucks t where t.id = truck_id and t.company_id = fuel_fills.company_id)
  and (public.is_fleet_manager(company_id)
       or (public.my_role() = 'driver' and driver_id = auth.uid() and source = 'driver' and company_id = public.my_company()
           and filled_at between now() - interval '3 days' and now() + interval '10 minutes')));
drop policy if exists fuel_update on public.fuel_fills;
create policy fuel_update on public.fuel_fills for update to authenticated
  using (public.is_fleet_manager(company_id)) with check (public.is_fleet_manager(company_id));
drop policy if exists fuel_delete on public.fuel_fills;
create policy fuel_delete on public.fuel_fills for delete to authenticated using (public.is_fleet_manager(company_id));

-- The odometer on a fill becomes an odometer reading (unless it goes backwards: a typo).
create or replace function public.odometer_from_fuel() returns trigger
language plpgsql security definer set search_path = public as $$
declare last int;
begin
  if new.odometer_km is null then return null; end if;
  select km into last from odometer_readings where truck_id = new.truck_id order by read_at desc, id desc limit 1;
  if last is not null and new.odometer_km < last then return null; end if;
  insert into odometer_readings (truck_id, company_id, km, read_at, source, created_by)
  values (new.truck_id, new.company_id, new.odometer_km, new.filled_at, 'fuel', new.created_by);
  return null;
end $$;
drop trigger if exists fuel_fills_odometer on public.fuel_fills;
create trigger fuel_fills_odometer after insert on public.fuel_fills for each row execute function public.odometer_from_fuel();
revoke all on function public.odometer_from_fuel() from public, anon, authenticated;

-- Per truck for a period: fills, litres, spend, real L/100 km between full fills, planned L/100 km and flags.
create or replace function public.fuel_summary(p_company uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_fleet_manager(p_company) then raise exception 'Only the control room or company admin can see this'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 800 then raise exception 'Choose a period of up to two years'; end if;
  return coalesce((select jsonb_agg(r order by r.reg) from (
    select t.id as truck_id, t.reg,
           count(f.id) as fills,
           round(sum(f.litres), 1) as litres,
           round(sum(f.amount), 2) as spend,
           round(sum(f.amount) / nullif(sum(f.litres) filter (where f.amount is not null), 0), 2) as avg_price,
           c.km, c.l_per_100km as actual, d.l_per_100km as planned,
           case when c.l_per_100km is not null and d.l_per_100km is not null and c.l_per_100km >= d.l_per_100km * 1.15 then true else false end as over_plan,
           count(f.id) filter (where f.litres > 1000
             or (f.amount is not null and dp.price is not null and f.amount / f.litres > dp.price * 1.15)) as odd_fills
      from trucks t
      join fuel_fills f on f.truck_id = t.id and f.filled_at::date between p_from and p_to
      left join truck_details d on d.truck_id = t.id
      left join lateral (select price from public.diesel_price(p_company, f.filled_at)) dp on true
      left join lateral (
        -- Consumption between the first and last full fills with an odometer in the period.
        with full_fills as (
          select filled_at, odometer_km from fuel_fills
           where truck_id = t.id and full_tank and odometer_km is not null and filled_at::date between p_from and p_to),
        ends as (select min(filled_at) a, max(filled_at) b, max(odometer_km) - min(odometer_km) km from full_fills)
        select e.km,
               case when e.km >= 100 then round(100 * (select sum(litres) from fuel_fills x where x.truck_id = t.id and x.filled_at > e.a and x.filled_at <= e.b) / e.km, 1) end as l_per_100km
          from ends e) c on true
     where t.company_id = p_company
     group by t.id, t.reg, c.km, c.l_per_100km, d.l_per_100km) r), '[]'::jsonb);
end $$;
revoke all on function public.fuel_summary(uuid, date, date) from public, anon;
grant execute on function public.fuel_summary(uuid, date, date) to authenticated;
