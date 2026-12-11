-- Public sign-ups and own customers.
--
-- 1. Anyone can register a transporter (control room) or client company from the sign-in page.
--    A new login has no rights at all (role 'pending') until it registers a company with a confirmed email.
--    New companies wait for a TSN admin to approve them (setting: platform_settings.signup_needs_approval).
-- 2. Companies only see the companies they work with, not the whole customer list of the platform.
-- 3. A control room keeps its own customers (who are not on the platform) and books loads for them.
--    With no platform client on a load, the control room closes the load itself after delivery.
-- 4. Abuse limits: daily caps on sign-ups and on AI calls, and only working roles can write rows or upload files.

-- ---------- Platform settings (one row, admin only) ----------
create table if not exists public.platform_settings (
  id int primary key default 1 check (id = 1),
  signup_open boolean not null default true,              -- false: the register form says sign-ups are paused
  signup_needs_approval boolean not null default true,    -- false: new companies go live at once
  max_signups_per_day int not null default 25,            -- across the platform, stops mass sign-up scripts
  terms_version text not null default '2026-12-11',       -- bump when the terms or privacy policy change
  ai_pod_checks_per_day int not null default 200,         -- per company
  ai_doc_checks_per_day int not null default 100,         -- per company
  ai_chat_per_day int not null default 60,                -- per person
  updated_at timestamptz not null default now()
);
insert into public.platform_settings default values on conflict (id) do nothing;
alter table public.platform_settings enable row level security;
drop policy if exists platform_settings_read on public.platform_settings;
create policy platform_settings_read on public.platform_settings for select to anon, authenticated using (true);
drop policy if exists platform_settings_admin on public.platform_settings;
create policy platform_settings_admin on public.platform_settings for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

-- ---------- New logins start with no rights ----------
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('pending', 'driver', 'dispatcher', 'client', 'admin'));
alter table public.profiles alter column role set default 'pending';
alter table public.profiles
  add column if not exists terms_version text,
  add column if not exists terms_accepted_at timestamptz;

-- ---------- Company status and sign-up details ----------
alter table public.companies
  add column if not exists status text not null default 'active',
  add column if not exists reg_no text,                 -- CIPC registration number, optional
  add column if not exists contact_phone text,
  add column if not exists contact_email text,
  add column if not exists signup_note text,            -- what the person told us (fleet size, how they heard of us)
  add column if not exists self_registered boolean not null default false,
  add column if not exists registered_by uuid references public.profiles on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references public.profiles on delete set null,
  add column if not exists review_note text;
alter table public.companies drop constraint if exists companies_status_check;
alter table public.companies add constraint companies_status_check check (status in ('pending', 'active', 'rejected'));

create or replace function public.company_active(c uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select status = 'active' from public.companies where id = c), false) $$;

-- Company owners may only change their branding. Everything else is for admins.
create or replace function public.guard_company_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() = 'admin' then return new; end if;
  if (to_jsonb(new) - 'brand_color' - 'brand_logo' - 'brand_updated_at') is distinct from (to_jsonb(old) - 'brand_color' - 'brand_logo' - 'brand_updated_at') then
    raise exception 'Only an admin can change company details';
  end if;
  if new.brand_logo is not null and new.brand_logo not like old.id::text || '/%' then
    raise exception 'Logo must be in the company''s own folder';
  end if;
  new.brand_updated_at := now();
  return new;
end $$;

