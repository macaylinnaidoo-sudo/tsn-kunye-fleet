\set ON_ERROR_STOP 1
set client_min_messages = warning;
create table if not exists public.t_results (n serial, name text, ok boolean, detail text);
grant all on public.t_results to authenticated; grant all on sequence public.t_results_n_seq to authenticated;
create or replace function public.t_ok(name text, q text) returns void language plpgsql as $$
begin execute q; insert into public.t_results(name, ok) values (name, true);
exception when others then insert into public.t_results(name, ok, detail) values (name, false, sqlerrm); end $$;
create or replace function public.t_fail(name text, q text) returns void language plpgsql as $$
begin execute q; insert into public.t_results(name, ok, detail) values (name, false, 'should have failed');
exception when others then insert into public.t_results(name, ok, detail) values (name, true, sqlerrm); end $$;
create or replace function public.t_true(name text, q text) returns void language plpgsql as $$
declare v boolean; begin execute q into v; insert into public.t_results(name, ok, detail) values (name, coalesce(v,false), 'got ' || coalesce(v::text,'null'));
exception when others then insert into public.t_results(name, ok, detail) values (name, false, sqlerrm); end $$;
create or replace function public.t_cust() returns uuid language sql security definer as $$ select id from public.customers limit 1 $$;
grant execute on function public.t_ok(text, text), public.t_fail(text, text), public.t_true(text, text), public.t_cust() to authenticated;

