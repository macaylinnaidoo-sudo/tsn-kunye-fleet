\set ON_ERROR_STOP 1
-- Driver offline mode. Runs after fuel_log_test.sql (Pilot Transporter 10..01: dispatcher d1, driver e1, truck 30..01).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
insert into loads (id, transporter_id, client_id, driver_id, truck_id, status, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, pickup_at, created_at)
values ('20000000-0000-0000-0000-0000000000a8','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',
        '00000000-0000-0000-0000-0000000000e1','30000000-0000-0000-0000-000000000001','assigned','Alrode',-26.3,28.1,'Durban',-29.85,31.0, now() - interval '1 day', now() - interval '2 days')
on conflict (id) do update set status = 'assigned', driver_id = excluded.driver_id;
delete from load_events where load_id = '20000000-0000-0000-0000-0000000000a8';

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_true('step sent 5 hours late keeps the driver''s time', $$select public.driver_step('20000000-0000-0000-0000-0000000000a8','at_pickup','arrived_pickup', now() - interval '5 hours', -26.3, 28.1, 'a0000000-0000-0000-0000-000000000001') = 'done'$$);
select public.t_true('event time is 5 hours ago, received now', $$select at < now() - interval '4 hours' and received_at > now() - interval '1 minute' from load_events where client_ref = 'a0000000-0000-0000-0000-000000000001'$$);
select public.t_true('job moved to at pickup', $$select status = 'at_pickup' from loads where id = '20000000-0000-0000-0000-0000000000a8'$$);
select public.t_true('same step sent again does nothing', $$select public.driver_step('20000000-0000-0000-0000-0000000000a8','at_pickup','arrived_pickup', now() - interval '5 hours', -26.3, 28.1, 'a0000000-0000-0000-0000-000000000001') = 'repeat'$$);
select public.t_true('still one arrival', $$select count(*) = 1 from load_events where load_id = '20000000-0000-0000-0000-0000000000a8' and type = 'arrived_pickup'$$);
select public.t_true('a later step cannot be dated before the previous one', $$select public.driver_step('20000000-0000-0000-0000-0000000000a8','in_transit','departed_pickup', now() - interval '6 hours', null, null, 'a0000000-0000-0000-0000-000000000002') = 'done'$$);
select public.t_true('departure moved up to the arrival time', $$select d.at >= a.at from load_events a, load_events d where a.client_ref = 'a0000000-0000-0000-0000-000000000001' and d.client_ref = 'a0000000-0000-0000-0000-000000000002'$$);
select public.t_true('an old arrival arriving late is ignored', $$select public.driver_step('20000000-0000-0000-0000-0000000000a8','at_pickup','arrived_pickup', now() - interval '4 hours', null, null, 'a0000000-0000-0000-0000-000000000003') = 'stale'$$);
select public.t_true('job not moved back', $$select status = 'in_transit' from loads where id = '20000000-0000-0000-0000-0000000000a8'$$);
select public.t_fail('driver cannot move a job back directly', $$update loads set status = 'at_pickup' where id = '20000000-0000-0000-0000-0000000000a8'$$);
select public.t_true('future time becomes now', $$select public.driver_step('20000000-0000-0000-0000-0000000000a8','at_drop','arrived_drop', now() + interval '3 hours', null, null, 'a0000000-0000-0000-0000-000000000004') = 'done'$$);
select public.t_true('stored at now, not in the future', $$select at <= now() from load_events where client_ref = 'a0000000-0000-0000-0000-000000000004'$$);
select public.t_ok('POD with the phone''s id', $$insert into pods (id, load_id, driver_id, receiver_name, created_at) values ('a0000000-0000-0000-0000-0000000000d0','20000000-0000-0000-0000-0000000000a8','00000000-0000-0000-0000-0000000000e1','J Dlamini', now() - interval '1 hour')$$);
select public.t_fail('the same POD again is refused (the phone treats this as sent)', $$insert into pods (id, load_id, driver_id, receiver_name) values ('a0000000-0000-0000-0000-0000000000d0','20000000-0000-0000-0000-0000000000a8','00000000-0000-0000-0000-0000000000e1','J Dlamini')$$);
select public.t_true('delivered step', $$select public.driver_step('20000000-0000-0000-0000-0000000000a8','delivered','delivered', now() - interval '1 hour', null, null, 'a0000000-0000-0000-0000-000000000005') = 'done'$$);
select public.t_true('delivered again is ignored', $$select public.driver_step('20000000-0000-0000-0000-0000000000a8','delivered','delivered', now(), null, null, 'a0000000-0000-0000-0000-000000000006') = 'stale'$$);
select public.t_ok('issue with a time 2 hours back', $$insert into issues (id, driver_id, kind, created_at) values ('a0000000-0000-0000-0000-0000000000e0','00000000-0000-0000-0000-0000000000e1','Delay', now() - interval '2 hours')$$);
select public.t_ok('issue claimed a week back', $$insert into issues (id, driver_id, kind, created_at) values ('a0000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e1','Delay', now() - interval '7 days')$$);
select public.t_true('times kept within 3 days', $$select bool_and(created_at > now() - interval '3 days 1 minute') and max(received_at) > now() - interval '1 minute' from issues where id in ('a0000000-0000-0000-0000-0000000000e0','a0000000-0000-0000-0000-0000000000e1')$$);
select public.t_ok('clock in offline', $$insert into shifts (id, driver_id, truck_id, started_at) values ('a0000000-0000-0000-0000-0000000000f0','00000000-0000-0000-0000-0000000000e1','30000000-0000-0000-0000-000000000001', now() - interval '9 hours')$$);
select public.t_ok('clock out with a time before the start', $$update shifts set ended_at = now() - interval '10 hours' where id = 'a0000000-0000-0000-0000-0000000000f0'$$);
select public.t_true('end time kept at or after start', $$select ended_at >= started_at from shifts where id = 'a0000000-0000-0000-0000-0000000000f0'$$);

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_fail('control room cannot send driver steps', $$select public.driver_step('20000000-0000-0000-0000-0000000000a8','delivered','delivered', now(), null, null, null)$$);
select public.t_true('control room sees which steps came in later', $$select count(*) >= 2 from load_events where load_id = '20000000-0000-0000-0000-0000000000a8' and received_at - at > interval '5 minutes'$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('other company''s driver step is stale, nothing moves', $$select count(*) = 0 from loads where id = '20000000-0000-0000-0000-0000000000a8'$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
select public.t_true('server can still set any time', $$with x as (insert into load_events (load_id, type, at) values ('20000000-0000-0000-0000-0000000000a8','note', now() - interval '10 days') returning at) select at < now() - interval '9 days' from x$$);
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
