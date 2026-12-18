-- Driver offline mode (feature 8).
-- The driver app keeps working without signal: job steps, proof of delivery, issue reports, daily checks,
-- diesel fills and clocking in or out are saved on the phone and sent, in order, once there is signal.
-- The server side of that:
--   1. Rows carry the time the driver did the thing (load_events.at, issues.created_at, ...), not the time they
--      arrived. Those times come from the phone, so they are kept within limits: never in the future, never more
--      than 3 days back, and a job step never before the load was made or before the driver's previous step.
--      received_at records when the server got the row, so the office can see what was sent later.
--   2. Sending the same thing twice does nothing: the phone gives each row its id up front (job steps carry a
--      client_ref), and driver_step() is safe to repeat.
--   3. Drivers only move a job forward. A step that arrives late, after the job already moved on (by the geofence,
--      the office, or a cancellation), is ignored instead of moving the job back.

-- ---------- 1. Columns ----------
alter table public.load_events add column if not exists client_ref uuid;
alter table public.load_events add column if not exists received_at timestamptz not null default now();
create unique index if not exists load_events_client_ref on public.load_events (client_ref) where client_ref is not null;
alter table public.issues add column if not exists received_at timestamptz not null default now();
alter table public.vehicle_checks add column if not exists received_at timestamptz not null default now();
alter table public.shifts add column if not exists received_at timestamptz not null default now();
alter table public.pods add column if not exists received_at timestamptz not null default now();

-- ---------- 2. Times from the phone, kept within limits ----------
-- TG_ARGV[0] is the column with the driver's time. received_at is always the server's clock.
create or replace function public.client_time_guard() returns trigger
language plpgsql set search_path = public as
$$
declare
  col text := tg_argv[0];
  t timestamptz := (to_jsonb(new) ->> col)::timestamptz;
  floor_t timestamptz := now() - interval '3 days';
begin
  new.received_at := now();
  if auth.uid() is null or public.my_role() = 'admin' then return new; end if;   -- server functions and admin
  if t is null or t > now() then t := now(); end if;
  if tg_table_name = 'load_events' then
    floor_t := greatest(floor_t,
      (select created_at from public.loads where id = new.load_id),
      (select max(e.at) from public.load_events e where e.load_id = new.load_id and e.driver_id = auth.uid()));
  end if;
  if t < floor_t then t := least(floor_t, now()); end if;
  new := jsonb_populate_record(new, jsonb_build_object(col, t));
  return new;
end $$;

drop trigger if exists load_events_time on public.load_events;
create trigger load_events_time before insert on public.load_events for each row execute function public.client_time_guard('at');
drop trigger if exists issues_time on public.issues;
create trigger issues_time before insert on public.issues for each row execute function public.client_time_guard('created_at');
drop trigger if exists vehicle_checks_time on public.vehicle_checks;
create trigger vehicle_checks_time before insert on public.vehicle_checks for each row execute function public.client_time_guard('created_at');
drop trigger if exists shifts_time on public.shifts;
create trigger shifts_time before insert on public.shifts for each row execute function public.client_time_guard('started_at');
drop trigger if exists pods_time on public.pods;
create trigger pods_time before insert on public.pods for each row execute function public.client_time_guard('created_at');

-- Clocking out: the end time is the driver's, but never before the start or in the future.
create or replace function public.shift_end_guard() returns trigger
language plpgsql set search_path = public as
$$
begin
  if new.ended_at is distinct from old.ended_at and new.ended_at is not null then
    new.ended_at := least(greatest(new.ended_at, old.started_at), now());
  end if;
  return new;
end $$;
drop trigger if exists shifts_end_time on public.shifts;
create trigger shifts_end_time before update on public.shifts for each row execute function public.shift_end_guard();

-- ---------- 3. Drivers only move a job forward ----------
create or replace function public.job_stage(s text) returns int
language sql immutable set search_path = public as
$$ select case s when 'assigned' then 1 when 'at_pickup' then 2 when 'in_transit' then 3 when 'at_drop' then 4 when 'delivered' then 5 else null end $$;

create or replace function public.guard_load_update() returns trigger
language plpgsql security definer set search_path = public as
$$
declare
  r text := public.my_role();
  me uuid := auth.uid();
