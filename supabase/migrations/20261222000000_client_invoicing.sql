-- Client invoicing: a transporter invoices its own clients from approved PODs ("POD to paid").
--
-- How it works:
--  * A load is ready to invoice once its POD is approved (status 'approved') and it is not on an invoice yet.
--  * The control room (or the company admin) picks ready loads for one client and creates the invoice in one go.
--    Each load is a line at its price; waiting time over the free time can be charged at the company's hourly rate.
--  * Invoice numbers come from the company's own sequence (INV-0001 ...), and the invoice is final once made:
--    to change it, void it (the loads go back to ready) and make a new one.
--  * Without Xero the company records EFTs in the app. With Xero connected, the client-invoicing edge function
--    sends each invoice to the company's own Xero (with the POD photos attached) and reads payments back.
--  * Platform clients see the invoices addressed to them. Own customers (not on the platform) get them by email.
--  * This is the "Billing and Rates with Xero" add-on (on during the trial).

-- ---------- Settings per transporter ----------
create table if not exists public.invoice_settings (
  company_id uuid primary key references public.companies on delete cascade,
  prefix text not null default 'INV-' check (length(prefix) <= 12),
  next_number int not null default 1 check (next_number between 1 and 9999999),
  terms_days int not null default 30 check (terms_days between 0 and 120),
  vat_registered boolean not null default true,
  vat_rate numeric(5,2) not null default 15 check (vat_rate between 0 and 30),
  vat_number text check (vat_number is null or length(vat_number) <= 20),
  address text check (address is null or length(address) <= 400),
  bank_details text check (bank_details is null or length(bank_details) <= 400),
  footer text check (footer is null or length(footer) <= 400),
  detention_rate numeric(10,2) not null default 0 check (detention_rate between 0 and 100000),  -- R per hour, 0 = don't charge
  xero_account_code text not null default '200' check (length(xero_account_code) <= 10),
  xero_tax_type text not null default 'OUTPUT' check (length(xero_tax_type) <= 20),
  updated_at timestamptz not null default now()
);
alter table public.invoice_settings enable row level security;
drop policy if exists invoice_settings_rw on public.invoice_settings;
create policy invoice_settings_rw on public.invoice_settings for all to authenticated
  using (public.is_fleet_manager(company_id)) with check (public.is_fleet_manager(company_id));

-- ---------- Invoices ----------
create table if not exists public.client_invoices (
  id uuid primary key default gen_random_uuid(),
  transporter_id uuid not null references public.companies on delete cascade,
  client_id uuid references public.companies on delete set null,        -- a client company on the platform
  customer_id uuid references public.customers on delete set null,      -- or one of the transporter's own customers
  bill_to_name text not null,
  bill_to_email text,
  bill_to_vat text,
  bill_to_address text,
  -- The transporter's details as they were on the day (a tax invoice must not change later).
  from_name text not null,
  from_vat text,
  from_address text,
  bank_details text,
  footer text,
  number text not null,
  issue_date date not null default current_date,
  due_date date not null,
  lines jsonb not null default '[]',
  subtotal numeric(12,2) not null,
  vat numeric(12,2) not null,
  total numeric(12,2) not null,
  amount_paid numeric(12,2) not null default 0,
  status text not null default 'open' check (status in ('open', 'paid', 'voided')),
  note text,
  xero_invoice_id text unique,
  online_url text,
  emailed_at timestamptz,
  synced_at timestamptz,
  sync_error text,
  paid_at timestamptz,
  voided_reason text,
  created_by uuid references public.profiles on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (transporter_id, number)
);
create index if not exists client_invoices_transporter on public.client_invoices (transporter_id, status, due_date);
create index if not exists client_invoices_client on public.client_invoices (client_id, status);
alter table public.client_invoices enable row level security;
-- Read only: invoices are made, paid and voided through the functions below (and the edge function).
drop policy if exists client_invoices_read on public.client_invoices;
create policy client_invoices_read on public.client_invoices for select to authenticated using (
  public.is_fleet_manager(transporter_id)
  or (public.my_role() = 'client' and client_id = public.my_company())
);

create table if not exists public.client_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.client_invoices on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  paid_on date not null default current_date,
  reference text check (reference is null or length(reference) <= 80),
  source text not null default 'app' check (source in ('app', 'xero')),
  created_by uuid references public.profiles on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists client_payments_invoice on public.client_payments (invoice_id);
