-- Company admin, separate from the TSN Kunye platform admin.
--
-- Until now "admin" meant TSN Kunye itself (the platform owner: sign-ups, subscribers, every company).
-- A transporter's own management now gets its own profile, role 'manager', shown in the app as "Admin"
-- (company admin):
--   * everything the control room can do, for its own company only;
--   * the company's money: cost, profit and margin per load, per truck, per client and per driver,
--     on-time %, detention hours and POD turnaround, with downloadable reports;
--   * its own people: add control room, admin and driver logins, change names, reset passwords, block a login.
-- TSN Kunye keeps role 'admin' (platform admin) for all subscriber companies. Nothing changes for it.
--
-- How the rules stay tight: my_role() reports a company admin as 'dispatcher', so every existing rule
-- (RLS policies, triggers, RPCs) treats them exactly like their own control room, limited to their own
-- company. They never match the platform 'admin' checks. The few extra rights (company figures) check
-- is_company_admin(), which only ever allows the admin's own company.

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('pending', 'driver', 'dispatcher', 'manager', 'client', 'admin'));

-- The role stored on the login, as is.
create or replace function public.my_real_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = auth.uid() $$;

-- The role the rules work with: a company admin has its control room's rights.
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as
$$ select case role when 'manager' then 'dispatcher' else role end from public.profiles where id = auth.uid() $$;

-- TSN Kunye platform admins, or the company admin of that company.
create or replace function public.is_company_admin(c uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(public.my_real_role() = 'admin' or (public.my_real_role() = 'manager' and c = public.my_company()), false) $$;
revoke all on function public.is_company_admin(uuid) from public, anon;
grant execute on function public.is_company_admin(uuid) to authenticated;

-- People may edit their own name and phone, never their own role or company. Compare with the stored role,
-- because my_role() reports a company admin as 'dispatcher'.
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid() and role = public.my_real_role() and company_id is not distinct from public.my_company());

-- Messages and calls: a company admin talks as the control room.
create or replace function public.guard_chat_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare who profiles%rowtype;
begin
  select * into who from profiles where id = new.sender_id;
  new.sender_name := coalesce(nullif(btrim(who.full_name), ''), 'Someone');
  new.sender_side := case who.role when 'dispatcher' then 'control' when 'manager' then 'control' when 'client' then 'client' when 'driver' then 'driver' else '' end;
  new.created_at := now();
  -- Call log lines come only from end_call() (the insert policy refuses kind 'call' from people).
  if auth.uid() is not null and new.kind <> 'call' then
    new.call_id := null;
    if new.kind = 'text' then
      new.body := btrim(coalesce(new.body, ''));
      new.media_path := null;
      if new.body = '' then raise exception 'Type a message first'; end if;
    else
      new.body := nullif(btrim(coalesce(new.body, '')), '');
      if new.media_path is null or split_part(new.media_path, '/', 1) <> auth.uid()::text then
        raise exception 'Attach your own photo or voice note';
      end if;
    end if;
    if (select count(*) from chat_messages where sender_id = auth.uid() and created_at > now() - interval '1 minute') >= 30 then
      raise exception 'You are sending messages too fast. Wait a minute and try again.';
    end if;
  end if;
  return new;
end $$;

create or replace function public.guard_call_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare who profiles%rowtype;
begin
  select * into who from profiles where id = new.caller_id;
  new.caller_name := coalesce(nullif(btrim(who.full_name), ''), 'Someone');
  new.caller_side := case who.role when 'dispatcher' then 'control' when 'manager' then 'control' when 'client' then 'client' when 'driver' then 'driver' else '' end;
  new.created_at := now(); new.answered_at := null; new.ended_at := null;
  if octet_length(coalesce(new.offer::text, '')) > 64000 then raise exception 'Call details too large'; end if;
  -- Calls left ringing (app closed mid-ring) are closed as missed, so they do not ring again later.
  update calls set status = 'missed', ended_at = now() where chat_id = new.chat_id and status = 'ringing' and created_at < now() - interval '2 minutes';
  if (select count(*) from calls where caller_id = new.caller_id and created_at > now() - interval '1 minute') >= 6 then
    raise exception 'Too many calls in a minute. Wait a moment and try again.';
  end if;
  return new;
end $$;

-- A person who registers a transporter company becomes its company admin (was: control room).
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

  update profiles set role = case when p_kind = 'transporter' then 'manager' else 'client' end,
    company_id = c, full_name = p_full_name, phone = p_phone,
    popia_consent_at = now(), terms_version = p_terms_version, terms_accepted_at = now()
  where id = me;
  return jsonb_build_object('company_id', c, 'status', st);
end $$;

