-- Closes the loopholes the test simulation found (app/scripts/simulation.js, section 5).
-- Each role can now only make the changes its job needs. Admin and server functions are not limited.

-- ---------- Loads: who may change what ----------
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
    if new.status is distinct from old.status and new.status in ('approved', 'disputed') then
      raise exception 'Only the client can approve or dispute a delivery';
    end if;
    return new;
  end if;

  if r = 'driver' and old.driver_id = me then
    if (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'Drivers can only update the job status';
    end if;
    if new.status is distinct from old.status and new.status not in ('at_pickup', 'in_transit', 'at_drop', 'delivered') then
      raise exception 'Drivers cannot set a load to %', new.status;
    end if;
    return new;
  end if;

  if r = 'client' and old.client_id = public.my_company() then
    if new.driver_id is distinct from old.driver_id or new.truck_id is distinct from old.truck_id then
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

drop trigger if exists loads_guard on public.loads;
create trigger loads_guard before update on public.loads for each row execute function public.guard_load_update();

-- ---------- PODs: only the client decides ----------
create or replace function public.guard_pod_update() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  if auth.uid() is null or public.my_role() = 'admin' then return new; end if;
  if (new.client_decision is distinct from old.client_decision or new.decided_at is distinct from old.decided_at or new.client_note is distinct from old.client_note)
     and not (public.my_role() = 'client' and exists (select 1 from loads where id = new.load_id and client_id = public.my_company())) then
    raise exception 'Only the client can approve or dispute a POD';
  end if;
  if new.ai_status is distinct from old.ai_status or new.ai_check is distinct from old.ai_check
     or new.driver_id is distinct from old.driver_id or new.load_id is distinct from old.load_id then
    raise exception 'That part of the POD cannot be changed';
  end if;
  return new;
end $$;

drop trigger if exists pods_guard on public.pods;
create trigger pods_guard before update on public.pods for each row execute function public.guard_pod_update();

-- ---------- Photos: only people involved can open them ----------
create or replace function public.can_see_photo(path text) returns boolean
language plpgsql stable security definer set search_path = public as
$$
declare
  owner_id uuid;
begin
  if public.my_role() = 'admin' then return true; end if;
  begin owner_id := split_part(path, '/', 1)::uuid; exception when others then return false; end;
  if owner_id = auth.uid() then return true; end if;
  if (select company_id from profiles where id = owner_id) = public.my_company() then return true; end if;
  return exists (select 1 from pods p join loads l on l.id = p.load_id
                 where l.client_id = public.my_company() and p.photos ? path);
end $$;

drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.can_see_photo(name));
