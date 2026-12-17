\set ON_ERROR_STOP 1
-- Messages and calls. Runs after public_signup_test.sql on the same local database (uses its helpers).
set client_min_messages = warning;
reset role;
truncate public.t_results;
select set_config('request.jwt.claim.sub', '', false);

-- Fixtures: Pilot Transporter (T1) works with Pilot Client (C1) through a load.
-- Second transporter T2 with its own control room and driver; client C9 works with nobody.
insert into auth.users (id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000001d2','disp2@pilot.co', now()),
 ('00000000-0000-0000-0000-0000000001c2','client2@pilot.co', now()),
 ('00000000-0000-0000-0000-0000000002d1','disp@t2.co', now()),
 ('00000000-0000-0000-0000-0000000002e1','driver@t2.co', now()),
 ('00000000-0000-0000-0000-0000000009c1','lonely@c9.co', now());
insert into companies (id, name, kind) values
 ('10000000-0000-0000-0000-0000000000a2','T2 Haulage','transporter'),
 ('10000000-0000-0000-0000-0000000000c9','Lonely Client','client');
update profiles set role='dispatcher', full_name='Second Dispatcher', company_id='10000000-0000-0000-0000-000000000001' where id='00000000-0000-0000-0000-0000000001d2';
update profiles set role='client', full_name='Client Two', company_id='10000000-0000-0000-0000-000000000002' where id='00000000-0000-0000-0000-0000000001c2';
update profiles set role='dispatcher', full_name='T2 Dispatcher', company_id='10000000-0000-0000-0000-0000000000a2' where id='00000000-0000-0000-0000-0000000002d1';
update profiles set role='driver', full_name='T2 Driver', company_id='10000000-0000-0000-0000-0000000000a2' where id='00000000-0000-0000-0000-0000000002e1';
update profiles set role='client', full_name='Lonely', company_id='10000000-0000-0000-0000-0000000000c9' where id='00000000-0000-0000-0000-0000000009c1';
update profiles set full_name='Dee Dispatcher' where id='00000000-0000-0000-0000-0000000000d1';
update profiles set full_name='Eddie Driver' where id='00000000-0000-0000-0000-0000000000e1';
update profiles set full_name='Cee Client' where id='00000000-0000-0000-0000-0000000000c1';
create or replace function public.t_chat(t text, other text) returns uuid language sql security definer as $$
  select id from public.chats where transporter_id = t::uuid and (client_id = other::uuid or driver_id = other::uuid) $$;
grant execute on function public.t_chat(text, text) to authenticated;

set role authenticated;

-- ===== Control room (T1, d1) =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_true('control room list has its driver and its client', $$select count(*) filter (where side='driver' and other_id='00000000-0000-0000-0000-0000000000e1') = 1 and count(*) filter (where side='client' and other_id='10000000-0000-0000-0000-000000000002') = 1 from chat_list()$$);
select public.t_true('control room list has no other company''s driver or unknown client', $$select count(*) = 0 from chat_list() where other_id in ('00000000-0000-0000-0000-0000000002e1','10000000-0000-0000-0000-0000000000c9','10000000-0000-0000-0000-0000000000a2')$$);
select public.t_ok('control room opens chat with its driver', $$select open_chat('00000000-0000-0000-0000-0000000000e1')$$);
select public.t_ok('control room opens chat with its client', $$select open_chat('10000000-0000-0000-0000-000000000002')$$);
select public.t_true('opening twice gives the same chat', $$select open_chat('10000000-0000-0000-0000-000000000002') = open_chat('10000000-0000-0000-0000-000000000002')$$);
select public.t_fail('control room cannot open chat with another company''s driver', $$select open_chat('00000000-0000-0000-0000-0000000002e1')$$);
select public.t_fail('control room cannot open chat with a client it does not work with', $$select open_chat('10000000-0000-0000-0000-0000000000c9')$$);
select public.t_fail('control room cannot create a chat row directly', $$insert into chats (transporter_id, client_id) values (my_company(), '10000000-0000-0000-0000-0000000000c9')$$);
select public.t_ok('control room messages the client', $$insert into chat_messages (chat_id, body) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), 'Truck is 20 min away')$$);
select public.t_ok('control room messages the driver', $$insert into chat_messages (chat_id, body) values (t_chat('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1'), 'Gate code 1234')$$);
select public.t_true('sender name and side filled in by the server', $$select sender_name='Dee Dispatcher' and sender_side='control' from chat_messages where body='Truck is 20 min away'$$);
select public.t_fail('empty message refused', $$insert into chat_messages (chat_id, body) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), '   ')$$);
select public.t_fail('cannot send as someone else', $$insert into chat_messages (chat_id, sender_id, body) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), '00000000-0000-0000-0000-0000000000c1', 'fake')$$);
select public.t_fail('cannot fake a call log line', $$insert into chat_messages (chat_id, kind, body) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), 'call', 'Video call, 9 min')$$);
select public.t_fail('cannot attach someone else''s file', $$insert into chat_messages (chat_id, kind, media_path) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), 'photo', '00000000-0000-0000-0000-0000000000c1/secret.jpg')$$);
select public.t_ok('control room sends a photo from its own folder', $$insert into chat_messages (chat_id, kind, media_path) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), 'photo', '00000000-0000-0000-0000-0000000000d1/chat-photo-1.jpg')$$);
select public.t_true('messages cannot be edited', $$with u as (update chat_messages set body='changed' where body='Gate code 1234' returning 1) select count(*) = 0 from u$$);
select public.t_true('messages cannot be deleted', $$with u as (delete from chat_messages returning 1) select count(*) = 0 from u$$);

