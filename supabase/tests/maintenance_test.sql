\set ON_ERROR_STOP 1
-- Maintenance schedule. Runs after road_distance_test.sql (Pilot Transporter 10..01: dispatcher d1, admin 1a1, driver e1,
-- truck GP 99 MT made here; T2 Haulage: dispatcher 2d1; Pilot Client: c1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
truncate public.notifications;
delete from maintenance_plans; delete from odometer_readings;
insert into trucks (id, company_id, reg) values ('30000000-0000-0000-0000-00000000ab09','10000000-0000-0000-0000-000000000001','GP 99 MT') on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_ok('driver logs odometer in the daily check', $$insert into vehicle_checks (driver_id, truck_id, items, faults, odometer_km, created_at)
  values ('00000000-0000-0000-0000-0000000000e1','30000000-0000-0000-0000-00000000ab09','{}',0, 120000, now() - interval '2 days')$$);
select public.t_ok('a typo going backwards is ignored', $$insert into vehicle_checks (driver_id, truck_id, items, faults, odometer_km, created_at)
  values ('00000000-0000-0000-0000-0000000000e1','30000000-0000-0000-0000-00000000ab09','{}',0, 12000, now() - interval '1 day')$$);
select public.t_fail('driver cannot add a reading directly', $$insert into odometer_readings (truck_id, company_id, km) values ('30000000-0000-0000-0000-00000000ab09','10000000-0000-0000-0000-000000000001', 1)$$);
select public.t_fail('driver cannot see the plan list', $$select public.maintenance_due()$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
select public.t_true('one reading kept, from the check', $$select count(*) = 1 and min(km) = 120000 and min(source) = 'check' from odometer_readings$$);

-- A delivered load since the reading adds its road km.
insert into loads (id, transporter_id, client_id, truck_id, driver_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, status)
values ('20000000-0000-0000-0000-00000000e001','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-00000000ab09',
        '00000000-0000-0000-0000-0000000000e1','A',-26.2,28.0,'B',-26.6,28.4,'delivered');
alter table loads disable trigger loads_price; update loads set distance_km = 600 where id = '20000000-0000-0000-0000-00000000e001'; alter table loads enable trigger loads_price;
insert into load_events (load_id, type, at) values ('20000000-0000-0000-0000-00000000e001', 'delivered', now() - interval '1 hour');
select public.t_true('truck km = reading + delivered load km', $$select public.truck_km('30000000-0000-0000-0000-00000000ab09') = 120600$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('control room adds a service plan', $$insert into maintenance_plans (id, truck_id, company_id, name, every_km, every_days, last_km, last_on)
  values ('60000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-00000000ab09','10000000-0000-0000-0000-000000000001','Full service', 25000, 180, 96000, current_date - 100)$$);
select public.t_ok('and a brake inspection by date', $$insert into maintenance_plans (id, truck_id, company_id, name, every_days, last_on)
  values ('60000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-00000000ab09','10000000-0000-0000-0000-000000000001','Brake inspection', 90, current_date - 80)$$);
select public.t_ok('and a grease plan, fine for now', $$insert into maintenance_plans (id, truck_id, company_id, name, every_km, last_km)
  values ('60000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-00000000ab09','10000000-0000-0000-0000-000000000001','Grease and lube', 5000, 119000)$$);
select public.t_fail('a plan needs an interval', $$insert into maintenance_plans (truck_id, company_id, name) values ('30000000-0000-0000-0000-00000000ab09','10000000-0000-0000-0000-000000000001','Nothing')$$);
select public.t_true('service overdue by km (120 600 past 121 000? no: 96 000 + 25 000 = 121 000, 400 km to go = soon)', $$
  select x->>'state' = 'soon' and (x->>'km_left')::int = 400 from jsonb_array_elements(public.maintenance_due()) x where x->>'name' = 'Full service'$$);
select public.t_true('brakes due in 10 days = soon', $$select x->>'state' = 'soon' and (x->>'days_left')::int = 10 from jsonb_array_elements(public.maintenance_due()) x where x->>'name' = 'Brake inspection'$$);
select public.t_true('grease ok', $$select x->>'state' = 'ok' from jsonb_array_elements(public.maintenance_due()) x where x->>'name' = 'Grease and lube'$$);
select public.t_true('reminders: 2 due soon', $$select public.maintenance_reminders_run() = 2$$);
select public.t_true('no repeat on the next run', $$select public.maintenance_reminders_run() = 0$$);
select public.t_ok('office adds a reading', $$insert into odometer_readings (truck_id, company_id, km) values ('30000000-0000-0000-0000-00000000ab09','10000000-0000-0000-0000-000000000001', 121500)$$);
select public.t_true('service now overdue', $$select x->>'state' = 'overdue' and (x->>'km_left')::int = -500 from jsonb_array_elements(public.maintenance_due()) x where x->>'name' = 'Full service'$$);
select public.t_true('overdue reminder sent once', $$select public.maintenance_reminders_run() = 1 and public.maintenance_reminders_run() = 0$$);
select public.t_ok('mark the service done', $$select public.maintenance_done('60000000-0000-0000-0000-000000000001', current_date, 121520, 8450.50, 'Oil, filters, belts')$$);
select public.t_true('service ok again, next at 146 520', $$select x->>'state' = 'ok' and (x->>'next_km')::int = 146520 from jsonb_array_elements(public.maintenance_due()) x where x->>'name' = 'Full service'$$);
select public.t_true('log row with cost', $$select count(*) = 1 and sum(cost) = 8450.50 from maintenance_log$$);
select public.t_true('service odometer recorded', $$select (x->>'truck_km')::int = 121520 from jsonb_array_elements(public.maintenance_due()) x where x->>'name' = 'Full service'$$);
select public.t_ok('one-off repair logged without a plan', $$select public.maintenance_done(null, current_date - 1, null, 1200, 'Replaced a tail light', '30000000-0000-0000-0000-00000000ab09', 'Tail light')$$);
select public.t_fail('future date refused', $$select public.maintenance_done('60000000-0000-0000-0000-000000000002', current_date + 1)$$);
select public.t_fail('office cannot write the log directly', $$insert into maintenance_log (truck_id, company_id, name, done_on) values ('30000000-0000-0000-0000-00000000ab09','10000000-0000-0000-0000-000000000001','x', current_date)$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
select public.t_true('admin with a phone told about due soon and overdue', $$select count(*) filter (where title = 'GP 99 MT: Full service due soon') = 1
  and count(*) filter (where title = 'GP 99 MT: Full service is overdue' and email) = 1 from notifications where user_id = '00000000-0000-0000-0000-0000000001a1'$$);
select public.t_true('overdue also emailed to the dispatcher without a phone', $$select count(*) = 1 from notifications where user_id = '00000000-0000-0000-0000-0000000000d1' and email$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('other company sees no plans', $$select count(*) = 0 from maintenance_plans$$);
select public.t_fail('other company cannot read Pilot''s schedule', $$select public.maintenance_due('10000000-0000-0000-0000-000000000001')$$);
select public.t_fail('other company cannot mark Pilot''s plan done', $$select public.maintenance_done('60000000-0000-0000-0000-000000000002', current_date)$$);
select public.t_fail('other company cannot add a plan to Pilot''s truck', $$insert into maintenance_plans (truck_id, company_id, name, every_days) values ('30000000-0000-0000-0000-00000000ab09','10000000-0000-0000-0000-0000000000a2','x', 30)$$);
select public.t_true('other company''s run sends nothing', $$select public.maintenance_reminders_run() = 0$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_fail('client cannot run maintenance reminders', $$select public.maintenance_reminders_run()$$);
select public.t_true('client sees no readings', $$select count(*) = 0 from odometer_readings$$);
reset role;
select public.t_fail('truck_km not callable by users', $$set local role authenticated; select public.truck_km('30000000-0000-0000-0000-00000000ab09')$$);

select set_config('request.jwt.claim.sub', '', false);
delete from load_events where load_id = '20000000-0000-0000-0000-00000000e001';
delete from loads where id = '20000000-0000-0000-0000-00000000e001';
reset role;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
