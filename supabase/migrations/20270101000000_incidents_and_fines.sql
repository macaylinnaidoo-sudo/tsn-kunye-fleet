-- Incidents and fines (feature 11).
--
-- Fines: traffic fines and toll or municipal notices against a truck. The office types in the notice (or takes a
-- photo of it); the database finds who was driving that truck at that moment (from the driver's shift on that truck,
-- else the load the truck was on). Each fine is followed until it is paid, nominated to the driver, disputed or
-- cancelled, and the office is reminded before an early-payment discount ends and when it is overdue.
-- Incidents: accidents, damage, theft, hijacking, injuries and near misses, with the police case number, insurance
-- claim, costs and photos. One can be opened straight from a driver's issue report.
-- Both are for the transporter's office (control room and company admin); a driver can read their own.

create table if not exists public.fines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  truck_id uuid references public.trucks on delete set null,
  trailer_id uuid references public.trailers on delete set null,
  driver_id uuid references public.profiles on delete set null,
  load_id uuid references public.loads on delete set null,
  offence_at timestamptz not null,
  place text,
  offence text not null check (length(trim(offence)) > 0),
  notice_no text,
  authority text,
  amount numeric(12, 2) not null check (amount >= 0 and amount < 1000000),
  discount_until date,
  due_date date,
  status text not null default 'open' check (status in ('open', 'nominated', 'paid', 'disputed', 'cancelled')),
  paid_amount numeric(12, 2) check (paid_amount is null or paid_amount >= 0),
  paid_on date,
  recover_from_driver boolean not null default false,
  recovered_amount numeric(12, 2) check (recovered_amount is null or recovered_amount >= 0),
  doc_path text,
  note text,
  driver_match text check (driver_match in ('shift', 'load', 'manual')),
  reminded_soon_at timestamptz,
  reminded_overdue_at timestamptz,
  created_by uuid references public.profiles default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists fines_company on public.fines (company_id, offence_at desc);
create index if not exists fines_driver on public.fines (driver_id);

create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  kind text not null check (kind in ('accident', 'damage', 'theft', 'hijacking', 'injury', 'near_miss', 'other')),
  happened_at timestamptz not null default now(),
  truck_id uuid references public.trucks on delete set null,
  trailer_id uuid references public.trailers on delete set null,
  driver_id uuid references public.profiles on delete set null,
  load_id uuid references public.loads on delete set null,
  issue_id uuid unique references public.issues on delete set null,
  place text,
  lat double precision,
  lng double precision,
  description text not null check (length(trim(description)) > 0),
  injuries boolean not null default false,
  third_party boolean not null default false,
  police_case text,
  insurer text,
  claim_no text,
  cost_estimate numeric(12, 2) check (cost_estimate is null or cost_estimate >= 0),
  cost_final numeric(12, 2) check (cost_final is null or cost_final >= 0),
  status text not null default 'open' check (status in ('open', 'with_insurer', 'closed')),
  photos jsonb not null default '[]',
  closed_at timestamptz,
  created_by uuid references public.profiles default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists incidents_company on public.incidents (company_id, happened_at desc);

alter table public.fines enable row level security;
alter table public.incidents enable row level security;
drop policy if exists fines_read on public.fines;
create policy fines_read on public.fines for select to authenticated using (public.is_fleet_manager(company_id) or driver_id = auth.uid());
drop policy if exists fines_write on public.fines;
create policy fines_write on public.fines for all to authenticated using (public.is_fleet_manager(company_id)) with check (public.is_fleet_manager(company_id));
drop policy if exists incidents_read on public.incidents;
create policy incidents_read on public.incidents for select to authenticated using (public.is_fleet_manager(company_id) or driver_id = auth.uid());
drop policy if exists incidents_write on public.incidents;
create policy incidents_write on public.incidents for all to authenticated using (public.is_fleet_manager(company_id)) with check (public.is_fleet_manager(company_id));

-- Who was driving a truck at a moment: the driver whose shift on that truck covers it, else the driver of the load
-- that truck was on (between leaving the pickup and delivery, with an hour either side).
create or replace function public.fine_driver(p_truck uuid, p_at timestamptz, out driver_id uuid, out how text)
language plpgsql stable security definer set search_path = public as
$$
begin
  select s.driver_id into driver_id from public.shifts s
   where s.truck_id = p_truck and s.started_at <= p_at and coalesce(s.ended_at, now()) >= p_at
   order by s.started_at desc limit 1;
  if driver_id is not null then how := 'shift'; return; end if;
  select l.driver_id into driver_id from public.loads l
   where l.truck_id = p_truck and l.driver_id is not null
     and exists (select 1 from public.load_events e where e.load_id = l.id and e.type in ('arrived_pickup', 'departed_pickup') and e.at <= p_at + interval '1 hour')
     and not exists (select 1 from public.load_events e where e.load_id = l.id and e.type = 'delivered' and e.at < p_at - interval '1 hour')
   order by l.pickup_at desc nulls last limit 1;
  if driver_id is not null then how := 'load'; end if;
