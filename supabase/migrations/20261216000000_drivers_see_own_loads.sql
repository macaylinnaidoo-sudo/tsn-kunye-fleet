-- Drivers only see the loads they are assigned to.
-- Before this, a driver's login could read every load of their transporter through the API, including
-- what each client pays (quoted_price) and the client's details. The driver screens only ever ask for
-- their own loads, so nothing in the app changes.
drop policy if exists loads_read on public.loads;
create policy loads_read on public.loads for select to authenticated using (
  (transporter_id = public.my_company() and public.my_role() is distinct from 'driver')
  or client_id = public.my_company()
  or driver_id = auth.uid()
);
