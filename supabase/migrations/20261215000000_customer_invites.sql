-- Customer onboarding by invite.
-- A control room adds one of its own customers and can send them a digital onboarding form.
-- The email (Supabase "Invite user" template) signs the customer in; they fill in their company
-- details and a password, and get a client login linked to that transporter. Their earlier loads
-- with that transporter move onto their client account so they can track them and approve PODs.
-- The transporter vouches for the customer, so the new client company is active straight away.

alter table public.customers add column if not exists client_company_id uuid references public.companies on delete set null;
alter table public.customers add column if not exists invite_email text;
alter table public.customers add column if not exists invited_at timestamptz;
alter table public.customers add column if not exists invite_count int not null default 0;
alter table public.customers add column if not exists onboarded_at timestamptz;
alter table public.customers add column if not exists onboarded_seen boolean not null default true;
alter table public.customers add column if not exists reg_no text;
create index if not exists customers_client on public.customers (client_company_id);
create unique index if not exists customers_one_link on public.customers (transporter_id, client_company_id) where client_company_id is not null;

-- Plain uuid on purpose: a second companies link would make PostgREST embeds ambiguous (see 20261214010000).
alter table public.companies add column if not exists invited_by uuid;

-- Only the server sets the invite and link columns. A control room edits the rest.
create or replace function public.guard_customer_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() = 'admin' then return new; end if;
  if tg_op = 'INSERT' then
    new.client_company_id := null; new.invite_email := null; new.invited_at := null; new.invite_count := 0;
    new.onboarded_at := null; new.onboarded_seen := true;
    return new;
  end if;
  if new.client_company_id is distinct from old.client_company_id or new.invite_email is distinct from old.invite_email
     or new.invited_at is distinct from old.invited_at or new.invite_count is distinct from old.invite_count
     or new.onboarded_at is distinct from old.onboarded_at or new.transporter_id is distinct from old.transporter_id then
    raise exception 'Only the onboarding form can change how a customer is linked';
  end if;
  return new;
end $$;
drop trigger if exists customers_guard on public.customers;
create trigger customers_guard before insert or update on public.customers for each row execute function public.guard_customer_update();

