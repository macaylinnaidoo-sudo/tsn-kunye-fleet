# TSN Kunye Fleet POC: go-live guide

Bridging the gap. One app for everyone: what each person sees depends on their login (admin, control room, driver, client). The admin creates every login inside the app.

The same code runs as the iPhone app and as the website. Do these steps on a laptop. Claude Code can run every command for you: open this folder in Claude Code and say "follow GO-LIVE.md".

## What you need

- A laptop with Node.js 20 or newer
- Free accounts: Supabase and Expo (and GitHub to store the code). The website runs on the existing Fairhost cPanel hosting.
- An Anthropic API key with a low monthly spend limit, for the AI POD check
- For TestFlight: your Apple Developer account

## 1. Database (Supabase, about 10 minutes)

1. Create a project at supabase.com. Pick the closest region (there is no South African region, so data sits in Europe; drivers and clients agree to this in the app).
2. Open SQL Editor, paste the whole of `supabase/migrations/20261210000000_init.sql`, and run it.
3. From Project Settings, API, copy the Project URL, the anon public key and the service role key. Keep the service role key private: it never goes into the app.

## 1b. Driver sign-in (cell number, no email)

Drivers have no email. For the POC they sign in with their **cell number and a password** the admin gives them. This is free: no SMS is sent. Control room, clients and admins sign in with email and password.

Later, to switch drivers to 6-digit SMS codes instead (paid per SMS):

1. Open an account with an SMS provider that Supabase supports (Twilio, MessageBird or Vonage; Twilio works for South African numbers).
2. In Supabase, Authentication, Sign In / Providers, Phone: turn it on, pick the provider and paste its keys. Optionally add test numbers with a fixed code, such as `27999000001=123456`.
3. Set the Edge Function secret `DRIVER_LOGIN=sms` and the app variable `EXPO_PUBLIC_DRIVER_LOGIN=sms`, then rebuild the app. Existing drivers keep working, because their cell number is already on their account.

## 2. Server functions (AI POD check and user admin)

```
npx supabase login
npx supabase link --project-ref YOUR-PROJECT-REF
npx supabase functions deploy pod-check
npx supabase functions deploy admin-users
npx supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
```

## 3. Your admin login and starter data

```
cd app
npm install
SUPABASE_URL=https://YOUR-PROJECT.supabase.co SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD=pick-a-strong-one ADMIN_EMAIL=you@yourcompany.co.za node scripts/seed.mjs
```

This creates your master admin login, a pilot transporter and client, two trucks, one test login per profile type and one demo load:

| Profile | Login |
| --- | --- |
| Admin (master) | ADMIN_EMAIL + DEMO_PASSWORD |
| Control room | dispatch@tsnfleet.demo + DEMO_PASSWORD |
| Client | client@tsnfleet.demo + DEMO_PASSWORD |
| Driver 1 and 2 | Cell 099 900 0001 and 099 900 0002 + DEMO_PASSWORD |

Delete or replace the test users once real people are added.

## 3b. Check the database captures everything

```
cd app
SUPABASE_URL=https://YOUR-PROJECT.supabase.co SUPABASE_ANON_KEY=... DEMO_PASSWORD=... node scripts/e2e-check.mjs
```

This signs in as every profile type, exactly like the app, and walks one load from client booking to control room assignment, driver clock-in, vehicle check, location, pickup, drop-off, issue report, POD photo, AI check and client approval. It also checks that the security rules block a client booking in another company's name and a driver uploading into someone else's folder. Every step prints PASS or FAIL. The test load is left in place, marked "Automated go-live check".

## 4. Point the app at the database

Copy `app/.env.example` to `app/.env` and fill in the Project URL and the anon key.

## 5. iPhone today, with Expo Go (free)

```
cd app
npx expo start --tunnel
```

Install Expo Go from the App Store, then scan the QR code with the iPhone camera. The app opens in Expo Go. This works while the laptop is running the command, which is fine for testing.

Expo Go limits: location is shared while the app is open on screen, not in the background.

## 6. Proper iPhone app on TestFlight (Apple Developer account)

```
npm install -g eas-cli
eas login
cd app
eas init
eas env:create --name EXPO_PUBLIC_SUPABASE_URL --value https://YOUR-PROJECT.supabase.co --environment production --visibility plaintext
eas env:create --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value YOUR-ANON-KEY --environment production --visibility plaintext
eas build -p ios --profile production
eas submit -p ios --latest
```

