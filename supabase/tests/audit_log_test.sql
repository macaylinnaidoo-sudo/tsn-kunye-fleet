\set ON_ERROR_STOP 1
-- Migration 20261221000000_audit_log.sql. Runs last in run_local.sh, on the same local database.
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);

create temp table t_a as
select (select id from profiles where role = 'admin' limit 1) as admin,
       m.id as manager, m.company_id as co,
       (select c.id from companies c where c.id <> m.company_id order by c.name limit 1) as other
from profiles m where m.role = 'manager' and m.company_id is not null order by m.id limit 1;
grant select on t_a to authenticated;

select public.t_true('test has an admin, a company admin and two companies', $$select admin is not null and manager is not null and other is not null from t_a$$);

-- A logged change in each company, made by the platform admin.
select set_config('request.jwt.claim.sub', (select admin::text from t_a), false);
set role authenticated;
select public.t_ok('admin changes branding of the company admin''s company', $$update companies set brand_color = '#123456' where id = (select co from t_a)$$);
select public.t_ok('admin changes branding of another company', $$update companies set brand_color = '#654321' where id = (select other from t_a)$$);
reset role;
select public.t_true('branding changes were logged with who did it', $$
  select count(*) = 2 and bool_and(actor = (select admin from t_a) and actor_role = 'admin')
  from audit_log where action = 'branding_changed' and company_id in ((select co from t_a), (select other from t_a))$$);

-- Billing change by the system (no login) is logged with no actor.
select set_config('request.jwt.claim.sub', '', false);
select public.t_ok('system changes a plan', $$update company_subscriptions set custom_monthly = 1234 where company_id = (select co from t_a)$$);
select public.t_true('system billing change logged, actor empty', $$
  select exists (select 1 from audit_log where action = 'billing_changed' and company_id = (select co from t_a) and actor is null and details ? 'custom_monthly')$$);

-- Company admin sees only its own company's rows, and cannot change or delete them.
select set_config('request.jwt.claim.sub', (select manager::text from t_a), false);
set role authenticated;
select public.t_true('company admin sees own company rows', $$select count(*) > 0 from audit_log where company_id = (select co from t_a)$$);
select public.t_true('company admin sees no other company rows', $$select count(*) = 0 from audit_log where company_id is distinct from (select co from t_a)$$);
select public.t_fail('company admin cannot insert rows', $$insert into audit_log (action) values ('fake')$$);
select public.t_fail('company admin cannot edit rows', $$update audit_log set action = 'x'$$);
select public.t_ok('company admin logs a report download', $$select public.log_event('report_exported', '{"report":"management"}')$$);
select public.t_fail('unknown event names refused', $$select public.log_event('hacked', '{}')$$);
select public.t_fail('audit_write not callable directly', $$select public.audit_write('x', null, null, null, null, '{}')$$);
select public.t_ok('company admin changes own branding (logged)', $$update companies set brand_color = '#00ff00' where id = (select co from t_a)$$);
reset role;
select public.t_fail('even signed-in delete is impossible', $$set local role authenticated; delete from audit_log$$);

-- Platform admin sees everything.
select set_config('request.jwt.claim.sub', (select admin::text from t_a), false);
set role authenticated;
select public.t_true('admin sees rows of both companies', $$select count(distinct company_id) >= 2 from audit_log$$);
select public.t_ok('admin changes a role', $$update profiles set role = 'dispatcher' where id = (select manager from t_a)$$);
reset role;
select public.t_true('role change logged', $$select exists (select 1 from audit_log where action = 'role_changed' and target_id = (select manager::text from t_a) and details->>'to' = 'dispatcher')$$);
update profiles set role = 'manager' where id = (select manager from t_a);
select public.t_true('report download logged with company', $$select exists (select 1 from audit_log where action = 'report_exported' and company_id = (select co from t_a) and actor = (select manager from t_a))$$);
select public.t_true('audit triggers are not callable by signed-in users', $$
  select bool_and(not has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname like 'audit\_%'$$);

select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
