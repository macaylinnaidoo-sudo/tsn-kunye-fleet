-- Trailers: a transporter's trailers, the usual trailer of each truck, and the trailer(s) on each load.
-- An interlink pulls two trailers, so a load can carry a second one. Trailer services and the yearly licence disc
-- and roadworthy are tracked as maintenance plans (see the maintenance migration).

create table if not exists public.trailers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  reg text not null check (length(btrim(reg)) between 2 and 20),
  kind text not null default 'Flatbed' check (length(kind) <= 40),
  capacity_t numeric(6,1) check (capacity_t is null or capacity_t between 0 and 200),
  vin text check (vin is null or length(vin) <= 30),
  note text check (note is null or length(note) <= 200),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (company_id, reg)
);
create index if not exists trailers_company on public.trailers (company_id);
alter table public.trailers enable row level security;

alter table public.trucks add column if not exists default_trailer_id uuid references public.trailers on delete set null;
alter table public.loads
  add column if not exists trailer_id uuid references public.trailers on delete set null,
  add column if not exists trailer2_id uuid references public.trailers on delete set null;
create index if not exists loads_trailer on public.loads (trailer_id);

drop policy if exists trailers_read on public.trailers;
create policy trailers_read on public.trailers for select to authenticated using (
  public.my_role() = 'admin' or company_id = public.my_company()
  or id in (select trailer_id from public.loads where client_id = public.my_company())
  or id in (select trailer2_id from public.loads where client_id = public.my_company())
);
drop policy if exists trailers_write on public.trailers;
create policy trailers_write on public.trailers for all to authenticated
  using (public.is_fleet_manager(company_id)) with check (public.is_fleet_manager(company_id));


-- Trailers on a load, and a truck's usual trailer, must belong to the same transporter.
create or replace function public.guard_load_trailers() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.trailer_id is not null and new.trailer_id is not distinct from new.trailer2_id then
    raise exception 'Choose two different trailers';
  end if;
  if new.trailer2_id is not null and new.trailer_id is null then
    new.trailer_id := new.trailer2_id; new.trailer2_id := null;
  end if;
  if (new.trailer_id is not null and not exists (select 1 from trailers where id = new.trailer_id and company_id = new.transporter_id))
     or (new.trailer2_id is not null and not exists (select 1 from trailers where id = new.trailer2_id and company_id = new.transporter_id)) then
    raise exception 'You can only use your own trailers';
  end if;
  return new;
end $$;
drop trigger if exists loads_trailers_guard on public.loads;
create trigger loads_trailers_guard before insert or update of trailer_id, trailer2_id, transporter_id on public.loads
  for each row execute function public.guard_load_trailers();
revoke all on function public.guard_load_trailers() from public, anon, authenticated;

create or replace function public.guard_truck_trailer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.default_trailer_id is not null and not exists (select 1 from trailers where id = new.default_trailer_id and company_id = new.company_id) then
    raise exception 'You can only pair your own trailer';
  end if;
  return new;
end $$;
drop trigger if exists trucks_trailer_guard on public.trucks;
create trigger trucks_trailer_guard before insert or update of default_trailer_id on public.trucks
  for each row execute function public.guard_truck_trailer();
revoke all on function public.guard_truck_trailer() from public, anon, authenticated;