The build runs in Expo's cloud, so no Mac is needed. EAS asks you to sign in to your Apple account and creates the certificates. After the upload, open App Store Connect, go to TestFlight, add yourself as an internal tester, then install the TestFlight app on your iPhone and download TSN Kunye Fleet. Apple's first processing can take from a few minutes to a few hours.

Before a wider rollout, the bundle ID `za.co.tsnkunye.fleet` in `app/app.json` must be registered under your Apple account (EAS offers to do it).

## 7. The website (live at https://fleet.tsnkunye.co.za)

Hosted on the existing Fairhost cPanel account for tsnkunye.co.za, subdomain `fleet`. To update it:

```
cd app
npm run build:web
```

Zip the contents of `dist-web` (include the hidden `.htaccess` below), upload it to the `fleet.tsnkunye.co.za` folder in cPanel File Manager, and extract it over the old files.

`.htaccess` (forces https and sends every page to the app):

```
Options -Indexes
RewriteEngine On
RewriteCond %{HTTPS} off
RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^ index.html [L]
```

**iPhone without the App Store (free):** open the site in Safari, tap Share, then Add to Home Screen. It opens full screen with the TSN Fleet icon, like an app. This is how drivers use it during the POC.

## 8. First run

1. Sign in with your admin email and DEMO_PASSWORD (Email and password tab), and accept the privacy screen.
2. Companies and trucks: add the real pilot transporter, client and trucks.
3. Users: add each person with their role and company. Drivers are added by cell number (no email). The app shows a temporary password once; send it to them yourself, privately.
4. Control room: create a load or wait for a client booking, assign a driver and truck.
5. Driver: clock in, do the vehicle check, open the job, navigate, arrive, capture the POD.
6. Client: approve or dispute the delivery after the AI check.

## 9. Subscriber billing and account blocking

What it does: every transporter gets an EFT reference (TSNF-0001), a 90 day free trial with everything on, then Paid or the Free version. Paid accounts get an invoice on the 1st (due on the 7th) for their tier plus add-ons. Unpaid invoices move the account to warning (1 day late), restricted (8 days: no new loads or trucks) and suspended (15 days: control room locked, drivers can finish trips under way). Payment lifts it straight away. TSN admins manage it all under Admin > Subscribers.

1. **Database:** run `supabase/migrations/20261212000000_subscriber_billing.sql` in the SQL editor. Existing transporters get a reference and a trial starting that day.
2. **Bank details:** Admin > Subscribers > Billing settings and prices. Enter the bank details subscribers must pay into and check the tiers.
3. **Billing function:** deploy `supabase/functions/billing` (Verify JWT off, like the others). Add the secret `BILLING_CRON_SECRET` (any long random text).
4. **Hourly run** (SQL editor, once; replace the two placeholders):
   ```sql
   create extension if not exists pg_cron;
   create extension if not exists pg_net;
   select cron.schedule('tsn-billing-hourly', '7 * * * *', $$
     select net.http_post(
       url := 'https://<project-ref>.supabase.co/functions/v1/billing',
       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', '<BILLING_CRON_SECRET>'),
       body := '{"action":"run"}'::jsonb)
   $$);
   ```
   Until this is set up, press "Run billing and sync now" in Subscribers.
