#!/bin/bash
# Runs every migration and the sign-up test on a local Postgres 16 (socket in /tmp/pg). Not for the live database.
cd "$(dirname "$0")/../.."
psql -h /tmp/pg -U postgres -q -c 'drop database if exists fleet' -c 'create database fleet' 2>/dev/null
psql -h /tmp/pg -U postgres -d fleet -q -v ON_ERROR_STOP=1 -f supabase/tests/local_stubs.sql 2>/dev/null
for f in supabase/migrations/*.sql; do psql -h /tmp/pg -U postgres -d fleet -q -v ON_ERROR_STOP=1 -f $f 2>&1 | grep -v NOTICE; done
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/public_signup_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS" 
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/customer_invite_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/messages_calls_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/company_admin_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/hardening_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/info_leaks_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/audit_log_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/client_invoicing_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/push_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/document_reminders_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/road_distance_test.sql 2>&1 | grep -E "FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/maintenance_test.sql 2>&1 | grep -E "ERROR|FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/trailers_test.sql 2>&1 | grep -E "ERROR|FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/fuel_log_test.sql 2>&1 | grep -E "ERROR|FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/driver_offline_test.sql 2>&1 | grep -E "ERROR|FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/multi_stop_test.sql 2>&1 | grep -E "ERROR|FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/tracking_link_test.sql 2>&1 | grep -E "ERROR|FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
psql -h /tmp/pg -U postgres -d fleet -q -f supabase/tests/incidents_fines_test.sql 2>&1 | grep -E "ERROR|FAIL|passed|^ +[0-9]+ +\|" | grep -vE "PASS"
