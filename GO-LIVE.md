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
SUPABASE_URL=https://YOUR-PROJECT.supabase.co SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD=pick-a-strong-one ADMIN_EMAIL=tristan@tsnkunye.co.za node scripts/seed.mjs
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
