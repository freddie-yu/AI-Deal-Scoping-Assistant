#!/usr/bin/env bash
# CI-only: the named service container is disposable. Never use a production container.
set -euo pipefail
container="${1:?CI PostgreSQL service container ID required}"
test "$(docker exec "$container" psql -U postgres -d deal_test -At -c "SELECT current_database()")" = deal_test
test "$(docker exec "$container" psql -U postgres -d deal_test -At -c 'SELECT count(*) FROM deal.cases')" -gt 0
umask 077
backup="$(mktemp -d)"
trap 'rm -rf "$backup"' EXIT
docker exec "$container" pg_dump -U postgres -Fc deal_test > "$backup/deal.dump"
sha256sum "$backup/deal.dump"
docker exec "$container" createdb -U postgres deal_restore
docker exec -i "$container" pg_restore -U postgres --exit-on-error -d deal_restore < "$backup/deal.dump"
# Compare exact case JSON, role memberships, accounts and audit records; no raw rows or secrets printed.
snapshot() {
 docker exec "$container" psql -X -U postgres -d "$1" -At -v ON_ERROR_STOP=1 -c "
 SELECT encode(sha256(convert_to(jsonb_build_object(
 'cases',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM deal.cases c),
 'members',(SELECT jsonb_agg(to_jsonb(m) ORDER BY case_id,username) FROM deal.members m),
 'users',(SELECT jsonb_agg(to_jsonb(u) ORDER BY username) FROM deal.users u),
 'audit',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM deal.audit a)
 )::text,'UTF8')),'hex');"
}
test "$(snapshot deal_test)" = "$(snapshot deal_restore)"
docker exec "$container" psql -U postgres -d deal_restore -v ON_ERROR_STOP=1 -c 'DELETE FROM deal.login_sessions;'
test "$(docker exec "$container" psql -U postgres -d deal_restore -At -c 'SELECT count(*) FROM deal.login_sessions')" = 0
echo 'PASS: pg_dump/pg_restore exact case, ACL, account and audit integrity; restored login sessions invalidated.'