end $$;
revoke all on function public.fine_driver(uuid, timestamptz) from public, anon, authenticated;

-- Everything on a fine or incident must belong to its company; the driver of a fine is found when not given.
create or replace function public.guard_fine_incident() returns trigger
language plpgsql security definer set search_path = public as
$$
declare m record;
begin
  if tg_op = 'UPDATE' then new.company_id := old.company_id; new.created_by := old.created_by; new.created_at := old.created_at; end if;
  if new.truck_id is not null and not exists (select 1 from trucks where id = new.truck_id and company_id = new.company_id) then
    raise exception 'That truck is not one of yours'; end if;
  if new.trailer_id is not null and not exists (select 1 from trailers where id = new.trailer_id and company_id = new.company_id) then
    raise exception 'That trailer is not one of yours'; end if;
  if new.driver_id is not null and not exists (select 1 from profiles where id = new.driver_id and company_id = new.company_id and role = 'driver') then
    raise exception 'That driver is not one of yours'; end if;
  if new.load_id is not null and not exists (select 1 from loads where id = new.load_id and transporter_id = new.company_id) then
    raise exception 'That load is not one of yours'; end if;
  if tg_table_name = 'fines' then
    if tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id or new.truck_id is distinct from old.truck_id or new.offence_at is distinct from old.offence_at then
      if new.driver_id is null and new.truck_id is not null then
        select * into m from public.fine_driver(new.truck_id, new.offence_at);
        new.driver_id := m.driver_id; new.driver_match := m.how;
      elsif tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id then
        new.driver_match := case when new.driver_id is null then null else 'manual' end;
      end if;
    end if;
    if new.status = 'paid' and new.paid_on is null then new.paid_on := (now() at time zone 'Africa/Johannesburg')::date; end if;
    if new.status = 'paid' and new.paid_amount is null then new.paid_amount := new.amount; end if;
  else
    if new.status = 'closed' and (tg_op = 'INSERT' or old.status <> 'closed') then new.closed_at := now(); end if;
    if new.status <> 'closed' then new.closed_at := null; end if;
    if new.issue_id is not null and not exists (select 1 from issues where id = new.issue_id and public.driver_company(driver_id) = new.company_id) then
      raise exception 'That issue report is not one of yours'; end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_fine_incident() from public, anon, authenticated;
drop trigger if exists fines_guard on public.fines;
create trigger fines_guard before insert or update on public.fines for each row execute function public.guard_fine_incident();
drop trigger if exists incidents_guard on public.incidents;
create trigger incidents_guard before insert or update on public.incidents for each row execute function public.guard_fine_incident();

-- Reminders to the office: once when the early-payment discount ends within 5 days, once when the fine is overdue
-- (also by email). The control room runs this when it opens the app; optional daily pg_cron run.
create or replace function public.fines_reminders_run(p_company uuid default null) returns int
language plpgsql security definer set search_path = public as
$$
declare
  f record;
  n int := 0;
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  c uuid := coalesce(p_company, public.my_company());
begin
  if auth.uid() is not null and not public.is_fleet_manager(c) then raise exception 'Only the office runs fine reminders'; end if;
  for f in select fi.*, t.reg from public.fines fi left join public.trucks t on t.id = fi.truck_id
            where (p_company is null and auth.uid() is null) or fi.company_id = c loop
    if f.status = 'open' and f.discount_until is not null and f.discount_until between today and today + 5 and f.reminded_soon_at is null then
      perform public.notify_users(public.office_users(f.company_id), 'Fine discount ends soon',
        format('%s%s: R%s, discount ends %s. Pay or nominate the driver under Fleet, Incidents and fines.', f.offence, coalesce(' ('||f.reg||')', ''), f.amount, to_char(f.discount_until, 'DD Mon')),
        'fine-soon-' || f.id, '/', false, true);
      update public.fines set reminded_soon_at = now() where id = f.id;
      n := n + 1;
    elsif f.status in ('open', 'nominated') and f.due_date is not null and f.due_date < today and f.reminded_overdue_at is null then
      perform public.notify_users(public.office_users(f.company_id), 'Fine overdue',
        format('%s%s: R%s was due %s. Deal with it under Fleet, Incidents and fines.', f.offence, coalesce(' ('||f.reg||')', ''), f.amount, to_char(f.due_date, 'DD Mon')),
        'fine-overdue-' || f.id, '/', true, true);
      update public.fines set reminded_overdue_at = now() where id = f.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.fines_reminders_run(uuid) from public, anon;
grant execute on function public.fines_reminders_run(uuid) to authenticated;
