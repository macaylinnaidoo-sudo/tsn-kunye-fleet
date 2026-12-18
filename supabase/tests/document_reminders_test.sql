\set ON_ERROR_STOP 1
-- Document expiry reminders. Runs after push_test.sql (Pilot Transporter: dispatcher d1, admin 1a1, driver e1, truck GP 11 AA;
-- T2 Haulage: dispatcher 2d1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
truncate public.notifications;
revoke all on function public.document_reminders_run(uuid) from authenticated;
grant execute on function public.document_reminders_run(uuid) to authenticated;
insert into documents (id, company_id, driver_id, truck_id, doc_type, path, status, expires_on, created_at) values
 ('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',null,'30000000-0000-0000-0000-000000000001','licence_disc','x/1.jpg','verified', current_date + 7, now() - interval '300 days'),
 ('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1',null,'prdp','x/2.jpg','verified', current_date - 3, now() - interval '300 days'),
 ('50000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001',null,'30000000-0000-0000-0000-000000000001','roadworthy','x/3.jpg','verified', current_date + 100, now() - interval '30 days'),
 -- insurance expiring, but a newer copy was uploaded: no reminder
 ('50000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001',null,'30000000-0000-0000-0000-000000000001','insurance','x/4.jpg','verified', current_date + 2, now() - interval '300 days'),
 ('50000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000001',null,'30000000-0000-0000-0000-000000000001','insurance','x/5.jpg','checking', null, now()),
 ('50000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-0000000000a2',null,'30000000-0000-0000-0000-000000000002','licence_disc','x/6.jpg','verified', current_date + 1, now() - interval '300 days');

select public.t_true('stages', $$select public.reminder_stage(30) = 30 and public.reminder_stage(20) = 30 and public.reminder_stage(10) = 14
  and public.reminder_stage(7) = 7 and public.reminder_stage(1) = 1 and public.reminder_stage(0) = 0 and public.reminder_stage(-3) = 0
  and public.reminder_stage(-7) = -1 and public.reminder_stage(-100) = -8 and public.reminder_stage(31) is null$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_true('dispatcher run sends 2 reminders for own company', $$select public.document_reminders_run() = 2$$);
select public.t_true('second run the same day does nothing', $$select public.document_reminders_run() = 0$$);
reset role;
select public.t_true('disc reminder to dispatcher (who opened the app) and admin, by email', $$
  select count(*) = 2 and bool_and(email) from notifications where title = 'Licence disc expires in 7 days'
    and user_id in ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000001a1')$$);
select public.t_true('driver told about own expired PrDP', $$select count(*) = 1 from notifications where user_id = '00000000-0000-0000-0000-0000000000e1' and title = 'PrDP has expired'$$);
select public.t_true('no reminder for replaced insurance or far-off roadworthy', $$select count(*) = 0 from notifications where title like 'Insurance%' or title like 'Roadworthy%'$$);
select public.t_true('other company not reminded by Pilot''s run', $$select count(*) = 0 from notifications where user_id = '00000000-0000-0000-0000-0000000002d1'$$);
select public.t_true('the reminder says where to upload', $$select bool_and(body like '%Upload the new one under Fleet%') from notifications$$);

-- Next day nothing new for the same stage; a cron run covers everyone.
delete from reminder_runs;
select set_config('request.jwt.claim.sub', '', false);
select public.t_true('cron run: only T2''s disc is new', $$select public.document_reminders_run() = 1$$);
select public.t_true('T2 dispatcher told', $$select count(*) = 1 from notifications where user_id = '00000000-0000-0000-0000-0000000002d1' and title = 'Licence disc expires tomorrow'$$);
-- A week later the expired PrDP gets its weekly nudge.
update documents set expires_on = current_date - 8 where id = '50000000-0000-0000-0000-000000000002';
select public.t_true('weekly nudge after expiry', $$select public.document_reminders_run() = 1$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_fail('client cannot run reminders', $$select public.document_reminders_run()$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_fail('driver cannot run reminders', $$select public.document_reminders_run()$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('office user cannot run it for another company', $$select public.document_reminders_run('10000000-0000-0000-0000-000000000001') = 0$$);
reset role;

reset role;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
