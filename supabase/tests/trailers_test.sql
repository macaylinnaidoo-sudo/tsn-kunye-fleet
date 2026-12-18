\set ON_ERROR_STOP 1
-- Trailers. Runs after maintenance_test.sql (Pilot Transporter 10..01: dispatcher d1, driver e1, truck 30..01;
-- T2 Haulage 10..a2: dispatcher 2d1; Pilot Client 10..02: c1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
insert into trailers (id, company_id, reg, kind) values ('70000000-0000-0000-0000-0000000000b2','10000000-0000-0000-0000-0000000000a2','T2 TR 1','Tautliner');

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('control room adds a trailer', $$insert into trailers (id, company_id, reg, kind, capacity_t) values ('70000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','GP 11 TR','Flatbed', 34)$$);
select public.t_ok('and a second one', $$insert into trailers (id, company_id, reg, kind) values ('70000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','GP 12 TR','Flatbed')$$);
select public.t_fail('same reg twice refused', $$insert into trailers (company_id, reg) values ('10000000-0000-0000-0000-000000000001','GP 11 TR')$$);
select public.t_fail('cannot add a trailer to another company', $$insert into trailers (company_id, reg) values ('10000000-0000-0000-0000-0000000000a2','X 1')$$);
select public.t_true('sees only own trailers', $$select count(*) = 2 from trailers$$);
select public.t_ok('pairs a trailer with a truck', $$update trucks set default_trailer_id = '70000000-0000-0000-0000-000000000001' where id = '30000000-0000-0000-0000-000000000001'$$);
select public.t_fail('cannot pair another company''s trailer', $$update trucks set default_trailer_id = '70000000-0000-0000-0000-0000000000b2' where id = '30000000-0000-0000-0000-000000000001'$$);
select public.t_ok('load with an interlink pair', $$insert into loads (id, transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, truck_id, trailer_id, trailer2_id)
  values ('20000000-0000-0000-0000-00000000f701','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','A',-26.2,28.0,'B',-26.6,28.4,
          '30000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000002')$$);
select public.t_fail('same trailer twice refused', $$update loads set trailer2_id = trailer_id where id = '20000000-0000-0000-0000-00000000f701'$$);
select public.t_fail('another company''s trailer refused', $$update loads set trailer2_id = '70000000-0000-0000-0000-0000000000b2' where id = '20000000-0000-0000-0000-00000000f701'$$);
select public.t_ok('drop the first trailer', $$update loads set trailer_id = null where id = '20000000-0000-0000-0000-00000000f701'$$);
select public.t_true('second trailer moves up to first', $$select trailer_id = '70000000-0000-0000-0000-000000000002' and trailer2_id is null from loads where id = '20000000-0000-0000-0000-00000000f701'$$);
-- Trailer maintenance goes by date.
select public.t_ok('trailer licence disc plan', $$insert into maintenance_plans (id, trailer_id, company_id, name, every_days, last_on)
  values ('60000000-0000-0000-0000-0000000000f1','70000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Licence disc renewal', 365, current_date - 360)$$);
select public.t_fail('trailer plans cannot use km', $$insert into maintenance_plans (trailer_id, company_id, name, every_km) values ('70000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','x', 5000)$$);
select public.t_fail('a plan is for a truck or a trailer, not both', $$insert into maintenance_plans (truck_id, trailer_id, company_id, name, every_days) values ('30000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','x', 30)$$);
select public.t_true('trailer plan due soon, with its reg', $$select x->>'state' = 'soon' and x->>'reg' = 'GP 11 TR' and x->>'truck_km' is null
  from jsonb_array_elements(public.maintenance_due()) x where x->>'id' = '60000000-0000-0000-0000-0000000000f1'$$);
select public.t_ok('mark the trailer plan done (km ignored)', $$select public.maintenance_done('60000000-0000-0000-0000-0000000000f1', current_date, 999, 650)$$);
select public.t_true('logged against the trailer', $$select count(*) = 1 and bool_and(km is null and truck_id is null) from maintenance_log where trailer_id = '70000000-0000-0000-0000-000000000001'$$);
select public.t_ok('one-off trailer repair', $$select public.maintenance_done(null, current_date, null, 300, null, null, 'Mudflap', '70000000-0000-0000-0000-000000000002')$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_true('client sees the trailer on its load', $$select count(*) = 1 from trailers$$);
select public.t_fail('client cannot change trailers', $$update trailers set reg = 'X' where id = '70000000-0000-0000-0000-000000000002' returning 1/0$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('other company sees only its own trailer', $$select count(*) = 1 and min(reg) = 'T2 TR 1' from trailers$$);
select public.t_fail('other company cannot log work on Pilot''s trailer', $$select public.maintenance_done(null, current_date, null, 1, null, null, 'x', '70000000-0000-0000-0000-000000000002')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_fail('driver cannot add a trailer', $$insert into trailers (company_id, reg) values ('10000000-0000-0000-0000-000000000001','D 1')$$);
reset role;
select set_config('request.jwt.claim.sub', '', false);
delete from loads where id = '20000000-0000-0000-0000-00000000f701';
update trucks set default_trailer_id = null;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
