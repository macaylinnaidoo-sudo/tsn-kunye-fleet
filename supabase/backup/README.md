# Backups and restores

The live Supabase project is on the Free plan, which keeps **no backups of its own**. This folder and
`.github/workflows/backup.yml` fill that gap at no cost (ISO 27001 fix F4, Annex A 8.13).

## What runs

Every Sunday at 01:00 South African time (and whenever you press **Run workflow** under
Actions > Weekly backup), GitHub:

1. Dumps the database with the Supabase CLI: `roles.sql`, `schema.sql`, `data.sql` (all rows, including
   logins and password hashes), plus `post-restore.sql` (storage policies and function permissions,
   which the dump leaves out).
2. Downloads every storage file (PODs, photos, voice notes, documents, logos) into `storage.tar.gz`.
3. **Test-restores** it into an empty local Supabase database and checks that every table has the same
   number of rows as the dump, that no function is open to signed-out users, that every table still
   has row level security and that the storage policies are back. If any check fails, the run fails and
   GitHub emails you.
4. Encrypts everything with AES-256 using your backup passphrase, opens the encrypted file again to
   prove it works, and keeps it as a download on the run for **90 days** (about 13 weekly copies).

Nothing unencrypted leaves the GitHub runner. The log shows only counts.

## One-time setup (Tristan, about 10 minutes)

In GitHub: repository **Settings > Secrets and variables > Actions > New repository secret**. Add:

| Secret | Where to get it |
|---|---|
| `SUPABASE_DB_URL` | Supabase dashboard > **Connect** > **Session pooler** connection string, with the database password filled in. (Use the session pooler: GitHub runners can't reach the direct address.) If you have never seen the database password, reset it first under Project Settings > Database. |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase dashboard > Project Settings > API keys > the **secret** (service role) key. Optional: without it, storage files are not backed up. |
| `BACKUP_PASSPHRASE` | Make a long random password in your password manager (30+ characters) and keep it there. **Without it no backup can be opened.** |

Then open **Actions > Weekly backup > Run workflow** once and check it goes green.

Recommended at the same time: make the repository private (Settings > General > Danger zone), so only
you can see the encrypted files and the run logs. The backups are safe either way because they are
encrypted, but a private repo is the better default.

## Monthly ISMS check

Open Actions > Weekly backup. The last four runs should be green. Note it in the ISMS log. A green run
**is** the restore test the ISO 27001 pack asks for every quarter.

## Restoring for real

Do this only after deciding with Tristan (see the Incident Response Plan). Prefer restoring into a
**new** Supabase project, so the damaged one stays as evidence.

1. Download the newest good backup: Actions > Weekly backup > pick a run > Artifacts.
2. Open it (OpenSSL 1.1.1 or 3.x, for example in Claude's cloud workspace or any Linux machine):
   `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in tsnk-fleet-backup-DATE.tar.gz.enc | tar -xzf -`
   (it asks for the passphrase), then `cd backup && sha256sum -c SHA256SUMS`.
3. Create the new project in the same region (West EU, Ireland) and on the same Postgres major version (17).
4. Load it, with the new project's **session pooler** connection string as `$NEW_DB`:
   ```
   psql "$NEW_DB" -f roles.sql
   psql "$NEW_DB" -v ON_ERROR_STOP=1 --single-transaction -f schema.sql
   psql "$NEW_DB" -v ON_ERROR_STOP=1 --single-transaction -c 'SET session_replication_role = replica' -f data.sql
   psql "$NEW_DB" -v ON_ERROR_STOP=1 -f post-restore.sql
   ```
   (`restore-check.sh` does the same and refuses to touch hosted projects, so use these commands for a real restore.)
5. Storage files: unpack `storage.tar.gz` and upload each bucket folder to the same bucket and path
   (for example with `supabase storage cp -r --experimental`).
6. Settings that live outside the database and must be set again by hand:
   - Auth: Site URL `https://fleet.tsnkunye.co.za`, redirect URLs, sign-ups on, confirm email on,
     custom SMTP (`mail.tsnkunye.co.za`, port 465, user noreply@), email templates
     (`supabase/email-templates/build.py`), email link expiry 1 hour.
   - Edge functions: deploy all of `supabase/functions/*`, with the same Verify JWT settings as the
     old project (last noted: off for admin-users, pod-check and billing; on for assistant, call-ice,
     customer-invite and delete-account; check doc-check in the dashboard), and set their secrets again
     (`ANTHROPIC_API_KEY`, `SMTP_PASS`, Xero and TURN secrets if used, `ALLOWED_ORIGIN` only if needed).
7. Rebuild the website with the new project's URL and publishable key (`npm run build:web`) and upload it.
8. Sign in as each profile and check a load, a POD photo and a document open.
9. Record what was done in the incident log.

## Testing the scripts locally

```
supabase init && supabase db start                       # an empty local Supabase database on port 54322
SUPABASE_DB_URL=postgresql://... bash dump.sh /tmp/bk     # dump any database you are allowed to
bash restore-check.sh /tmp/bk postgresql://postgres:postgres@127.0.0.1:54322/postgres
```