-- Whoever registered a transporter company runs it: make them its company admin.
update public.profiles p set role = 'manager'
  from public.companies c
 where c.registered_by = p.id and c.kind = 'transporter' and p.role = 'dispatcher' and p.company_id = c.id;

-- ---------- Company figures ----------
-- One row per load in the period (pickup date, or booking date if no pickup date), not cancelled.
-- Money comes from trip_cost(); service times come from the load's events and its POD.
--   on_time: driver arrived at pickup no later than 30 minutes after the booked pickup time.
--   detention_h: hours waited beyond the free waiting time, at pickup and at drop-off together.
--   pod_turnaround_h: hours from delivery to the client signing off the POD.
create or replace function public.company_report(p_company uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_rows jsonb;
  v_trucks jsonb;
  v_drivers jsonb;
begin
  if not public.is_company_admin(p_company) then raise exception 'Only the company admin can see company figures'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid period'; end if;
  if p_to - p_from > 400 then raise exception 'Choose a period of up to a year'; end if;

  with l as (
    select x.*, coalesce(x.pickup_at, x.created_at) as on_day
      from loads x
     where x.transporter_id = p_company and x.status <> 'cancelled'
       and coalesce(x.pickup_at, x.created_at) >= p_from::timestamptz
       and coalesce(x.pickup_at, x.created_at) < (p_to + 1)::timestamptz
     order by coalesce(x.pickup_at, x.created_at)
     limit 5000
  ), ev as (
    select e.load_id,
      min(e.at) filter (where e.type = 'arrived_pickup') ap,
      min(e.at) filter (where e.type = 'departed_pickup') dp,
      min(e.at) filter (where e.type = 'arrived_drop') ad,
      min(e.at) filter (where e.type = 'delivered') dl
      from load_events e where e.load_id in (select id from l) group by e.load_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'ref', l.ref, 'status', l.status, 'day', l.on_day, 'pickup_at', l.pickup_at,
      'pickup', l.pickup_name, 'drop', l.drop_name, 'po_number', l.po_number,
      'client', coalesce(cl.name, cu.name, 'No client'),
      'client_key', coalesce(l.client_id::text, 'c-' || l.customer_id::text, 'none'),
      'truck_id', l.truck_id, 'truck', t.reg,
      'driver_id', l.driver_id, 'driver', d.full_name,
      'km', (tc->>'km')::numeric, 'revenue', (tc->>'revenue')::numeric,
      'fuel', (tc->>'fuel')::numeric, 'maintenance', (tc->>'maintenance')::numeric, 'driver_cost', (tc->>'driver')::numeric,
      'tolls', (tc->>'tolls')::numeric, 'other', (tc->>'other')::numeric,
      'cost', (tc->>'total')::numeric, 'profit', (tc->>'margin')::numeric, 'margin_pct', (tc->>'margin_pct')::numeric,
      'estimated', jsonb_array_length(coalesce(tc->'guesses', '[]')) > 0,
      'on_time', case when l.pickup_at is null or ev.ap is null then null else ev.ap <= l.pickup_at + interval '30 minutes' end,
      'late_min', case when l.pickup_at is null or ev.ap is null then null else greatest(0, round(extract(epoch from ev.ap - l.pickup_at) / 60)) end,
      'detention_h', case when ev.ap is null and ev.ad is null then null else round((
          greatest(0, coalesce(extract(epoch from ev.dp - ev.ap) / 60, 0) - l.free_wait_min)
        + greatest(0, coalesce(extract(epoch from ev.dl - ev.ad) / 60, 0) - l.free_wait_min)) / 60.0, 1) end,
      'delivered_at', ev.dl, 'signed_off_at', p.decided_at, 'pod_decision', p.client_decision,
      'pod_turnaround_h', case when ev.dl is null or p.decided_at is null then null else round(extract(epoch from p.decided_at - ev.dl) / 3600.0, 1) end
    ) order by l.on_day), '[]')
    into v_rows
    from l
    left join ev on ev.load_id = l.id
    left join companies cl on cl.id = l.client_id
    left join customers cu on cu.id = l.customer_id
    left join trucks t on t.id = l.truck_id
    left join profiles d on d.id = l.driver_id
    left join pods p on p.load_id = l.id
    cross join lateral (select public.trip_cost(l.id) as tc) c;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'reg', reg) order by reg), '[]') into v_trucks
    from trucks where company_id = p_company;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name) order by full_name), '[]') into v_drivers
    from profiles where company_id = p_company and role = 'driver';

  return jsonb_build_object('loads', v_rows, 'trucks', v_trucks, 'drivers', v_drivers,
    'analytics_module', public.has_module(p_company, 'analytics'),
    'company', (select name from companies where id = p_company));
end $$;
revoke all on function public.company_report(uuid, date, date) from public, anon;
grant execute on function public.company_report(uuid, date, date) to authenticated;
