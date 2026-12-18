-- Expiry reminders for driver and truck documents (licence disc, PrDP, roadworthy, insurance, ...).
--
-- The newest verified copy of each document is checked against its expiry date. Reminders go out
-- 30, 14, 7 and 1 day before, on the day it expires, and then once a week for 8 weeks until a new copy is uploaded.
-- Who: the company's control room and company admin, and for driver documents the driver too.
-- 30 days, 7 days and expired also go by email to the office (a phone may not have notifications on).
-- Each reminder is sent once (document_reminders). Runs when the office opens the app (once a day per company),
-- and daily from pg_cron if it is switched on (see GO-LIVE.md).

create table if not exists public.document_reminders (
  document_id uuid not null references public.documents on delete cascade,
  stage int not null,           -- 30, 14, 7, 1 days before; 0 expired; -1 .. -8 weeks after
  sent_at timestamptz not null default now(),
  primary key (document_id, stage)
);
alter table public.document_reminders enable row level security;   -- server only

create table if not exists public.reminder_runs (
  company_id uuid primary key references public.companies on delete cascade,
  last_run date not null
);
alter table public.reminder_runs enable row level security;         -- server only

create or replace function public.reminder_stage(d int) returns int
language sql immutable set search_path = public as $$
  select case when d between 15 and 30 then 30 when d between 8 and 14 then 14 when d between 2 and 7 then 7
              when d = 1 then 1 when d <= 0 then greatest(-8, -((-d) / 7)) end
$$;

-- p_company null = every company (cron). An office user may only run it for their own company.
create or replace function public.document_reminders_run(p_company uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
  label text;
  who text;
  days int;
  title text;
  st int;
begin
  if auth.uid() is not null then
    if public.my_role() is distinct from 'dispatcher' then raise exception 'Only the control room or company admin can do this'; end if;
    p_company := public.my_company();
    -- Once a day per company is enough.
    if exists (select 1 from reminder_runs where company_id = p_company and last_run = current_date) then return 0; end if;
  end if;
  if p_company is not null then
    insert into reminder_runs values (p_company, current_date) on conflict (company_id) do update set last_run = current_date;
  end if;

  for r in
    select d.*, pr.full_name as driver_name, t.reg
      from documents d
      left join profiles pr on pr.id = d.driver_id
      left join trucks t on t.id = d.truck_id
     where d.status = 'verified' and d.expires_on is not null
       and d.expires_on <= current_date + 30 and d.expires_on >= current_date - 63
       and (p_company is null or d.company_id = p_company)
       -- only the newest copy counts: a newer upload (verified or still being checked) replaces it
       and not exists (select 1 from documents x where x.doc_type = d.doc_type and x.created_at > d.created_at
                          and x.status in ('verified', 'checking')
                          and (x.driver_id = d.driver_id or x.truck_id = d.truck_id))
  loop
    days := r.expires_on - current_date;
    st := public.reminder_stage(days);
    if st is null then continue; end if;
    insert into document_reminders (document_id, stage) values (r.id, st) on conflict do nothing;
    if not found then continue; end if;
    label := case r.doc_type
      when 'id_document' then 'ID document' when 'passport' then 'Passport' when 'drivers_licence' then 'Driving licence'
      when 'prdp' then 'PrDP' when 'licence_disc' then 'Licence disc' when 'registration_certificate' then 'Registration certificate'
      when 'roadworthy' then 'Roadworthy certificate' when 'operator_card' then 'Operator card' when 'insurance' then 'Insurance certificate'
      else r.doc_type end;
    who := coalesce(r.driver_name, r.reg, '');
    title := case when days > 1 then label || ' expires in ' || days || ' days'
                  when days = 1 then label || ' expires tomorrow'
                  when days = 0 then label || ' expires today'
                  else label || ' has expired' end;
    perform public.notify_users(public.office_users(r.company_id) || coalesce(array[r.driver_id], '{}'), title,
      who || ', ' || case when days >= 0 then 'expires ' else 'expired ' end || to_char(r.expires_on, 'DD Mon YYYY')
        || '. Upload the new one under Fleet' || case when r.driver_id is not null then ' (or the driver uploads it in the app).' else '.' end,
      'doc-' || r.id || '-' || st, '/', st in (30, 7, 0), true);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.reminder_stage(int) from public, anon;
revoke all on function public.document_reminders_run(uuid) from public, anon;
grant execute on function public.document_reminders_run(uuid) to authenticated;
