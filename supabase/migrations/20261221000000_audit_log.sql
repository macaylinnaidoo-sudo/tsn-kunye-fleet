-- Admin audit log (security assessment M3, ISO 27001 fix F6).
-- Append-only record of sensitive changes: logins created or removed, role and company changes,
-- password resets and blocks (written by the admin-users function), company approvals, branding,
-- billing and module changes, platform settings, report downloads and two-step login changes.
-- The TSN platform admin reads every row; a company admin reads its own company's rows.
-- Nobody can edit or delete rows through the API.

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,                 -- the signed-in person; null = the system (billing job, server function)
  actor_name text,
  actor_role text,
  company_id uuid,
  action text not null,
  target_type text,
  target_id text,
  target_name text,
  details jsonb not null default '{}'
);
create index audit_log_company_at on public.audit_log (company_id, at desc);
create index audit_log_at on public.audit_log (at desc);

alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;
grant all on public.audit_log to service_role;

create policy audit_read on public.audit_log for select to authenticated using (
  public.my_real_role() = 'admin'
  or (public.my_real_role() = 'manager' and company_id is not null and company_id = public.my_company())
);

-- Internal writer, used by the triggers below.
create or replace function public.audit_write(p_action text, p_company uuid, p_target_type text, p_target_id text,
                                              p_target_name text, p_details jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me profiles;
begin
  if auth.uid() is not null then select * into me from profiles where id = auth.uid(); end if;
  insert into audit_log (actor, actor_name, actor_role, company_id, action, target_type, target_id, target_name, details)
  values (auth.uid(), me.full_name, me.role, p_company, p_action, p_target_type, p_target_id, p_target_name, coalesce(p_details, '{}'));
end $$;

-- Profiles: role or company changes made by signed-in people (in-app or through admin RPCs).
-- Changes made by the admin-users server function are logged by that function itself, with who asked.
create or replace function public.audit_profiles() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return null; end if;
  if tg_op = 'UPDATE' then
    if new.role is distinct from old.role then
      perform audit_write('role_changed', coalesce(new.company_id, old.company_id), 'login', new.id::text, new.full_name,
        jsonb_build_object('from', old.role, 'to', new.role));
    end if;
    if new.company_id is distinct from old.company_id then
      perform audit_write('company_changed', coalesce(new.company_id, old.company_id), 'login', new.id::text, new.full_name,
        jsonb_build_object('from', old.company_id, 'to', new.company_id));
    end if;
  end if;
  return null;
end $$;
create trigger audit_profiles after update of role, company_id on public.profiles
  for each row execute function public.audit_profiles();

-- Companies: created, approved or rejected, branding changed.
create or replace function public.audit_companies() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform audit_write('company_created', new.id, 'company', new.id::text, new.name, jsonb_build_object('kind', new.kind, 'status', new.status));
  elsif tg_op = 'DELETE' then
    perform audit_write('company_deleted', old.id, 'company', old.id::text, old.name, '{}');
  else
    if new.status is distinct from old.status then
      perform audit_write('company_' || coalesce(new.status, 'status_cleared'), new.id, 'company', new.id::text, new.name,
        jsonb_build_object('from', old.status, 'to', new.status, 'note', new.review_note));
    end if;
    if new.brand_color is distinct from old.brand_color or new.brand_logo is distinct from old.brand_logo then
      perform audit_write('branding_changed', new.id, 'company', new.id::text, new.name,
        jsonb_build_object('color', new.brand_color, 'logo_changed', new.brand_logo is distinct from old.brand_logo));
    end if;
    if new.name is distinct from old.name then
      perform audit_write('company_renamed', new.id, 'company', new.id::text, new.name, jsonb_build_object('from', old.name));
    end if;
  end if;
  return null;
end $$;
create trigger audit_companies after insert or update or delete on public.companies
  for each row execute function public.audit_companies();

-- Subscriptions: plan, blocking and price changes.
create or replace function public.audit_subscriptions() returns trigger
language plpgsql security definer set search_path = public as $$
declare d jsonb := '{}';
begin
  if new.plan is distinct from old.plan then d := d || jsonb_build_object('plan', jsonb_build_array(old.plan, new.plan)); end if;
  if new.manual_suspended is distinct from old.manual_suspended then d := d || jsonb_build_object('manual_suspended', jsonb_build_array(old.manual_suspended, new.manual_suspended)); end if;
  if new.custom_monthly is distinct from old.custom_monthly then d := d || jsonb_build_object('custom_monthly', jsonb_build_array(old.custom_monthly, new.custom_monthly)); end if;
  if new.promise_until is distinct from old.promise_until then d := d || jsonb_build_object('promise_until', jsonb_build_array(old.promise_until, new.promise_until)); end if;
  if new.blocking_paused_until is distinct from old.blocking_paused_until then d := d || jsonb_build_object('blocking_paused_until', jsonb_build_array(old.blocking_paused_until, new.blocking_paused_until)); end if;
  if new.trial_ends is distinct from old.trial_ends then d := d || jsonb_build_object('trial_ends', jsonb_build_array(old.trial_ends, new.trial_ends)); end if;
  if d <> '{}' then
    perform audit_write('billing_changed', new.company_id, 'subscription', new.company_id::text,
      (select name from companies where id = new.company_id), d);
  end if;
  return null;
end $$;
create trigger audit_subscriptions after update on public.company_subscriptions
  for each row execute function public.audit_subscriptions();

-- Invoices: payments recorded or status changed by hand.
create or replace function public.audit_invoices() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status or new.amount_due is distinct from old.amount_due then
    perform audit_write('invoice_' || coalesce(new.status, 'changed'), new.company_id, 'invoice', new.number, new.number,
      jsonb_build_object('status', jsonb_build_array(old.status, new.status), 'amount_due', jsonb_build_array(old.amount_due, new.amount_due)));
  end if;
  return null;
end $$;
create trigger audit_invoices after update on public.billing_invoices
  for each row execute function public.audit_invoices();

-- Modules switched on or off.
create or replace function public.audit_modules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform audit_write('module_on', new.company_id, 'module', new.module_code, new.module_code, '{}');
  else
    perform audit_write('module_off', old.company_id, 'module', old.module_code, old.module_code, '{}');
  end if;
  return null;
end $$;
create trigger audit_modules after insert or delete on public.company_modules
  for each row execute function public.audit_modules();

-- Platform settings (sign-ups open, AI limits, terms version).
create or replace function public.audit_platform_settings() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform audit_write('platform_settings_changed', null, 'settings', 'platform', 'Platform settings',
    jsonb_build_object('before', to_jsonb(old) - 'updated_at', 'after', to_jsonb(new) - 'updated_at'));
  return null;
end $$;
create trigger audit_platform_settings after update on public.platform_settings
  for each row execute function public.audit_platform_settings();

-- Events the app reports itself (only these names are accepted).
create or replace function public.log_event(p_action text, p_details jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_action not in ('report_exported', 'mfa_enrolled', 'mfa_removed') then raise exception 'Unknown event'; end if;
  perform audit_write(p_action, public.my_company(), 'login', auth.uid()::text, null, case when length(coalesce(p_details, '{}')::text) > 2000 then jsonb_build_object('note', 'details too long') else coalesce(p_details, '{}') end);
end $$;

revoke all on function public.audit_write(text, uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.audit_write(text, uuid, text, text, text, jsonb) to service_role;
revoke all on function public.audit_profiles() from public, anon, authenticated;
revoke all on function public.audit_companies() from public, anon, authenticated;
revoke all on function public.audit_subscriptions() from public, anon, authenticated;
revoke all on function public.audit_invoices() from public, anon, authenticated;
revoke all on function public.audit_modules() from public, anon, authenticated;
revoke all on function public.audit_platform_settings() from public, anon, authenticated;
revoke all on function public.log_event(text, jsonb) from public, anon;
grant execute on function public.log_event(text, jsonb) to authenticated, service_role;
