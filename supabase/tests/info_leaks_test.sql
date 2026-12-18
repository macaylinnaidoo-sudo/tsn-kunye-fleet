\set ON_ERROR_STOP 1
-- Migration 20261220000000_close_company_info_leaks.sql (security assessment finding M2).
-- Runs after hardening_test.sql in run_local.sh, on the same local database.
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);

-- Pick a control room user (company A) and a company they do not belong to (company B) with a driver.
create temp table t_ctx as
select d.id as me, d.company_id as a,
       (select c.id from companies c where c.id <> d.company_id and c.kind = 'transporter' order by c.name limit 1) as b
from profiles d where d.role = 'dispatcher' and d.company_id is not null order by d.id limit 1;
grant select on t_ctx to authenticated;

insert into auth.users (id, email, email_confirmed_at) values
  ('30000000-0000-0000-0000-0000000000d1', '27999000999@drivers.test', now()) on conflict (id) do nothing;
insert into profiles (id, role, company_id, full_name)
select '30000000-0000-0000-0000-0000000000d1', 'driver', b, 'Leak Test Driver B' from t_ctx
on conflict (id) do update set role = 'driver', company_id = excluded.company_id;
insert into cost_settings (company_id, diesel_price_override) select b, 99.99 from t_ctx
on conflict (company_id) do update set diesel_price_override = 99.99;

select public.t_true('internal helpers are not callable by signed-in users', $$
  select bool_and(not has_function_privilege('authenticated', p.oid, 'execute') and has_function_privilege('service_role', p.oid, 'execute'))
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
   ('billing_status', 'billable_trucks', 'effective_plan', 'has_module', 'chat_allowed', 'company_active', 'account_can_create', 'account_is_suspended')$$);

select set_config('request.jwt.claim.sub', (select me::text from t_ctx), false);
set role authenticated;
select public.t_fail('billing_status of another company refused', $$select public.billing_status((select b from t_ctx))$$);
select public.t_fail('billable_trucks of another company refused', $$select public.billable_trucks((select b from t_ctx), current_date)$$);
select public.t_fail('effective_plan of another company refused', $$select public.effective_plan((select b from t_ctx))$$);
select public.t_fail('has_module of another company refused', $$select public.has_module((select b from t_ctx), 'analytics')$$);
select public.t_fail('chat_allowed refused', $$select public.chat_allowed((select b from t_ctx), (select a from t_ctx))$$);
select public.t_fail('company_active refused', $$select public.company_active((select b from t_ctx))$$);
select public.t_true('diesel_price of another company returns nothing', $$
  select count(*) = 0 from public.diesel_price((select b from t_ctx), now())$$);
select public.t_ok('diesel_price of own company still works', $$select * from public.diesel_price((select a from t_ctx), now())$$);
select public.t_true('driver_company of another company''s driver is hidden', $$
  select public.driver_company('30000000-0000-0000-0000-0000000000d1') is null$$);
select public.t_true('driver_company of own login still answers', $$
  select public.driver_company((select me from t_ctx)) = (select a from t_ctx)$$);
select public.t_ok('reading driver locations (RLS) still works', $$select count(*) from public.driver_locations$$);
select public.t_ok('reading shifts and issues (RLS) still works', $$select (select count(*) from public.shifts) + (select count(*) from public.issues)$$);
select public.t_ok('chat_list still works', $$select * from public.chat_list()$$);
select public.t_ok('my_billing still works', $$select public.my_billing((select a from t_ctx))$$);
reset role;

-- Platform admin still sees other companies' diesel price.
select set_config('request.jwt.claim.sub', (select id::text from profiles where role = 'admin' limit 1), false);
set role authenticated;
select public.t_true('admin sees another company''s diesel price', $$
  select price = 99.99 from public.diesel_price((select b from t_ctx), now())$$);
reset role;

-- Server-side code (no login) is unchanged.
select set_config('request.jwt.claim.sub', '', false);
select public.t_true('server-side driver_company unchanged', $$
  select public.driver_company('30000000-0000-0000-0000-0000000000d1') = (select b from t_ctx)$$);

select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
