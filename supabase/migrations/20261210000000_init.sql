-- TSN Kunye Fleet POC: database schema
-- Bridging the gap

create extension if not exists pgcrypto;

-- ---------- Core tables ----------
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('transporter', 'client')),
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text not null default '',
  role text not null default 'driver' check (role in ('driver', 'dispatcher', 'client', 'admin')),
  company_id uuid references public.companies,
  phone text,
  popia_consent_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.trucks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies,
  reg text not null,
  kind text not null default 'Tri-axle flatbed',
  created_at timestamptz not null default now()
);

create table public.loads (
  id uuid primary key default gen_random_uuid(),
  ref text not null default ('TK-' || to_char(now(), 'YYMMDD') || '-' || substr(gen_random_uuid()::text, 1, 4)),
  transporter_id uuid not null references public.companies,
  client_id uuid references public.companies,
  driver_id uuid references public.profiles,
  truck_id uuid references public.trucks,
  status text not null default 'requested'
    check (status in ('requested', 'assigned', 'at_pickup', 'in_transit', 'at_drop', 'delivered', 'approved', 'disputed', 'cancelled')),
  goods text not null default '',
  weight_t numeric,
  po_number text,
  pickup_name text not null,
  pickup_lat double precision not null,
  pickup_lng double precision not null,
  drop_name text not null,
  drop_lat double precision not null,
  drop_lng double precision not null,
  pickup_at timestamptz,
  geofence_m integer not null default 300,
  free_wait_min integer not null default 120,
  queue_pos integer not null default 0,
  notes text,
  created_by uuid references public.profiles default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles default auth.uid(),
  truck_id uuid references public.trucks,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  start_lat double precision,
  start_lng double precision
);

