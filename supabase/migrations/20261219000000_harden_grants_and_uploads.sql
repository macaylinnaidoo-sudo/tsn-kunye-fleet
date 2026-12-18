-- Security hardening from the ISO 27001 gap check (fix F5 and F10).
--
-- 1. Nobody who is signed out may call any function in the public schema. Before this, the
--    Supabase security advisor listed 40 SECURITY DEFINER functions that the anon role could call.
--    The sensitive ones already checked the caller's role inside, so this closes the door properly.
-- 2. Trigger functions and internal billing jobs can only be run by the database itself or by the
--    service role (edge functions), never called directly by a signed-in user. new_subscription()
--    could be called by any signed-in user for any company.
-- 3. The four functions without a fixed search_path get one.
-- 4. The photos bucket (PODs, checks, issue photos, voice notes) gets the same kind of size and
--    file type limits that the documents and brand buckets already have.
-- 5. Functions created later in public are not callable by anon unless a migration grants it.
--
-- Safe to run more than once.

-- 5. Defaults for functions created from now on.
alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

-- 1 and 2. Existing functions.
do $$
declare
  f record;
  internal text[] := array['new_subscription', 'billing_daily', 'billing_refresh_statuses',
                           'billing_create_due_invoices', 'refresh_demo_data',
                           'invite_accept', 'invite_link', 'invite_mark_sent', 'invite_target'];
begin
  for f in
    select p.oid::regprocedure as sig, p.proname, p.prorettype::regtype::text as ret
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')  -- skip extension functions
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.ret in ('trigger', 'event_trigger') or f.proname = any(internal) then
      execute format('revoke execute on function %s from authenticated', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- 3. Fixed search_path on the remaining functions (none of them are SECURITY DEFINER).
alter function public.touch_updated_at() set search_path = public;
alter function public.account_can_create(uuid) set search_path = public;
alter function public.account_is_suspended(uuid) set search_path = public;
alter function public.km_between(double precision, double precision, double precision, double precision) set search_path = public;

-- 4. Upload limits on the photos bucket: 15 MB, pictures and voice notes only.
update storage.buckets
set file_size_limit = 15728640,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
                               'audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/aac', 'audio/x-m4a']
where id = 'photos';
