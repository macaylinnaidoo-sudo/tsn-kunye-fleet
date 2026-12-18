\set ON_ERROR_STOP 1
-- Client invoicing. Runs after company_admin_test.sql on the same local database (uses its fixtures:
-- Pilot Transporter with dispatcher d1, company admin 1a1 and approved load f1 for Pilot Client at R25,000
-- with 2 h waiting time; T2 Haulage with dispatcher 2d1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);

-- More loads for Pilot Transporter: another approved one for Pilot Client, one for an own customer,
-- one without a price, one still waiting for sign-off.
insert into customers (id, transporter_id, name, email, vat_no) values
 ('40000000-0000-0000-0000-0000000000a1','10000000-0000-0000-0000-000000000001','Own Customer Ltd','pay@own.co','4123456789');
alter table loads disable trigger user;
insert into loads (id, transporter_id, client_id, customer_id, status, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, pickup_at, quoted_price, po_number) values
 ('20000000-0000-0000-0000-0000000000f3','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',null,'approved','Germiston',-26.2,28.1,'Polokwane',-23.9,29.4, now() - interval '5 days', 18000, 'PO-77'),
 ('20000000-0000-0000-0000-0000000000f4','10000000-0000-0000-0000-000000000001',null,'40000000-0000-0000-0000-0000000000a1','approved','Kempton Park',-26.1,28.2,'Witbank',-25.9,29.2, now() - interval '4 days', 7000, null),
 ('20000000-0000-0000-0000-0000000000f5','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',null,'approved','Alrode',-26.3,28.1,'Sasolburg',-26.8,27.8, now() - interval '4 days', null, null),
 ('20000000-0000-0000-0000-0000000000f6','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',null,'delivered','Alrode',-26.3,28.1,'Vereeniging',-26.7,27.9, now() - interval '1 day', 5000, null);
alter table loads enable trigger user;
insert into invoice_settings (company_id, detention_rate, bank_details) values ('10000000-0000-0000-0000-000000000001', 450, 'FNB 123');

create or replace function public.t_inv(num text) returns uuid language sql security definer as $$ select id from public.client_invoices where number = num $$;
grant execute on function public.t_inv(text) to authenticated;

set role authenticated;

-- ===== Pilot dispatcher =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_true('ready list has the approved priced loads, not the unsigned one', $$
  select count(*) filter (where x->>'id' in ('20000000-0000-0000-0000-0000000000f1','20000000-0000-0000-0000-0000000000f3','20000000-0000-0000-0000-0000000000f4')) = 3
     and count(*) filter (where x->>'id' = '20000000-0000-0000-0000-0000000000f6') = 0
    from jsonb_array_elements(public.invoice_ready()) x$$);
select public.t_true('ready list shows 2 h waiting at R450/h on f1', $$
  select (x->>'wait_h')::numeric = 2.0 and (x->>'wait_amount')::numeric = 900
    from jsonb_array_elements(public.invoice_ready()) x where x->>'id' = '20000000-0000-0000-0000-0000000000f1'$$);