-- second dispatcher at the same control room shares the inbox
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000001d2', false);
select public.t_true('second dispatcher sees the same conversations', $$select count(*) = 3 from chat_messages$$);
select public.t_true('second dispatcher sees a colleague''s messages as unread', $$select unread = 2 from chat_list() where other_id='10000000-0000-0000-0000-000000000002'$$);

-- ===== Client (C1) =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_true('client list has control rooms of transporters it works with, no others', $$select bool_and(side='control') and count(*) filter (where other_id='10000000-0000-0000-0000-000000000001') = 1 and count(*) filter (where other_id='10000000-0000-0000-0000-0000000000a2') = 0 from chat_list()$$);
select public.t_true('client sees the control room''s messages to it, not to the driver', $$select count(*) = 2 and count(*) filter (where body='Gate code 1234') = 0 from chat_messages$$);
select public.t_true('client has 2 unread', $$select unread = 2 from chat_list() where other_id='10000000-0000-0000-0000-000000000001'$$);
select public.t_ok('client marks read', $$select mark_chat_read(t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'))$$);
select public.t_true('client now 0 unread', $$select unread = 0 from chat_list() where other_id='10000000-0000-0000-0000-000000000001'$$);
select public.t_ok('client replies', $$insert into chat_messages (chat_id, body) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), 'Thanks')$$);
select public.t_fail('client cannot open a chat with the driver', $$select open_chat('00000000-0000-0000-0000-0000000000e1')$$);
select public.t_fail('client cannot write into the driver chat', $$insert into chat_messages (chat_id, body) values (t_chat('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1'), 'hi driver')$$);
select public.t_fail('client cannot open a chat with a transporter it does not work with', $$select open_chat('10000000-0000-0000-0000-0000000000a2')$$);
select public.t_true('client can open the control room''s photo in the chat', $$select public.can_see_photo('00000000-0000-0000-0000-0000000000d1/chat-photo-1.jpg')$$);
select public.t_true('client still cannot open other control room files', $$select not public.can_see_photo('00000000-0000-0000-0000-0000000000d1/other.jpg')$$);
select public.t_true('client reads its colleague''s side too', $$select count(*) = 1 from chats$$);

-- ===== Driver (T1, e1) =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_true('driver list is just their control room', $$select count(*) = 1 and bool_and(side='control') from chat_list()$$);
select public.t_true('driver sees only their own chat', $$select count(*) = 1 and bool_and(body='Gate code 1234') from chat_messages$$);
select public.t_true('driver open_chat gives their control room chat', $$select open_chat() = t_chat('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1')$$);
select public.t_ok('driver replies', $$insert into chat_messages (chat_id, body) values (open_chat(), 'At the gate')$$);
select public.t_fail('driver cannot write to the client chat', $$insert into chat_messages (chat_id, body) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), 'hi client')$$);

