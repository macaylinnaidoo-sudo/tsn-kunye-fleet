-- Security assessment 17 Dec 2026, finding M2.
-- Any signed-in login (and anyone can register one) could call these helpers with another
-- company's id and learn its billing state, truck count, plan, modules, own diesel price,
-- or which clients a transporter works with.
--
-- 1. Helpers that are only used inside other SECURITY DEFINER functions: signed-in users
--    lose EXECUTE. Callers that are SECURITY DEFINER run as the owner, so they keep working.
-- 2. driver_company is used in row-level security policies, so it must stay callable.
--    It now answers only for the caller's own company (or the platform admin, or a
--    server-side call with no login). Every policy compares it with my_company(), so
--    results do not change.
-- 3. diesel_price is called by the app. It now answers only for the caller's own company
--    or the platform admin. trip_cost already checks is_fleet_manager before calling it.

revoke execute on function public.billing_status(uuid) from public, anon, authenticated;
revoke execute on function public.billable_trucks(uuid, date) from public, anon, authenticated;
revoke execute on function public.effective_plan(uuid) from public, anon, authenticated;
revoke execute on function public.has_module(uuid, text) from public, anon, authenticated;
revoke execute on function public.chat_allowed(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.company_active(uuid) from public, anon, authenticated;
revoke execute on function public.account_can_create(uuid) from public, anon, authenticated;
revoke execute on function public.account_is_suspended(uuid) from public, anon, authenticated;

grant execute on function public.billing_status(uuid) to service_role;
grant execute on function public.billable_trucks(uuid, date) to service_role;
grant execute on function public.effective_plan(uuid) to service_role;
grant execute on function public.has_module(uuid, text) to service_role;
grant execute on function public.chat_allowed(uuid, uuid) to service_role;
grant execute on function public.company_active(uuid) to service_role;
grant execute on function public.account_can_create(uuid) to service_role;
grant execute on function public.account_is_suspended(uuid) to service_role;

create or replace function public.driver_company(d uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select p.company_id from public.profiles p
  where p.id = d
    and (auth.uid() is null
         or p.id = auth.uid()
         or p.company_id = public.my_company()
         or public.my_real_role() = 'admin')
$$;

create or replace function public.diesel_price(p_company uuid, p_at timestamptz default now())
returns table(price numeric, label text)
language plpgsql stable security definer set search_path = public as $$
declare s cost_settings; f fuel_prices;
begin
  if auth.uid() is not null
     and p_company is distinct from public.my_company()
     and coalesce(public.my_real_role(), '') <> 'admin' then
    return;
  end if;
  select * into s from cost_settings where company_id = p_company;
  if s.diesel_price_override is not null then
    price := s.diesel_price_override; label := 'Your own diesel price'; return next; return;
  end if;
  select * into f from fuel_prices where zone = coalesce(s.fuel_zone, 'inland')
    and month <= date_trunc('month', coalesce(p_at, now()))::date order by month desc limit 1;
  if not found then
    select * into f from fuel_prices where zone = coalesce(s.fuel_zone, 'inland') order by month limit 1;
  end if;
  if not found then return; end if;
  price := f.diesel_50ppm; label := 'Diesel 50ppm ' || f.zone || ', ' || to_char(f.month, 'Mon YYYY');
  return next;
end $$;

revoke all on function public.diesel_price(uuid, timestamptz) from public, anon;
grant execute on function public.diesel_price(uuid, timestamptz) to authenticated, service_role;
revoke all on function public.driver_company(uuid) from public, anon;
grant execute on function public.driver_company(uuid) to authenticated, service_role;
