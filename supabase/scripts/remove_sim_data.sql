-- Removes the test data the simulation made on 2026-12-10/11 (SIM companies, sim.* users, SIM drivers, SIM- loads).
-- Run in the Supabase SQL editor ONLY with Tristan's go-ahead. It is one transaction: if any step fails, nothing is deleted.
-- It does not touch the pilot test logins (dispatch@ / client@tsnfleet.demo, drivers 099 900 0001/2) or real companies.
-- Photos and documents the SIM users uploaded stay in storage; delete their folders in Storage if wanted.

begin;

create temp table sim_companies on commit drop as
  select id from public.companies where name ilike 'SIM %';
create temp table sim_users on commit drop as
  select id from auth.users
  where email ilike 'sim.%@tsnfleet.demo'
     or email like '2799910%@drivers.tsnkunye.co.za'
     or id in (select id from public.profiles where company_id in (select id from sim_companies));
create temp table sim_loads on commit drop as
  select id from public.loads
  where po_number like 'SIM-%'
     or transporter_id in (select id from sim_companies) or client_id in (select id from sim_companies)
     or driver_id in (select id from sim_users) or created_by in (select id from sim_users);
create temp table sim_trucks on commit drop as
  select id from public.trucks where company_id in (select id from sim_companies);

-- Preview: check these numbers before committing (expected about 6 companies, 12 users, 8-10 loads, 10 trucks).
select (select count(*) from sim_companies) companies, (select count(*) from sim_users) users,
       (select count(*) from sim_loads) loads, (select count(*) from sim_trucks) trucks;

-- Stop here if something outside the test data was caught: a real company must never match.
do $$ begin
  if exists (select 1 from public.loads l where l.id in (select id from sim_loads)
             and (l.transporter_id not in (select id from sim_companies) or l.client_id not in (select id from sim_companies))
             and l.po_number not like 'SIM-%') then
    raise exception 'A non-SIM company has a load with SIM users. Check before deleting.';
  end if;
end $$;

delete from public.loads where id in (select id from sim_loads);                       -- events, PODs, costs go with them
delete from public.issues where driver_id in (select id from sim_users);
delete from public.vehicle_checks where driver_id in (select id from sim_users) or truck_id in (select id from sim_trucks);
delete from public.shifts where driver_id in (select id from sim_users) or truck_id in (select id from sim_trucks);
delete from public.load_events where driver_id in (select id from sim_users);
delete from public.driver_locations where driver_id in (select id from sim_users);
delete from public.documents where uploaded_by in (select id from sim_users) or company_id in (select id from sim_companies);
delete from public.trucks where id in (select id from sim_trucks);
update public.profiles set company_id = null where id in (select id from sim_users);
delete from public.companies where id in (select id from sim_companies);                -- billing, rates, customers go with them
delete from public.ai_usage where user_id in (select id from sim_users);
delete from auth.users where id in (select id from sim_users);                         -- profiles go with them

commit;
