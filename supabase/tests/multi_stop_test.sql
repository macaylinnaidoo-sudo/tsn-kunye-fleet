\set ON_ERROR_STOP 1
-- Multi-stop and repeat loads. Runs after driver_offline_test.sql (Pilot Transporter 10..01: dispatcher d1, driver e1,
-- truck 30..01; Pilot Client 10..02: client c1; T2 Haulage 10..a2: dispatcher 2d1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
delete from route_cache;
-- Johannesburg -> Kroonstad -> Bloemfontein, both legs looked up.
insert into route_cache (pickup_key, drop_key, km, minutes, source) values
  (public.route_key(-26.2041, 28.0473), public.route_key(-27.6505, 27.2340), 190.2, 140, 'truck'),
  (public.route_key(-27.6505, 27.2340), public.route_key(-29.0852, 26.1596), 215.8, 150, 'truck');
delete from loads where id in ('20000000-0000-0000-0000-0000000005a1','20000000-0000-0000-0000-0000000005a2');
delete from load_repeats;

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_ok('client books with a stop on the way', $$insert into loads (id, transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, via)
  values ('20000000-0000-0000-0000-0000000005a1','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','Johannesburg',-26.2041,28.0473,'Bloemfontein',-29.0852,26.1596,
  '[{"kind":"drop","name":"Kroonstad depot","lat":-27.6505,"lng":27.2340}]')$$);
select public.t_true('distance is both legs by road', $$select distance_km = 406.0 and distance_source = 'truck' and duration_min = 290 from loads where id = '20000000-0000-0000-0000-0000000005a1'$$);
select public.t_ok('stop with no looked-up leg', $$insert into loads (id, transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, via)
  values ('20000000-0000-0000-0000-0000000005a2','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','Johannesburg',-26.2041,28.0473,'Bloemfontein',-29.0852,26.1596,
  '[{"kind":"pickup","name":"Vereeniging","lat":-26.6731,"lng":27.9261}]')$$);
select public.t_true('unknown legs make the route an estimate', $$select distance_source = 'estimate' and duration_min is null and distance_km > 400 from loads where id = '20000000-0000-0000-0000-0000000005a2'$$);
select public.t_fail('a stop off the map is refused', $$insert into loads (transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, via)
  values ('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','A',-26.2,28.0,'B',-29.0,26.1,'[{"kind":"drop","name":"London","lat":51.5,"lng":-0.1}]')$$);
select public.t_fail('a stop without an address is refused', $$insert into loads (transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, via)
  values ('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','A',-26.2,28.0,'B',-29.0,26.1,'[{"kind":"drop","name":"","lat":-27.0,"lng":27.0}]')$$);
select public.t_fail('more than 8 stops refused', $$insert into loads (transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, via)
  select '10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','A',-26.2,28.0,'B',-29.0,26.1, jsonb_agg(jsonb_build_object('kind','drop','name','S'||g,'lat',-27.0,'lng',27.0)) from generate_series(1,9) g$$);
select public.t_ok('client changes the stops before it is assigned', $$update loads set via = '[]' where id = '20000000-0000-0000-0000-0000000005a2'$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
select public.t_true('price follows the new route', $$select distance_km = round((public.km_between(-26.2041,28.0473,-29.0852,26.1596) * 1.3)::numeric, 1) from loads where id = '20000000-0000-0000-0000-0000000005a2'$$);

-- The driver works through the stop.
update loads set driver_id = '00000000-0000-0000-0000-0000000000e1', truck_id = '30000000-0000-0000-0000-000000000001', status = 'assigned' where id = '20000000-0000-0000-0000-0000000005a1';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_true('stop step before leaving the pickup is stale', $$select public.driver_stop('20000000-0000-0000-0000-0000000005a1', 1, 'stop_arrived', now(), null, null, null) = 'stale'$$);
select public.t_true('arrive and leave pickup', $$select public.driver_step('20000000-0000-0000-0000-0000000005a1','at_pickup','arrived_pickup', now() - interval '3 hours', null, null, null) = 'done'
  and public.driver_step('20000000-0000-0000-0000-0000000005a1','in_transit','departed_pickup', now() - interval '150 minutes', null, null, null) = 'done'$$);
select public.t_true('arrived at stop 1', $$select public.driver_stop('20000000-0000-0000-0000-0000000005a1', 1, 'stop_arrived', now() - interval '1 hour', null, null, 'b0000000-0000-0000-0000-000000000001') = 'done'$$);
select public.t_true('same arrival again is a repeat', $$select public.driver_stop('20000000-0000-0000-0000-0000000005a1', 1, 'stop_arrived', now() - interval '1 hour', null, null, 'b0000000-0000-0000-0000-000000000001') = 'repeat'$$);
select public.t_true('a second arrival at the same stop is ignored', $$select public.driver_stop('20000000-0000-0000-0000-0000000005a1', 1, 'stop_arrived', now(), null, null, null) = 'stale'$$);
select public.t_true('done at stop 1', $$select public.driver_stop('20000000-0000-0000-0000-0000000005a1', 1, 'stop_done', now() - interval '30 minutes', null, null, null) = 'done'$$);
select public.t_true('stop 2 does not exist', $$select public.driver_stop('20000000-0000-0000-0000-0000000005a1', 2, 'stop_arrived', now(), null, null, null) = 'stale'$$);
select public.t_true('events carry the stop number', $$select count(*) = 2 from load_events where load_id = '20000000-0000-0000-0000-0000000005a1' and stop_no = 1$$);
select public.t_fail('driver cannot change the stops', $$update loads set via = '[]' where id = '20000000-0000-0000-0000-0000000005a1'$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_fail('control room cannot send driver stop steps', $$select public.driver_stop('20000000-0000-0000-0000-0000000005a1', 1, 'stop_done', now(), null, null, null)$$);

-- Repeats: every day of the week so the next 7 days always get loads.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_ok('client sets up a repeat', $$insert into load_repeats (id, company_id, template, weekdays, pickup_time, starts_on)
  select 'c0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002',
    jsonb_build_object('transporter_id','10000000-0000-0000-0000-000000000001','client_id','10000000-0000-0000-0000-000000000002','goods','Maize',
      'pickup_name','Johannesburg','pickup_lat',-26.2041,'pickup_lng',28.0473,'drop_name','Bloemfontein','drop_lat',-29.0852,'drop_lng',26.1596,
      'via','[{"kind":"drop","name":"Kroonstad depot","lat":-27.6505,"lng":27.2340}]'::jsonb, 'quoted_price', 1),
    array[1,4], '07:00', current_date$$);
select public.t_fail('client cannot make a repeat for another company', $$insert into load_repeats (company_id, template, weekdays, pickup_time) values ('10000000-0000-0000-0000-000000000001','{}', array[1], '07:00')$$);
select public.t_fail('weekdays must be real days', $$insert into load_repeats (company_id, template, weekdays, pickup_time) values ('10000000-0000-0000-0000-000000000002','{}', array[9], '07:00')$$);
select public.t_true('run books Mondays and Thursdays of the next 7 days', $$select public.repeat_loads_run() = 2$$);
select public.t_true('the booked loads: right days, 07:00 SAST, requested, with the stop', $$select count(*) = 2
  and bool_and(extract(dow from pickup_at at time zone 'Africa/Johannesburg') in (1,4)) and bool_and((pickup_at at time zone 'Africa/Johannesburg')::time = '07:00')
  and bool_and(status = 'requested') and bool_and(jsonb_array_length(via) = 1) and bool_and(distance_km = 406.0)
  from loads where repeat_id = 'c0000000-0000-0000-0000-000000000001'$$);
select public.t_true('client price comes from the rate card, not the template', $$select bool_and(quoted_price is distinct from 1) from loads where repeat_id = 'c0000000-0000-0000-0000-000000000001'$$);
select public.t_true('running again books nothing twice', $$select public.repeat_loads_run() = 0$$);
select public.t_ok('client stops the repeat', $$update load_repeats set active = false where id = 'c0000000-0000-0000-0000-000000000001'$$);
select public.t_ok('client cannot move it to another company (ignored)', $$update load_repeats set company_id = '10000000-0000-0000-0000-000000000001', active = true where id = 'c0000000-0000-0000-0000-000000000001'$$);
select public.t_true('still the client''s', $$select company_id = '10000000-0000-0000-0000-000000000002' from load_repeats where id = 'c0000000-0000-0000-0000-000000000001'$$);

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('another transporter sees no repeats', $$select count(*) = 0 from load_repeats$$);
select public.t_true('and books none of them', $$select public.repeat_loads_run() = 0$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_true('drivers see no repeats', $$select count(*) = 0 from load_repeats$$);

-- A broken repeat keeps the reason and does not stop the others.
reset role;
select set_config('request.jwt.claim.sub', '', false);
insert into load_repeats (id, company_id, created_by, template, weekdays, pickup_time, starts_on) values
  ('c0000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000d1',
   jsonb_build_object('transporter_id','10000000-0000-0000-0000-0000000000a2','goods','Coal','pickup_name','A','pickup_lat',-26.2,'pickup_lng',28.0,'drop_name','B','drop_lat',-29.0,'drop_lng',26.1), array[0,1,2,3,4,5,6], '08:00', current_date),
  ('c0000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000d1',
   jsonb_build_object('transporter_id','10000000-0000-0000-0000-000000000001','goods','Coal','pickup_name','A','pickup_lat',-26.2,'pickup_lng',28.0,'drop_name','B','drop_lat',-29.0,'drop_lng',26.1), array[0,1,2,3,4,5,6], '08:00', current_date);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);


select public.t_true('control room run books the good repeat', $$select public.repeat_loads_run() = 7$$);
select public.t_true('good repeat 7 loads, broken one none', $$select (select count(*) from loads where repeat_id = 'c0000000-0000-0000-0000-000000000003') = 7 and (select count(*) from loads where repeat_id = 'c0000000-0000-0000-0000-000000000002') = 0$$);
select public.t_true('broken repeat keeps the reason', $$select last_error is not null and made_until is null from load_repeats where id = 'c0000000-0000-0000-0000-000000000002'$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
delete from loads where repeat_id is not null;
delete from load_repeats;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
