-- Push notifications: phones get told about new jobs, bookings, deliveries, messages and calls even when the app is closed.
--
-- How it works:
--  * Each phone or browser that allows notifications registers a push subscription (Web Push for the website and
--    home-screen app; an Expo token for the store app).
--  * Triggers on loads, issues, messages, calls and invoices write one row per person to notifications (the outbox),
--    never to the person who caused it.
--  * The outbox then pings the 'push' edge function through pg_net with the new row ids. The function sends the
--    pushes and marks them sent. Without pg_net or push_config the rows are still written (nothing breaks).

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  kind text not null default 'web' check (kind in ('web', 'expo')),
  endpoint text not null unique,           -- Web Push endpoint URL, or the Expo push token
  p256dh text,
  auth text,
  user_agent text check (user_agent is null or length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fail_count int not null default 0
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions for select to authenticated using (user_id = auth.uid());

create table if not exists public.notifications (
  id bigserial primary key,
  user_id uuid not null references public.profiles on delete cascade,
  title text not null,
  body text not null default '',
  tag text,                                 -- same tag as the in-app alert, so the phone shows one, not two
  url text not null default '/',
  email boolean not null default false,     -- also send by email (reminders that matter even without a phone)
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  read_at timestamptz
);
create index if not exists notifications_user on public.notifications (user_id, created_at desc);
create index if not exists notifications_unsent on public.notifications (created_at) where sent_at is null;
alter table public.notifications enable row level security;
drop policy if exists notifications_own on public.notifications;
create policy notifications_own on public.notifications for select to authenticated using (user_id = auth.uid());

-- Where the push function lives, the shared secret between database and function, and the Web Push (VAPID) keys.
-- Server only: RLS on, no policies. Nobody types these: the secret is made here, the VAPID keys by the push function
-- the first time it runs, and function_url is set at go-live.
create table if not exists public.push_config (
  id int primary key default 1 check (id = 1),
  function_url text,
  secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  vapid_public text,
  vapid_private text
);
insert into public.push_config default values on conflict do nothing;
alter table public.push_config enable row level security;

-- The public half of the VAPID key, which browsers need to subscribe. Not secret.
create or replace function public.push_public_key() returns text
language sql stable security definer set search_path = public as $$ select vapid_public from push_config where id = 1 $$;
revoke all on function public.push_public_key() from public, anon;
grant execute on function public.push_public_key() to authenticated;

-- ---------- Registering a phone ----------
-- A shared phone may move between logins: the subscription always belongs to whoever registered it last.
create or replace function public.push_register(p_endpoint text, p_p256dh text default null, p_auth text default null,
  p_kind text default 'web', p_agent text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_kind not in ('web', 'expo') or coalesce(length(p_endpoint), 0) not between 10 and 1000 then raise exception 'Not a push subscription'; end if;
  if p_kind = 'web' and (p_endpoint !~ '^https://' or p_p256dh is null or p_auth is null) then raise exception 'Not a push subscription'; end if;
  if (select count(*) from push_subscriptions where user_id = auth.uid()) >= 10 then
    delete from push_subscriptions where id = (select id from push_subscriptions where user_id = auth.uid() order by created_at limit 1);
  end if;
  insert into push_subscriptions (user_id, kind, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_kind, p_endpoint, p_p256dh, p_auth, left(p_agent, 300))
  on conflict (endpoint) do update set user_id = excluded.user_id, kind = excluded.kind, p256dh = excluded.p256dh,
    auth = excluded.auth, user_agent = excluded.user_agent, fail_count = 0, created_at = now();
end $$;
revoke all on function public.push_register(text, text, text, text, text) from public, anon;
grant execute on function public.push_register(text, text, text, text, text) to authenticated;

-- Signing out stops pushes to that phone.
create or replace function public.push_unregister(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()
$$;
revoke all on function public.push_unregister(text) from public, anon;
grant execute on function public.push_unregister(text) to authenticated;

create or replace function public.notifications_read() returns void
language sql security definer set search_path = public as $$
  update notifications set read_at = now() where user_id = auth.uid() and read_at is null
$$;
revoke all on function public.notifications_read() from public, anon;
grant execute on function public.notifications_read() to authenticated;

-- ---------- Who gets told ----------
create or replace function public.office_users(c uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(id), '{}') from profiles where company_id = c and role in ('dispatcher', 'manager')
$$;
create or replace function public.client_users(c uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(id), '{}') from profiles where company_id = c and role = 'client'
$$;
revoke all on function public.office_users(uuid) from public, anon, authenticated;
revoke all on function public.client_users(uuid) from public, anon, authenticated;

-- Writes one notification per person (never to whoever caused it) and pings the push function.
create or replace function public.notify_users(p_users uuid[], p_title text, p_body text, p_tag text, p_url text default '/', p_email boolean default false,
  p_self boolean default false)   -- true: also the person who caused it (reminders)
returns void
language plpgsql security definer set search_path = public as $$
declare
  ids bigint[];
  cfg push_config;
begin
  if p_users is null or cardinality(p_users) = 0 then return; end if;
  with ins as (
    insert into notifications (user_id, title, body, tag, url, email)
    select distinct u, left(p_title, 120), left(coalesce(p_body, ''), 240), p_tag, coalesce(p_url, '/'), coalesce(p_email, false)
      from unnest(p_users) u
     where u is not null and (coalesce(p_self, false) or u is distinct from auth.uid())
       and (coalesce(p_email, false) or exists (select 1 from push_subscriptions s where s.user_id = u))
    returning id)
  select array_agg(id) into ids from ins;
  if ids is null then return; end if;
  select * into cfg from push_config where id = 1;
  if cfg.function_url is null then return; end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
  begin
    perform net.http_post(url := cfg.function_url, body := jsonb_build_object('ids', to_jsonb(ids)),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', cfg.secret));
  exception when others then null;   -- a push problem must never stop the load, message or call
  end;
end $$;
revoke all on function public.notify_users(uuid[], text, text, text, text, boolean, boolean) from public, anon, authenticated;

-- ---------- Events ----------
create or replace function public.push_on_load() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  route text := new.pickup_name || ' to ' || new.drop_name;
  who text := coalesce(new.ref || ' · ', '');
begin
  if tg_op = 'INSERT' then
    if new.status = 'requested' and public.my_role() = 'client' then
      perform public.notify_users(public.office_users(new.transporter_id), 'New booking', who || route, 'book-' || new.id);
    end if;
    if new.driver_id is not null then
      perform public.notify_users(array[new.driver_id], 'New job', who || route, 'job-' || new.id);
    end if;
    return null;
  end if;

  if new.driver_id is not null and new.driver_id is distinct from old.driver_id and new.status not in ('cancelled', 'approved') then
    perform public.notify_users(array[new.driver_id], 'New job', who || route, 'job-' || new.id);
  end if;
  if new.status is distinct from old.status then
    if new.status = 'assigned' and new.client_id is not null then
      perform public.notify_users(public.client_users(new.client_id), 'Truck assigned', route, 'assigned-' || new.id);
    elsif new.status = 'in_transit' and new.client_id is not null then
      perform public.notify_users(public.client_users(new.client_id), 'Truck on the way', route, 'in_transit-' || new.id);
    elsif new.status = 'delivered' and new.client_id is not null then
      perform public.notify_users(public.client_users(new.client_id), 'Delivery note ready to approve', route, 'delivered-' || new.id);
    elsif new.status = 'disputed' then
      perform public.notify_users(public.office_users(new.transporter_id), 'Delivery disputed', who || route, 'dispute-' || new.id);
    elsif new.status = 'approved' and new.client_id is not null then
      perform public.notify_users(public.office_users(new.transporter_id), 'POD approved, ready to invoice', who || route, 'approved-' || new.id);
    elsif new.status = 'cancelled' then
      perform public.notify_users(array[old.driver_id], 'Job cancelled', who || route, 'cancel-' || new.id);
      if public.my_role() = 'client' then
        perform public.notify_users(public.office_users(new.transporter_id), 'Booking cancelled by the client', who || route, 'cancel-' || new.id);
      end if;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists loads_push on public.loads;
create trigger loads_push after insert or update of status, driver_id on public.loads for each row execute function public.push_on_load();

create or replace function public.push_on_issue() returns trigger
language plpgsql security definer set search_path = public as $$
declare c uuid; n text;
begin
  select company_id, full_name into c, n from profiles where id = new.driver_id;
  perform public.notify_users(public.office_users(c), 'Driver alert: ' || coalesce(new.kind, 'issue'),
    coalesce(n, 'Driver') || coalesce(': ' || nullif(btrim(new.note), ''), ''), 'issue-' || new.id);
  return null;
end $$;
drop trigger if exists issues_push on public.issues;
create trigger issues_push after insert on public.issues for each row execute function public.push_on_issue();

-- The other side of a chat: the control room's people, or the client company's people, or the driver.
create or replace function public.chat_other_side(p_chat uuid, p_side text) returns uuid[]
language sql stable security definer set search_path = public as $$
  select case when p_side = 'control'
    then coalesce(case when ch.driver_id is not null then array[ch.driver_id] end, public.client_users(ch.client_id))
    else public.office_users(ch.transporter_id) end
  from chats ch where ch.id = p_chat
$$;
revoke all on function public.chat_other_side(uuid, text) from public, anon, authenticated;

create or replace function public.push_on_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'call' then return null; end if;
  perform public.notify_users(public.chat_other_side(new.chat_id, new.sender_side), coalesce(nullif(new.sender_name, ''), 'New message'),
    case new.kind when 'photo' then 'Sent a photo' when 'voice' then 'Sent a voice note' else coalesce(new.body, '') end,
    'chat-' || new.chat_id);
  return null;
end $$;
drop trigger if exists chat_messages_push on public.chat_messages;
create trigger chat_messages_push after insert on public.chat_messages for each row execute function public.push_on_message();

create or replace function public.push_on_call() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.notify_users(public.chat_other_side(new.chat_id, new.caller_side),
    'Incoming ' || case when new.video then 'video call' else 'call' end, coalesce(nullif(new.caller_name, ''), 'Someone') || ' is calling. Open the app to answer.',
    'call-' || new.id);
  return null;
end $$;
drop trigger if exists calls_push on public.calls;
create trigger calls_push after insert on public.calls for each row execute function public.push_on_call();

create or replace function public.push_on_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.client_id is not null then
    perform public.notify_users(public.client_users(new.client_id), 'New invoice ' || new.number,
      'From ' || new.from_name || ', R ' || to_char(new.total, 'FM999G999G990D00') || ' due ' || to_char(new.due_date, 'DD Mon YYYY'),
      'invoice-' || new.id);
  end if;
  return null;
end $$;
drop trigger if exists client_invoices_push on public.client_invoices;
create trigger client_invoices_push after insert on public.client_invoices for each row execute function public.push_on_invoice();

-- Trigger functions are never called directly.
revoke all on function public.push_on_load(), public.push_on_issue(), public.push_on_message(), public.push_on_call(),
  public.push_on_invoice() from public, anon, authenticated;