alter table public.client_payments enable row level security;
drop policy if exists client_payments_read on public.client_payments;
create policy client_payments_read on public.client_payments for select to authenticated using (
  exists (select 1 from public.client_invoices i where i.id = invoice_id)   -- whoever can see the invoice
);

alter table public.loads add column if not exists invoice_id uuid references public.client_invoices on delete set null;
create index if not exists loads_invoice on public.loads (invoice_id);

-- Each transporter's own Xero organisation. Server only: RLS on, no policies.
create table if not exists public.company_xero (
  company_id uuid primary key references public.companies on delete cascade,
  tenant_id text,
  tenant_name text,
  access_token text,
  refresh_token text,
  expires_at timestamptz,
  oauth_state text,
  oauth_user uuid,
  connected_at timestamptz,
  last_sync_at timestamptz,
  last_error text
);
alter table public.company_xero enable row level security;

-- What the office may know about its own Xero link (never the tokens).
create or replace function public.my_xero_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('connected', x.refresh_token is not null, 'tenant_name', x.tenant_name,
      'connected_at', x.connected_at, 'last_sync_at', x.last_sync_at, 'last_error', x.last_error)
    from company_xero x where x.company_id = public.my_company()), '{"connected": false}'::jsonb)
  where public.my_role() = 'dispatcher'
$$;
revoke all on function public.my_xero_status() from public, anon;
grant execute on function public.my_xero_status() to authenticated;

-- ---------- Loads on an invoice are locked ----------
-- invoice_id is only set by the functions below, and an invoiced load keeps its price, client and status.
create or replace function public.guard_load_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() = 'admin' then return new; end if;
  if new.invoice_id is distinct from old.invoice_id and coalesce(current_setting('app.invoicing', true), '') <> 'on' then
    raise exception 'Loads are added to invoices from Invoices in the control room';
  end if;
  if old.invoice_id is not null and new.invoice_id is not distinct from old.invoice_id
     and (new.quoted_price is distinct from old.quoted_price or new.status is distinct from old.status
          or new.client_id is distinct from old.client_id or new.customer_id is distinct from old.customer_id) then
    raise exception 'This load is on an invoice. Void the invoice first to change it.';
  end if;
  return new;
end $$;
drop trigger if exists loads_invoice_guard on public.loads;
create trigger loads_invoice_guard before update on public.loads for each row execute function public.guard_load_invoice();

-- ---------- Waiting time ----------
-- Hours waited beyond the free waiting time, at pickup and at drop-off together (same rule as company_report).
create or replace function public.load_detention_h(p_load uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select round((
      greatest(0, coalesce(extract(epoch from ev.dp - ev.ap) / 60, 0) - l.free_wait_min)
    + greatest(0, coalesce(extract(epoch from ev.dl - ev.ad) / 60, 0) - l.free_wait_min)) / 60.0, 1)
  from loads l
  cross join lateral (
    select min(e.at) filter (where e.type = 'arrived_pickup') ap,
           min(e.at) filter (where e.type = 'departed_pickup') dp,
           min(e.at) filter (where e.type = 'arrived_drop') ad,
           min(e.at) filter (where e.type = 'delivered') dl
      from load_events e where e.load_id = l.id) ev
  where l.id = p_load
$$;
revoke all on function public.load_detention_h(uuid) from public, anon;

create or replace function public.invoice_settings_for(c uuid) returns invoice_settings
language plpgsql security definer set search_path = public as $$
declare s invoice_settings;
begin
  insert into invoice_settings (company_id) values (c) on conflict (company_id) do nothing;
  select * into s from invoice_settings where company_id = c;
  return s;
end $$;
revoke all on function public.invoice_settings_for(uuid) from public, anon, authenticated;

create or replace function public.invoicing_allowed() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare c uuid := public.my_company();
begin
  if public.my_role() is distinct from 'dispatcher' or c is null then
    raise exception 'Only the control room or company admin can invoice clients';
  end if;
  if not public.has_module(c, 'billing_xero') then
    raise exception 'Invoicing clients is part of the Billing and Rates add-on. Switch it on under Billing.';
  end if;
  return c;
end $$;
revoke all on function public.invoicing_allowed() from public, anon;

-- Loads ready to invoice: POD approved, not on an invoice yet, with who pays and any waiting time to charge.
create or replace function public.invoice_ready() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  c uuid := public.invoicing_allowed();
  s invoice_settings;
  wait_on boolean;
begin
  select * into s from invoice_settings where company_id = c;
  wait_on := coalesce(s.detention_rate, 0) > 0 and public.has_module(c, 'detention');
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', l.id, 'ref', l.ref, 'pickup', l.pickup_name, 'drop', l.drop_name, 'po_number', l.po_number,
      'pickup_at', l.pickup_at, 'signed_off_at', p.decided_at, 'receiver', p.receiver_name,
      'price', l.quoted_price, 'price_note', l.price_note,
      'bill_key', coalesce(l.client_id::text, 'c-' || l.customer_id::text),
      'bill_name', coalesce(cl.name, cu.name),
      'wait_h', case when wait_on then public.load_detention_h(l.id) end,
      'wait_amount', case when wait_on then round(coalesce(public.load_detention_h(l.id), 0) * s.detention_rate, 2) end
    ) order by coalesce(cl.name, cu.name), p.decided_at nulls last, l.created_at)
    from loads l
    left join pods p on p.load_id = l.id
    left join companies cl on cl.id = l.client_id
    left join customers cu on cu.id = l.customer_id
   where l.transporter_id = c and l.status = 'approved' and l.invoice_id is null), '[]'::jsonb);
