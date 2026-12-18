\set ON_ERROR_STOP 1
-- Fuel log. Runs after trailers_test.sql (Pilot Transporter 10..01: dispatcher d1, driver e1, truck 30..01;
-- T2 Haulage 10..a2: dispatcher 2d1; Pilot Client: c1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
insert into trucks (id, company_id, reg) values ('30000000-0000-0000-0000-00000000fe01','10000000-0000-0000-0000-000000000001','GP 77 FL') on conflict do nothing;
insert into truck_details (truck_id, company_id, l_per_100km) values ('30000000-0000-0000-0000-00000000fe01','10000000-0000-0000-0000-000000000001', 35)
  on conflict (truck_id) do update set l_per_100km = 35;

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_ok('driver logs a full fill', $$insert into fuel_fills (company_id, truck_id, driver_id, filled_at, litres, amount, odometer_km, station)
  values ('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-00000000fe01','00000000-0000-0000-0000-0000000000e1', now() - interval '2 days', 400, 9000, 200000, 'Engen Alrode')$$);
select public.t_ok('second full fill 1 000 km later', $$insert into fuel_fills (company_id, truck_id, driver_id, filled_at, litres, amount, odometer_km)
  values ('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-00000000fe01','00000000-0000-0000-0000-0000000000e1', now() - interval '1 day', 420, 9450, 201000)$$);
select public.t_fail('driver cannot log for someone else', $$insert into fuel_fills (company_id, truck_id, driver_id, litres) values ('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-00000000fe01','00000000-0000-0000-0000-0000000000d1', 10)$$);
select public.t_fail('driver cannot back-date a week', $$insert into fuel_fills (company_id, truck_id, driver_id, filled_at, litres) values ('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-00000000fe01','00000000-0000-0000-0000-0000000000e1', now() - interval '7 days', 10)$$);
select public.t_fail('driver cannot log for another company''s truck', $$insert into fuel_fills (company_id, truck_id, driver_id, litres) values ('10000000-0000-0000-0000-0000000000a2','30000000-0000-0000-0000-00000000fe01','00000000-0000-0000-0000-0000000000e1', 10)$$);
select public.t_ok('driver cannot change a fill (silently ignored)', $$update fuel_fills set litres = 1 where driver_id = '00000000-0000-0000-0000-0000000000e1'$$);
select public.t_true('driver sees own fills', $$select count(*) = 2 and min(litres) = 400 from fuel_fills$$);
select public.t_fail('driver cannot see the summary', $$select public.fuel_summary('10000000-0000-0000-0000-000000000001', current_date - 30, current_date)$$);

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('office adds a fill that looks odd', $$insert into fuel_fills (company_id, truck_id, filled_at, litres, amount, source, full_tank)
  values ('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-00000000fe01', now() - interval '12 hours', 1500, 31000, 'office', false)$$);
select public.t_true('summary: 3 fills, 2 320 litres, 49 450 spent', $$select (x->>'fills')::int = 3 and (x->>'litres')::numeric = 2320 and (x->>'spend')::numeric = 49450
  from jsonb_array_elements(public.fuel_summary('10000000-0000-0000-0000-000000000001', current_date - 30, current_date)) x where x->>'reg' = 'GP 77 FL'$$);
select public.t_true('real consumption 42 L/100 km over 1 000 km, over the 35 planned', $$select (x->>'actual')::numeric = 42 and (x->>'km')::int = 1000 and (x->>'over_plan')::boolean
  from jsonb_array_elements(public.fuel_summary('10000000-0000-0000-0000-000000000001', current_date - 30, current_date)) x where x->>'reg' = 'GP 77 FL'$$);
select public.t_true('the 1 500 litre fill is flagged', $$select (x->>'odd_fills')::int >= 1
  from jsonb_array_elements(public.fuel_summary('10000000-0000-0000-0000-000000000001', current_date - 30, current_date)) x where x->>'reg' = 'GP 77 FL'$$);
select public.t_ok('office corrects the odd fill', $$update fuel_fills set litres = 150, amount = 3100 where litres = 1500$$);
select public.t_true('corrected', $$select count(*) = 1 from fuel_fills where litres = 150$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
select public.t_true('fill odometers became readings', $$select count(*) = 2 and max(km) = 201000 from odometer_readings where truck_id = '30000000-0000-0000-0000-00000000fe01' and source = 'fuel'$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('other company sees none', $$select count(*) = 0 from fuel_fills$$);
select public.t_fail('other company cannot read the summary', $$select public.fuel_summary('10000000-0000-0000-0000-000000000001', current_date - 30, current_date)$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_true('client sees none', $$select count(*) = 0 from fuel_fills$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
