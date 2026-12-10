-- Subscriber billing and account blocking (TSN Kunye's own billing for transporters on the platform).
--
-- How it works:
--  * Every transporter gets a fixed EFT reference (TSNF-0001) and a 90 day free trial with everything on.
--  * After the trial they are on Paid (if they chose it) or drop to the Free version automatically.
--  * Paid accounts are invoiced monthly in advance: the tier their truck count puts them in (highest count
--    last month or now), plus add-ons. Free tier (up to 5 trucks, no add-ons) costs nothing, so no invoice.
--  * Invoices are pushed to TSN's Xero by the 'billing' edge function, which also reads back what is paid.
--  * An unpaid invoice moves the account through warning, restricted and suspended. Paying (seen in Xero,
--    or recorded by a TSN admin) lifts it straight away, because the status is worked out live.
-- Shippers (client companies) are free and never billed or blocked.

-- ---------- Settings (one row, editable by TSN admins) ----------
create table public.billing_settings (
  id int primary key default 1 check (id = 1),
  trial_days int not null default 90,
  trial_notice_days int[] not null default '{60,76,87}',  -- trial day numbers on which the app nudges them
  first_invoice_lead_days int not null default 7,         -- first invoice goes out this many days before the trial ends
  due_days int not null default 6,                         -- monthly invoice on the 1st, due on the 7th
  warn_after int not null default 1,                       -- days past due date
  restrict_after int not null default 8,
  suspend_after int not null default 15,
  promise_days int not null default 3,
  free_max_trucks int not null default 5,
  free_max_office_users int not null default 2,
  monthly_minimum numeric(12,2) not null default 0,
  vat_rate numeric(5,2) not null default 15,
  ref_prefix text not null default 'TSNF-',
  bank_details text not null default 'Bank details to be added by TSN Kunye',
  xero_account_code text not null default '200',
  xero_tax_type text not null default 'OUTPUT',
  updated_at timestamptz not null default now()
);
insert into public.billing_settings default values;

-- Tiers by truck count. An account sits in the smallest tier that fits its trucks, so adding trucks moves it
-- up a tier automatically. Every tier includes the standard modules; add-ons are paid on top.
-- Prices excl. VAT per month, from the pricing plan (11 Dec 2026). TSN admins can edit them.
create table public.billing_tiers (
  code text primary key,
  name text not null,
  max_trucks int,                                  -- null = no upper limit
  base_price numeric(12,2) not null,               -- per month
  included_trucks int,                             -- trucks covered by the base price (null = all up to max_trucks)
  extra_truck_price numeric(12,2) not null default 0,
  sort int not null default 0
);
insert into public.billing_tiers (code, name, max_trucks, base_price, included_trucks, extra_truck_price, sort) values
  ('free', 'Free', 5, 0, null, 0, 1),
  ('starter', 'Starter', 10, 990, null, 0, 2),
  ('growth', 'Growth', 25, 1990, null, 0, 3),
  ('pro', 'Pro', 50, 3990, null, 0, 4),
  ('fleet', 'Fleet', 100, 6990, null, 0, 5),
  ('enterprise', 'Enterprise', null, 0, 0, 65, 6);   -- normally a quoted price: set custom_monthly on the account

-- Add-on modules (the standard modules come with every tier and are not listed here).
-- Flat add-ons have a price per tier in tier_prices (the Free tier pays Starter prices; a missing tier means
-- not available there). Per truck add-ons use truck_price on every tier.
create table public.billing_modules (
  code text primary key,
  name text not null,
  tier_prices jsonb not null default '{}',
  truck_price numeric(12,2),
  active boolean not null default true,
  sort int not null default 0
);
insert into public.billing_modules (code, name, tier_prices, truck_price, sort) values
  ('ai_pod', 'AI POD Check', '{"starter":290,"growth":490,"pro":890,"fleet":1490,"enterprise":1490}', null, 1),
  ('detention', 'Detention and waiting time', '{"starter":290,"growth":490,"pro":890,"fleet":1490,"enterprise":1490}', null, 2),
  ('billing_xero', 'Billing and Rates with Xero', '{"starter":490,"growth":790,"pro":1290,"fleet":1990,"enterprise":1990}', null, 3),
  ('white_label', 'White label', '{"starter":490,"growth":490,"pro":790,"fleet":990,"enterprise":990}', null, 4),
  ('analytics', 'Analytics', '{"starter":390,"growth":590,"pro":990,"fleet":1490,"enterprise":1490}', null, 5),
  ('api', 'API access', '{"growth":990,"pro":990,"fleet":1490,"enterprise":1490}', null, 6),
  ('compliance', 'Compliance', '{}', 29, 7),
  ('telematics', 'Telematics', '{}', 29, 8),
  ('fuel_tolls', 'Fuel and tolls', '{}', 39, 9),
  ('maintenance', 'Maintenance', '{}', 29, 10);

-- Highest number of trucks each company had in each month: the invoice uses the highest count.
create table public.billing_truck_peaks (
  company_id uuid not null references public.companies on delete cascade,
  month date not null,
  peak int not null,
  primary key (company_id, month)
);

create sequence public.account_ref_seq;

create table public.company_subscriptions (
  company_id uuid primary key references public.companies on delete cascade,
  account_ref text not null unique,
  plan text not null default 'trial' check (plan in ('trial', 'paid', 'free', 'cancelled')),
  trial_ends date not null,
  wants_paid boolean not null default false,   -- chose to carry on with Paid when the trial ends
  paid_from date,                              -- set when an account moves to Paid outside a trial
  billing_contact text,
  billing_email text,
  vat_number text,
  billing_address text,
  xero_contact_id text,
  custom_monthly numeric(12,2),                -- agreed price replacing the tier price (Enterprise)
  promise_until timestamptz,                   -- 'promise to pay': restrictions lifted until then
  blocking_paused_until timestamptz,           -- admin pause
  manual_suspended boolean not null default false,
  last_status text not null default 'active',
  next_follow_up date,
  created_at timestamptz not null default now()
);

create table public.company_modules (
  company_id uuid not null references public.companies on delete cascade,
  module_code text not null references public.billing_modules,
  enabled_at timestamptz not null default now(),
  primary key (company_id, module_code)
);

create table public.billing_invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  number text,
  xero_invoice_id text unique,
  period_start date not null,
  period_end date not null,
  issue_date date not null,
  due_date date not null,
  truck_count int not null default 0,
  lines jsonb not null default '[]',
  subtotal numeric(12,2) not null,
  vat numeric(12,2) not null,
  total numeric(12,2) not null,
  amount_due numeric(12,2) not null,
  status text not null default 'open' check (status in ('open', 'paid', 'voided')),
  online_url text,
  paid_at timestamptz,
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, period_start)
);
create index on public.billing_invoices (company_id, status, due_date);

