-- Trip costing and document verification.
--
-- 1. Trip costing: every load shows what it costs the transporter to run (diesel, maintenance, driver,
--    tolls and other costs) against the price, so the control room sees the margin per load.
--    Diesel uses the official monthly 50ppm price (inland or coast), kept by TSN in fuel_prices.
--    A transporter can use its own price instead (for example its fuel card price).
-- 2. Document verification: driver and truck documents are uploaded to a private bucket, read by AI
--    (edge function doc-check), accepted only when they are the right document, readable, in date and
--    belong to that driver or truck, and their details fill in the driver's or truck's file.
--
-- Costs, pay and ID numbers sit in their own tables, never on loads, trucks or profiles, because
-- clients can read those. Only the transporter's own control room and TSN admins can see them.

-- ---------- Diesel prices (one per month per zone, kept by TSN) ----------
create table if not exists public.fuel_prices (
  month date not null check (extract(day from month) = 1),
  zone text not null check (zone in ('inland', 'coastal')),
  diesel_50ppm numeric(6,2) not null check (diesel_50ppm > 0),   -- R per litre, official DMPR wholesale 0.005% diesel
  source text,
  updated_at timestamptz not null default now(),
  primary key (month, zone)
);
alter table public.fuel_prices enable row level security;
drop policy if exists fuel_prices_read on public.fuel_prices;
create policy fuel_prices_read on public.fuel_prices for select to authenticated using (true);
drop policy if exists fuel_prices_admin on public.fuel_prices;
create policy fuel_prices_admin on public.fuel_prices for all to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

-- Official DMPR prices only (Fuel Price Schedule in the monthly ZIP on dmpr.gov.za): inland = Gauteng zone 9C,
-- coast = zone 1A. TSN updates this each month after the first-Wednesday adjustment.
insert into public.fuel_prices (month, zone, diesel_50ppm, source) values
  ('2026-12-01', 'inland', 30.66, 'Official DMPR Fuel Price Schedule, 2 Dec 2026: diesel 0.005% wholesale, Gauteng zone 9C, 3065.88 c/l'),
  ('2026-12-01', 'coastal', 29.79, 'Official DMPR Fuel Price Schedule, 2 Dec 2026: diesel 0.005% wholesale, coastal zone 1A, 2978.68 c/l')
on conflict (month, zone) do nothing;

-- ---------- A transporter's costing defaults ----------
create table if not exists public.cost_settings (
  company_id uuid primary key references public.companies on delete cascade,
  fuel_zone text not null default 'inland' check (fuel_zone in ('inland', 'coastal')),
  diesel_price_override numeric(6,2) check (diesel_price_override is null or diesel_price_override > 0),
  default_l_per_100km numeric(5,1) not null default 38 check (default_l_per_100km > 0),
  default_maint_per_km numeric(8,2) not null default 2.50 check (default_maint_per_km >= 0),
  default_driver_per_day numeric(10,2) not null default 0 check (default_driver_per_day >= 0),
  km_per_driver_day integer not null default 600 check (km_per_driver_day between 100 and 1500),
  empty_return_pct integer not null default 0 check (empty_return_pct between 0 and 100),
  updated_at timestamptz not null default now()
);

-- ---------- Driver file: pay and details read from documents ----------
create table if not exists public.driver_details (
  driver_id uuid primary key references public.profiles on delete cascade,
  company_id uuid not null references public.companies on delete cascade,
  pay_per_day numeric(10,2) check (pay_per_day is null or pay_per_day >= 0),
  pay_per_km numeric(8,2) check (pay_per_km is null or pay_per_km >= 0),
  id_number text,
  date_of_birth date,
  licence_number text,
  licence_codes text,
  licence_expiry date,
  prdp_number text,
  prdp_categories text,
  prdp_expiry date,
  passport_number text,
  passport_expiry date,
  filled_from_docs jsonb not null default '{}',   -- which fields came from which document
  updated_at timestamptz not null default now()
);

