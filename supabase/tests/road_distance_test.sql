\set ON_ERROR_STOP 1
-- Dependable road distance. Runs after document_reminders_test.sql (Pilot Transporter 10..01 with dispatcher d1,
-- Pilot Client 10..02 with client c1, driver e1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
delete from route_cache;
insert into route_cache (pickup_key, drop_key, km, minutes, source) values (public.route_key(-26.2041, 28.0473), public.route_key(-29.8587, 31.0218), 568.4, 355, 'truck');

select public.t_true('route key rounds to 3 decimals', $$select public.route_key(-26.20415, 28.04726) = '-26.204,28.047' and public.route_key(-26.20449, 28.0) = '-26.204,28.000'$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_fail('client cannot read the route cache', $$select * from route_cache$$);
select public.t_fail('client cannot write the route cache', $$insert into route_cache values ('-26.000,28.000','-29.000,31.000', 1, 1, 'truck')$$);
-- The app sends a made-up distance and source; the database uses the cached road distance instead.
select public.t_ok('client books Johannesburg to Durban', $$insert into loads (id, transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, distance_km, distance_source)
  values ('20000000-0000-0000-0000-00000000d001','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','Johannesburg',-26.20415,28.04731,'Durban',-29.85868,31.02184, 1400, 'manual')$$);
select public.t_ok('client books a lane with no cached route', $$insert into loads (id, transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, distance_km)
  values ('20000000-0000-0000-0000-00000000d002','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','Pretoria',-25.7461,28.1881,'Polokwane',-23.9045,29.4689, 20)$$);
reset role;
select public.t_true('cached truck route used, app distance ignored', $$select distance_km = 568.4 and distance_source = 'truck' and duration_min = 355 from loads where id = '20000000-0000-0000-0000-00000000d001'$$);
select public.t_true('no route: straight line x 1.3, marked estimate', $$select distance_source = 'estimate' and duration_min is null
  and distance_km = round((public.km_between(-25.7461,28.1881,-23.9045,29.4689) * 1.3)::numeric, 1) from loads where id = '20000000-0000-0000-0000-00000000d002'$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
update loads set distance_km = 900 where id = '20000000-0000-0000-0000-00000000d001';
reset role;
select public.t_true('client cannot change the distance', $$select distance_km = 568.4 and distance_source = 'truck' from loads where id = '20000000-0000-0000-0000-00000000d001'$$);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('control room corrects the distance', $$update loads set distance_km = 600 where id = '20000000-0000-0000-0000-00000000d001'$$);
reset role;
select public.t_true('hand correction kept and marked manual', $$select distance_km = 600 and distance_source = 'manual' from loads where id = '20000000-0000-0000-0000-00000000d001'$$);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
update loads set distance_km = 5000 where id = '20000000-0000-0000-0000-00000000d001';
update loads set distance_source = 'truck' where id = '20000000-0000-0000-0000-00000000d001';
reset role;
select public.t_true('silly correction and fake source refused', $$select distance_km = 600 and distance_source = 'manual' from loads where id = '20000000-0000-0000-0000-00000000d001'$$);

-- Route found later: moving the pickup re-reads the cache.
insert into route_cache (pickup_key, drop_key, km, minutes, source) values (public.route_key(-25.7461,28.1881), public.route_key(-23.9045,29.4689), 271.0, 170, 'car');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
update loads set pickup_lat = -25.74612 where id = '20000000-0000-0000-0000-00000000d002';
reset role;
select public.t_true('new address picks up the cached route', $$select distance_km = 271.0 and distance_source = 'car' and duration_min = 170 from loads where id = '20000000-0000-0000-0000-00000000d002'$$);
select public.t_true('price follows the road distance', $$select quoted_price is not distinct from (select price from public.quote_price(transporter_id, client_id, 271.0, weight_t))
  from loads where id = '20000000-0000-0000-0000-00000000d002'$$);
select public.t_fail('price trigger not callable', $$select public.price_load()$$);

delete from loads where id in ('20000000-0000-0000-0000-00000000d001','20000000-0000-0000-0000-00000000d002');
reset role;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
