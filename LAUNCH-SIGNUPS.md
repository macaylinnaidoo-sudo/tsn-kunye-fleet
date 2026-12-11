# Opening the web app to public sign-ups

What has to be true before strangers register on fleet.tsnkunye.co.za, what this change builds, and the switches to flip.

## Built in this change

| Check | How it works |
|---|---|
| Self-registration | "New here? Register your company" on the sign-in page. Transporter or client, company name, optional CIPC number, name, cell, work email, password, accept terms. |
| Email verification | Supabase sends a confirmation link. `register_company()` refuses until the email is confirmed. |
| A new login has no rights | New logins get role `pending` (was `driver`). They can't see companies or loads, upload files, write driver rows or use AI. |
| Admin approval | New companies start `pending` and can't add trucks, drivers or loads until a TSN admin approves them under Admin > Sign-ups. The free trial starts on approval day. Switch: "Let new companies in without a check". |
| Pause switch | Admin > Sign-ups > Pause sign-ups. |
| Company privacy | Before this change every login could list every company. Now: clients see approved transporters (to book); a transporter sees only clients it already has loads with; drivers see the companies on their loads. |
| Own customers | Control room > Customers, and New load lets you pick one or add one. Only that transporter sees them. With no platform client on the load, the control room presses "Mark delivery complete" after checking the POD. |
| Booking rules | A transporter can book for its own customers, or for platform clients that already booked with it. Clients can have at most 30 open requests. |
| Abuse limits | 25 sign-ups a day across the platform, one company per login, duplicate company names blocked. Daily AI caps: 200 POD checks and 100 document checks per company, 60 help-chat questions per person (Admin > Sign-ups shows them). 15 MB per photo. |
| Tighter writes | Only drivers write vehicle checks, issues, shifts and live location. Clients can no longer add job events (for example a fake "arrived"). Company owners can change only their branding. |
| POPIA basics | Terms of use (/terms) and privacy policy (/privacy), linked from sign-in, register, consent and Account. Acceptance and version are stored on the profile. |

Tests: `supabase/tests/run_local.sh` runs every migration and 58 checks on a local Postgres. All 58 pass.

## Before turning sign-ups on (Tristan)

1. **Email that reaches strangers.** Supabase's built-in email only sends to team members. Free fix: in cPanel make a mailbox `noreply@tsnkunye.co.za`, then Supabase > Authentication > Emails > SMTP settings: host `mail.tsnkunye.co.za`, port 465, that mailbox and its password. Then Authentication > Rate limits: emails per hour to about 30.
2. **Supabase auth settings.** Sign In / Providers: allow new users to sign up ON, Email > Confirm email ON, minimum password length 8. Leave Phone and Anonymous sign-ins OFF. URL configuration: add redirect URL `https://fleet.tsnkunye.co.za/**`.
3. **privacy@tsnkunye.co.za.** The terms and privacy policy point to this address. Create it (or an alias), or choose another.
4. **Legal read.** Terms and privacy policy are written for POPIA but not by a lawyer. Have them checked when you can.
5. **Remove test data.** `supabase/scripts/remove_sim_data.sql` removes SIM companies, users and loads in one transaction (pilot test logins stay).

## Deploy order

1. Migration `20261214000000_public_signup_and_own_customers.sql` (needs your OK on the live database).
2. Edge functions: pod-check, doc-check, assistant, admin-users.
3. Website build from this branch.
4. Steps 1 and 2 above, then try a registration yourself with a personal email.

## Not done yet (later)

- No email to you when someone registers: the Sign-ups tab shows a count. No email to them on approval: phone or email them.
- No captcha. The daily caps limit damage. Cloudflare Turnstile is free but Supabase then asks for it on every sign-in, drivers included.
- Supabase Free plan has about 1 GB of file storage. Real POD photos will fill that; plan on the Pro plan once paying customers are on.
- Rate cards are per platform client; own customers use the standard rate or an agreed price on the load.
- No way yet to send a POD link to an own customer from the app.
