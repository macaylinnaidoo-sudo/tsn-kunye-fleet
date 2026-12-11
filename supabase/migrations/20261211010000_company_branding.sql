-- Company branding (white label): each company can set its own logo and colour.
-- The app shows a company's logo and colour to that company's own users.

alter table public.companies
  add column if not exists brand_color text check (brand_color is null or brand_color ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists brand_logo text,          -- path in the public 'brand' bucket
  add column if not exists brand_updated_at timestamptz;

-- Control room and client users may update their own company, but only the brand columns.
create policy companies_update_brand on public.companies for update to authenticated
  using (id = public.my_company() and public.my_role() in ('dispatcher', 'client'))
  with check (id = public.my_company() and public.my_role() in ('dispatcher', 'client'));

create or replace function public.guard_company_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() = 'admin' then return new; end if;
  if new.name is distinct from old.name or new.kind is distinct from old.kind
     or new.id is distinct from old.id or new.created_at is distinct from old.created_at then
    raise exception 'Only an admin can change company details';
  end if;
  if new.brand_logo is not null and new.brand_logo not like old.id::text || '/%' then
    raise exception 'Logo must be in the company''s own folder';
  end if;
  new.brand_updated_at := now();
  return new;
end $$;

drop trigger if exists guard_company_update on public.companies;
create trigger guard_company_update before update on public.companies
  for each row execute function public.guard_company_update();

-- Public bucket for logos (logos are meant to be seen). Images only, 1 MB max.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brand', 'brand', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

-- Upload into your own company's folder (admins anywhere).
create policy brand_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'brand' and (
    public.my_role() = 'admin'
    or ((storage.foldername(name))[1] = public.my_company()::text and public.my_role() in ('dispatcher', 'client'))
  )
);
