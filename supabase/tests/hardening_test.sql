\set ON_ERROR_STOP 1
-- Function grants and upload limits from migration 20261219000000_harden_grants_and_uploads.sql.
-- Runs last in run_local.sh, on the same local database as the other tests.
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);

-- No function in public may be called by anon (apart from the test helpers made after the migration).
select public.t_true('anon can call no app function', $$
  select count(*) = 0 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
    and p.proname not like 't\_%' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    and has_function_privilege('anon', p.oid, 'execute')$$);
-- No trigger function may be called by signed-in users directly.
select public.t_true('signed-in users can call no trigger function', $$
  select count(*) = 0 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype)
    and has_function_privilege('authenticated', p.oid, 'execute')$$);
select public.t_true('internal billing jobs are service role only', $$
  select bool_and(not has_function_privilege('authenticated', p.oid, 'execute') and has_function_privilege('service_role', p.oid, 'execute'))
  from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('new_subscription', 'billing_daily', 'billing_refresh_statuses', 'billing_create_due_invoices')$$);
select public.t_true('app functions are still callable when signed in', $$
  select bool_and(has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname in
   ('my_role', 'my_company', 'can_see_load', 'can_see_company', 'quote_price', 'register_company', 'open_chat', 'chat_list',
    'company_report', 'trip_cost', 'trip_margins', 'admin_account', 'admin_subscribers', 'admin_record_payment', 'choose_plan', 'my_billing', 'ai_take')$$);
select public.t_true('every function has a fixed search_path', $$
  select count(*) = 0 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
    and p.proname not like 't\_%' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')$$);
select public.t_true('functions made later are not open to anon', $$
  select not exists (select 1 from pg_default_acl d where d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype = 'f'
    and exists (select 1 from aclexplode(d.defaclacl) a where a.grantee = 'anon'::regrole))$$);
select public.t_true('photos bucket has size and type limits', $$
  select file_size_limit = 15728640 and 'image/jpeg' = any(allowed_mime_types) and 'audio/webm' = any(allowed_mime_types)
    and not ('application/pdf' = any(allowed_mime_types)) from storage.buckets where id = 'photos'$$);

-- Signed out: a direct call is refused by Postgres itself.
set role anon;
select public.t_fail('signed out: my_role refused', $$select public.my_role()$$);
select public.t_fail('signed out: admin_subscribers refused', $$select * from public.admin_subscribers()$$);
select public.t_fail('signed out: can_see_load refused', $$select public.can_see_load('20000000-0000-0000-0000-0000000000f1')$$);
reset role;

-- Signed in as a control room user: internal jobs refused, normal calls work.
select set_config('request.jwt.claim.sub', (select id::text from profiles where role = 'dispatcher' limit 1), false);
set role authenticated;
select public.t_fail('signed in: new_subscription refused', $$select public.new_subscription('10000000-0000-0000-0000-000000000001')$$);
select public.t_fail('signed in: billing_daily refused', $$select public.billing_daily()$$);
select public.t_ok('signed in: my_role still works', $$select public.my_role()$$);
select public.t_ok('signed in: reading loads (RLS helpers) still works', $$select count(*) from public.loads$$);
reset role;

-- The database itself still runs triggers: creating a company still starts its subscription.
select public.t_ok('company insert still fires triggers', $$insert into public.companies (id, name, kind) values ('10000000-0000-0000-0000-00000000ffff', 'Hardening Test Co', 'transporter')$$);
select public.t_true('trigger started the subscription', $$select exists (select 1 from public.company_subscriptions where company_id = '10000000-0000-0000-0000-00000000ffff')$$);

select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