begin
  if me is null or r = 'admin' then return new; end if;   -- server functions and admin

  if new.transporter_id is distinct from old.transporter_id or new.client_id is distinct from old.client_id
     or new.ref is distinct from old.ref or new.created_by is distinct from old.created_by then
    raise exception 'Only an admin can move a load to another company';
  end if;

  if r = 'dispatcher' and old.transporter_id = public.my_company() then
    if new.driver_id is not null and not exists (select 1 from profiles where id = new.driver_id and role = 'driver' and company_id = new.transporter_id) then
      raise exception 'You can only assign your own drivers';
    end if;
    if new.truck_id is not null and not exists (select 1 from trucks where id = new.truck_id and company_id = new.transporter_id) then
      raise exception 'You can only assign your own trucks';
    end if;
    if new.customer_id is distinct from old.customer_id and new.customer_id is not null
       and not exists (select 1 from customers cu where cu.id = new.customer_id and cu.transporter_id = new.transporter_id) then
      raise exception 'That customer is not one of yours';
    end if;
    if new.status is distinct from old.status and new.status in ('approved', 'disputed') then
      if not (old.client_id is null and old.status = 'delivered' and new.status = 'approved') then
        raise exception 'Only the client can approve or dispute a delivery';
      end if;
    end if;
    return new;
  end if;

  if r = 'driver' and old.driver_id = me then
    if (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'Drivers can only update the job status';
    end if;
    if new.status is distinct from old.status then
      if new.status not in ('at_pickup', 'in_transit', 'at_drop', 'delivered') then
        raise exception 'Drivers cannot set a load to %', new.status;
      end if;
      if public.job_stage(old.status) is null or public.job_stage(new.status) <= public.job_stage(old.status) then
        raise exception 'This job has already moved on';
      end if;
    end if;
    return new;
  end if;

  if r = 'client' and old.client_id = public.my_company() then
    if new.driver_id is distinct from old.driver_id or new.truck_id is distinct from old.truck_id
       or new.customer_id is distinct from old.customer_id then
      raise exception 'Only the transporter can assign drivers and trucks';
    end if;
    if new.status is distinct from old.status then
      if new.status = 'cancelled' and old.status in ('requested', 'assigned') then null;
      elsif new.status in ('approved', 'disputed') and old.status in ('delivered', 'approved', 'disputed') then null;
      else raise exception 'Clients cannot set a load to %', new.status;
      end if;
    end if;
    if old.status <> 'requested' and (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'Booking details can only change before the load is assigned';
    end if;
    return new;
  end if;

  raise exception 'You cannot change this load';
end $$;

-- One job step from the driver's phone: the event and the new status together, safe to send twice.
-- Returns 'done' (moved now), 'repeat' (this step was already sent), or 'stale' (the job already moved past this
-- step, was cancelled or given to someone else: nothing changes). Runs as the driver, so the usual rules apply.
create or replace function public.driver_step(p_load uuid, p_status text, p_type text, p_at timestamptz,
  p_lat double precision, p_lng double precision, p_ref uuid) returns text
language plpgsql set search_path = public as
$$
declare
  l public.loads;
begin
  if public.my_role() <> 'driver' then raise exception 'Only drivers send job steps'; end if;
  if p_ref is not null and exists (select 1 from public.load_events where client_ref = p_ref) then return 'repeat'; end if;
  select * into l from public.loads where id = p_load and driver_id = auth.uid() for update;
  if not found then return 'stale'; end if;
  if public.job_stage(l.status) is null or public.job_stage(p_status) is null
     or public.job_stage(p_status) <= public.job_stage(l.status) then
    return 'stale';
  end if;
  insert into public.load_events (load_id, type, lat, lng, at, client_ref) values (p_load, p_type, p_lat, p_lng, coalesce(p_at, now()), p_ref);
  update public.loads set status = p_status where id = p_load;
  return 'done';
end $$;
revoke all on function public.driver_step(uuid, text, text, timestamptz, double precision, double precision, uuid) from public, anon;
grant execute on function public.driver_step(uuid, text, text, timestamptz, double precision, double precision, uuid) to authenticated;

-- Helpers and trigger functions are not for calling directly.
revoke all on function public.job_stage(text) from public, anon;
grant execute on function public.job_stage(text) to authenticated;
revoke all on function public.client_time_guard() from public, anon, authenticated;
revoke all on function public.shift_end_guard() from public, anon, authenticated;