end $$;
revoke all on function public.invoice_ready() from public, anon;
grant execute on function public.invoice_ready() to authenticated;

-- Makes one invoice for ready loads of one client. p_extra: up to 10 more lines [{description, amount}].
-- p_wait: charge waiting time on these loads (when the company has an hourly rate).
create or replace function public.invoice_create(p_loads uuid[], p_extra jsonb default '[]', p_note text default null, p_wait boolean default true)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.invoicing_allowed();
  s invoice_settings;
  l record;
  v_client uuid; v_customer uuid; first boolean := true;
  v_lines jsonb := '[]';
  v_sub numeric(12,2) := 0;
  v_vat numeric(12,2);
  v_wait numeric;
  v_n int;
  v_id uuid;
  v_name text; v_email text; v_vatno text; v_addr text;
  x jsonb;
  wait_on boolean;
begin
  if not public.account_can_create(c) then
    raise exception 'Your account is on hold for an unpaid TSN invoice, so new invoices are paused. See Billing.';
  end if;
  if p_loads is null or cardinality(p_loads) = 0 then raise exception 'Choose at least one load'; end if;
  if cardinality(p_loads) > 200 then raise exception 'Put at most 200 loads on one invoice'; end if;
  if jsonb_typeof(coalesce(p_extra, '[]')) <> 'array' or jsonb_array_length(coalesce(p_extra, '[]')) > 10 then
    raise exception 'Add at most 10 extra lines';
  end if;
  if p_note is not null and length(p_note) > 400 then raise exception 'Keep the note under 400 characters'; end if;

  s := public.invoice_settings_for(c);
  wait_on := coalesce(p_wait, true) and s.detention_rate > 0 and public.has_module(c, 'detention');

  for l in
    select x.*, p.receiver_name, p.decided_at from loads x left join pods p on p.load_id = x.id
     where x.id = any(p_loads) order by coalesce(x.pickup_at, x.created_at)
     for update of x
  loop
    if l.transporter_id is distinct from c then raise exception 'Load % is not one of yours', l.ref; end if;
    if l.invoice_id is not null then raise exception 'Load % is already on an invoice', l.ref; end if;
    if l.status <> 'approved' then raise exception 'Load % is not signed off yet. Invoice it once the POD is approved.', l.ref; end if;
    if l.quoted_price is null or l.quoted_price <= 0 then raise exception 'Load % has no price. Set its price first.', l.ref; end if;
    if l.client_id is null and l.customer_id is null then raise exception 'Load % has no client to invoice', l.ref; end if;
    if first then
      v_client := l.client_id; v_customer := l.customer_id; first := false;
    elsif l.client_id is distinct from v_client or l.customer_id is distinct from v_customer then
      raise exception 'All loads on one invoice must be for the same client';
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'load_id', l.id, 'ref', l.ref, 'kind', 'load',
      'description', 'Load ' || l.ref || ': ' || l.pickup_name || ' to ' || l.drop_name
        || coalesce(' on ' || to_char(coalesce(l.pickup_at, l.created_at) at time zone 'Africa/Johannesburg', 'DD Mon YYYY'), '')
        || coalesce(', ' || case when btrim(l.po_number) ~* '^p\.?\s*o\y' then btrim(l.po_number) else 'PO ' || nullif(btrim(l.po_number), '') end, '')
        || coalesce('. POD signed by ' || nullif(btrim(l.receiver_name), ''), ''),
      'quantity', 1, 'unit_amount', l.quoted_price, 'amount', l.quoted_price));
    v_sub := v_sub + l.quoted_price;
    if wait_on then
      v_wait := coalesce(public.load_detention_h(l.id), 0);
      if v_wait > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
          'load_id', l.id, 'ref', l.ref, 'kind', 'waiting',
          'description', 'Waiting time on ' || l.ref || ': ' || v_wait || ' h over the free time',
          'quantity', v_wait, 'unit_amount', s.detention_rate, 'amount', round(v_wait * s.detention_rate, 2)));
        v_sub := v_sub + round(v_wait * s.detention_rate, 2);
      end if;
    end if;
  end loop;
  if first then raise exception 'None of those loads were found'; end if;
  if (select count(*) from loads where id = any(p_loads)) <> cardinality(array(select distinct unnest(p_loads))) then
    raise exception 'Some of those loads were not found';
  end if;

  for x in select * from jsonb_array_elements(coalesce(p_extra, '[]')) loop
    if coalesce(btrim(x->>'description'), '') = '' or length(x->>'description') > 200 then
      raise exception 'Each extra line needs a description of up to 200 characters';
    end if;
    begin
      v_wait := round((x->>'amount')::numeric, 2);
    exception when others then raise exception 'Each extra line needs an amount';
    end;
    if v_wait is null or v_wait = 0 or abs(v_wait) > 10000000 then raise exception 'Each extra line needs an amount'; end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('kind', 'extra', 'description', btrim(x->>'description'),
      'quantity', 1, 'unit_amount', v_wait, 'amount', v_wait));
    v_sub := v_sub + v_wait;
  end loop;
  if v_sub <= 0 then raise exception 'The invoice total must be more than zero'; end if;
  v_vat := case when s.vat_registered then round(v_sub * s.vat_rate / 100, 2) else 0 end;

  if v_client is not null then
    select name into v_name from companies where id = v_client;
    -- The client's first user gets the invoice email (they also see it in the app).
    select u.email into v_email from profiles pr join auth.users u on u.id = pr.id
     where pr.company_id = v_client and pr.role = 'client' order by pr.created_at limit 1;
  else
    select name, nullif(btrim(email), ''), nullif(btrim(vat_no), ''), nullif(btrim(address), '')
      into v_name, v_email, v_vatno, v_addr from customers where id = v_customer;
  end if;

  update invoice_settings set next_number = next_number + 1, updated_at = now()
   where company_id = c returning next_number - 1 into v_n;

  insert into client_invoices (transporter_id, client_id, customer_id, bill_to_name, bill_to_email, bill_to_vat, bill_to_address,
      from_name, from_vat, from_address, bank_details, footer,
      number, issue_date, due_date, lines, subtotal, vat, total, note)
  values (c, v_client, v_customer, v_name, v_email, v_vatno, v_addr,
      (select name from companies where id = c), case when s.vat_registered then s.vat_number end, s.address, s.bank_details, s.footer,
      s.prefix || lpad(v_n::text, 4, '0'), current_date, current_date + s.terms_days, v_lines, v_sub, v_vat, v_sub + v_vat,
      nullif(btrim(p_note), ''))
  returning id into v_id;

  perform set_config('app.invoicing', 'on', true);
  update loads set invoice_id = v_id where id = any(p_loads);
  perform set_config('app.invoicing', '', true);
  return v_id;
