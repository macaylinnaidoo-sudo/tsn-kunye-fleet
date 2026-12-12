\set ON_ERROR_STOP 1
-- Company admin (role 'manager') vs TSN Kunye platform admin. Runs after messages_calls_test.sql on the same
-- local database (uses its fixtures: Pilot Transporter T1 with d1/e1, T2 Haulage with its own control room and driver).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);

-- Fixtures: a company admin for each transporter, a truck each, a priced load with events and a signed-off POD.
insert into auth.users (id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000001a1','boss@pilot.co', now()),
 ('00000000-0000-0000-0000-0000000002a1','boss@t2.co', now());
update profiles set role='manager', full_name='Pilot Boss', company_id='10000000-0000-0000-0000-000000000001' where id='00000000-0000-0000-0000-0000000001a1';
update profiles set role='manager', full_name='T2 Boss', company_id='10000000-0000-0000-0000-0000000000a2' where id='00000000-0000-0000-0000-0000000002a1';
insert into trucks (id, company_id, reg) values
 ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','GP 11 AA'),
 ('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-0000000000a2','GP 22 BB');
insert into loads (id, transporter_id, client_id, driver_id, truck_id, status, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, pickup_at, quoted_price, price_note, free_wait_min)
 values ('20000000-0000-0000-0000-0000000000f1','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',
         '00000000-0000-0000-0000-0000000000e1','30000000-0000-0000-0000-000000000001','approved','Midrand',-26.0,28.1,'Durban',-29.85,31.0,
         now() - interval '3 days', 25000, 'Agreed price', 120),
        ('20000000-0000-0000-0000-0000000000f2','10000000-0000-0000-0000-0000000000a2',null,
         '00000000-0000-0000-0000-0000000002e1','30000000-0000-0000-0000-000000000002','assigned','T2 yard',-26.0,28.1,'T2 drop',-26.5,28.5,
         now() - interval '1 day', 9000, 'Agreed price', 120);
insert into load_events (load_id, driver_id, type, at) values
 ('20000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000e1','arrived_pickup', now() - interval '3 days' + interval '10 minutes'),
 ('20000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000e1','departed_pickup', now() - interval '3 days' + interval '4 hours 10 minutes'),
 ('20000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000e1','arrived_drop', now() - interval '2 days'),
 ('20000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000e1','delivered', now() - interval '2 days' + interval '1 hour');
insert into pods (load_id, driver_id, receiver_name, client_decision, decided_at)
 values ('20000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000e1','Sipho','approved', now() - interval '2 days' + interval '7 hours');
insert into driver_details (driver_id, company_id, pay_per_day) values ('00000000-0000-0000-0000-0000000002e1','10000000-0000-0000-0000-0000000000a2', 950);
alter table loads disable trigger user;
update loads set quoted_price = 25000 where id = '20000000-0000-0000-0000-0000000000f1';
alter table loads enable trigger user;
create or replace function public.t_report(c text) returns jsonb language sql as $$
  select public.company_report(c::uuid, (current_date - 30), current_date) $$;
-- The report row of one load.
create or replace function public.t_row(c text, l text) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.t_report(c)->'loads') x where x->>'id' = l $$;

set role authenticated;