create table public.vehicle_checks (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles default auth.uid(),
  truck_id uuid references public.trucks,
  shift_id uuid references public.shifts,
  items jsonb not null default '{}',
  photos jsonb not null default '[]',
  faults integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.load_events (
  id bigint generated always as identity primary key,
  load_id uuid not null references public.loads on delete cascade,
  driver_id uuid references public.profiles default auth.uid(),
  type text not null check (type in ('assigned', 'arrived_pickup', 'departed_pickup', 'arrived_drop', 'departed_drop', 'delivered', 'note')),
  lat double precision,
  lng double precision,
  at timestamptz not null default now()
);

create table public.issues (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles default auth.uid(),
  load_id uuid references public.loads on delete set null,
  kind text not null,
  note text,
  photo_path text,
  lat double precision,
  lng double precision,
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now()
);

create table public.pods (
  id uuid primary key default gen_random_uuid(),
  load_id uuid not null unique references public.loads on delete cascade,
  driver_id uuid not null references public.profiles default auth.uid(),
  receiver_name text not null,
  seal_no text,
  photos jsonb not null default '[]',
  ai_status text not null default 'pending' check (ai_status in ('pending', 'clean', 'exceptions', 'error')),
  ai_check jsonb,
  client_decision text check (client_decision in ('approved', 'disputed')),
  client_note text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.driver_locations (
  driver_id uuid primary key references public.profiles default auth.uid(),
  lat double precision not null,
  lng double precision not null,
  speed double precision,
  heading double precision,
  updated_at timestamptz not null default now()
);

create index on public.loads (transporter_id, status);
create index on public.loads (client_id, status);
create index on public.loads (driver_id, status);
create index on public.load_events (load_id, at);

-- ---------- Helpers ----------
create or replace function public.my_company() returns uuid
language sql stable security definer set search_path = public as
$$ select company_id from public.profiles where id = auth.uid() $$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.driver_company(d uuid) returns uuid
language sql stable security definer set search_path = public as
$$ select company_id from public.profiles where id = d $$;

create or replace function public.can_see_load(l uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (
  select 1 from public.loads x
  where x.id = l and (x.transporter_id = public.my_company() or x.client_id = public.my_company() or x.driver_id = auth.uid())
) $$;

create or replace function public.touch_updated_at() returns trigger language plpgsql as
$$ begin new.updated_at = now(); return new; end $$;
create trigger loads_touch before update on public.loads for each row execute function public.touch_updated_at();

-- New sign-ups get a profile row (role and company are set by an admin or the seed script)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  insert into public.profiles (id, full_name) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- Row level security ----------
alter table public.companies enable row level security;
alter table public.profiles enable row level security;
alter table public.trucks enable row level security;
alter table public.loads enable row level security;
alter table public.shifts enable row level security;
alter table public.vehicle_checks enable row level security;
alter table public.load_events enable row level security;
alter table public.issues enable row level security;
alter table public.pods enable row level security;
alter table public.driver_locations enable row level security;

create policy companies_read on public.companies for select to authenticated using (true);

create policy profiles_read on public.profiles for select to authenticated using (
  id = auth.uid()
  or company_id = public.my_company()
  or id in (select driver_id from public.loads where client_id = public.my_company())
);
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and role = public.my_role() and company_id is not distinct from public.my_company());

create policy trucks_read on public.trucks for select to authenticated using (
  company_id = public.my_company() or id in (select truck_id from public.loads where client_id = public.my_company())
);
create policy trucks_write on public.trucks for all to authenticated
  using (company_id = public.my_company() and public.my_role() = 'dispatcher')
  with check (company_id = public.my_company() and public.my_role() = 'dispatcher');

create policy loads_read on public.loads for select to authenticated using (
  transporter_id = public.my_company() or client_id = public.my_company() or driver_id = auth.uid()
);
create policy loads_insert on public.loads for insert to authenticated with check (
  (public.my_role() = 'client' and client_id = public.my_company())
  or (public.my_role() = 'dispatcher' and transporter_id = public.my_company())
);
create policy loads_update on public.loads for update to authenticated using (
  (public.my_role() = 'dispatcher' and transporter_id = public.my_company())
  or driver_id = auth.uid()
  or (public.my_role() = 'client' and client_id = public.my_company())
);

create policy shifts_own on public.shifts for all to authenticated
  using (driver_id = auth.uid() or public.driver_company(driver_id) = public.my_company())
  with check (driver_id = auth.uid());

create policy checks_insert on public.vehicle_checks for insert to authenticated with check (driver_id = auth.uid());
create policy checks_read on public.vehicle_checks for select to authenticated
  using (driver_id = auth.uid() or public.driver_company(driver_id) = public.my_company());

create policy events_insert on public.load_events for insert to authenticated
  with check (public.can_see_load(load_id));
create policy events_read on public.load_events for select to authenticated using (public.can_see_load(load_id));

create policy issues_insert on public.issues for insert to authenticated with check (driver_id = auth.uid());
create policy issues_read on public.issues for select to authenticated
  using (driver_id = auth.uid() or public.driver_company(driver_id) = public.my_company() or (load_id is not null and public.can_see_load(load_id)));
create policy issues_update on public.issues for update to authenticated
  using (public.driver_company(driver_id) = public.my_company() and public.my_role() = 'dispatcher');

create policy pods_insert on public.pods for insert to authenticated with check (driver_id = auth.uid() and public.can_see_load(load_id));
create policy pods_read on public.pods for select to authenticated using (public.can_see_load(load_id));
create policy pods_update on public.pods for update to authenticated using (public.can_see_load(load_id));

create policy loc_upsert on public.driver_locations for insert to authenticated with check (driver_id = auth.uid());
create policy loc_update on public.driver_locations for update to authenticated using (driver_id = auth.uid());
create policy loc_read on public.driver_locations for select to authenticated using (
  driver_id = auth.uid()
  or public.driver_company(driver_id) = public.my_company()
  or driver_id in (select driver_id from public.loads where client_id = public.my_company() and status in ('assigned', 'at_pickup', 'in_transit', 'at_drop'))
);

-- ---------- Photos storage (private bucket) ----------
insert into storage.buckets (id, name, public) values ('photos', 'photos', false) on conflict (id) do nothing;
create policy photos_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
-- POC simplification: any signed-in user can view photos. Tighten per company before production.
create policy photos_read on storage.objects for select to authenticated using (bucket_id = 'photos');

-- ---------- Live updates ----------
alter publication supabase_realtime add table public.loads, public.driver_locations, public.load_events, public.issues, public.pods, public.vehicle_checks;

-- ---------- Admin (platform owner) sees and manages everything ----------
create policy admin_all_companies on public.companies for all to authenticated using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy admin_all_profiles on public.profiles for all to authenticated using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy admin_all_trucks on public.trucks for all to authenticated using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy admin_all_loads on public.loads for all to authenticated using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy admin_all_shifts on public.shifts for select to authenticated using (public.my_role() = 'admin');
create policy admin_all_checks on public.vehicle_checks for select to authenticated using (public.my_role() = 'admin');
create policy admin_all_events on public.load_events for all to authenticated using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy admin_all_issues on public.issues for all to authenticated using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy admin_all_pods on public.pods for all to authenticated using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy admin_all_locations on public.driver_locations for select to authenticated using (public.my_role() = 'admin');
