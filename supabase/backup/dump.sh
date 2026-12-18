#!/usr/bin/env bash
# Dumps the database (roles, schema, data) and every storage file into one folder.
# Used by .github/workflows/backup.yml; can also be run by hand. See README.md.
#   SUPABASE_DB_URL            session pooler connection string (secret)
#   SUPABASE_URL               https://<project-ref>.supabase.co (only needed for storage files)
#   SUPABASE_SERVICE_ROLE_KEY  service role key (secret, only needed for storage files)
# Usage: dump.sh <output folder>
set -euo pipefail
OUT=${1:?output folder}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
: "${SUPABASE_DB_URL:?set SUPABASE_DB_URL}"

supabase db dump --remote="$SUPABASE_DB_URL" -f "$OUT/roles.sql" --role-only
supabase db dump --remote="$SUPABASE_DB_URL" -f "$OUT/schema.sql"
supabase db dump --remote="$SUPABASE_DB_URL" -f "$OUT/data.sql" --data-only --use-copy \
  -x storage.buckets_vectors -x storage.vector_indexes

# Storage policies and function permissions, which the dumps above leave out.
{ echo "begin;"; psql "$SUPABASE_DB_URL" -X -q -At -v ON_ERROR_STOP=1 -f "$HERE/post-restore.sql.gen"; echo "commit;"; } > "$OUT/post-restore.sql"

if [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] && [ -n "${SUPABASE_URL:-}" ]; then
  node "$HERE/storage-export.mjs" "$OUT/storage"
  tar -C "$OUT" -czf "$OUT/storage.tar.gz" storage && rm -rf "$OUT/storage"
fi

date -u +%Y-%m-%dT%H:%M:%SZ > "$OUT/taken-at.txt"
(cd "$OUT" && sha256sum ./*.sql ./*.txt $(ls storage.tar.gz 2>/dev/null) > SHA256SUMS)
echo "Backup written to $OUT"