exception when unique_violation then
  raise exception 'That invoice number is already used. Change the next number under Invoices, Settings.';
end $$;
revoke all on function public.invoice_create(uuid[], jsonb, text, boolean) from public, anon;
grant execute on function public.invoice_create(uuid[], jsonb, text, boolean) to authenticated;

-- An EFT received, for invoices kept in the app. Xero invoices get their payments from Xero.
create or replace function public.invoice_record_payment(p_invoice uuid, p_amount numeric, p_paid_on date default current_date, p_reference text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare i client_invoices; c uuid := public.invoicing_allowed(); due numeric;
begin
  select * into i from client_invoices where id = p_invoice for update;
  if not found or i.transporter_id <> c then raise exception 'Invoice not found'; end if;
  if i.status <> 'open' then raise exception 'This invoice is %', i.status; end if;
  if i.xero_invoice_id is not null then
    raise exception 'This invoice is in Xero. Reconcile the payment in Xero, then tap Refresh from Xero.';
  end if;
  p_amount := round(p_amount, 2);
  due := i.total - i.amount_paid;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount received'; end if;
  if p_amount > due then raise exception 'That is more than the R% still owed', due; end if;
  if p_paid_on is null or p_paid_on > current_date or p_paid_on < i.issue_date - 30 then raise exception 'Choose the date the money came in'; end if;
  insert into client_payments (invoice_id, amount, paid_on, reference) values (i.id, p_amount, p_paid_on, nullif(btrim(p_reference), ''));
  update client_invoices set amount_paid = amount_paid + p_amount,
    status = case when amount_paid + p_amount >= total then 'paid' else 'open' end,
    paid_at = case when amount_paid + p_amount >= total then p_paid_on::timestamptz end
   where id = i.id;
end $$;
revoke all on function public.invoice_record_payment(uuid, numeric, date, text) from public, anon;
grant execute on function public.invoice_record_payment(uuid, numeric, date, text) to authenticated;

-- Cancels an unpaid invoice made in error; its loads become ready to invoice again.
-- Invoices already in Xero are voided through the edge function, which voids them in Xero first.
create or replace function public.invoice_void(p_invoice uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare i client_invoices; c uuid := public.invoicing_allowed();
begin
  select * into i from client_invoices where id = p_invoice for update;
  if not found or i.transporter_id <> c then raise exception 'Invoice not found'; end if;
  if i.status <> 'open' then raise exception 'This invoice is %', i.status; end if;
  if i.amount_paid > 0 then raise exception 'This invoice has payments on it, so it cannot be voided'; end if;
  if i.xero_invoice_id is not null then raise exception 'This invoice is in Xero. Void it from here with Xero connected.'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Say why the invoice is voided'; end if;
  update client_invoices set status = 'voided', voided_reason = left(btrim(p_reason), 200) where id = i.id;
  perform set_config('app.invoicing', 'on', true);
  update loads set invoice_id = null where invoice_id = i.id;
  perform set_config('app.invoicing', '', true);
end $$;
revoke all on function public.invoice_void(uuid, text) from public, anon;
grant execute on function public.invoice_void(uuid, text) to authenticated;

-- Who owes what: open invoices per client, split by how late they are (days past the due date).
create or replace function public.client_balances() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c uuid := public.my_company();
begin
  if public.my_role() is distinct from 'dispatcher' then raise exception 'Only the control room or company admin can see this'; end if;
  return coalesce((select jsonb_agg(row_to_json(b) order by b.owed desc) from (
    select coalesce(i.client_id::text, 'c-' || i.customer_id::text, i.bill_to_name) as bill_key,
           max(i.bill_to_name) as name,
           count(*) as invoices,
           sum(i.total - i.amount_paid) as owed,
           sum(i.total - i.amount_paid) filter (where i.due_date >= current_date) as not_due,
           sum(i.total - i.amount_paid) filter (where current_date - i.due_date between 1 and 30) as d1_30,
           sum(i.total - i.amount_paid) filter (where current_date - i.due_date between 31 and 60) as d31_60,
           sum(i.total - i.amount_paid) filter (where current_date - i.due_date between 61 and 90) as d61_90,
           sum(i.total - i.amount_paid) filter (where current_date - i.due_date > 90) as d90,
           min(i.due_date) filter (where i.due_date < current_date) as oldest_overdue
      from client_invoices i
     where i.transporter_id = c and i.status = 'open'
     group by 1) b), '[]'::jsonb);
end $$;
revoke all on function public.client_balances() from public, anon;
grant execute on function public.client_balances() to authenticated;

-- Trigger functions are never called directly.
revoke all on function public.guard_load_invoice() from public, anon, authenticated;