-- ---------- Register a company (called once, after the email is confirmed) ----------
create or replace function public.register_company(
  p_kind text, p_company text, p_full_name text, p_phone text, p_terms_version text,
  p_reg_no text default null, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  u auth.users;
  p profiles;
  cfg platform_settings;
  c uuid;
  st text;
  today_count int;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into cfg from platform_settings where id = 1;
  select * into u from auth.users where id = me;
  select * into p from profiles where id = me for update;
  if p.id is null then raise exception 'Your login has no profile. Contact TSN Kunye.'; end if;
  if p.role <> 'pending' or p.company_id is not null then raise exception 'This login is already linked to a company'; end if;
  if u.email is null or u.email_confirmed_at is null then raise exception 'Confirm your email address first. Check your inbox for the link.'; end if;
  if u.email like '%@drivers.tsnkunye.co.za' then raise exception 'Driver logins cannot register a company'; end if;
  if not cfg.signup_open then raise exception 'New sign-ups are paused right now. Please contact TSN Kunye.'; end if;
  if p_kind not in ('transporter', 'client') then raise exception 'Choose transporter or client'; end if;
  p_company := btrim(regexp_replace(coalesce(p_company, ''), '\s+', ' ', 'g'));
  p_full_name := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  p_phone := btrim(coalesce(p_phone, ''));
  if length(p_company) < 2 or length(p_company) > 120 then raise exception 'Enter your company name'; end if;
  if length(p_full_name) < 2 or length(p_full_name) > 120 then raise exception 'Enter your full name'; end if;
  if p_phone !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'Enter a valid cell number'; end if;
  if p_terms_version is distinct from cfg.terms_version then raise exception 'Please accept the latest terms and privacy policy'; end if;
  select count(*) into today_count from companies where self_registered and created_at > now() - interval '24 hours';
  if today_count >= cfg.max_signups_per_day then
    raise exception 'We have had a lot of sign-ups today. Please try again tomorrow, or contact TSN Kunye.';
  end if;
  if exists (select 1 from companies where lower(name) = lower(p_company) and kind = p_kind and status <> 'rejected') then
    raise exception 'A company with that name is already registered. Ask its control room or client admin to add you, or contact TSN Kunye.';
  end if;

  st := case when cfg.signup_needs_approval then 'pending' else 'active' end;
  insert into companies (name, kind, status, reg_no, contact_phone, contact_email, signup_note, self_registered, registered_by)
  values (p_company, p_kind, st, nullif(btrim(coalesce(p_reg_no, '')), ''), p_phone, u.email, left(nullif(btrim(coalesce(p_note, '')), ''), 500), true, me)
  returning id into c;

  update profiles set role = case when p_kind = 'transporter' then 'dispatcher' else 'client' end,
    company_id = c, full_name = p_full_name, phone = p_phone,
    popia_consent_at = now(), terms_version = p_terms_version, terms_accepted_at = now()
  where id = me;
  return jsonb_build_object('company_id', c, 'status', st);
end $$;
revoke all on function public.register_company(text, text, text, text, text, text, text) from public, anon;
grant execute on function public.register_company(text, text, text, text, text, text, text) to authenticated;

-- ---------- Admin: review new sign-ups ----------
create or replace function public.admin_review_company(c uuid, decision text, note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare cfg billing_settings; old_status text;
begin
  if public.my_role() is distinct from 'admin' then raise exception 'Admins only'; end if;
  if decision not in ('active', 'rejected', 'pending') then raise exception 'Unknown decision'; end if;
  select status into old_status from companies where id = c for update;
  if old_status is null then raise exception 'Company not found'; end if;
  update companies set status = decision, reviewed_at = now(), reviewed_by = auth.uid(), review_note = nullif(btrim(coalesce(note, '')), '') where id = c;
  -- The free trial starts on the day the account is approved, not the day it registered.
  if decision = 'active' and old_status = 'pending' then
    select * into cfg from billing_settings where id = 1;
    update company_subscriptions set trial_ends = current_date + cfg.trial_days where company_id = c and plan = 'trial';
    insert into billing_events (company_id, kind, detail)
      select c, 'trial', 'Account approved, free trial ends ' || (current_date + cfg.trial_days) where exists (select 1 from company_subscriptions where company_id = c);
  end if;
end $$;
revoke all on function public.admin_review_company(uuid, text, text) from public, anon;
grant execute on function public.admin_review_company(uuid, text, text) to authenticated;

-- ---------- Who can see which company ----------
-- Before: every signed-in user could list every company. With public sign-ups that would hand
-- each new transporter the full client list of the platform.
create or replace function public.can_see_company(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() = 'admin'
    or c = public.my_company()
    -- clients choose from the approved transporters to book a truck
    or (public.my_role() = 'client' and public.company_active(public.my_company())
        and exists (select 1 from companies x where x.id = c and x.kind = 'transporter' and x.status = 'active'))
    -- anyone who shares a load with the company (control room, client, or the driver on it)
    or exists (select 1 from loads l
               where (l.transporter_id = c or l.client_id = c)
                 and (l.transporter_id = public.my_company() or l.client_id = public.my_company() or l.driver_id = auth.uid()))
$$;
drop policy if exists companies_read on public.companies;
create policy companies_read on public.companies for select to authenticated using (public.can_see_company(id));

-- ---------- Own customers (not on the platform) ----------
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  transporter_id uuid not null references public.companies on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 120),
  contact_name text,
  phone text,
  email text,
  vat_no text,
  address text,
  notes text,
  archived boolean not null default false,
  created_by uuid references public.profiles on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists customers_transporter on public.customers (transporter_id, archived, name);
alter table public.customers enable row level security;
drop policy if exists customers_rw on public.customers;
create policy customers_rw on public.customers for all to authenticated
  using (public.my_role() = 'admin' or (public.my_role() = 'dispatcher' and transporter_id = public.my_company()))
  with check (public.my_role() = 'admin' or (public.my_role() = 'dispatcher' and transporter_id = public.my_company()));

alter table public.loads add column if not exists customer_id uuid references public.customers on delete set null;
create index if not exists loads_customer on public.loads (customer_id);

-- The customer's name for people who can see the load but not the customer list (drivers).
create or replace function public.load_customer_name(l uuid) returns text
language sql stable security definer set search_path = public as $$
  select cu.name from loads x join customers cu on cu.id = x.customer_id where x.id = l and public.can_see_load(l)
$$;
revoke all on function public.load_customer_name(uuid) from public, anon;
grant execute on function public.load_customer_name(uuid) to authenticated;

-- ---------- New loads: who may book for whom ----------
create or replace function public.guard_load_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if auth.uid() is null or r = 'admin' then return new; end if;
  if not public.company_active(public.my_company()) then
    raise exception 'Your account is waiting for approval by TSN Kunye. You can book loads once it is approved.';
  end if;
  if not public.company_active(new.transporter_id) then
    raise exception 'This transporter is not taking bookings on the platform yet';
  end if;
  if new.client_id is not null and not public.company_active(new.client_id) then
    raise exception 'This client is not active on the platform';
  end if;
  if r = 'dispatcher' then
    -- A control room books for its own customers, or for a platform client it already works with.
    if new.client_id is not null and not exists (
      select 1 from loads x where x.transporter_id = new.transporter_id and x.client_id = new.client_id) then
      raise exception 'You can only book for platform clients you already work with. Add this customer under your own customers instead.';
    end if;
    if new.customer_id is not null and not exists (
      select 1 from customers cu where cu.id = new.customer_id and cu.transporter_id = new.transporter_id) then
      raise exception 'That customer is not one of yours';
    end if;
  elsif r = 'client' then
    new.customer_id := null;
  end if;
  return new;
end $$;
drop trigger if exists loads_guard_insert on public.loads;
create trigger loads_guard_insert before insert on public.loads for each row execute function public.guard_load_insert();

-- Updates: same rules as before (20261211000000_tighten_roles.sql), plus:
--  * a control room may close a delivered load itself when there is no platform client to approve it
--  * the own customer on a load can only be changed to another of the control room's own customers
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
    if new.status is distinct from old.status and new.status not in ('at_pickup', 'in_transit', 'at_drop', 'delivered') then
      raise exception 'Drivers cannot set a load to %', new.status;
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

-- Clients may not flood a transporter with bookings: at most 30 open requests per client.
create or replace function public.guard_booking_flood() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() = 'client' and (select count(*) from loads where client_id = new.client_id and status = 'requested') >= 30 then
    raise exception 'You have 30 bookings waiting for a transporter. Wait for them to be accepted, or cancel some first.';
  end if;
  return new;
end $$;
drop trigger if exists loads_booking_flood on public.loads;
create trigger loads_booking_flood before insert on public.loads for each row execute function public.guard_booking_flood();

-- ---------- Trucks and users of companies still waiting for approval ----------
create or replace function public.guard_pending_trucks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() = 'admin' then return new; end if;
  if not public.company_active(new.company_id) then
    raise exception 'Your account is waiting for approval by TSN Kunye. You can add trucks once it is approved.';
  end if;
  return new;
end $$;
drop trigger if exists trucks_pending_guard on public.trucks;
create trigger trucks_pending_guard before insert on public.trucks for each row execute function public.guard_pending_trucks();

-- ---------- Only working roles write driver data ----------
drop policy if exists checks_insert on public.vehicle_checks;
create policy checks_insert on public.vehicle_checks for insert to authenticated
  with check (driver_id = auth.uid() and public.my_role() = 'driver');
drop policy if exists issues_insert on public.issues;
create policy issues_insert on public.issues for insert to authenticated
  with check (driver_id = auth.uid() and public.my_role() = 'driver');
drop policy if exists loc_upsert on public.driver_locations;
create policy loc_upsert on public.driver_locations for insert to authenticated
  with check (driver_id = auth.uid() and public.my_role() = 'driver');
drop policy if exists shifts_own on public.shifts;
create policy shifts_own on public.shifts for all to authenticated
  using (driver_id = auth.uid() or public.driver_company(driver_id) = public.my_company())
  with check (driver_id = auth.uid() and public.my_role() = 'driver');
-- Job events come from the driver on the load or its control room, never from the client.
drop policy if exists events_insert on public.load_events;
create policy events_insert on public.load_events for insert to authenticated with check (
  exists (select 1 from public.loads x where x.id = load_id
          and (x.driver_id = auth.uid() or (public.my_role() = 'dispatcher' and x.transporter_id = public.my_company())))
);

-- Photos and voice notes: only working roles upload, 15 MB per file.
update storage.buckets set file_size_limit = 15728640 where id = 'photos' and file_size_limit is null;
drop policy if exists photos_upload on storage.objects;
create policy photos_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text
              and public.my_role() in ('driver', 'dispatcher', 'client', 'admin'));

-- ---------- AI usage caps (each call costs TSN money) ----------
create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  company_id uuid,
  kind text not null check (kind in ('pod', 'doc', 'chat')),
  at timestamptz not null default now()
);
create index if not exists ai_usage_company on public.ai_usage (company_id, kind, at);
create index if not exists ai_usage_user on public.ai_usage (user_id, kind, at);
alter table public.ai_usage enable row level security;
drop policy if exists ai_usage_admin on public.ai_usage;
create policy ai_usage_admin on public.ai_usage for select to authenticated using (public.my_role() = 'admin');

