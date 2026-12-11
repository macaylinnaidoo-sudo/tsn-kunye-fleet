\set ON_ERROR_STOP 1
-- Runs after public_signup_test.sql on the same local database (uses its helpers and fixtures).
set client_min_messages = warning;
truncate public.t_results;
create or replace function public.t_company(n text) returns uuid language sql security definer as $$ select id from public.companies where name = n $$;
grant execute on function public.t_company(text) to authenticated;
reset role;
select set_config('request.jwt.claim.sub', '', false);
insert into auth.users (id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000b1','boss@acme.co', now()),
 ('00000000-0000-0000-0000-0000000000b2','someone@else.co', now());

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('control room adds customer', $$insert into customers (transporter_id, name, email, client_company_id, onboarded_at) values (my_company(), 'Acme', 'boss@acme.co', '10000000-0000-0000-0000-000000000003', now())$$);
select public.t_true('link columns ignored on insert', $$select client_company_id is null and onboarded_at is null from customers where name='Acme'$$);
select public.t_ok('load for the customer before onboarding', $$insert into loads (transporter_id, customer_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) select my_company(), id, 'A',-26.1,28.0,'B',-26.2,28.1 from customers where name='Acme'$$);
select public.t_fail('control room cannot fake a link', $$update customers set client_company_id='10000000-0000-0000-0000-000000000003' where name='Acme'$$);
select public.t_fail('control room cannot call server helpers', $$select public.invite_mark_sent((select id from customers where name='Acme'), 'boss@acme.co')$$);

-- server (edge function, service key: no user id)
reset role; select set_config('request.jwt.claim.sub', '', false);
select public.t_ok('form sent', $$select public.invite_mark_sent((select id from customers where name='Acme'), ' Boss@Acme.co ')$$);
select public.t_true('invite email stored lower case', $$select invite_email='boss@acme.co' and invite_count=1 from customers where name='Acme'$$);
select public.t_true('target lookup finds pending login', $$select role='pending' and company_id is null from public.invite_target('BOSS@acme.co')$$);
select public.t_fail('wrong person cannot use the form', $$select public.invite_accept('00000000-0000-0000-0000-0000000000b2', (select id from customers where name='Acme'), 'Acme Ltd', 'Bo Ss', '+27821112222', '2026-12-11')$$);
select public.t_fail('old terms version refused', $$select public.invite_accept('00000000-0000-0000-0000-0000000000b1', (select id from customers where name='Acme'), 'Acme Ltd', 'Bo Ss', '+27821112222', '2020-01-01')$$);
select public.t_ok('customer completes the form', $$select public.invite_accept('00000000-0000-0000-0000-0000000000b1', (select id from customers where name='Acme'), 'Acme Ltd', 'Bo Ss', '+27821112222', '2026-12-11', '2015/000001/07', '4000111111', '1 Main Rd')$$);
select public.t_true('client company active, invited by the transporter', $$select status='active' and kind='client' and invited_by='10000000-0000-0000-0000-000000000001' from companies where name='Acme Ltd'$$);
select public.t_true('login is now a client of that company', $$select p.role='client' and c.name='Acme Ltd' and p.popia_consent_at is not null from profiles p join companies c on c.id=p.company_id where p.id='00000000-0000-0000-0000-0000000000b1'$$);
select public.t_true('customer linked, details updated, alert waiting', $$select client_company_id is not null and name='Acme Ltd' and vat_no='4000111111' and not onboarded_seen from customers where invite_email='boss@acme.co'$$);
select public.t_true('earlier load moved to the client account', $$select count(*)=1 from loads l join customers cu on cu.id=l.customer_id where cu.invite_email='boss@acme.co' and l.client_id=cu.client_company_id$$);
select public.t_fail('form cannot be used twice', $$select public.invite_accept('00000000-0000-0000-0000-0000000000b1', (select id from customers where invite_email='boss@acme.co'), 'Acme Ltd', 'Bo Ss', '+27821112222', '2026-12-11')$$);
select public.t_fail('no new form once on the app', $$select public.invite_mark_sent((select id from customers where invite_email='boss@acme.co'), 'boss@acme.co')$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_true('control room sees its new client company', $$select count(*)=1 from companies where name='Acme Ltd'$$);
select public.t_ok('new load for the customer goes to their account', $$insert into loads (transporter_id, customer_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) select my_company(), id, 'C',-26.1,28.0,'D',-26.2,28.1 from customers where invite_email='boss@acme.co'$$);
select public.t_true('auto client on new load', $$select count(*)=2 from loads where client_id=(select id from companies where name='Acme Ltd')$$);
select public.t_ok('can also book by client directly', $$insert into loads (transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) select my_company(), (select id from companies where name='Acme Ltd'), 'E',-26.1,28.0,'F',-26.2,28.1$$);
select public.t_ok('alert marked seen', $$select public.customer_onboarded_seen((select id from customers where invite_email='boss@acme.co'))$$);
select public.t_true('alert cleared', $$select onboarded_seen from customers where invite_email='boss@acme.co'$$);
reset role; update loads set status='delivered' where pickup_name='C'; set role authenticated;
select public.t_fail('control room can no longer close it, the client approves', $$update loads set status='approved' where pickup_name='C'$$);

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1', false);
select public.t_true('new client sees its 3 loads', $$select count(*)=3 from loads$$);
select public.t_true('new client cannot read the customer list', $$select count(*)=0 from customers$$);
select public.t_ok('new client approves delivery', $$update loads set status='approved' where pickup_name='C'$$);

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1', false);
select public.t_true('other transporter cannot see the new client', $$select count(*)=0 from companies where name='Acme Ltd'$$);
select public.t_fail('other transporter cannot book for it', $$insert into loads (transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) values (my_company(), public.t_company('Acme Ltd'), 'G',-26.1,28.0,'H',-26.2,28.1)$$);
reset role;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