-- ===== Other companies =====
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002d1', false);
select public.t_true('other transporter sees no chats or messages', $$select (select count(*) from chats) = 0 and (select count(*) from chat_messages) = 0$$);
select public.t_fail('other transporter cannot write into T1 chats', $$insert into chat_messages (chat_id, body) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), 'spam')$$);
select public.t_fail('other transporter cannot start a call in T1 chats', $$insert into calls (chat_id, offer) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), '{}')$$);
select public.t_true('other transporter cannot open T1 chat photo', $$select not public.can_see_photo('00000000-0000-0000-0000-0000000000d1/chat-photo-1.jpg')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000002e1', false);
select public.t_true('other driver sees no T1 messages', $$select count(*) = 0 from chat_messages$$);
select public.t_fail('other driver cannot answer T1 calls', $$select case when answer_call(gen_random_uuid(), '{}') then 1 else 1/0 end$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000009c1', false);
select public.t_true('client with no transporter has an empty list', $$select count(*) = 0 from chat_list()$$);

-- ===== Calls =====
-- client calls the control room (video)
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_ok('client starts a video call', $$insert into calls (chat_id, video, offer) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), true, '{"type":"offer","sdp":"x"}')$$);
select public.t_true('caller name filled in', $$select caller_name='Cee Client' and caller_side='client' from calls$$);
select public.t_fail('client cannot start a call already answered', $$insert into calls (chat_id, status, offer) values (t_chat('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'), 'active', '{}')$$);
select public.t_true('caller cannot change the call directly', $$with u as (update calls set status='active' returning 1) select count(*) = 0 from u$$);
select public.t_true('caller cannot answer own call', $$select not answer_call((select id from calls limit 1), '{"type":"answer"}')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_true('driver does not see the client call ringing', $$select count(*) = 0 from calls$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_true('control room sees it ringing', $$select count(*) = 1 and bool_and(status='ringing' and video) from calls$$);
select public.t_true('first dispatcher answers', $$select answer_call((select id from calls limit 1), '{"type":"answer","sdp":"y"}')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000001d2', false);
select public.t_true('second dispatcher is too late', $$select not answer_call((select id from calls limit 1), '{"type":"answer","sdp":"z"}')$$);
select public.t_true('call is active, answered by the first dispatcher', $$select status='active' and answered_by='00000000-0000-0000-0000-0000000000d1' from calls$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_ok('client hangs up', $$select end_call((select id from calls limit 1))$$);
select public.t_true('call ended and logged in the conversation', $$select (select status from calls limit 1) = 'ended' and exists (select 1 from chat_messages where kind='call' and body like 'Video call, %')$$);
select public.t_ok('hanging up twice is harmless', $$select end_call((select id from calls limit 1))$$);

-- control room calls the driver (voice), driver declines
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
select public.t_ok('control room calls the driver', $$insert into calls (chat_id, offer) values (t_chat('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1'), '{}')$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
select public.t_true('client does not see the driver call', $$select count(*) = 1 from calls$$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1', false);
select public.t_ok('driver declines', $$select end_call((select id from calls where status='ringing'), 'declined')$$);
select public.t_true('logged as declined', $$select exists (select 1 from chat_messages where kind='call' and body='Voice call, declined')$$);

-- driver calls the control room, nobody answers
select public.t_ok('driver calls the control room', $$insert into calls (chat_id, offer) values (open_chat(), '{}')$$);
select public.t_ok('driver gives up ringing', $$select end_call((select id from calls where status='ringing'), 'missed')$$);
select public.t_true('logged as missed', $$select exists (select 1 from chat_messages where kind='call' and body='Voice call, missed')$$);

-- pending / unapproved companies get nothing
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f2', false);
select public.t_fail('a pending login cannot open chats', $$select open_chat('10000000-0000-0000-0000-000000000001')$$);

-- admin does not read conversations
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1', false);
select public.t_true('admin does not see messages', $$select count(*) = 0 from chat_messages$$);

reset role;
select n, case when ok then 'PASS' else 'FAIL' end, name, detail from public.t_results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from public.t_results;