-- ===== Company admin of Pilot Transporter =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000001a1', false);
select public.t_true('company admin works with control room rights', $$select public.my_role() = 'dispatcher' and public.my_real_role() = 'manager'$$);
select public.t_true('company admin is admin of own company only', $$select public.is_company_admin('10000000-0000-0000-0000-000000000001') and not public.is_company_admin('10000000-0000-0000-0000-0000000000a2')$$);
select public.t_true('company admin sees own loads', $$select count(*) >= 1 from loads where id = '20000000-0000-0000-0000-0000000000f1'$$);
select public.t_true('company admin does not see another company''s load', $$select count(*) = 0 from loads where transporter_id = '10000000-0000-0000-0000-0000000000a2'$$);
select public.t_true('company admin does not see another company''s trucks', $$select count(*) = 0 from trucks where company_id = '10000000-0000-0000-0000-0000000000a2'$$);
select public.t_true('company admin does not see another company''s driver pay', $$select count(*) = 0 from driver_details where company_id = '10000000-0000-0000-0000-0000000000a2'$$);
select public.t_true('company admin does not see another company''s people', $$select count(*) = 0 from profiles where company_id = '10000000-0000-0000-0000-0000000000a2'$$);
select public.t_true('company admin gets trip cost of own load', $$select public.trip_cost('20000000-0000-0000-0000-0000000000f1') is not null$$);
select public.t_true('company admin gets no trip cost for another company''s load', $$select public.trip_cost('20000000-0000-0000-0000-0000000000f2') is null$$);
select public.t_true('company report has own load with profit', $$select (r->>'revenue')::numeric = 25000 and (r->>'profit')::numeric = 25000 - (r->>'cost')::numeric from (select public.t_row('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-0000000000f1') r) x$$);
select public.t_true('report: on time, detention 2 h, POD turnaround 6 h', $$select (r->>'on_time')::boolean and (r->>'detention_h')::numeric = 2.0 and (r->>'pod_turnaround_h')::numeric = 6.0 from (select public.t_row('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-0000000000f1') r) x$$);
select public.t_true('report: truck and client named', $$select r->>'truck' = 'GP 11 AA' and r->>'client' = 'Pilot Client' from (select public.t_row('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-0000000000f1') r) x$$);
select public.t_fail('company admin cannot get another company''s report', $$select public.t_report('10000000-0000-0000-0000-0000000000a2')$$);
select public.t_fail('company admin cannot get a client''s report', $$select public.t_report('10000000-0000-0000-0000-000000000002')$$);
select public.t_ok('company admin edits own driver''s pay', $$insert into driver_details (driver_id, company_id, pay_per_day) values ('00000000-0000-0000-0000-0000000000e1','10000000-0000-0000-0000-000000000001', 900) on conflict (driver_id) do update set pay_per_day = 900$$);
select public.t_fail('company admin cannot edit another company''s driver', $$insert into driver_details (driver_id, company_id, pay_per_day) values ('00000000-0000-0000-0000-0000000002e1','10000000-0000-0000-0000-000000000001', 1)$$);
select public.t_true('company admin cannot change another company''s driver pay', $$with u as (update driver_details set pay_per_day = 1 where driver_id = '00000000-0000-0000-0000-0000000002e1' returning 1) select count(*) = 0 from u$$);
select public.t_ok('company admin edits own load (control room data)', $$update loads set notes = 'Gate 4' where id = '20000000-0000-0000-0000-0000000000f1'$$);
select public.t_true('company admin cannot edit another company''s load', $$with u as (update loads set notes = 'x' where id = '20000000-0000-0000-0000-0000000000f2' returning 1) select count(*) = 0 from u$$);
select public.t_ok('company admin adds a truck', $$insert into trucks (company_id, reg) values ('10000000-0000-0000-0000-000000000001','GP 33 CC')$$);
select public.t_fail('company admin cannot add a truck to another company', $$insert into trucks (company_id, reg) values ('10000000-0000-0000-0000-0000000000a2','GP 44 DD')$$);
select public.t_ok('company admin updates own name', $$update profiles set full_name = 'Pilot Boss Two' where id = auth.uid()$$);
select public.t_true('own name saved', $$select full_name = 'Pilot Boss Two' from profiles where id = auth.uid()$$);
select public.t_fail('company admin cannot make itself platform admin', $$update profiles set role = 'admin' where id = auth.uid()$$);
select public.t_fail('company admin cannot move itself to another company', $$update profiles set company_id = '10000000-0000-0000-0000-0000000000a2' where id = auth.uid()$$);
select public.t_true('company admin cannot change a driver''s profile directly', $$with u as (update profiles set full_name = 'x' where id = '00000000-0000-0000-0000-0000000000e1' returning 1) select count(*) = 0 from u$$);
select public.t_true('report has no other company''s loads', $$select bool_and(x->>'id' <> '20000000-0000-0000-0000-0000000000f2') from jsonb_array_elements(public.t_report('10000000-0000-0000-0000-000000000001')->'loads') x$$);
select public.t_fail('company admin cannot list subscribers', $$select * from public.admin_subscribers()$$);
select public.t_fail('company admin cannot run billing', $$select public.billing_create_due_invoices()$$);
select public.t_fail('company admin cannot unblock own account', $$select public.admin_account('10000000-0000-0000-0000-000000000001', 'unblock')$$);
select public.t_fail('company admin cannot change diesel prices', $$insert into fuel_prices (month, zone, diesel_50ppm) values ('2027-01-01','inland', 1)$$);
select public.t_fail('company admin cannot approve sign-ups', $$select public.admin_review_company('10000000-0000-0000-0000-0000000000a2', 'active', null)$$);
select public.t_ok('company admin messages own driver', $$select open_chat('00000000-0000-0000-0000-0000000000e1')$$);
select public.t_ok('company admin sends a message', $$insert into chat_messages (chat_id, sender_id, kind, body) values (public.t_chat('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1'), auth.uid(), 'text', 'Hi from the boss')$$);
select public.t_true('company admin talks as the control room', $$select sender_side = 'control' from chat_messages where body = 'Hi from the boss'$$);
select public.t_fail('company admin cannot message another company''s driver', $$select open_chat('00000000-0000-0000-0000-0000000002e1')$$);

