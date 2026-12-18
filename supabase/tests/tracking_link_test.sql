\set ON_ERROR_STOP 1
-- Tracking link for receivers. Runs after multi_stop_test.sql (Pilot Transporter 10..01: dispatcher d1, driver e1;
-- Pilot Client 10..02: client c1; T2 Haulage 10..a2: dispatcher 2d1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
delete from loads where id = '20000000-0000-0000-0000-0000000007a1';
insert into loads (id, transporter_id, client_id, driver_id, truck_id, status, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, goods, po_number, via)
values ('20000000-0000-0000-0000-0000000007a1','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000e1',
  '30000000-0000-0000-0000-000000000001','in_transit','Johannesburg',-26.2041,28.0473,'Bloemfontein DC',-29.0852,26.1596,'Maize','PO-9',
  '[{"kind":"drop","name":"Secret other customer, 4 Main Rd","lat":-27.6505,"lng":27.2340}]');
insert into driver_locations (driver_id, lat, lng, updated_at) values ('00000000-0000-0000-0000-0000000000e1', -26.81234, 27.81234, now())
  on conflict (driver_id) do update set lat = excluded.lat, lng = excluded.lng, updated_at = now();

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_fail('driver cannot make a link', $$select public.tracking_link('20000000-0000-0000-0000-0000000007a1')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_fail('another transporter cannot make a link', $$select public.tracking_link('20000000-0000-0000-0000-0000000007a1')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_true('client makes a link: 64 hex characters', $$select public.tracking_link('20000000-0000-0000-0000-0000000007a1') ~ '^[0-9a-f]{64}$'$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_true('control room gets the same link', $$select public.tracking_link('20000000-0000-0000-0000-0000000007a1') = (select token from load_tracking where load_id = '20000000-0000-0000-0000-0000000007a1')$$);
select public.t_fail('signed-in users cannot call the public lookup', $$select public.track_load((select token from load_tracking limit 1))$$);
select public.t_fail('nobody writes the table directly', $$insert into load_tracking (load_id, token) values ('20000000-0000-0000-0000-0000000007a1', 'x')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('another transporter cannot see the link', $$select count(*) = 0 from load_tracking$$);

reset role;
select set_config('request.jwt.claim.sub', '', false);
select public.t_true('only the service role can look up a link', $$select has_function_privilege('service_role', 'public.track_load(text)', 'execute') and not has_function_privilege('anon', 'public.track_load(text)', 'execute') and not has_function_privilege('authenticated', 'public.track_load(text)', 'execute')$$);
select public.t_true('page data: status, drop-off, rough position, arrival time', $$select x->>'status' = 'in_transit' and x->>'drop_name' = 'Bloemfontein DC'
  and (x->'position'->>'lat')::numeric = -26.812 and (x->>'eta_min')::int > 60 and (x->>'stops_before')::int = 1
  from (select public.track_load((select token from load_tracking where load_id = '20000000-0000-0000-0000-0000000007a1')) x) q$$);
select public.t_true('no driver, truck, price or other stop addresses', $$select x::text not like '%Secret other customer%' and not (x ? 'driver_id') and not (x ? 'quoted_price')
  and x::text not like '%GP 42%' and not (x ? 'via')
  from (select public.track_load((select token from load_tracking where load_id = '20000000-0000-0000-0000-0000000007a1')) x) q$$);
select public.t_true('unknown or malformed token gives nothing', $$select public.track_load(repeat('a', 64)) is null and public.track_load('abc') is null and public.track_load(null) is null$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_ok('client turns the link off', $$select public.tracking_off('20000000-0000-0000-0000-0000000007a1')$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
select public.t_true('turned-off link shows nothing', $$select public.track_load(token) is null from load_tracking where load_id = '20000000-0000-0000-0000-0000000007a1'$$);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
create temp table old_tok as select token from load_tracking where load_id = '20000000-0000-0000-0000-0000000007a1';
grant select on old_tok to authenticated;
select public.t_true('making it again gives a new link', $$select public.tracking_link('20000000-0000-0000-0000-0000000007a1') <> (select token from old_tok)$$);
select public.t_true('and it is on', $$select revoked_at is null from load_tracking where load_id = '20000000-0000-0000-0000-0000000007a1'$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
insert into load_events (load_id, type, at) values ('20000000-0000-0000-0000-0000000007a1', 'delivered', now() - interval '1 day');
update loads set status = 'delivered' where id = '20000000-0000-0000-0000-0000000007a1';
select public.t_true('after delivery: delivered time, no map', $$select x->>'delivered_at' is not null and x->'position' = 'null'::jsonb from (select public.track_load(token) x from load_tracking where load_id = '20000000-0000-0000-0000-0000000007a1') q$$);
update load_events set at = now() - interval '4 days' where load_id = '20000000-0000-0000-0000-0000000007a1' and type = 'delivered';
select public.t_true('3 days after delivery the link has expired', $$select public.track_load(token) is null from load_tracking where load_id = '20000000-0000-0000-0000-0000000007a1'$$);
update loads set status = 'cancelled' where id = '20000000-0000-0000-0000-0000000007a1';
delete from load_events where load_id = '20000000-0000-0000-0000-0000000007a1';
select public.t_true('cancelled load says so, nothing else', $$select x->>'status' = 'cancelled' and not (x ? 'drop_name') from (select public.track_load(token) x from load_tracking where load_id = '20000000-0000-0000-0000-0000000007a1') q$$);
delete from loads where id = '20000000-0000-0000-0000-0000000007a1';
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