-- Called by the edge functions with the caller's token. Records the call and says if it is allowed.
create or replace function public.ai_take(p_kind text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); r text := public.my_role(); c uuid := public.my_company();
  cfg platform_settings; n int; cap int;
begin
  if me is null or r is null or r = 'pending' then return false; end if;
  if r = 'admin' then insert into ai_usage (user_id, company_id, kind) values (me, c, p_kind); return true; end if;
  if p_kind <> 'chat' and not public.company_active(c) then return false; end if;
  select * into cfg from platform_settings where id = 1;
  if p_kind = 'chat' then
    cap := cfg.ai_chat_per_day;
    select count(*) into n from ai_usage where user_id = me and kind = 'chat' and at > now() - interval '24 hours';
  else
    cap := case p_kind when 'pod' then cfg.ai_pod_checks_per_day else cfg.ai_doc_checks_per_day end;
    -- Serialise per company so parallel calls cannot slip past the cap.
    perform pg_advisory_xact_lock(hashtext('ai_take:' || coalesce(c::text, me::text) || p_kind));
    select count(*) into n from ai_usage where company_id is not distinct from c and kind = p_kind and at > now() - interval '24 hours';
  end if;
  if n >= cap then return false; end if;
  insert into ai_usage (user_id, company_id, kind) values (me, c, p_kind);
  return true;
end $$;
revoke all on function public.ai_take(text) from public, anon;
grant execute on function public.ai_take(text) to authenticated;
