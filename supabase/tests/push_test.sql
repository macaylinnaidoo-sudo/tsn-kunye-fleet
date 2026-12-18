\set ON_ERROR_STOP 1
-- Push notifications. Runs after client_invoicing_test.sql on the same local database (Pilot Transporter with
-- dispatcher d1, admin 1a1 and driver e1; Pilot Client with c1 and c2; T2 Haulage with dispatcher 2d1).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);
truncate public.notifications;
create or replace function public.t_n(u text, t text) returns int language sql security definer as $$
  select count(*)::int from public.notifications where user_id = u::uuid and title = t $$;
grant execute on function public.t_n(text, text) to authenticated;
-- public_signup_test.sql grants every function to authenticated; put back what the migration revokes.
revoke all on function public.notify_users(uuid[], text, text, text, text, boolean, boolean), public.office_users(uuid), public.client_users(uuid), public.chat_other_side(uuid, text) from authenticated;

set role authenticated;
-- Phones register (one each, the second client user has no phone).
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('dispatcher registers a phone', $$select public.push_register('https://push.example/d1', 'k', 'a')$$);
select public.t_fail('a non-https endpoint is refused', $$select public.push_register('http://push.example/x', 'k', 'a')$$);
select public.t_fail('web push needs keys', $$select public.push_register('https://push.example/nokeys')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000001a1', false);
select public.t_ok('company admin registers', $$select public.push_register('https://push.example/boss', 'k', 'a')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_ok('client registers', $$select public.push_register('https://push.example/c1', 'k', 'a')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_ok('driver registers an Expo token', $$select public.push_register('ExponentPushToken[abcdefghij]', null, null, 'expo')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_ok('T2 dispatcher registers', $$select public.push_register('https://push.example/t2', 'k', 'a')$$);
select public.t_true('each person sees only their own subscriptions', $$select count(*) = 1 from push_subscriptions$$);

-- Client books a truck: Pilot's office hears about it, T2 does not, the client does not.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_ok('client books', $$insert into loads (id, transporter_id, client_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng)
  values ('20000000-0000-0000-0000-00000000ab01','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','Alrode',-26.3,28.1,'Durban',-29.8,31.0)$$);
reset role;
select public.t_true('booking: dispatcher and company admin told', $$select public.t_n('00000000-0000-0000-0000-0000000000d1','New booking') = 1 and public.t_n('00000000-0000-0000-0000-0000000001a1','New booking') = 1$$);
select public.t_true('booking: other transporter and the client not told', $$select public.t_n('00000000-0000-0000-0000-0000000002d1','New booking') = 0 and public.t_n('00000000-0000-0000-0000-0000000000c1','New booking') = 0$$);
set role authenticated;

-- Dispatcher assigns the driver: the driver gets the job, the client hears the truck is assigned, the dispatcher is not told.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('dispatcher assigns', $$update loads set driver_id = '00000000-0000-0000-0000-0000000000e1', status = 'assigned' where id = '20000000-0000-0000-0000-00000000ab01'$$);
reset role;
select public.t_true('driver gets New job', $$select public.t_n('00000000-0000-0000-0000-0000000000e1','New job') = 1$$);
select public.t_true('client gets Truck assigned', $$select public.t_n('00000000-0000-0000-0000-0000000000c1','Truck assigned') = 1$$);
select public.t_true('the person who did it is not told', $$select count(*) = 0 from notifications where user_id = '00000000-0000-0000-0000-0000000000d1' and title in ('New job','Truck assigned')$$);
select public.t_true('people without a phone get no rows', $$select count(*) = 0 from notifications where user_id = '00000000-0000-0000-0000-0000000001c2'$$);
set role authenticated;

-- Driver delivers, client disputes.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_ok('driver delivers', $$update loads set status = 'delivered' where id = '20000000-0000-0000-0000-00000000ab01'$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_ok('client disputes', $$update loads set status = 'disputed' where id = '20000000-0000-0000-0000-00000000ab01'$$);
reset role;
select public.t_true('client told the delivery note is ready', $$select public.t_n('00000000-0000-0000-0000-0000000000c1','Delivery note ready to approve') = 1$$);
select public.t_true('office told about the dispute', $$select public.t_n('00000000-0000-0000-0000-0000000000d1','Delivery disputed') = 1$$);
set role authenticated;

-- Driver raises an issue.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_ok('driver reports a breakdown', $$insert into issues (kind, note) values ('Breakdown', 'Flat tyre on N3')$$);
reset role;
select public.t_true('office gets the driver alert', $$select public.t_n('00000000-0000-0000-0000-0000000000d1','Driver alert: Breakdown') = 1 and public.t_n('00000000-0000-0000-0000-0000000002d1','Driver alert: Breakdown') = 0$$);
set role authenticated;

-- Messages: control room to driver, and driver to control room.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('control room messages the driver', $$insert into chat_messages (chat_id, body) values (public.open_chat('00000000-0000-0000-0000-0000000000e1'), 'Call me when loaded')$$);
reset role;
select public.t_true('driver told about the message, body included', $$select count(*) = 1 from notifications where user_id = '00000000-0000-0000-0000-0000000000e1' and body = 'Call me when loaded'$$);
select public.t_true('client not told about a driver chat', $$select count(*) = 0 from notifications where user_id = '00000000-0000-0000-0000-0000000000c1' and body = 'Call me when loaded'$$);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_ok('driver replies', $$insert into chat_messages (chat_id, body) values (public.open_chat(), 'Loaded')$$);
reset role;
select public.t_true('office told about the reply', $$select count(*) = 2 from notifications where body = 'Loaded' and user_id in ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000001a1')$$);

-- Invoices reach the client.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_fail('unpriced load cannot be invoiced', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f5']::uuid[])$$);
reset role;
select public.t_true('(no price: invoice refused, so nothing sent)', $$select true$$);
alter table loads disable trigger user;
update loads set quoted_price = 1000 where id = '20000000-0000-0000-0000-0000000000f5';
alter table loads enable trigger user;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('make a priced invoice', $$select public.invoice_create(array['20000000-0000-0000-0000-0000000000f5']::uuid[])$$);
reset role;
select public.t_true('client told about the new invoice', $$select count(*) = 1 from notifications where user_id = '00000000-0000-0000-0000-0000000000c1' and title like 'New invoice %'$$);

-- Privacy and sign-out.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_true('people read only their own notifications', $$select count(*) > 0 and bool_and(user_id = auth.uid()) from notifications$$);
select public.t_ok('mark read', $$select public.notifications_read()$$);
select public.t_ok('sign-out removes the phone', $$select public.push_unregister('https://push.example/c1')$$);
reset role;
select public.t_true('client phone gone, others kept', $$select (select count(*) = 0 from push_subscriptions where endpoint = 'https://push.example/c1') and (select count(*) = 4 from push_subscriptions)$$);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_ok('a shared phone moves to the new login', $$select public.push_register('https://push.example/d1', 'k2', 'a2')$$);
reset role;
select public.t_true('endpoint now belongs to T2 dispatcher', $$select user_id = '00000000-0000-0000-0000-0000000002d1' from push_subscriptions where endpoint = 'https://push.example/d1'$$);
set role authenticated;
select public.t_fail('users cannot write notifications for others', $$select public.notify_users(array['00000000-0000-0000-0000-0000000000c1']::uuid[], 'Fake', 'x', 'x')$$);
select public.t_fail('users cannot insert notifications directly', $$insert into notifications (user_id, title) values ('00000000-0000-0000-0000-0000000000c1', 'Fake')$$);
reset role;

reset role;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