-- A transporter also sees the client companies of its own onboarded customers.
create or replace function public.can_see_company(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() = 'admin'
    or c = public.my_company()
    or (public.my_role() = 'client' and public.company_active(public.my_company())
        and exists (select 1 from companies x where x.id = c and x.kind = 'transporter' and x.status = 'active'))
    or exists (select 1 from loads l
               where (l.transporter_id = c or l.client_id = c)
                 and (l.transporter_id = public.my_company() or l.client_id = public.my_company() or l.driver_id = auth.uid()))
    or (public.my_role() = 'dispatcher' and exists (select 1 from customers cu where cu.client_company_id = c and cu.transporter_id = public.my_company()))
$$;

-- New loads: a load for an onboarded customer goes to their client account too.
create or replace function public.guard_load_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if new.customer_id is not null and new.client_id is null then
    select cu.client_company_id into new.client_id from customers cu
    where cu.id = new.customer_id and cu.transporter_id = new.transporter_id;
  end if;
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
    if new.client_id is not null
       and not exists (select 1 from loads x where x.transporter_id = new.transporter_id and x.client_id = new.client_id)
       and not exists (select 1 from customers cu where cu.transporter_id = new.transporter_id and cu.client_company_id = new.client_id) then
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

-- ---------- Server-only helpers (called by the customer-invite edge function with the service key) ----------

-- Who already has a login with this email.
create or replace function public.invite_target(p_email text)
returns table (user_id uuid, role text, company_id uuid, company_kind text, company_status text, confirmed boolean, invite jsonb)
language sql stable security definer set search_path = public as $$
  select u.id, p.role, p.company_id, c.kind, c.status, u.email_confirmed_at is not null, u.raw_user_meta_data->'invite'
  from auth.users u left join profiles p on p.id = u.id left join companies c on c.id = p.company_id
  where lower(u.email) = lower(btrim(p_email)) limit 1
$$;

-- Records that the form was sent. Max 20 invites a day per transporter, 5 per customer.
create or replace function public.invite_mark_sent(p_customer uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare cu customers; n int;
begin
  select * into cu from customers where id = p_customer for update;
  if cu.id is null then raise exception 'Customer not found'; end if;
  if cu.client_company_id is not null then raise exception 'This customer is already on the app'; end if;
  select count(*) into n from customers where transporter_id = cu.transporter_id and invited_at > now() - interval '24 hours' and id <> cu.id;
  if n >= 20 then raise exception 'You have sent 20 onboarding forms today. Try again tomorrow.'; end if;
  if cu.invite_count >= 5 then raise exception 'This form has been sent 5 times. Check the email address, or contact TSN Kunye.'; end if;
  update customers set invite_email = lower(btrim(p_email)), invited_at = now(), invite_count = invite_count + 1,
    email = coalesce(email, lower(btrim(p_email)))
  where id = p_customer;
end $$;

-- Links a customer to a client company and moves their open and past loads onto it.
create or replace function public.invite_link(p_customer uuid, p_company uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cu customers;
begin
  select * into cu from customers where id = p_customer for update;
  if exists (select 1 from customers where transporter_id = cu.transporter_id and client_company_id = p_company and id <> p_customer) then
    raise exception 'This client is already linked to another of your customers';
  end if;
  update customers set client_company_id = p_company, onboarded_at = now(), onboarded_seen = false where id = p_customer;
  update loads set client_id = p_company where customer_id = p_customer and client_id is null and transporter_id = cu.transporter_id;
end $$;

-- The customer filled in the form: create their client company and login, then link them.
create or replace function public.invite_accept(
  p_user uuid, p_customer uuid, p_company text, p_full_name text, p_phone text, p_terms_version text,
  p_reg_no text default null, p_vat_no text default null, p_address text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare cu customers; p profiles; u auth.users; cfg platform_settings; c uuid;
begin
  select * into cfg from platform_settings where id = 1;
  select * into u from auth.users where id = p_user;
  select * into p from profiles where id = p_user for update;
  select * into cu from customers where id = p_customer for update;
  if u.id is null or p.id is null then raise exception 'Login not found'; end if;
  if cu.id is null or cu.invite_email is null or lower(cu.invite_email) <> lower(u.email) then raise exception 'This onboarding form is not for this email address'; end if;
  if cu.client_company_id is not null then raise exception 'This form has already been completed'; end if;
  if p.role <> 'pending' or p.company_id is not null then raise exception 'This login is already linked to a company'; end if;
  p_company := btrim(regexp_replace(coalesce(p_company, ''), '\s+', ' ', 'g'));
  p_full_name := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  p_phone := btrim(coalesce(p_phone, ''));
  if length(p_company) < 2 or length(p_company) > 120 then raise exception 'Enter your company name'; end if;
  if length(p_full_name) < 2 or length(p_full_name) > 120 then raise exception 'Enter your full name'; end if;
  if p_phone !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'Enter a valid cell number'; end if;
  if p_terms_version is distinct from cfg.terms_version then raise exception 'Please accept the latest terms and privacy policy'; end if;

  insert into companies (name, kind, status, reg_no, contact_phone, contact_email, self_registered, registered_by, invited_by, reviewed_at, review_note)
  values (p_company, 'client', 'active', nullif(btrim(coalesce(p_reg_no, '')), ''), p_phone, u.email, false, p_user, cu.transporter_id, now(),
          'Invited by transporter ' || (select name from companies where id = cu.transporter_id))
  returning id into c;
  update profiles set role = 'client', company_id = c, full_name = p_full_name, phone = p_phone,
    popia_consent_at = now(), terms_version = p_terms_version, terms_accepted_at = now()
  where id = p_user;
  update customers set name = p_company, contact_name = p_full_name, phone = p_phone,
    reg_no = nullif(btrim(coalesce(p_reg_no, '')), ''), vat_no = coalesce(nullif(btrim(coalesce(p_vat_no, '')), ''), vat_no),
    address = coalesce(nullif(btrim(coalesce(p_address, '')), ''), address), email = coalesce(email, u.email)
  where id = p_customer;
  perform public.invite_link(p_customer, c);
  return c;
end $$;

revoke all on function public.invite_target(text) from public, anon, authenticated;
revoke all on function public.invite_mark_sent(uuid, text) from public, anon, authenticated;
revoke all on function public.invite_link(uuid, uuid) from public, anon, authenticated;
revoke all on function public.invite_accept(uuid, uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.invite_target(text) to service_role;
grant execute on function public.invite_mark_sent(uuid, text) to service_role;
grant execute on function public.invite_link(uuid, uuid) to service_role;
grant execute on function public.invite_accept(uuid, uuid, text, text, text, text, text, text, text) to service_role;

-- Control room marks the "customer onboarded" alert as seen.
create or replace function public.customer_onboarded_seen(p_customer uuid) returns void
language sql security definer set search_path = public as $$
  update customers set onboarded_seen = true
  where id = p_customer and transporter_id = public.my_company() and public.my_role() = 'dispatcher'
$$;
revoke all on function public.customer_onboarded_seen(uuid) from public, anon;
grant execute on function public.customer_onboarded_seen(uuid) to authenticated;

-- Live updates so the control room hears when a customer finishes the form.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'customers') then
    alter publication supabase_realtime add table public.customers;
  end if;
end $$;

notify pgrst, 'reload schema';
