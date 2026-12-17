-- In-app messages, voice calls and video calls.
--
-- Who can talk to whom:
--   * a transporter's control room (all its dispatchers share one inbox) and a client company it works with
--     (a load between them, or an onboarded customer link), both directions;
--   * a transporter's control room and each of its own drivers, both directions.
-- Clients never talk to drivers directly, and nobody sees another company's conversations.
-- The TSN Kunye admin does not read conversations either.
--
-- Calls are peer to peer (WebRTC). The database only carries the ringing, the connection details
-- (offer/answer) and the call log. Nothing is recorded.

-- ---------- Conversations ----------
create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  transporter_id uuid not null references public.companies on delete cascade,
  client_id uuid references public.companies on delete cascade,
  driver_id uuid references public.profiles on delete cascade,
  last_at timestamptz,
  last_text text,
  created_at timestamptz not null default now(),
  check ((client_id is null) <> (driver_id is null))
);
create unique index if not exists chats_client_one on public.chats (transporter_id, client_id) where client_id is not null;
create unique index if not exists chats_driver_one on public.chats (transporter_id, driver_id) where driver_id is not null;
alter table public.chats enable row level security;

-- May this transporter and this client company talk? Only if they already work together.
create or replace function public.chat_allowed(t uuid, c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from companies where id = t and kind = 'transporter')
     and exists (select 1 from companies where id = c and kind = 'client')
     and (exists (select 1 from loads where transporter_id = t and client_id = c)
          or exists (select 1 from customers where transporter_id = t and client_company_id = c))
$$;

-- Is the signed-in person on one side of this conversation?
create or replace function public.in_chat(ch uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from chats x
    where x.id = ch and (
      (public.my_role() = 'dispatcher' and x.transporter_id = public.my_company() and public.company_active(x.transporter_id))
      or (public.my_role() = 'client' and x.client_id is not null and x.client_id = public.my_company()
          and public.company_active(x.client_id) and public.chat_allowed(x.transporter_id, x.client_id))
      or (public.my_role() = 'driver' and x.driver_id = auth.uid() and public.my_company() = x.transporter_id)
    ))
$$;

drop policy if exists chats_read on public.chats;
create policy chats_read on public.chats for select to authenticated using (public.in_chat(id));
-- No insert/update/delete policies: conversations are opened through open_chat() and kept up to date by triggers.

