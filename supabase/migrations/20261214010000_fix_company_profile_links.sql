-- Hotfix for 20261214000000: companies.registered_by / reviewed_by pointed at profiles, so the API saw three
-- links between profiles and companies and refused "profiles with companies(...)" (PGRST201).
-- That stopped every account loading. Keep the columns, drop the two links.
alter table public.companies drop constraint if exists companies_registered_by_fkey;
alter table public.companies drop constraint if exists companies_reviewed_by_fkey;
notify pgrst, 'reload schema';