select public.t_fail('cannot mix clients on one invoice', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f1','20000000-0000-0000-0000-0000000000f4']::uuid[])$$);
select public.t_fail('cannot invoice a load without a price', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f5']::uuid[])$$);
select public.t_fail('cannot invoice a load before sign-off', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f6']::uuid[])$$);
select public.t_fail('cannot put invoice_id on a load by hand', $$update loads set invoice_id = gen_random_uuid() where id = '20000000-0000-0000-0000-0000000000f1'$$);
select public.t_fail('extra line without an amount is refused', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f1']::uuid[], '[{"description":"Tarps"}]')$$);
select public.t_ok('invoice two loads for Pilot Client with an extra line', $$select public.invoice_create(
  array['20000000-0000-0000-0000-0000000000f1','20000000-0000-0000-0000-0000000000f3']::uuid[], '[{"description":"Tarps","amount":350}]', 'Thanks')$$);
select public.t_true('invoice INV-0001: 2 loads + waiting + extra, VAT 15%', $$
  select subtotal = 25000 + 18000 + 900 + 350 and vat = round(subtotal * 0.15, 2) and total = subtotal + vat
     and jsonb_array_length(lines) = 4 and due_date = current_date + 30 and bill_to_name = 'Pilot Client' and bill_to_email is not null
    from client_invoices where number = 'INV-0001'$$);
select public.t_true('loads now point at the invoice and are off the ready list', $$
  select (select count(*) from loads where invoice_id = public.t_inv('INV-0001')) = 2
     and not exists (select 1 from jsonb_array_elements(public.invoice_ready()) x where x->>'id' = '20000000-0000-0000-0000-0000000000f1')$$);
select public.t_fail('cannot invoice the same load twice', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f1']::uuid[])$$);
select public.t_fail('cannot change the price of an invoiced load', $$update loads set quoted_price = 1 where id = '20000000-0000-0000-0000-0000000000f3'$$);
select public.t_ok('invoice the own customer load', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f4']::uuid[], '[]', null, false)$$);
select public.t_true('own customer invoice has their email and VAT number, numbered INV-0002', $$
  select bill_to_email = 'pay@own.co' and bill_to_vat = '4123456789' and total = 8050 from client_invoices where number = 'INV-0002'$$);
select public.t_true('balances: Pilot Client owes INV-0001, own customer owes INV-0002', $$
  select jsonb_array_length(public.client_balances()) = 2
     and (select (x->>'owed')::numeric from jsonb_array_elements(public.client_balances()) x where x->>'name' = 'Own Customer Ltd') = 8050$$);
select public.t_fail('payment above what is owed is refused', $$select public.invoice_record_payment(public.t_inv('INV-0002'), 9000)$$);
select public.t_ok('part payment recorded', $$select public.invoice_record_payment(public.t_inv('INV-0002'), 3000, current_date, 'EFT 1')$$);
select public.t_fail('cannot void an invoice with payments', $$select public.invoice_void(public.t_inv('INV-0002'), 'oops')$$);
select public.t_ok('rest of payment recorded', $$select public.invoice_record_payment(public.t_inv('INV-0002'), 5050)$$);
select public.t_true('INV-0002 is paid', $$select status = 'paid' and amount_paid = total and paid_at is not null from client_invoices where number = 'INV-0002'$$);
select public.t_true('two payment rows', $$select count(*) = 2 from client_payments where invoice_id = public.t_inv('INV-0002')$$);
select public.t_ok('direct invoice update is ignored', $$update client_invoices set total = 1 where number = 'INV-0001'$$);
select public.t_true('direct update touches nothing', $$select total > 1 from client_invoices where number = 'INV-0001'$$);
select public.t_fail('cannot insert payments directly', $$insert into client_payments (invoice_id, amount) values (public.t_inv('INV-0001'), 99999)$$);
select public.t_true('Xero status for own company, not connected', $$select (public.my_xero_status()->>'connected')::boolean = false$$);

-- ===== Pilot Client =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_true('client sees its invoice', $$select count(*) = 1 from client_invoices where number = 'INV-0001'$$);
select public.t_true('client does not see the own customer invoice', $$select count(*) = 0 from client_invoices where number = 'INV-0002'$$);
select public.t_fail('client cannot list ready loads', $$select public.invoice_ready()$$);
select public.t_fail('client cannot make an invoice', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f5']::uuid[])$$);
select public.t_fail('client cannot record a payment', $$select public.invoice_record_payment(public.t_inv('INV-0001'), 10)$$);
select public.t_fail('client cannot void', $$select public.invoice_void(public.t_inv('INV-0001'), 'no')$$);
select public.t_fail('client cannot see balances', $$select public.client_balances()$$);
select public.t_true('client gets no Xero status', $$select public.my_xero_status() is null$$);

-- ===== T2 Haulage (another transporter) =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('other transporter sees no Pilot invoices', $$select count(*) = 0 from client_invoices$$);
select public.t_true('other transporter sees no Pilot payments', $$select count(*) = 0 from client_payments$$);
select public.t_fail('other transporter cannot invoice Pilot loads', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f5']::uuid[])$$);
select public.t_fail('other transporter cannot void a Pilot invoice', $$select public.invoice_void(public.t_inv('INV-0001'), 'x')$$);
select public.t_true('other transporter has empty balances', $$select public.client_balances() = '[]'::jsonb$$);
select public.t_true('other transporter cannot read Pilot settings', $$select count(*) = 0 from invoice_settings$$);

-- ===== Driver =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_true('driver sees no invoices', $$select count(*) = 0 from client_invoices$$);
select public.t_fail('driver cannot list ready loads', $$select public.invoice_ready()$$);

-- ===== Company admin of Pilot =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000001a1', false);
select public.t_true('company admin sees both invoices', $$select count(*) = 2 from client_invoices$$);
select public.t_fail('void needs a reason', $$select public.invoice_void(public.t_inv('INV-0001'), ' ')$$);
select public.t_ok('company admin voids INV-0001', $$select public.invoice_void(public.t_inv('INV-0001'), 'Wrong PO')$$);
select public.t_true('voided invoice frees its loads', $$select status = 'voided' and (select count(*) from loads where invoice_id = public.t_inv('INV-0001')) = 0 from client_invoices where number = 'INV-0001'$$);
select public.t_true('freed loads are ready again', $$select count(*) = 2 from jsonb_array_elements(public.invoice_ready()) x
  where x->>'id' in ('20000000-0000-0000-0000-0000000000f1','20000000-0000-0000-0000-0000000000f3')$$);
select public.t_ok('re-invoice f1 alone', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f1']::uuid[])$$);
select public.t_true('next number is INV-0003', $$select count(*) = 1 from client_invoices where number = 'INV-0003' and status = 'open'$$);
select public.t_ok('company admin changes invoice settings', $$update invoice_settings set terms_days = 14, prefix = 'PT-' where company_id = '10000000-0000-0000-0000-000000000001'$$);
select public.t_ok('new prefix used', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f3']::uuid[])$$);
select public.t_true('PT-0004 due in 14 days', $$select due_date = current_date + 14 from client_invoices where number = 'PT-0004'$$);

-- ===== Free plan has no invoicing add-on =====
reset role;
select set_config('request.jwt.claim.sub', '', false);
update company_subscriptions set plan = 'free' where company_id = '10000000-0000-0000-0000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_fail('Free plan cannot invoice', $$select public.invoice_ready()$$);
reset role;
update company_subscriptions set plan = 'trial' where company_id = '10000000-0000-0000-0000-000000000001';

reset role;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