-- Opens (or finds) the conversation with someone. p_other is:
--   control room: a client company id, or one of its own drivers' profile id;
--   client: a transporter company id;
--   driver: ignored (always their own control room).
create or replace function public.open_chat(p_other uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare r text := public.my_role(); me uuid := public.my_company(); t uuid; c uuid; d uuid; ch uuid;
begin
  if r = 'dispatcher' then
    if not public.company_active(me) then raise exception 'Your company is not approved yet'; end if;
    t := me;
    if exists (select 1 from profiles where id = p_other and role = 'driver' and company_id = me) then d := p_other;
    elsif public.chat_allowed(me, p_other) then c := p_other;
    else raise exception 'You can only message your own drivers and clients you work with'; end if;
  elsif r = 'client' then
    if not public.company_active(me) then raise exception 'Your company is not approved yet'; end if;
    if not public.chat_allowed(p_other, me) then raise exception 'You can only message transporters you work with'; end if;
    t := p_other; c := me;
  elsif r = 'driver' then
    if me is null then raise exception 'Your login is not linked to a transporter'; end if;
    t := me; d := auth.uid();
  else
    raise exception 'Messages are for control rooms, clients and drivers';
  end if;

  if d is not null then
    select id into ch from chats where transporter_id = t and driver_id = d;
    if ch is null then
      insert into chats (transporter_id, driver_id) values (t, d) on conflict do nothing returning id into ch;
      if ch is null then select id into ch from chats where transporter_id = t and driver_id = d; end if;
    end if;
  else
    select id into ch from chats where transporter_id = t and client_id = c;
    if ch is null then
      insert into chats (transporter_id, client_id) values (t, c) on conflict do nothing returning id into ch;
      if ch is null then select id into ch from chats where transporter_id = t and client_id = c; end if;
    end if;
  end if;
  return ch;
end $$;

-- ---------- Messages ----------
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats on delete cascade,
  sender_id uuid references public.profiles on delete cascade default auth.uid(),
  sender_name text not null default '',
  sender_side text not null default '' check (sender_side in ('', 'control', 'client', 'driver')),
  kind text not null default 'text' check (kind in ('text', 'photo', 'voice', 'call')),
  body text check (length(body) <= 4000),
  media_path text,
  call_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_chat on public.chat_messages (chat_id, created_at desc);
create index if not exists chat_messages_media on public.chat_messages (media_path) where media_path is not null;
alter table public.chat_messages enable row level security;

drop policy if exists chat_messages_read on public.chat_messages;
create policy chat_messages_read on public.chat_messages for select to authenticated using (public.in_chat(chat_id));
drop policy if exists chat_messages_send on public.chat_messages;
create policy chat_messages_send on public.chat_messages for insert to authenticated with check (
  public.in_chat(chat_id) and sender_id = auth.uid() and kind in ('text', 'photo', 'voice')
);
-- No update or delete: messages are a record of what was said.

-- Fills in who sent it (the other side cannot always read the sender's profile), checks the content,
-- keeps a light flood limit, and updates the conversation's last message.
create or replace function public.guard_chat_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare who profiles%rowtype;
begin
  select * into who from profiles where id = new.sender_id;
  new.sender_name := coalesce(nullif(btrim(who.full_name), ''), 'Someone');
  new.sender_side := case who.role when 'dispatcher' then 'control' when 'client' then 'client' when 'driver' then 'driver' else '' end;
  new.created_at := now();
  -- Call log lines come only from end_call() (the insert policy refuses kind 'call' from people).
  if auth.uid() is not null and new.kind <> 'call' then
    new.call_id := null;
    if new.kind = 'text' then
      new.body := btrim(coalesce(new.body, ''));
      new.media_path := null;
      if new.body = '' then raise exception 'Type a message first'; end if;
    else
      new.body := nullif(btrim(coalesce(new.body, '')), '');
      if new.media_path is null or split_part(new.media_path, '/', 1) <> auth.uid()::text then
        raise exception 'Attach your own photo or voice note';
      end if;
    end if;
    if (select count(*) from chat_messages where sender_id = auth.uid() and created_at > now() - interval '1 minute') >= 30 then
      raise exception 'You are sending messages too fast. Wait a minute and try again.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists chat_messages_guard on public.chat_messages;
create trigger chat_messages_guard before insert on public.chat_messages for each row execute function public.guard_chat_message();

create or replace function public.chat_message_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update chats set last_at = new.created_at,
    last_text = case new.kind when 'text' then left(new.body, 140) when 'photo' then '📷 Photo' when 'voice' then '🎤 Voice note' else new.body end
  where id = new.chat_id;
  -- Sending a message means you have read everything before it.
  if new.sender_id is not null then
    insert into chat_reads (chat_id, user_id, read_at) values (new.chat_id, new.sender_id, new.created_at)
    on conflict (chat_id, user_id) do update set read_at = greatest(chat_reads.read_at, excluded.read_at);
  end if;
  return null;
end $$;

-- ---------- Read markers (for unread counts) ----------
create table if not exists public.chat_reads (
  chat_id uuid not null references public.chats on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  read_at timestamptz not null default now(),
  primary key (chat_id, user_id)
);
alter table public.chat_reads enable row level security;
drop policy if exists chat_reads_own on public.chat_reads;
create policy chat_reads_own on public.chat_reads for select to authenticated using (user_id = auth.uid());

drop trigger if exists chat_messages_after on public.chat_messages;
create trigger chat_messages_after after insert on public.chat_messages for each row execute function public.chat_message_after();

create or replace function public.mark_chat_read(p_chat uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.in_chat(p_chat) then raise exception 'Not your conversation'; end if;
  insert into chat_reads (chat_id, user_id, read_at) values (p_chat, auth.uid(), now())
  on conflict (chat_id, user_id) do update set read_at = now();
end $$;

-- Everyone this person can message, with the conversation (if started), last message and unread count.
create or replace function public.chat_list() returns table (
  chat_id uuid, other_id uuid, side text, name text, last_at timestamptz, last_text text, unread int
)
language sql stable security definer set search_path = public as $$
  with me as (select public.my_role() r, public.my_company() co, auth.uid() u),
  people as (
    -- control room: its drivers
    select p.id other_id, 'driver'::text side, coalesce(nullif(p.full_name, ''), 'Driver') name,
           (select x.id from chats x where x.transporter_id = me.co and x.driver_id = p.id) chat_id
      from me join profiles p on p.company_id = me.co and p.role = 'driver'
     where me.r = 'dispatcher' and public.company_active(me.co)
    union all
    -- control room: clients it works with
    select co.id, 'client', co.name, (select x.id from chats x where x.transporter_id = me.co and x.client_id = co.id)
      from me join companies co on co.kind = 'client' and public.chat_allowed(me.co, co.id)
     where me.r = 'dispatcher' and public.company_active(me.co)
    union all
    -- client: control rooms of transporters it works with
    select co.id, 'control', co.name, (select x.id from chats x where x.transporter_id = co.id and x.client_id = me.co)
      from me join companies co on co.kind = 'transporter' and public.chat_allowed(co.id, me.co)
     where me.r = 'client' and public.company_active(me.co)
    union all
    -- driver: their own control room
    select co.id, 'control', co.name, (select x.id from chats x where x.transporter_id = co.id and x.driver_id = me.u)
      from me join companies co on co.id = me.co
     where me.r = 'driver'
  )
  select p.chat_id, p.other_id, p.side, p.name, x.last_at, x.last_text,
    coalesce((select count(*)::int from chat_messages m
               where m.chat_id = p.chat_id and m.sender_id is distinct from auth.uid()
                 and m.created_at > coalesce((select read_at from chat_reads r where r.chat_id = p.chat_id and r.user_id = auth.uid()), '-infinity')), 0)
  from people p left join chats x on x.id = p.chat_id
  order by x.last_at desc nulls last, p.side, p.name
$$;

-- ---------- Calls ----------
create table if not exists public.calls (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats on delete cascade,
  caller_id uuid not null references public.profiles on delete cascade default auth.uid(),
  caller_name text not null default '',
  caller_side text not null default '',
  video boolean not null default false,
  status text not null default 'ringing' check (status in ('ringing', 'active', 'ended', 'declined', 'missed', 'failed')),
  offer jsonb,
  answer jsonb,
  answered_by uuid references public.profiles on delete set null,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz
);
create index if not exists calls_chat on public.calls (chat_id, created_at desc);
alter table public.calls enable row level security;
drop policy if exists calls_read on public.calls;
create policy calls_read on public.calls for select to authenticated using (public.in_chat(chat_id));
drop policy if exists calls_start on public.calls;
create policy calls_start on public.calls for insert to authenticated with check (
  public.in_chat(chat_id) and caller_id = auth.uid() and status = 'ringing' and answer is null and answered_by is null
);
-- No update policy: answering and hanging up go through answer_call() and end_call().

create or replace function public.guard_call_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare who profiles%rowtype;
begin
  select * into who from profiles where id = new.caller_id;
  new.caller_name := coalesce(nullif(btrim(who.full_name), ''), 'Someone');
  new.caller_side := case who.role when 'dispatcher' then 'control' when 'client' then 'client' when 'driver' then 'driver' else '' end;
  new.created_at := now(); new.answered_at := null; new.ended_at := null;
  if octet_length(coalesce(new.offer::text, '')) > 64000 then raise exception 'Call details too large'; end if;
  -- Calls left ringing (app closed mid-ring) are closed as missed, so they do not ring again later.
  update calls set status = 'missed', ended_at = now() where chat_id = new.chat_id and status = 'ringing' and created_at < now() - interval '2 minutes';
  if (select count(*) from calls where caller_id = new.caller_id and created_at > now() - interval '1 minute') >= 6 then
    raise exception 'Too many calls in a minute. Wait a moment and try again.';
  end if;
  return new;
end $$;
drop trigger if exists calls_guard on public.calls;
create trigger calls_guard before insert on public.calls for each row execute function public.guard_call_insert();

-- The first person on the other side to answer takes the call. Returns false if someone else already did.
create or replace function public.answer_call(p_call uuid, p_answer jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if octet_length(coalesce(p_answer::text, '')) > 64000 then raise exception 'Call details too large'; end if;
  update calls set status = 'active', answer = p_answer, answered_by = auth.uid(), answered_at = now()
   where id = p_call and status = 'ringing' and caller_id <> auth.uid() and public.in_chat(chat_id)
     and created_at > now() - interval '2 minutes';
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- Hang up, decline, or give up ringing. Writes one line in the conversation for the call log.
create or replace function public.end_call(p_call uuid, p_reason text default 'ended') returns void
language plpgsql security definer set search_path = public as $$
declare c calls%rowtype; st text; secs int; line text;
begin
  select * into c from calls where id = p_call;
  if c.id is null or not public.in_chat(c.chat_id) then raise exception 'Not your call'; end if;
  if c.status not in ('ringing', 'active') then return; end if;
  st := case
    when c.status = 'active' then 'ended'
    when p_reason = 'declined' and c.caller_id <> auth.uid() then 'declined'
    when p_reason = 'failed' then 'failed'
    else 'missed' end;
  update calls set status = st, ended_at = now() where id = p_call;
  secs := case when c.answered_at is not null then extract(epoch from now() - c.answered_at)::int end;
  line := case when c.video then 'Video call' else 'Voice call' end || case st
    when 'ended' then ', ' || case when secs >= 60 then (secs / 60) || ' min ' || (secs % 60) || ' s' else coalesce(secs, 0) || ' s' end
    when 'declined' then ', declined'
    when 'failed' then ', could not connect'
    else ', missed' end;
  insert into chat_messages (chat_id, sender_id, kind, body, call_id) values (c.chat_id, c.caller_id, 'call', line, c.id);
end $$;

-- ---------- Photos and voice notes in messages ----------
-- Files live in the private 'photos' bucket under the sender's own folder (existing upload rule).
-- Both sides of the conversation may open them.
create or replace function public.can_see_photo(path text) returns boolean
language plpgsql stable security definer set search_path = public as
$$
declare
  owner_id uuid;
begin
  if public.my_role() = 'admin' then return true; end if;
  begin owner_id := split_part(path, '/', 1)::uuid; exception when others then return false; end;
  if owner_id = auth.uid() then return true; end if;
  if (select company_id from profiles where id = owner_id) = public.my_company() then return true; end if;
  if exists (select 1 from chat_messages m where m.media_path = path and public.in_chat(m.chat_id)) then return true; end if;
  return exists (select 1 from pods p join loads l on l.id = p.load_id
                 where l.client_id = public.my_company() and p.photos ? path);
end $$;

revoke all on function public.open_chat(uuid), public.mark_chat_read(uuid), public.chat_list(),
  public.answer_call(uuid, jsonb), public.end_call(uuid, text) from public, anon;
grant execute on function public.open_chat(uuid), public.mark_chat_read(uuid), public.chat_list(),
  public.answer_call(uuid, jsonb), public.end_call(uuid, text) to authenticated;

-- ---------- Live updates ----------
alter publication supabase_realtime add table public.chat_messages, public.calls;