5. **Xero (optional at first):** without it, invoices stay in the app and you press "Record EFT received" on an invoice when the money arrives. To connect:
   - At developer.xero.com, sign in as TSN, create a Web app. Redirect URI: `https://<project-ref>.supabase.co/functions/v1/billing`. The free Starter tier is enough (one connection: TSN's own Xero).
   - Add secrets `XERO_CLIENT_ID` and `XERO_CLIENT_SECRET` to the Supabase functions.
   - In Admin > Subscribers press Connect Xero and choose TSN Kunye (Pty) Ltd.
   - In Billing settings set the Xero income account code (for example a new "Fleet subscriptions" revenue account).
6. **Daily routine for payments:** reconcile the bank feed in Xero each morning. Subscriber EFTs carry the TSNF reference and the invoice amount, so Xero suggests the match; accept it. Within the hour the app sees the invoice as paid and unblocks the account. If a client sends proof of payment before it clears, open their account in Subscribers and press Promise to pay (3 days).

## Known POC limits

- Location sharing runs while the app is open (background tracking comes with the full build).
- Address search uses OpenStreetMap's free service, fine for pilot volumes only.
- Supabase's free plan pauses a project after a week without use and has no daily backups.
- Not in the POC: payments and escrow, the marketplace, contracts, ratings, recovery partners, tracker integrations.

## Trip costing and document checks

1. Run `supabase/migrations/20261213000000_trip_costing_and_documents.sql` in the SQL editor (after the rate cards migration).
   It adds the diesel price table (seeded with December 2026), costing settings, driver and truck files, per-load tolls,
   the documents table and the private `documents` bucket.
2. Deploy the edge function `doc-check` (same settings as `pod-check`: "Verify JWT with legacy secret" OFF). It uses the
   existing `ANTHROPIC_API_KEY`. Optional `DOC_CHECK_MODEL` secret to use a stronger model for documents.
3. Redeploy `admin-users`: the control room can now add drivers to its own company and reset its own drivers' passwords.
4. Each month, after the first-Wednesday fuel price announcement, an admin enters the new diesel 50ppm prices
   (inland and coast) under Admin > Diesel.

## Invoicing clients (POD to paid)

Transporters invoice their own clients from loads whose POD is approved. Part of the "Billing and Rates with Xero" add-on (on during the trial).

1. Run `supabase/migrations/20261222000000_client_invoicing.sql` in the SQL editor.
2. Deploy the `client-invoicing` edge function with Verify JWT ON.
3. Xero (optional, free): in the TSN Fleet app on developer.xero.com add a second redirect URI,
   `https://<project>.supabase.co/functions/v1/client-invoicing`, and make sure the app may ask for
   `accounting.attachments` (POD photos go on the Xero invoice). The same XERO_CLIENT_ID / XERO_CLIENT_SECRET
   secrets are used. Each transporter connects its own Xero under Invoices, Settings.
4. Email without Xero uses the noreply@ mailbox: set the `SMTP_PASS` secret on `client-invoicing`.
   Without it, invoices are downloaded as PDF and sent by hand.
5. Site build from this branch.

Where it is: company admin, Invoices tab. Control room, Invoices button at the top. Clients, Invoices tab.
Rules: one client per invoice; a load can be on one invoice; an invoice cannot be edited, only voided (its loads
go back to Ready to invoice). Waiting time is charged at the company's hourly rate when the Detention add-on is on.
Tests: `supabase/tests/client_invoicing_test.sql` (via run_local.sh).

## Push notifications (phones told even when the app is closed)

Free: Web Push for the website and home-screen app. Store app (Expo push tokens) is supported by the server side;
the app registers them once expo-notifications is added to the store build.

Nobody types a key: the database makes the shared secret, and the push function makes the Web Push keys the first
time it runs (both kept in the server-only push_config table).
1. Turn on the `pg_net` extension, then run `20261223000000_push_notifications.sql`.
2. Deploy the `push` edge function with Verify JWT OFF (the shared secret header protects it), and call it once so
   it makes its keys (it answers "Not allowed", which is fine).
3. `update push_config set function_url = 'https://<project>.supabase.co/functions/v1/push';`
4. Build the site as usual.

Who is told: drivers (new job, job cancelled, messages, calls); control room and company admin (new booking,
delivery disputed, POD approved and ready to invoice, driver alerts, messages, calls, booking cancelled);
clients (truck assigned, on the way, delivery note to approve, new invoice, messages, calls). Never the person
who did it, and only people whose phone allowed notifications. iPhone: only for the app added to the Home Screen.
Tests: `supabase/tests/push_test.sql`.

## Document expiry reminders

Run `20261224000000_document_reminders.sql` (after the push notifications migration). Reminders for the newest
verified copy of each driver and truck document: 30, 14, 7 and 1 day before, on the day, then weekly for 8 weeks.
Office (control room and company admin) and, for driver documents, the driver. 30 days, 7 days and expired also
go by email (needs `SMTP_PASS` on the `push` function). It runs when the office opens the app, once a day per company.
Optional daily run for companies nobody opens that day (needs the pg_cron extension):
`select cron.schedule('document-reminders', '0 5 * * *', 'select public.document_reminders_run()');` (05:00 UTC = 07:00 SAST).
Tests: `supabase/tests/document_reminders_test.sql`.

## Road distance (dependable km for quotes)
- Migration `20261225000000_road_distance.sql`: `route_cache` (server only), `loads.distance_source` and `loads.duration_min`.
  The price trigger now takes the distance from `route_cache`, never from the app. No cached route: straight line x 1.3, marked "estimate".
  The control room may correct a distance by hand (within 0.95x to 3x the straight line); it shows as "set by the control room".
- Deploy edge function `route` with "Verify JWT" ON. It tries, in order: Valhalla truck route (FOSSGIS public server, free),
  OpenRouteService heavy vehicle route (only if the `ORS_API_KEY` secret is set; free account, 2,000 routes a day), then OSRM car route.
  Each lane is looked up once and cached, so the public servers are hardly used.
- Then build and upload the site as usual.

## Maintenance schedule
- Migration `20261227000000_maintenance.sql` (after trailers): odometer readings (from the driver's daily check, the office, or a finished service),
  maintenance plans per truck (every X km and/or every Y days), the work log with costs, and reminders (once when due soon, once when overdue, overdue also by email).
- No new edge function or secret. The control room sends due reminders when it opens the app. Optional daily run with pg_cron:
  `select cron.schedule('maintenance-reminders', '15 5 * * *', 'select public.maintenance_reminders_run()');`
- The site build that carries this needs the migration first (the daily check now saves `odometer_km`).

## Trailers
- Migration `20261226000000_trailers.sql` (runs before the maintenance one): trailers per transporter, each truck's usual trailer,
  and the trailer (plus a second one for an interlink) on each load. Trailer licence discs, roadworthy and services are maintenance plans by date.
- No edge function or secret.

## Fuel log
- Migration `20261228000000_fuel_log.sql` (after maintenance): `fuel_fills` per truck (litres, amount, odometer, full tank, station, slip photo),
  logged by the driver (own fills, up to 3 days back) or the office. A fill's odometer also becomes an odometer reading for maintenance.
- `fuel_summary(company, from, to)`: litres, spend, average price, real L/100km between full tanks against the truck's planned figure
  (flagged at 15% or more over), and fills to check (over 1,000 L or a price far above the official diesel price).
- No edge function or secret. Tests: `supabase/tests/fuel_log_test.sql`.

## Driver offline mode
- Migration `20261229000000_driver_offline.sql` (after fuel log): `received_at` on job events, issues, checks, shifts and PODs;
  `load_events.client_ref`; the phone's times are kept within limits (never in the future, at most 3 days back, a job step never
  before the previous one); drivers can only move a job forward; `driver_step()` sends a job step and is safe to repeat.
- The site build that carries this needs the migration first (the driver app calls `driver_step`).
- The service worker (`public/sw.js`) now keeps a copy of the app so it opens with no signal. The page is still fetched fresh
  whenever there is signal, so deploys are picked up as before.
- Tests: `supabase/tests/driver_offline_test.sql`; browser check with the network cut: project files `fleet-web/offline/offline.mjs`.

## Multi-stop and repeat loads
- Migration `20261230000000_multi_stop_and_repeat.sql` (after driver offline): `loads.via` (up to 8 stops on the way, collect or drop off),
  distance and price over every leg, `driver_stop()` for arriving at and leaving a stop, `load_repeats` with `repeat_loads_run()`.
- No new edge function: the app asks the `route` function once per leg (needs the road distance function deployed for road kilometres).
- Repeats are booked a week ahead when the control room or the client opens the app. Waiting time at stops on the way is shown
  but not billed yet (billing still uses pickup and drop-off waiting).
- Tests: `supabase/tests/multi_stop_test.sql`; browser check: project files `fleet-web/multi-stop/stops.mjs`.

## Tracking link for receivers
- Migration `20261231000000_tracking_link.sql` (after multi-stop): `load_tracking`, `tracking_link()`, `tracking_off()`, and
  `track_load()` for the service role only (no database function is open to anon).
- Deploy edge function `track` with "Verify JWT" OFF (the page has no login; the 64-character token is the key). Optional
  secret `TRACK_ORIGINS` (default https://fleet.tsnkunye.co.za) for the allowed page origin.
- The page is the normal site at `/track/<token>`; the site's `.htaccess` already sends unknown paths to the app.
- Tests: `supabase/tests/tracking_link_test.sql`; browser checks in project files `fleet-web/multi-stop/stops.mjs`.

## Incidents and fines
- Migration `20270101000000_incidents_and_fines.sql` (after the tracking link): `fines` (driver found from the shift or load on that truck
  at the time), `incidents` (police case, insurer, claim, costs, photos, can start from a driver's issue report), `fines_reminders_run()`.
- No edge function or secret. The control room sends fine reminders when it opens the app. Optional daily run with pg_cron:
  `select cron.schedule('fine-reminders', '30 5 * * *', 'select public.fines_reminders_run()');`
- Tests: `supabase/tests/incidents_fines_test.sql`; browser checks in project files `fleet-web/multi-stop/stops.mjs`.
