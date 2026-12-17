#!/usr/bin/env bash
# Restores a backup folder made by dump.sh into an EMPTY Supabase database and checks that every
# table has exactly the number of rows the dump holds. Never point this at the live database.
# Usage: restore-check.sh <backup folder> <target db url, e.g. postgresql://postgres:postgres@127.0.0.1:54322/postgres>
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
DIR=${1:?backup folder}
TARGET=${2:?target database url}
case "$TARGET" in *supabase.co*|*pooler.supabase.com*) echo "Refusing: the target looks like a hosted Supabase project. Use a local or throwaway database."; exit 2;; esac

(cd "$DIR" && sha256sum -c --quiet SHA256SUMS) && echo "Checksums OK"

# The empty project already has the Supabase roles; skip errors about them existing.
psql "$TARGET" -q -f "$DIR/roles.sql" 2>&1 | grep -v 'already exists' || true
psql "$TARGET" -q -v ON_ERROR_STOP=1 --single-transaction -f "$DIR/schema.sql" > /dev/null
psql "$TARGET" -q -v ON_ERROR_STOP=1 --single-transaction \
  -c 'SET session_replication_role = replica' -f "$DIR/data.sql" > /dev/null
psql "$TARGET" -q -v ON_ERROR_STOP=1 -f "$DIR/post-restore.sql" > /dev/null
echo "Restore loaded"

# Rows per table in the dump (COPY blocks) versus rows in the restored database.
awk '/^COPY /{t=$2; n=0; inblk=1; next} inblk && /^\\\.$/{print t, n; inblk=0; next} inblk{n++}' "$DIR/data.sql" | sort > /tmp/expected.txt
fail=0; tables=0; rows=0
while read -r t n; do
  got=$(psql "$TARGET" -At -c "select count(*) from $t")
  tables=$((tables+1)); rows=$((rows+n))
  if [ "$got" != "$n" ]; then echo "MISMATCH $t: dump $n, restored $got"; fail=1; fi
done < /tmp/expected.txt
for t in public.companies public.profiles auth.users; do
  grep -q "^\"\?${t%%.*}\"\?\.\"\?${t#*.}\"\? " /tmp/expected.txt || { echo "MISSING table in dump: $t"; fail=1; }
done
# Security settings came back too.
anon=$(psql "$TARGET" -At -c "select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')")
[ "$anon" = 0 ] || { echo "Functions callable without login after restore: $anon"; fail=1; }
norls=$(psql "$TARGET" -At -c "select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity")
[ "$norls" = 0 ] || { echo "Tables without row level security after restore: $norls"; fail=1; }
sp=$(psql "$TARGET" -At -c "select count(*) from pg_policies where schemaname = 'storage'")
want=$(grep -c '^create policy' "$DIR/post-restore.sql" || true)
[ "$sp" = "$want" ] || { echo "Storage policies: expected $want, got $sp"; fail=1; }
echo "Checked $tables tables, $rows rows, $sp storage policies, function permissions and row level security"
[ $fail = 0 ] && echo "RESTORE CHECK PASSED" || { echo "RESTORE CHECK FAILED"; exit 1; }