-- fixtures (as superuser)
insert into auth.users (id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.co', now()),
 ('00000000-0000-0000-0000-0000000000d1','disp@pilot.co', now()),
 ('00000000-0000-0000-0000-0000000000c1','client@pilot.co', now()),
 ('00000000-0000-0000-0000-0000000000e1','driver1@drivers.tsnkunye.co.za', now()),
 ('00000000-0000-0000-0000-0000000000f1','newtrans@new.co', now()),
 ('00000000-0000-0000-0000-0000000000f2','newclient@new.co', now()),
 ('00000000-0000-0000-0000-0000000000f3','unconfirmed@new.co', null),
 ('00000000-0000-0000-0000-0000000000f4','second@new.co', now());
insert into companies (id, name, kind) values ('10000000-0000-0000-0000-000000000001','Pilot Transporter','transporter'),('10000000-0000-0000-0000-000000000002','Pilot Client','client'),('10000000-0000-0000-0000-000000000003','Other Client','client');
update profiles set role='admin' where id='00000000-0000-0000-0000-0000000000a1';
update profiles set role='dispatcher', company_id='10000000-0000-0000-0000-000000000001' where id='00000000-0000-0000-0000-0000000000d1';
update profiles set role='client', company_id='10000000-0000-0000-0000-000000000002' where id='00000000-0000-0000-0000-0000000000c1';
update profiles set role='driver', company_id='10000000-0000-0000-0000-000000000001' where id='00000000-0000-0000-0000-0000000000e1';
insert into loads (id, transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng)
 values ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','A',-26.1,28.0,'B',-26.2,28.1);

select public.t_true('only one link between profiles and companies (API embeds stay unambiguous)', $$select count(*) = 1 from pg_constraint where contype='f' and ((conrelid='public.companies'::regclass and confrelid='public.profiles'::regclass) or (conrelid='public.profiles'::regclass and confrelid='public.companies'::regclass))$$);
-- new login defaults
select public.t_true('new login has role pending', $$select role = 'pending' from profiles where id='00000000-0000-0000-0000-0000000000f1'$$);

set role authenticated;
-- pending user: no rights
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1', false);
select public.t_true('pending sees no other company', $$select count(*) = 0 from companies$$);
select public.t_true('pending sees no loads', $$select count(*) = 0 from loads$$);
select public.t_fail('pending cannot insert a vehicle check', $$insert into vehicle_checks (driver_id) values (auth.uid())$$);
select public.t_fail('pending cannot insert an issue', $$insert into issues (driver_id, kind) values (auth.uid(), 'x')$$);
select public.t_fail('pending cannot upload photos', $$insert into storage.objects (bucket_id, name) values ('photos', auth.uid()::text || '/a.jpg')$$);
select public.t_true('pending gets no AI', $$select not public.ai_take('chat')$$);
select public.t_fail('pending cannot make itself admin', $$update profiles set role='admin' where id = auth.uid()$$);
select public.t_fail('register needs latest terms', $$select public.register_company('transporter','New Trans','New Person','+27821234567','old')$$);
select public.t_fail('register rejects bad phone', $$select public.register_company('transporter','New Trans','New Person','0821','2026-12-11')$$);
select public.t_fail('register rejects admin kind', $$select public.register_company('admin','New Trans','New Person','+27821234567','2026-12-11')$$);
select public.t_ok('transporter registers', $$select public.register_company('transporter','New Trans','New Person','+27821234567','2026-12-11')$$);
select public.t_fail('cannot register twice', $$select public.register_company('client','Another','New Person','+27821234567','2026-12-11')$$);
select public.t_true('now company admin of pending company', $$select p.role='manager' and c.status='pending' and p.popia_consent_at is not null from profiles p join companies c on c.id=p.company_id where p.id=auth.uid()$$);
select public.t_true('pending transporter sees only itself', $$select count(*) = 1 from companies$$);
select public.t_fail('pending transporter cannot add truck', $$insert into trucks (company_id, reg) values (my_company(), 'NEW 1 GP')$$);
select public.t_ok('pending transporter can add own customer', $$insert into customers (transporter_id, name) values (my_company(), 'Farm Co')$$);
select public.t_fail('pending transporter cannot create load', $$insert into loads (transporter_id, customer_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) select my_company(), (select id from customers limit 1), 'A',-26.1,28.0,'B',-26.2,28.1$$);
select public.t_fail('pending company cannot rename itself', $$update companies set name='Hacked' where id = my_company()$$);
select public.t_fail('pending company cannot approve itself', $$update companies set status='active' where id = my_company()$$);
select public.t_fail('dispatcher cannot call admin review', $$select public.admin_review_company(my_company(), 'active')$$);
select public.t_true('pending company gets no AI POD checks', $$select not public.ai_take('pod')$$);

-- unconfirmed email
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f3', false);
select public.t_fail('unconfirmed email cannot register', $$select public.register_company('client','Unconf','Un Person','+27821234567','2026-12-11')$$);
-- duplicate name
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f4', false);
select public.t_fail('duplicate company name blocked', $$select public.register_company('transporter','new trans','Dup Person','+27821234567','2026-12-11')$$);
-- driver email
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_fail('driver cannot register a company', $$select public.register_company('client','Drv Co','Drv','+27821234567','2026-12-11')$$);
select public.t_ok('driver can still insert vehicle check', $$insert into vehicle_checks (driver_id) values (auth.uid())$$);
select public.t_true('driver sees load companies', $$select count(*) = 2 from companies$$);

-- new client registers
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f2', false);
select public.t_ok('client registers', $$select public.register_company('client','New Client','Client Person','+27831234567','2026-12-11')$$);
select public.t_true('pending client sees no transporters', $$select count(*) = 1 from companies$$);

-- admin approves
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1', false);
select public.t_ok('admin approves transporter', $$select public.admin_review_company((select id from companies where name='New Trans'), 'active')$$);
select public.t_ok('admin approves client', $$select public.admin_review_company((select id from companies where name='New Client'), 'active', 'checked CIPC')$$);
select public.t_true('admin sees all companies', $$select count(*) = 5 from companies$$);

-- approved transporter
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1', false);
select public.t_true('approved transporter still sees only itself (no client list)', $$select count(*) = 1 from companies$$);
select public.t_ok('approved transporter adds truck', $$insert into trucks (company_id, reg) values (my_company(), 'NEW 1 GP')$$);
select public.t_ok('load for own customer', $$insert into loads (transporter_id, customer_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) select my_company(), (select id from customers limit 1), 'A',-26.1,28.0,'B',-26.2,28.1$$);
select public.t_fail('cannot book for unlinked platform client', $$insert into loads (transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) values (my_company(), '10000000-0000-0000-0000-000000000002', 'A',-26.1,28.0,'B',-26.2,28.1)$$);
select public.t_true('ai pod allowed once approved', $$select public.ai_take('pod')$$);
reset role;
update loads set status='delivered' where customer_id is not null;
set role authenticated;
select public.t_ok('control room closes own-customer load', $$update loads set status='approved' where customer_id is not null$$);
select public.t_true('own-customer load closed', $$select count(*) = 1 from loads where customer_id is not null and status='approved'$$);

-- pilot dispatcher
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_true('pilot dispatcher sees own + linked client, not other client/new companies', $$select array_agg(name order by name) = array['Pilot Client','Pilot Transporter'] from companies$$);
select public.t_fail('cannot use another transporters customer', $$insert into loads (transporter_id, customer_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) values (my_company(), (select public.t_cust()), 'A',-26.1,28.0,'B',-26.2,28.1)$$);
select public.t_true('pilot dispatcher cannot see other transporters customers', $$select count(*) = 0 from customers$$);
select public.t_ok('pilot dispatcher books for linked client', $$insert into loads (transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) values (my_company(), '10000000-0000-0000-0000-000000000002', 'A',-26.1,28.0,'B',-26.2,28.1)$$);
reset role; update loads set status='delivered' where id='20000000-0000-0000-0000-000000000001'; set role authenticated;
select public.t_fail('dispatcher still cannot approve platform client load', $$update loads set status='approved' where id='20000000-0000-0000-0000-000000000001'$$);

-- pilot client
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_true('client sees active transporters incl. new approved one', $$select array_agg(name order by name) = array['New Trans','Pilot Client','Pilot Transporter'] from companies$$);
select public.t_fail('client cannot fake a driver event', $$insert into load_events (load_id, type) values ('20000000-0000-0000-0000-000000000001', 'arrived_drop')$$);
select public.t_ok('client books new approved transporter', $$insert into loads (transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) select (select id from companies where name='New Trans'), my_company(), 'A',-26.1,28.0,'B',-26.2,28.1$$);
select public.t_fail('client cannot set a customer on a load', $$update loads set customer_id = gen_random_uuid() where client_id = my_company() and status='requested'$$);
select public.t_ok('client approves delivery', $$update loads set status='approved' where id='20000000-0000-0000-0000-000000000001'$$);

-- once a client has booked, the new transporter sees and can book for that client
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1', false);
select public.t_true('new transporter now sees the client that booked it', $$select count(*) = 2 from companies$$);
select public.t_ok('new transporter can now book for that client', $$insert into loads (transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng) values (my_company(), '10000000-0000-0000-0000-000000000002', 'A',-26.1,28.0,'B',-26.2,28.1)$$);

-- AI cap
reset role; update platform_settings set ai_chat_per_day = 2; set role authenticated;
select public.t_true('chat 1', $$select public.ai_take('chat')$$);
select public.t_true('chat 2', $$select public.ai_take('chat')$$);
select public.t_true('chat 3 blocked by cap', $$select not public.ai_take('chat')$$);

-- sign-ups paused and daily cap
reset role; update platform_settings set signup_open=false;
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-0000000000f5','late@new.co', now());
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f5', false);
select public.t_fail('sign-ups paused', $$select public.register_company('client','Late Co','Late Person','+27821234567','2026-12-11')$$);
reset role; update platform_settings set signup_open=true, max_signups_per_day=2; set role authenticated;
select public.t_fail('daily sign-up cap', $$select public.register_company('client','Late Co','Late Person','+27821234567','2026-12-11')$$);
reset role; update platform_settings set max_signups_per_day=25, signup_needs_approval=false; set role authenticated;
select public.t_ok('instant approval when setting off', $$select public.register_company('client','Late Co','Late Person','+27821234567','2026-12-11')$$);
select public.t_true('company active at once', $$select status='active' from companies where id = my_company()$$);
reset role;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