-- ===== Control room of Pilot Transporter: no company figures =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_fail('control room cannot get the company report', $$select public.t_report('10000000-0000-0000-0000-000000000001')$$);
select public.t_true('control room is not company admin', $$select not public.is_company_admin('10000000-0000-0000-0000-000000000001')$$);

-- ===== Driver and client: no company figures =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_fail('driver cannot get the company report', $$select public.t_report('10000000-0000-0000-0000-000000000001')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_fail('client cannot get the transporter''s report', $$select public.t_report('10000000-0000-0000-0000-000000000001')$$);
select public.t_fail('client cannot get own company report', $$select public.t_report('10000000-0000-0000-0000-000000000002')$$);

-- ===== T2's company admin: sees T2 only =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002a1', false);
select public.t_true('T2 admin sees T2 load only', $$select count(*) = 1 and bool_and(transporter_id = '10000000-0000-0000-0000-0000000000a2') from loads$$);
select public.t_true('T2 admin report has only T2 loads', $$select jsonb_array_length(r->'loads') = 1 and r->'loads'->0->>'truck' = 'GP 22 BB' from (select public.t_report('10000000-0000-0000-0000-0000000000a2') r) x$$);
select public.t_fail('T2 admin cannot get Pilot report', $$select public.t_report('10000000-0000-0000-0000-000000000001')$$);
select public.t_true('T2 admin sees no Pilot people', $$select count(*) = 0 from profiles where company_id = '10000000-0000-0000-0000-000000000001'$$);
select public.t_true('T2 admin sees no Pilot documents', $$select count(*) = 0 from documents where company_id = '10000000-0000-0000-0000-000000000001'$$);
select public.t_true('T2 admin sees no Pilot load costs', $$select count(*) = 0 from load_costs lc join loads l on l.id = lc.load_id where l.transporter_id = '10000000-0000-0000-0000-000000000001'$$);
select public.t_true('T2 admin sees no Pilot chats', $$select count(*) = 0 from chats where transporter_id = '10000000-0000-0000-0000-000000000001'$$);

-- ===== TSN Kunye platform admin: every company =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1', false);
select public.t_true('platform admin stays admin', $$select public.my_role() = 'admin' and public.my_real_role() = 'admin'$$);
select public.t_ok('platform admin gets Pilot report', $$select public.t_report('10000000-0000-0000-0000-000000000001')$$);
select public.t_ok('platform admin gets T2 report', $$select public.t_report('10000000-0000-0000-0000-0000000000a2')$$);
select public.t_ok('platform admin can make someone company admin', $$update profiles set role = 'manager' where id = '00000000-0000-0000-0000-0000000001d2'$$);

-- ===== Bad periods =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000001a1', false);
select public.t_fail('report refuses a period over a year', $$select public.company_report('10000000-0000-0000-0000-000000000001', '2025-01-01', '2026-12-31')$$);
select public.t_fail('report refuses an upside-down period', $$select public.company_report('10000000-0000-0000-0000-000000000001', '2026-12-31', '2026-12-01')$$);

reset role;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
