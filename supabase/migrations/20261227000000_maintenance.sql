-- Maintenance schedule: services and inspections per truck or trailer, by kilometres and/or by date.
-- Trailers have no odometer, so their plans go by date (also used for the trailer's licence disc and roadworthy).
--
-- How it works:
--  * Each truck has plans, like "Full service every 25 000 km or 6 months" or "Brake inspection every 90 days".
--  * The truck's kilometres come from odometer readings: the driver types the odometer in the daily vehicle check
--    (next to the odometer photo), the office can add a reading, and marking a service done records one too.
--    Between readings the system adds the road km of the truck's delivered loads.
--  * A plan is "due soon" within 1 000 km or 14 days, and "overdue" after that. The control room and company admin
--    get one reminder when a plan becomes due soon and one when it becomes overdue (with email when overdue).
--  * Marking it done logs the date, km, cost and note, and starts the next interval.

alter table public.vehicle_checks add column if not exists odometer_km int check (odometer_km is null or odometer_km between 0 and 5000000);

create table if not exists public.odometer_readings (
  id bigserial primary key,
  truck_id uuid not null references public.trucks on delete cascade,
  company_id uuid not null references public.companies on delete cascade,
  km int not null check (km between 0 and 5000000),
  read_at timestamptz not null default now(),
  source text not null default 'office' check (source in ('check', 'office', 'service', 'fuel')),
  created_by uuid references public.profiles on delete set null default auth.uid()
);
create index if not exists odometer_readings_truck on public.odometer_readings (truck_id, read_at desc);
alter table public.odometer_readings enable row level security;
drop policy if exists odometer_read on public.odometer_readings;
create policy odometer_read on public.odometer_readings for select to authenticated using (public.is_fleet_manager(company_id));
drop policy if exists odometer_insert on public.odometer_readings;
create policy odometer_insert on public.odometer_readings for insert to authenticated with check (
  public.is_fleet_manager(company_id) and source = 'office'
  and exists (select 1 from public.trucks t where t.id = truck_id and t.company_id = odometer_readings.company_id));

create table if not exists public.maintenance_plans (
  id uuid primary key default gen_random_uuid(),
  truck_id uuid references public.trucks on delete cascade,
  trailer_id uuid references public.trailers on delete cascade,
  company_id uuid not null references public.companies on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  every_km int check (every_km is null or every_km between 100 and 1000000),
  every_days int check (every_days is null or every_days between 1 and 1830),
  last_km int check (last_km is null or last_km between 0 and 5000000),
  last_on date,
  note text check (note is null or length(note) <= 200),
  created_at timestamptz not null default now(),
  check (every_km is not null or every_days is not null),
  check ((truck_id is null) <> (trailer_id is null)),
  check (trailer_id is null or every_km is null)
);
create index if not exists maintenance_plans_trailer on public.maintenance_plans (trailer_id);
create index if not exists maintenance_plans_truck on public.maintenance_plans (truck_id);
alter table public.maintenance_plans enable row level security;
drop policy if exists maintenance_plans_rw on public.maintenance_plans;
create policy maintenance_plans_rw on public.maintenance_plans for all to authenticated
  using (public.is_fleet_manager(company_id))
  with check (public.is_fleet_manager(company_id)
              and (exists (select 1 from public.trucks t where t.id = truck_id and t.company_id = maintenance_plans.company_id)
                   or exists (select 1 from public.trailers t where t.id = trailer_id and t.company_id = maintenance_plans.company_id)));

create table if not exists public.maintenance_log (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid references public.maintenance_plans on delete set null,
  truck_id uuid references public.trucks on delete cascade,
  trailer_id uuid references public.trailers on delete cascade,
  company_id uuid not null references public.companies on delete cascade,
  name text not null,
  done_on date not null,
  km int,
  cost numeric(12,2) check (cost is null or cost >= 0),
  note text check (note is null or length(note) <= 400),
  created_by uuid references public.profiles on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists maintenance_log_truck on public.maintenance_log (truck_id, done_on desc);
create index if not exists maintenance_log_trailer on public.maintenance_log (trailer_id, done_on desc);
alter table public.maintenance_log enable row level security;
drop policy if exists maintenance_log_read on public.maintenance_log;
create policy maintenance_log_read on public.maintenance_log for select to authenticated using (public.is_fleet_manager(company_id));

create table if not exists public.maintenance_reminders (
  plan_id uuid not null references public.maintenance_plans on delete cascade,
  cycle text not null,      -- the plan's last service, so a new interval gets new reminders
  stage text not null check (stage in ('soon', 'overdue')),
  sent_at timestamptz not null default now(),
  primary key (plan_id, cycle, stage)
);
alter table public.maintenance_reminders enable row level security;   -- server only

-- The driver's odometer from the daily check becomes a reading, unless it goes backwards (a typo).
create or replace function public.odometer_from_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare c uuid; last int;
begin
  if new.odometer_km is null or new.truck_id is null then return null; end if;
  select company_id into c from trucks where id = new.truck_id;
  select km into last from odometer_readings where truck_id = new.truck_id order by read_at desc, id desc limit 1;
  if last is not null and new.odometer_km < last then return null; end if;
  insert into odometer_readings (truck_id, company_id, km, read_at, source, created_by)
  values (new.truck_id, c, new.odometer_km, new.created_at, 'check', new.driver_id);
  return null;
end $$;
drop trigger if exists vehicle_checks_odometer on public.vehicle_checks;
create trigger vehicle_checks_odometer after insert on public.vehicle_checks for each row execute function public.odometer_from_check();
revoke all on function public.odometer_from_check() from public, anon, authenticated;

-- The truck's kilometres now: last reading plus the road km of loads delivered since.
create or replace function public.truck_km(p_truck uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when r.km is null then null else r.km + coalesce((
    select round(sum(l.distance_km))::int from loads l
     where l.truck_id = p_truck and l.status in ('delivered', 'approved')
       and exists (select 1 from load_events e where e.load_id = l.id and e.type = 'delivered' and e.at > r.read_at)), 0) end
  from (select null::int as dummy) d
  left join lateral (select km, read_at from odometer_readings where truck_id = p_truck order by read_at desc, id desc limit 1) r on true
$$;
revoke all on function public.truck_km(uuid) from public, anon, authenticated;

-- Every plan of a company with when it is next due. Office users only see their own company.
create or replace function public.maintenance_due(p_company uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c uuid := coalesce(p_company, public.my_company());
begin
  if auth.uid() is not null and not public.is_fleet_manager(c) then raise exception 'Only the control room or company admin can see this'; end if;
  return coalesce((select jsonb_agg(x order by x.rank, x.reg, x.name) from (
    select p.id, p.truck_id, p.trailer_id, coalesce(t.reg, tr.reg) as reg, p.name, p.every_km, p.every_days, p.last_km, p.last_on, p.note, k.km as truck_km,
           n.next_km, n.next_on, n.next_km - k.km as km_left, n.next_on - current_date as days_left,
           case when (n.next_km is not null and k.km >= n.next_km) or (n.next_on is not null and n.next_on <= current_date) then 'overdue'
                when (n.next_km is not null and k.km >= n.next_km - 1000) or (n.next_on is not null and n.next_on <= current_date + 14) then 'soon'
                when (p.every_km is not null and (p.last_km is null or k.km is null)) and p.every_days is null then 'unknown'
                else 'ok' end as state,
           case when (n.next_km is not null and k.km >= n.next_km) or (n.next_on is not null and n.next_on <= current_date) then 0
                when (n.next_km is not null and k.km >= n.next_km - 1000) or (n.next_on is not null and n.next_on <= current_date + 14) then 1
                else 2 end as rank,
           (select max(done_on) from maintenance_log g where g.plan_id = p.id) as last_logged
      from maintenance_plans p
      left join trucks t on t.id = p.truck_id
      left join trailers tr on tr.id = p.trailer_id
      cross join lateral (select case when p.truck_id is not null then public.truck_km(p.truck_id) end as km) k
      cross join lateral (select p.last_km + p.every_km as next_km,
                                 (coalesce(p.last_on, p.created_at::date) + p.every_days) as next_on) n
     where p.company_id = c) x), '[]'::jsonb);
end $$;
revoke all on function public.maintenance_due(uuid) from public, anon;
grant execute on function public.maintenance_due(uuid) to authenticated;

-- Marks a plan done, or logs one-off work (p_plan null, with p_truck or p_trailer and p_name).
create or replace function public.maintenance_done(p_plan uuid, p_on date, p_km int default null, p_cost numeric default null,
  p_note text default null, p_truck uuid default null, p_name text default null, p_trailer uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare p maintenance_plans; c uuid; v_id uuid; last int;
begin
  if p_plan is not null then
    select * into p from maintenance_plans where maintenance_plans.id = p_plan for update;
    if not found then raise exception 'Plan not found'; end if;
    p_truck := p.truck_id; p_trailer := p.trailer_id; p_name := p.name;
  end if;
  if (p_truck is null) = (p_trailer is null) then raise exception 'Choose the truck or the trailer'; end if;
  if p_truck is not null then select company_id into c from trucks where id = p_truck;
  else select company_id into c from trailers where id = p_trailer; p_km := null; end if;
  if c is null or not public.is_fleet_manager(c) then raise exception 'Not found'; end if;
  if coalesce(btrim(p_name), '') = '' or length(p_name) > 60 then raise exception 'Say what was done'; end if;
  if p_on is null or p_on > current_date or p_on < current_date - 730 then raise exception 'Choose the date it was done'; end if;
  if p_km is not null and (p_km < 0 or p_km > 5000000) then raise exception 'Type the odometer in km'; end if;
  if p_cost is not null and (p_cost < 0 or p_cost > 10000000) then raise exception 'Type the cost in rand'; end if;
  if p_note is not null and length(p_note) > 400 then raise exception 'Keep the note under 400 characters'; end if;
  insert into maintenance_log (plan_id, truck_id, trailer_id, company_id, name, done_on, km, cost, note)
  values (p_plan, p_truck, p_trailer, c, btrim(p_name), p_on, p_km, round(p_cost, 2), nullif(btrim(p_note), ''))
  returning maintenance_log.id into v_id;
  if p_plan is not null then
    update maintenance_plans set last_on = p_on,
      last_km = case when p_truck is not null then coalesce(p_km, public.truck_km(p_truck), last_km) end
     where maintenance_plans.id = p_plan;
  end if;
  if p_km is not null then
    select km into last from odometer_readings where truck_id = p_truck order by read_at desc, id desc limit 1;
    if last is null or p_km >= last or p_on = current_date then
      insert into odometer_readings (truck_id, company_id, km, read_at, source)
      values (p_truck, c, p_km, case when p_on = current_date then now() else p_on::timestamptz + interval '12 hours' end, 'service');
    end if;
  end if;
  return v_id;
end $$;
revoke all on function public.maintenance_done(uuid, date, int, numeric, text, uuid, text, uuid) from public, anon;
grant execute on function public.maintenance_done(uuid, date, int, numeric, text, uuid, text, uuid) to authenticated;

-- Reminders: once when a plan becomes due soon, once when overdue (also by email). p_company null = every company (cron).
create or replace function public.maintenance_reminders_run(p_company uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare comp uuid; x jsonb; n int := 0; cyc text; st text;
begin
  if auth.uid() is not null then
    if public.my_role() is distinct from 'dispatcher' then raise exception 'Only the control room or company admin can do this'; end if;
    p_company := public.my_company();
  end if;
  for comp in select distinct company_id from maintenance_plans where p_company is null or company_id = p_company loop
    for x in select * from jsonb_array_elements(public.maintenance_due(comp)) loop
      st := x->>'state';
      if st not in ('soon', 'overdue') then continue; end if;
      cyc := coalesce(x->>'last_on', '') || '/' || coalesce(x->>'last_km', '');
      insert into maintenance_reminders (plan_id, cycle, stage) values ((x->>'id')::uuid, cyc, st) on conflict do nothing;
      if not found then continue; end if;
      perform public.notify_users(public.office_users(comp),
        (x->>'reg') || ': ' || (x->>'name') || case when st = 'overdue' then ' is overdue' else ' due soon' end,
        concat_ws(', ',
          case when x->>'km_left' is not null then
            case when (x->>'km_left')::int < 0 then abs((x->>'km_left')::int) || ' km over' else (x->>'km_left') || ' km to go' end end,
          case when x->>'days_left' is not null then
            case when (x->>'days_left')::int < 0 then abs((x->>'days_left')::int) || ' days late'
                 when (x->>'days_left')::int = 0 then 'due today' else 'due in ' || (x->>'days_left') || ' days' end end)
          || '. Mark it done under Fleet, ' || case when x->>'trailer_id' is not null then 'Trailers.' else 'Trucks.' end,
        'maint-' || (x->>'id') || '-' || st, '/', st = 'overdue', true);
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function public.maintenance_reminders_run(uuid) from public, anon;
grant execute on function public.maintenance_reminders_run(uuid) to authenticated;