-- CRM log: status changes, notes, promises, payments. Admin only.
create table public.billing_events (
  id bigserial primary key,
  company_id uuid not null references public.companies on delete cascade,
  at timestamptz not null default now(),
  actor uuid default auth.uid(),
  kind text not null,
  detail text not null default ''
);
create index on public.billing_events (company_id, at desc);

-- Xero connection for TSN Kunye's own organisation. Server only: RLS on, no policies.
create table public.xero_connection (
  id int primary key default 1 check (id = 1),
  tenant_id text,
  tenant_name text,
  access_token text,
  refresh_token text,
  expires_at timestamptz,
  oauth_state text,
  connected_at timestamptz,
  last_sync_at timestamptz,
  last_error text
);
insert into public.xero_connection default values;

-- ---------- Every transporter gets a reference and a trial ----------
create or replace function public.new_subscription(c uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cfg billing_settings;
begin
  select * into cfg from billing_settings where id = 1;
  insert into company_subscriptions (company_id, account_ref, trial_ends)
  values (c, cfg.ref_prefix || lpad(nextval('account_ref_seq')::text, 4, '0'), current_date + cfg.trial_days)
  on conflict (company_id) do nothing;
  insert into billing_events (company_id, kind, detail) values (c, 'trial', 'Free trial started, ends ' || (current_date + cfg.trial_days));
end $$;

create or replace function public.on_company_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'transporter' then perform public.new_subscription(new.id); end if;
  return new;
end $$;
create trigger company_subscription after insert on public.companies
  for each row execute function public.on_company_created();

-- Existing transporters (pilot and test companies) start their trial today, oldest first.
do $$ declare r record; begin
  for r in select id from public.companies where kind = 'transporter' order by created_at loop
    perform public.new_subscription(r.id);
  end loop;
end $$;

-- ---------- Plan and status, worked out live ----------
create or replace function public.effective_plan(c uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when s.plan = 'trial' and current_date >= s.trial_ends
              then case when s.wants_paid then 'paid' else 'free' end
              else s.plan end
  from company_subscriptions s where s.company_id = c
$$;

-- active | warning | restricted | suspended | cancelled. Companies without a subscription (shippers) are always active.
create or replace function public.billing_status(c uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  s company_subscriptions;
  cfg billing_settings;
  oldest date;
  days int;
begin
  select * into s from company_subscriptions where company_id = c;
  if not found then return 'active'; end if;
  if s.plan = 'cancelled' then return 'cancelled'; end if;
  if s.manual_suspended then return 'suspended'; end if;
  select min(due_date) into oldest from billing_invoices where company_id = c and status = 'open' and amount_due > 0;
  if oldest is null then return 'active'; end if;
  days := current_date - oldest;
  select * into cfg from billing_settings where id = 1;
  if days < cfg.warn_after then return 'active'; end if;
  if coalesce(s.promise_until, '-infinity') > now() or coalesce(s.blocking_paused_until, '-infinity') > now() then return 'warning'; end if;
  if days >= cfg.suspend_after then return 'suspended'; end if;
  if days >= cfg.restrict_after then return 'restricted'; end if;
  return 'warning';
end $$;

create or replace function public.account_can_create(c uuid) returns boolean
language sql stable as $$ select public.billing_status(c) in ('active', 'warning') $$;

create or replace function public.account_is_suspended(c uuid) returns boolean
language sql stable as $$ select public.billing_status(c) in ('suspended', 'cancelled') $$;

-- Add-on check for features and RLS: trial has everything, Paid has what is switched on, Free has none.
-- (Standard modules need no check: every account has them.)
create or replace function public.has_module(c uuid, code text) returns boolean
language sql stable security definer set search_path = public as $$
  select case public.effective_plan(c)
    when 'trial' then true
    when 'paid' then exists (select 1 from company_modules m where m.company_id = c and m.module_code = code)
    else false end
  and not public.account_is_suspended(c)
$$;

-- ---------- Pricing ----------
-- Trucks to bill: the most the company has now or had at any point last month.
create or replace function public.billable_trucks(c uuid, d date default current_date) returns int
language sql stable security definer set search_path = public as $$
  select greatest(
    (select count(*)::int from public.trucks where company_id = c),
    coalesce((select peak from billing_truck_peaks where company_id = c and month = (date_trunc('month', d) - interval '1 month')::date), 0),
    coalesce((select peak from billing_truck_peaks where company_id = c and month = date_trunc('month', d)::date), 0))
$$;

create or replace function public.record_truck_peak() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  select count(*) into n from trucks where company_id = new.company_id;
  insert into billing_truck_peaks (company_id, month, peak) values (new.company_id, date_trunc('month', now())::date, n)
  on conflict (company_id, month) do update set peak = greatest(billing_truck_peaks.peak, excluded.peak);
  return new;
end $$;
create trigger trucks_peak after insert on public.trucks for each row execute function public.record_truck_peak();

-- The tier a truck count puts a company in.
create or replace function public.tier_for(trucks int) returns public.billing_tiers
language sql stable security definer set search_path = public as $$
  select t.* from billing_tiers t where t.max_trucks is null or t.max_trucks >= trucks order by t.sort limit 1
$$;

-- Monthly charge for a company: its tier (or agreed price), extra trucks, and add-ons. Excl. VAT.
create or replace function public.billing_quote(c uuid, d date default current_date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  cfg billing_settings;
  s company_subscriptions;
  t billing_tiers;
  trucks int;
  extra int;
  lines jsonb := '[]';
  subtotal numeric := 0;
  m record;
  price numeric;
  q int;
begin
  if auth.uid() is not null and public.my_role() <> 'admin' and c is distinct from public.my_company() then
    raise exception 'Not your company';
  end if;
  select * into cfg from billing_settings where id = 1;
  select * into s from company_subscriptions where company_id = c;
  trucks := public.billable_trucks(c, d);
  t := public.tier_for(trucks);
  if t.code is null then raise exception 'No pricing tier set up'; end if;
  if s.custom_monthly is not null then
    lines := lines || jsonb_build_object('description', t.name || ' plan, agreed price, ' || trucks || ' trucks, per month',
      'quantity', 1, 'unit_amount', s.custom_monthly, 'amount', s.custom_monthly);
    subtotal := s.custom_monthly;
  else
    if t.base_price > 0 then
      lines := lines || jsonb_build_object('description', t.name || ' plan, up to ' || t.max_trucks || ' trucks, per month',
        'quantity', 1, 'unit_amount', t.base_price, 'amount', t.base_price);
      subtotal := t.base_price;
    end if;
    extra := greatest(trucks - coalesce(t.included_trucks, trucks), 0);
    if extra > 0 and t.extra_truck_price > 0 then
      lines := lines || jsonb_build_object('description', t.name || ' plan, per truck per month',
        'quantity', extra, 'unit_amount', t.extra_truck_price, 'amount', extra * t.extra_truck_price);
      subtotal := subtotal + extra * t.extra_truck_price;
    end if;
  end if;
  for m in select b.* from company_modules cm join billing_modules b on b.code = cm.module_code
           where cm.company_id = c and b.active order by b.sort loop
    if m.truck_price is not null then
      q := trucks; price := m.truck_price;
    else
      q := 1; price := (m.tier_prices ->> case when t.code = 'free' then 'starter' else t.code end)::numeric;
    end if;
    if q > 0 and price > 0 then
      lines := lines || jsonb_build_object('description', m.name || ' add-on' || case when m.truck_price is not null then ', per truck per month' else ', per month' end,
        'quantity', q, 'unit_amount', price, 'amount', q * price);
      subtotal := subtotal + q * price;
    end if;
  end loop;
  if subtotal > 0 and subtotal < cfg.monthly_minimum then
    lines := lines || jsonb_build_object('description', 'Monthly minimum', 'quantity', 1,
      'unit_amount', cfg.monthly_minimum - subtotal, 'amount', cfg.monthly_minimum - subtotal);
    subtotal := cfg.monthly_minimum;
  end if;
  return jsonb_build_object('trucks', trucks, 'tier', t.code, 'tier_name', t.name, 'tier_max_trucks', t.max_trucks,
    'lines', lines, 'subtotal', subtotal,
    'vat', round(subtotal * cfg.vat_rate / 100, 2), 'total', subtotal + round(subtotal * cfg.vat_rate / 100, 2));
end $$;

-- ---------- Daily run: trial endings, new invoices, status changes ----------
-- Creates any invoice that is due on day d (normally today) for companies on Paid.
create or replace function public.billing_create_due_invoices(d date default current_date) returns int
language plpgsql security definer set search_path = public as $$
declare
  cfg billing_settings;
  s company_subscriptions;
  covered date;
  start_d date;
  lead int;
  end_d date;
  due date;
  factor numeric;
  quote jsonb;
  ln jsonb;
  lines jsonb;
  sub numeric;
  unit numeric;
  made int := 0;
  guard int;
begin
  if auth.uid() is not null and public.my_role() <> 'admin' then raise exception 'Admins only'; end if;
  select * into cfg from billing_settings where id = 1;
  for s in select * from company_subscriptions where plan in ('trial', 'paid') loop
    guard := 0;
    loop
      guard := guard + 1;
      exit when guard > 3;
      -- Paid now, or chose Paid and the trial ends within the lead time.
      exit when not (s.plan = 'paid' or (s.plan = 'trial' and s.wants_paid and d >= s.trial_ends - cfg.first_invoice_lead_days));
      select max(period_end) into covered from billing_invoices where company_id = s.company_id and status <> 'voided';
      if covered is null then
        start_d := case when s.plan = 'trial' or s.paid_from is null then s.trial_ends else s.paid_from end;
        lead := case when s.plan = 'trial' or s.paid_from is null then cfg.first_invoice_lead_days else 0 end;
      else
        start_d := covered + 1;
        lead := 0;
      end if;
      -- Never bill back past the current month (months with nothing to bill leave no invoice behind).
      if lead = 0 then start_d := greatest(start_d, date_trunc('month', d)::date); end if;
      exit when d < start_d - lead;
      end_d := (date_trunc('month', start_d) + interval '1 month - 1 day')::date;
      due := case when covered is null and lead > 0 then start_d
                  else greatest(start_d + cfg.due_days, d + cfg.due_days) end;
      factor := (end_d - start_d + 1)::numeric / extract(day from end_d)::numeric;
      quote := public.billing_quote(s.company_id, start_d);
      lines := '[]'; sub := 0;
      for ln in select * from jsonb_array_elements(quote->'lines') loop
        unit := round((ln->>'unit_amount')::numeric * factor, 2);
        lines := lines || jsonb_build_object(
          'description', (ln->>'description') || ' (' || to_char(start_d, 'DD Mon') || ' to ' || to_char(end_d, 'DD Mon YYYY')
            || case when factor < 1 then ', pro rata ' || (end_d - start_d + 1) || ' days' else '' end || ')',
          'quantity', (ln->>'quantity')::numeric, 'unit_amount', unit, 'amount', round((ln->>'quantity')::numeric * unit, 2));
        sub := sub + round((ln->>'quantity')::numeric * unit, 2);
      end loop;
      exit when sub <= 0;   -- nothing to bill (no trucks): try again on the next run
      insert into billing_invoices (company_id, period_start, period_end, issue_date, due_date, truck_count, lines, subtotal, vat, total, amount_due)
      values (s.company_id, start_d, end_d, d, due, (quote->>'trucks')::int, lines, sub,
              round(sub * cfg.vat_rate / 100, 2), sub + round(sub * cfg.vat_rate / 100, 2), sub + round(sub * cfg.vat_rate / 100, 2));
      insert into billing_events (company_id, kind, detail)
      values (s.company_id, 'invoice', 'Invoice raised for ' || to_char(start_d, 'DD Mon') || ' to ' || to_char(end_d, 'DD Mon YYYY')
              || ', R' || to_char(sub + round(sub * cfg.vat_rate / 100, 2), 'FM999G999G990D00') || ' incl. VAT, due ' || due);
      made := made + 1;
    end loop;
  end loop;
  return made;
end $$;

-- Writes trial endings and status changes to the account and the CRM log.
create or replace function public.billing_refresh_statuses() returns int
language plpgsql security definer set search_path = public as $$
declare s company_subscriptions; st text; ep text; changed int := 0;
begin
  if auth.uid() is not null and public.my_role() <> 'admin' then raise exception 'Admins only'; end if;
  for s in select * from company_subscriptions loop
    ep := public.effective_plan(s.company_id);
    if s.plan = 'trial' and ep <> 'trial' then
      update company_subscriptions set plan = ep, paid_from = case when ep = 'paid' then s.trial_ends else paid_from end where company_id = s.company_id;
      insert into billing_events (company_id, kind, detail) values (s.company_id, 'plan',
        case when ep = 'paid' then 'Trial ended, now on Paid' else 'Trial ended without choosing Paid, now on the Free version' end);
    end if;
    st := public.billing_status(s.company_id);
    if st <> s.last_status then
      update company_subscriptions set last_status = st where company_id = s.company_id;
      insert into billing_events (company_id, kind, detail) values (s.company_id, 'status', 'Status ' || s.last_status || ' to ' || st);
      changed := changed + 1;
    end if;
  end loop;
  return changed;
end $$;

create or replace function public.billing_daily(d date default current_date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int; c int;
begin
  a := public.billing_refresh_statuses();     -- trial endings first, so new Paid accounts get invoiced
  b := public.billing_create_due_invoices(d);
  c := public.billing_refresh_statuses();
  return jsonb_build_object('status_changes', a + c, 'invoices_created', b);
end $$;

-- ---------- What a transporter (or an admin looking at one) sees ----------
create or replace function public.my_billing(c uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  cid uuid := coalesce(c, public.my_company());
  s company_subscriptions;
  cfg billing_settings;
  ep text;
  overdue numeric;
  oldest date;
begin
  if auth.uid() is not null and public.my_role() <> 'admin' and cid is distinct from public.my_company() then
    raise exception 'Not your company';
  end if;
  select * into s from company_subscriptions where company_id = cid;
  if not found then return null; end if;
  select * into cfg from billing_settings where id = 1;
  ep := public.effective_plan(cid);
  select coalesce(sum(amount_due), 0), min(due_date) into overdue, oldest
    from billing_invoices where company_id = cid and status = 'open' and amount_due > 0 and due_date < current_date;
  return jsonb_build_object(
    'company_id', cid,
    'account_ref', s.account_ref,
    'plan', ep,
    'wants_paid', s.wants_paid,
    'trial_ends', s.trial_ends,
    'trial_days_left', case when ep = 'trial' then s.trial_ends - current_date end,
    'trial_day', case when ep = 'trial' then cfg.trial_days - (s.trial_ends - current_date) end,
    'trial_notice_days', cfg.trial_notice_days,
    'status', public.billing_status(cid),
    'promise_until', s.promise_until,
    'blocking_paused_until', s.blocking_paused_until,
    'amount_due', (select coalesce(sum(amount_due), 0) from billing_invoices where company_id = cid and status = 'open'),
    'amount_overdue', overdue,
    'oldest_overdue', oldest,
    'days_overdue', case when oldest is not null then current_date - oldest end,
    'restrict_on', case when oldest is not null then oldest + cfg.restrict_after end,
    'suspend_on', case when oldest is not null then oldest + cfg.suspend_after end,
    'billing_contact', s.billing_contact,
    'billing_email', s.billing_email,
    'vat_number', s.vat_number,
    'bank_details', cfg.bank_details,
    'free_max_trucks', cfg.free_max_trucks,
    'free_max_office_users', cfg.free_max_office_users,
    'quote', public.billing_quote(cid));
end $$;

-- Transporter's control room chooses Paid (after the trial, or now from Free) or drops to Free.
create or replace function public.choose_plan(choice text, contact text default null, email text default null, vat text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cid uuid := public.my_company(); s company_subscriptions; ep text;
begin
  if public.my_role() <> 'dispatcher' then raise exception 'Only the control room can change the plan'; end if;
  select * into s from company_subscriptions where company_id = cid for update;
  if not found then raise exception 'No subscription for this company'; end if;
  ep := public.effective_plan(cid);
  if choice = 'paid' then
    if coalesce(trim(email), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter the email address for invoices'; end if;
    update company_subscriptions set billing_contact = nullif(trim(contact), ''), billing_email = trim(email), vat_number = nullif(trim(vat), '')
      where company_id = cid;
    if ep = 'trial' then
      update company_subscriptions set wants_paid = true where company_id = cid;
      insert into billing_events (company_id, kind, detail) values (cid, 'plan', 'Chose Paid from the end of the trial (' || s.trial_ends || ')');
    elsif ep = 'free' then
      update company_subscriptions set plan = 'paid', paid_from = current_date, wants_paid = true where company_id = cid;
      insert into billing_events (company_id, kind, detail) values (cid, 'plan', 'Upgraded from Free to Paid');
    end if;
  elsif choice = 'free' then
    if ep = 'trial' then
      update company_subscriptions set wants_paid = false where company_id = cid;
      insert into billing_events (company_id, kind, detail) values (cid, 'plan', 'Will move to the Free version when the trial ends');
    elsif ep = 'paid' then
      update company_subscriptions set plan = 'free', wants_paid = false where company_id = cid;
      delete from company_modules where company_id = cid;
      insert into billing_events (company_id, kind, detail) values (cid, 'plan', 'Moved from Paid to the Free version');
    end if;
  else
    raise exception 'Unknown choice';
  end if;
  return public.my_billing(cid);
end $$;

-- ---------- TSN admin actions (all logged) ----------
create or replace function public.admin_account(c uuid, action text, val text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cfg billing_settings; s company_subscriptions; inv billing_invoices; amt numeric;
begin
  if public.my_role() is distinct from 'admin' then raise exception 'Admins only'; end if;
  select * into cfg from billing_settings where id = 1;
  select * into s from company_subscriptions where company_id = c for update;
  if not found then raise exception 'No subscription for this company'; end if;
  case action
    when 'promise' then
      update company_subscriptions set promise_until = now() + make_interval(days => cfg.promise_days) where company_id = c;
      insert into billing_events (company_id, kind, detail) values (c, 'promise', 'Promise to pay, restrictions lifted for ' || cfg.promise_days || ' days' || coalesce(': ' || nullif(val, ''), ''));
    when 'pause' then
      update company_subscriptions set blocking_paused_until = ((val::date + 1)::timestamp at time zone 'Africa/Johannesburg') where company_id = c;
      insert into billing_events (company_id, kind, detail) values (c, 'pause', 'Blocking paused until ' || val);
    when 'resume' then
      update company_subscriptions set blocking_paused_until = null, promise_until = null where company_id = c;
      insert into billing_events (company_id, kind, detail) values (c, 'pause', 'Pause and promise cleared');
    when 'suspend' then
      update company_subscriptions set manual_suspended = true where company_id = c;
      insert into billing_events (company_id, kind, detail) values (c, 'suspend', 'Suspended by TSN' || coalesce(': ' || nullif(val, ''), ''));
    when 'unsuspend' then
      update company_subscriptions set manual_suspended = false where company_id = c;
      insert into billing_events (company_id, kind, detail) values (c, 'suspend', 'Manual suspension lifted');
    when 'plan' then
      if val not in ('trial', 'paid', 'free', 'cancelled') then raise exception 'Unknown plan'; end if;
      update company_subscriptions set plan = val,
        paid_from = case when val = 'paid' and plan <> 'paid' then current_date else paid_from end,
        wants_paid = (val = 'paid') or (val = 'trial' and wants_paid)
      where company_id = c;
      if val in ('free', 'cancelled') then delete from company_modules where company_id = c; end if;
      insert into billing_events (company_id, kind, detail) values (c, 'plan', 'Plan set to ' || val || ' by TSN');
    when 'trial_ends' then
      update company_subscriptions set trial_ends = val::date, plan = case when plan in ('free') then 'trial' else plan end where company_id = c;
      insert into billing_events (company_id, kind, detail) values (c, 'trial', 'Trial end date set to ' || val);
    when 'module_on' then
      insert into company_modules (company_id, module_code) values (c, val) on conflict do nothing;
      insert into billing_events (company_id, kind, detail) values (c, 'module', 'Module switched on: ' || val);
    when 'module_off' then
      delete from company_modules where company_id = c and module_code = val;
      insert into billing_events (company_id, kind, detail) values (c, 'module', 'Module switched off: ' || val);
    when 'follow_up' then
      update company_subscriptions set next_follow_up = nullif(val, '')::date where company_id = c;
      insert into billing_events (company_id, kind, detail) values (c, 'follow_up', coalesce('Follow up on ' || nullif(val, ''), 'Follow up cleared'));
    when 'note' then
      if coalesce(trim(val), '') = '' then raise exception 'Write a note first'; end if;
      insert into billing_events (company_id, kind, detail) values (c, 'note', trim(val));
    when 'void' then
      select * into inv from billing_invoices where id = val::uuid and company_id = c;
      if inv.xero_invoice_id is not null then raise exception 'This invoice is in Xero: void it in Xero and it will update here'; end if;
      update billing_invoices set status = 'voided', amount_due = 0 where id = inv.id;
      insert into billing_events (company_id, kind, detail) values (c, 'invoice', 'Invoice for ' || inv.period_start || ' voided');
    else raise exception 'Unknown action %', action;
  end case;
  perform public.billing_refresh_statuses();
  return public.my_billing(c);
end $$;

-- Records an EFT against an invoice that is not in Xero (before Xero is connected). Xero invoices are
-- reconciled in Xero and read back by the billing function, so they cannot be paid here.
create or replace function public.admin_record_payment(inv_id uuid, amount numeric, note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare inv billing_invoices; left_due numeric;
begin
  if public.my_role() is distinct from 'admin' then raise exception 'Admins only'; end if;
  select * into inv from billing_invoices where id = inv_id for update;
  if not found then raise exception 'Invoice not found'; end if;
  if inv.xero_invoice_id is not null then raise exception 'This invoice is in Xero: reconcile the payment in Xero and it will show here within the hour (or press Sync with Xero)'; end if;
  if amount is null or amount <= 0 then raise exception 'Enter the amount received'; end if;
  left_due := greatest(inv.amount_due - amount, 0);
  update billing_invoices set amount_due = left_due, status = case when left_due = 0 then 'paid' else 'open' end,
    paid_at = case when left_due = 0 then now() else paid_at end where id = inv_id;
  insert into billing_events (company_id, kind, detail) values (inv.company_id, 'payment',
    'Payment of R' || to_char(amount, 'FM999G999G990D00') || ' recorded' || coalesce(' (' || nullif(note, '') || ')', '')
    || case when left_due = 0 then ', invoice paid' else ', R' || to_char(left_due, 'FM999G999G990D00') || ' still due' end);
  perform public.billing_refresh_statuses();
  return public.my_billing(inv.company_id);
end $$;

-- Subscribers list for the TSN admin CRM.
create or replace function public.admin_subscribers() returns table (
  company_id uuid, name text, account_ref text, plan text, status text, trucks int, monthly numeric,
  amount_due numeric, amount_overdue numeric, days_overdue int, trial_ends date, next_follow_up date, billing_email text, in_xero boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'admin' then raise exception 'Admins only'; end if;
  return query
  select s.company_id, co.name, s.account_ref, public.effective_plan(s.company_id), public.billing_status(s.company_id),
    (q->>'trucks')::int, (q->>'subtotal')::numeric,
    coalesce((select sum(i.amount_due) from billing_invoices i where i.company_id = s.company_id and i.status = 'open'), 0),
    coalesce((select sum(i.amount_due) from billing_invoices i where i.company_id = s.company_id and i.status = 'open' and i.due_date < current_date), 0),
    (select current_date - min(i.due_date) from billing_invoices i where i.company_id = s.company_id and i.status = 'open' and i.amount_due > 0 and i.due_date < current_date),
    s.trial_ends, s.next_follow_up, s.billing_email, s.xero_contact_id is not null
  from company_subscriptions s
  join companies co on co.id = s.company_id
  cross join lateral (select public.billing_quote(s.company_id) as q) x
  order by co.name;
end $$;

-- ---------- Blocking, enforced in the database ----------
create or replace function public.guard_billing_loads() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.my_role(); st text;
begin
  if auth.uid() is null or r = 'admin' then return new; end if;   -- server functions and TSN admins
  st := public.billing_status(new.transporter_id);
  if tg_op = 'INSERT' then
    if st not in ('active', 'warning') then
      raise exception using message = case when r = 'client'
        then 'This transporter''s account is on hold, so it cannot take new loads right now. Please contact them.'
        else 'Your account is ' || st || ' for an unpaid invoice, so new loads are paused. Pay with your account reference (see Billing) and it lifts as soon as the payment shows.' end;
    end if;
    return new;
  end if;
  -- UPDATE: when suspended, the office is locked out. Drivers may finish a trip already under way,
  -- and clients may still approve or dispute deliveries.
  if st in ('suspended', 'cancelled') then
    if r = 'driver' and old.status in ('at_pickup', 'in_transit', 'at_drop') then return new; end if;
    if r = 'client' then return new; end if;
    raise exception using message = case when r = 'driver'
      then 'Your company''s account is on hold, so new trips cannot start. Please contact your control room.'
      else 'Your account is suspended for an unpaid invoice. Pay with your account reference (see Billing) and it opens again as soon as the payment shows.' end;
  end if;
  return new;
end $$;
create trigger loads_billing_guard before insert or update on public.loads
  for each row execute function public.guard_billing_loads();

create or replace function public.guard_billing_trucks() returns trigger
language plpgsql security definer set search_path = public as $$
declare cfg billing_settings; n int;
begin
  if auth.uid() is null or public.my_role() = 'admin' then return new; end if;
  if not public.account_can_create(new.company_id) then
    raise exception 'Your account is on hold for an unpaid invoice, so trucks cannot be added. See Billing.';
  end if;
  if public.effective_plan(new.company_id) = 'free' then
    select * into cfg from billing_settings where id = 1;
    select count(*) into n from trucks where company_id = new.company_id;
    if n >= cfg.free_max_trucks then
      raise exception 'The Free version allows % trucks. Move to Paid under Billing to add more.', cfg.free_max_trucks;
    end if;
  end if;
  return new;
end $$;
create trigger trucks_billing_guard before insert on public.trucks
  for each row execute function public.guard_billing_trucks();

-- ---------- Row level security ----------
alter table public.billing_settings enable row level security;
alter table public.billing_modules enable row level security;
alter table public.billing_tiers enable row level security;
alter table public.billing_truck_peaks enable row level security;
alter table public.company_subscriptions enable row level security;
alter table public.company_modules enable row level security;
alter table public.billing_invoices enable row level security;
alter table public.billing_events enable row level security;
alter table public.xero_connection enable row level security;

create policy settings_read on public.billing_settings for select to authenticated using (true);
create policy settings_admin on public.billing_settings for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

create policy tiers_read on public.billing_tiers for select to authenticated using (true);
create policy tiers_admin on public.billing_tiers for all to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy modules_read on public.billing_modules for select to authenticated using (true);
create policy modules_admin on public.billing_modules for all to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

create policy subs_read on public.company_subscriptions for select to authenticated
  using (company_id = public.my_company() and public.my_role() = 'dispatcher' or public.my_role() = 'admin');
create policy subs_admin on public.company_subscriptions for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

create policy cmods_read on public.company_modules for select to authenticated
  using (company_id = public.my_company() or public.my_role() = 'admin');

create policy invoices_read on public.billing_invoices for select to authenticated
  using (company_id = public.my_company() and public.my_role() = 'dispatcher' or public.my_role() = 'admin');

create policy events_admin on public.billing_events for select to authenticated using (public.my_role() = 'admin');

-- Functions the app calls directly.
revoke execute on function public.billing_create_due_invoices(date), public.billing_refresh_statuses(), public.billing_daily(date),
  public.new_subscription(uuid) from public, anon;

-- Start the truck history with today's counts.
insert into public.billing_truck_peaks (company_id, month, peak)
select company_id, date_trunc('month', now())::date, count(*) from public.trucks group by company_id
on conflict do nothing;