-- ---------- Truck file: running costs and details read from documents ----------
create table if not exists public.truck_details (
  truck_id uuid primary key references public.trucks on delete cascade,
  company_id uuid not null references public.companies on delete cascade,
  l_per_100km numeric(5,1) check (l_per_100km is null or l_per_100km > 0),
  maint_per_km numeric(8,2) check (maint_per_km is null or maint_per_km >= 0),
  make text,
  model text,
  year integer,
  vin text,
  engine_number text,
  gvm_kg integer,
  tare_kg integer,
  licence_disc_expiry date,
  roadworthy_date date,
  operator_card_expiry date,
  insurer text,
  insurance_expiry date,
  filled_from_docs jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

-- ---------- Per-load costs the system cannot work out ----------
create table if not exists public.load_costs (
  load_id uuid primary key references public.loads on delete cascade,
  tolls numeric(10,2) not null default 0 check (tolls >= 0),
  other numeric(10,2) not null default 0 check (other >= 0),
  note text,
  updated_at timestamptz not null default now()
);

alter table public.cost_settings enable row level security;
alter table public.driver_details enable row level security;
alter table public.truck_details enable row level security;
alter table public.load_costs enable row level security;

-- The transporter's own control room, and TSN admins.
create or replace function public.is_fleet_manager(c uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select public.my_role() = 'admin' or (public.my_role() = 'dispatcher' and c = public.my_company()) $$;

drop policy if exists cost_settings_rw on public.cost_settings;
create policy cost_settings_rw on public.cost_settings for all to authenticated
  using (public.is_fleet_manager(company_id)) with check (public.is_fleet_manager(company_id));

drop policy if exists driver_details_read on public.driver_details;
create policy driver_details_read on public.driver_details for select to authenticated
  using (public.is_fleet_manager(company_id) or driver_id = auth.uid());
drop policy if exists driver_details_write on public.driver_details;
create policy driver_details_write on public.driver_details for all to authenticated
  using (public.is_fleet_manager(company_id))
  with check (public.is_fleet_manager(company_id) and public.driver_company(driver_id) = company_id);

drop policy if exists truck_details_rw on public.truck_details;
create policy truck_details_rw on public.truck_details for all to authenticated
  using (public.is_fleet_manager(company_id))
  with check (public.is_fleet_manager(company_id)
              and exists (select 1 from public.trucks t where t.id = truck_id and t.company_id = truck_details.company_id));

drop policy if exists load_costs_rw on public.load_costs;
create policy load_costs_rw on public.load_costs for all to authenticated
  using (exists (select 1 from public.loads l where l.id = load_id and public.is_fleet_manager(l.transporter_id)))
  with check (exists (select 1 from public.loads l where l.id = load_id and public.is_fleet_manager(l.transporter_id)));

-- ---------- Diesel price for a company on a date ----------
create or replace function public.diesel_price(p_company uuid, p_at timestamptz default now())
returns table (price numeric, label text)
language plpgsql stable security definer set search_path = public as
$$
declare
  s cost_settings;
  f fuel_prices;
begin
  select * into s from cost_settings where company_id = p_company;
  if s.diesel_price_override is not null then
    price := s.diesel_price_override; label := 'Your own diesel price'; return next; return;
  end if;
  select * into f from fuel_prices
   where zone = coalesce(s.fuel_zone, 'inland') and month <= date_trunc('month', coalesce(p_at, now()))::date
   order by month desc limit 1;
  if not found then
    select * into f from fuel_prices where zone = coalesce(s.fuel_zone, 'inland') order by month limit 1;
  end if;
  if not found then return; end if;
  price := f.diesel_50ppm;
  label := 'Diesel 50ppm ' || f.zone || ', ' || to_char(f.month, 'Mon YYYY');
  return next;
end $$;
revoke all on function public.diesel_price(uuid, timestamptz) from public, anon;
grant execute on function public.diesel_price(uuid, timestamptz) to authenticated;

-- ---------- Trip cost and margin for one load ----------
-- Returns null for anyone but the transporter's control room and admins.
create or replace function public.trip_cost(p_load uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare
  l loads;
  s cost_settings;
  td truck_details;
  dd driver_details;
  lc load_costs;
  dp record;
  km numeric; driven numeric; litres numeric; l100 numeric; mpk numeric;
  days integer; fuel numeric; maint numeric; driver numeric; total numeric; revenue numeric;
  guesses text[] := '{}';
begin
  select * into l from loads where id = p_load;
  if not found or not public.is_fleet_manager(l.transporter_id) then return null; end if;
  select * into s from cost_settings where company_id = l.transporter_id;
  if not found then
    s.fuel_zone := 'inland'; s.default_l_per_100km := 38; s.default_maint_per_km := 2.50;
    s.default_driver_per_day := 0; s.km_per_driver_day := 600; s.empty_return_pct := 0;
    guesses := array_append(guesses, 'Costing defaults not set, using 38 L/100 km and R2.50/km maintenance');
  end if;
  if l.truck_id is not null then select * into td from truck_details where truck_id = l.truck_id; end if;
  if l.driver_id is not null then select * into dd from driver_details where driver_id = l.driver_id; end if;
  select * into lc from load_costs where load_id = p_load;
  select * into dp from public.diesel_price(l.transporter_id, coalesce(l.pickup_at, l.created_at));

  km := coalesce(l.distance_km, round((public.km_between(l.pickup_lat, l.pickup_lng, l.drop_lat, l.drop_lng) * 1.3)::numeric, 1));
  driven := round(km * (1 + s.empty_return_pct / 100.0), 1);
  l100 := coalesce(td.l_per_100km, s.default_l_per_100km);
  mpk := coalesce(td.maint_per_km, s.default_maint_per_km);
  if td.l_per_100km is null then guesses := array_append(guesses, 'Truck fuel use not set, using the company default'); end if;
  if td.maint_per_km is null then guesses := array_append(guesses, 'Truck maintenance cost not set, using the company default'); end if;
  litres := round(driven * l100 / 100, 1);
  fuel := round(litres * coalesce(dp.price, 0), 2);
  if dp.price is null then guesses := array_append(guesses, 'No diesel price on file'); end if;
  maint := round(driven * mpk, 2);
  days := greatest(1, ceil(driven / s.km_per_driver_day))::integer;
  if l.driver_id is null then
    driver := round(days * s.default_driver_per_day, 2);
    guesses := array_append(guesses, 'No driver assigned yet, using the default driver cost');
  elsif dd.pay_per_day is null and dd.pay_per_km is null then
    driver := round(days * s.default_driver_per_day, 2);
    guesses := array_append(guesses, 'Driver pay not set, using the default driver cost');
  else
    driver := round(days * coalesce(dd.pay_per_day, 0) + driven * coalesce(dd.pay_per_km, 0), 2);
  end if;
  total := fuel + maint + driver + coalesce(lc.tolls, 0) + coalesce(lc.other, 0);
  revenue := l.quoted_price;

  return jsonb_build_object(
    'km', km, 'driven_km', driven, 'empty_return_pct', s.empty_return_pct,
    'l_per_100km', l100, 'litres', litres, 'diesel_price', dp.price, 'diesel_label', dp.label,
    'fuel', fuel, 'maint_per_km', mpk, 'maintenance', maint,
    'driver_days', days, 'driver', driver,
    'tolls', coalesce(lc.tolls, 0), 'other', coalesce(lc.other, 0), 'note', lc.note,
    'total', total, 'revenue', revenue,
    'margin', case when revenue is null then null else revenue - total end,
    'margin_pct', case when coalesce(revenue, 0) = 0 then null else round((revenue - total) / revenue * 100, 1) end,
    'cost_per_km', case when km > 0 then round(total / km, 2) end,
    'guesses', to_jsonb(guesses));
end $$;
revoke all on function public.trip_cost(uuid) from public, anon;
grant execute on function public.trip_cost(uuid) to authenticated;

-- Margins for a list of loads (the control room's load list).
create or replace function public.trip_margins(p_loads uuid[])
returns table (load_id uuid, total numeric, margin numeric, margin_pct numeric)
language plpgsql stable security definer set search_path = public as
$$
declare i uuid; c jsonb;
begin
  foreach i in array coalesce(p_loads, '{}') loop
    c := public.trip_cost(i);
    if c is not null then
      load_id := i; total := (c->>'total')::numeric; margin := (c->>'margin')::numeric; margin_pct := (c->>'margin_pct')::numeric;
      return next;
    end if;
  end loop;
end $$;
revoke all on function public.trip_margins(uuid[]) from public, anon;
grant execute on function public.trip_margins(uuid[]) to authenticated;

-- ---------- Documents ----------
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  driver_id uuid references public.profiles on delete cascade,
  truck_id uuid references public.trucks on delete cascade,
  doc_type text not null check (doc_type in (
    'id_document', 'passport', 'drivers_licence', 'prdp',
    'licence_disc', 'registration_certificate', 'roadworthy', 'operator_card', 'insurance')),
  path text not null,
  status text not null default 'checking' check (status in ('checking', 'verified', 'rejected', 'error')),
  reasons text[] not null default '{}',     -- why it was rejected
  ai_check jsonb,                           -- what the AI read
  doc_number text,
  expires_on date,
  override_note text,                       -- set when a TSN admin accepts a document by hand
  uploaded_by uuid references public.profiles default auth.uid(),
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  check ((driver_id is null) <> (truck_id is null))
);
create index if not exists documents_driver on public.documents (driver_id, doc_type, created_at desc);
create index if not exists documents_truck on public.documents (truck_id, doc_type, created_at desc);
create index if not exists documents_expiry on public.documents (company_id, expires_on) where status = 'verified';

alter table public.documents enable row level security;
drop policy if exists documents_read on public.documents;
create policy documents_read on public.documents for select to authenticated
  using (public.is_fleet_manager(company_id) or driver_id = auth.uid());
drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated
  with check (public.is_fleet_manager(company_id));
drop policy if exists documents_update on public.documents;
create policy documents_update on public.documents for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
drop policy if exists documents_delete on public.documents;
create policy documents_delete on public.documents for delete to authenticated
  using (public.is_fleet_manager(company_id));

-- New documents always start unchecked, in the company's folder, for one of its own drivers or trucks.
-- Only the AI check (service role) or a TSN admin changes the result afterwards.
create or replace function public.guard_document() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  if auth.uid() is null then return new; end if;   -- service role (the AI check)
  if tg_op = 'INSERT' then
    new.status := 'checking'; new.reasons := '{}'; new.ai_check := null; new.doc_number := null;
    new.expires_on := null; new.override_note := null; new.checked_at := null; new.uploaded_by := auth.uid();
    if new.path not like new.company_id::text || '/%' then raise exception 'Document must be in the company''s own folder'; end if;
    if new.driver_id is not null and public.driver_company(new.driver_id) is distinct from new.company_id then
      raise exception 'That driver is not in this company';
    end if;
    if new.truck_id is not null and not exists (select 1 from trucks where id = new.truck_id and company_id = new.company_id) then
      raise exception 'That truck is not in this company';
    end if;
    if new.driver_id is not null and new.doc_type not in ('id_document', 'passport', 'drivers_licence', 'prdp') then
      raise exception 'That is not a driver document';
    end if;
    if new.truck_id is not null and new.doc_type not in ('licence_disc', 'registration_certificate', 'roadworthy', 'operator_card', 'insurance') then
      raise exception 'That is not a truck document';
    end if;
    return new;
  end if;
  -- UPDATE: admins may only accept or reject by hand, with a note.
  if new.company_id is distinct from old.company_id or new.driver_id is distinct from old.driver_id
     or new.truck_id is distinct from old.truck_id or new.path is distinct from old.path or new.doc_type is distinct from old.doc_type then
    raise exception 'Upload a new document instead';
  end if;
  if new.status is distinct from old.status and coalesce(trim(new.override_note), '') = '' then
    raise exception 'Say why you are changing the result';
  end if;
  return new;
end $$;
drop trigger if exists guard_document on public.documents;
create trigger guard_document before insert or update on public.documents
  for each row execute function public.guard_document();

-- Private bucket. Images and PDFs, 10 MB max.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

drop policy if exists documents_upload on storage.objects;
create policy documents_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'documents' and public.is_fleet_manager(((storage.foldername(name))[1])::uuid)
);
drop policy if exists documents_view on storage.objects;
create policy documents_view on storage.objects for select to authenticated using (
  bucket_id = 'documents' and (
    public.is_fleet_manager(((storage.foldername(name))[1])::uuid)
    or exists (select 1 from public.documents d where d.path = name and d.driver_id = auth.uid())
  )
);
drop policy if exists documents_remove on storage.objects;
create policy documents_remove on storage.objects for delete to authenticated using (
  bucket_id = 'documents' and public.is_fleet_manager(((storage.foldername(name))[1])::uuid)
);

alter publication supabase_realtime add table public.documents;
