\set ON_ERROR_STOP 1
-- Incidents and fines. Runs after tracking_link_test.sql (Pilot Transporter 10..01: dispatcher d1, driver e1, truck 30..01;
-- T2 Haulage 10..a2: dispatcher 2d1; Pilot Client: c1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
delete from fines; delete from incidents;
insert into trucks (id, company_id, reg) values ('30000000-0000-0000-0000-0000000f1e01','10000000-0000-0000-0000-000000000001','GP 31 FN'),
  ('30000000-0000-0000-0000-0000000f1ea2','10000000-0000-0000-0000-0000000000a2','GP 32 FN') on conflict do nothing;
delete from shifts where truck_id = '30000000-0000-0000-0000-0000000f1e01';
insert into shifts (driver_id, truck_id, started_at, ended_at) values ('00000000-0000-0000-0000-0000000000e1','30000000-0000-0000-0000-0000000f1e01', now() - interval '2 days 4 hours', now() - interval '2 days');
insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ('00000000-0000-0000-0000-0000000000d1', 'https://push.example/fine-test', 'k', 'a') on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('office records a speeding fine', $$insert into fines (id, company_id, truck_id, offence_at, place, offence, notice_no, authority, amount, discount_until, due_date)
  values ('f0000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-0000000f1e01', now() - interval '2 days 2 hours',
  'N1 Midrand', 'Speeding 98 in 80', '02-4021-123456789', 'JMPD', 750, current_date + 3, current_date + 30)$$);
select public.t_true('driver found from the shift on that truck', $$select driver_id = '00000000-0000-0000-0000-0000000000e1' and driver_match = 'shift' from fines where id = 'f0000000-0000-0000-0000-000000000001'$$);
select public.t_ok('fine when nobody was on shift', $$insert into fines (id, company_id, truck_id, offence_at, offence, amount, due_date) values ('f0000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-0000000f1e01', now() - interval '20 days', 'Toll gate', 120, current_date - 1)$$);
select public.t_true('no driver guessed', $$select driver_id is null and driver_match is null from fines where id = 'f0000000-0000-0000-0000-000000000002'$$);
select public.t_ok('office sets the driver by hand', $$update fines set driver_id = '00000000-0000-0000-0000-0000000000e1' where id = 'f0000000-0000-0000-0000-000000000002'$$);
select public.t_true('marked as set by hand', $$select driver_match = 'manual' from fines where id = 'f0000000-0000-0000-0000-000000000002'$$);
select public.t_fail('another company''s truck refused', $$insert into fines (company_id, truck_id, offence_at, offence, amount) values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-0000000f1ea2', now(), 'x', 1)$$);
select public.t_true('reminders: discount ending and overdue', $$select public.fines_reminders_run() = 2$$);
select public.t_true('only once', $$select public.fines_reminders_run() = 0$$);
select public.t_ok('mark paid', $$update fines set status = 'paid' where id = 'f0000000-0000-0000-0000-000000000001'$$);
select public.t_true('paid date and amount filled in', $$select paid_on is not null and paid_amount = 750 from fines where id = 'f0000000-0000-0000-0000-000000000001'$$);
select public.t_ok('cannot move it to another company (ignored)', $$update fines set company_id = '10000000-0000-0000-0000-0000000000a2' where id = 'f0000000-0000-0000-0000-000000000001'$$);
select public.t_true('still ours', $$select company_id = '10000000-0000-0000-0000-000000000001' from fines where id = 'f0000000-0000-0000-0000-000000000001'$$);

-- Incidents
reset role;
select set_config('request.jwt.claim.sub', '', false);
insert into issues (id, driver_id, kind, note) values ('a1000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1','Accident','Rear-ended at robot') on conflict do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('incident from the issue', $$insert into incidents (id, company_id, kind, truck_id, driver_id, issue_id, description, third_party, police_case)
  values ('10c00000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','accident','30000000-0000-0000-0000-0000000f1e01','00000000-0000-0000-0000-0000000000e1',
  'a1000000-0000-0000-0000-000000000001','Rear-ended at robot', true, 'CAS 123/12/2026')$$);
select public.t_fail('same issue twice refused', $$insert into incidents (company_id, kind, issue_id, description) values ('10000000-0000-0000-0000-000000000001','accident','a1000000-0000-0000-0000-000000000001','again')$$);
select public.t_ok('claim lodged, then closed with the final cost', $$update incidents set status = 'with_insurer', insurer = 'Santam', claim_no = 'CL-55' where id = '10c00000-0000-0000-0000-000000000001'$$);
select public.t_ok('close', $$update incidents set status = 'closed', cost_final = 18500 where id = '10c00000-0000-0000-0000-000000000001'$$);
select public.t_true('closed time set', $$select closed_at is not null from incidents where id = '10c00000-0000-0000-0000-000000000001'$$);
select public.t_fail('description needed', $$insert into incidents (company_id, kind, description) values ('10000000-0000-0000-0000-000000000001','theft',' ')$$);

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_true('driver sees own fines and incidents', $$select (select count(*) from fines) = 2 and (select count(*) from incidents) = 1$$);
select public.t_ok('driver cannot change a fine (ignored)', $$update fines set amount = 1$$);
select public.t_true('unchanged', $$select min(amount) = 120 from fines$$);
select public.t_fail('driver cannot add a fine', $$insert into fines (company_id, offence_at, offence, amount) values ('10000000-0000-0000-0000-000000000001', now(), 'x', 1)$$);
select public.t_fail('driver cannot run reminders', $$select public.fines_reminders_run()$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('another transporter sees nothing', $$select (select count(*) from fines) = 0 and (select count(*) from incidents) = 0$$);
select public.t_fail('another transporter cannot run our reminders', $$select public.fines_reminders_run('10000000-0000-0000-0000-000000000001')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_true('client sees nothing', $$select (select count(*) from fines) = 0 and (select count(*) from incidents) = 0$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
delete from push_subscriptions where endpoint = 'https://push.example/fine-test';
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
