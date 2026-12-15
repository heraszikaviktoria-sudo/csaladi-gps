#!/usr/bin/env bash
# Runs SQL on the Supabase project through the Management API and prints the rows as JSON.
# usage: scripts/sql.sh "select 1"   or   scripts/sql.sh -f file.sql
set -euo pipefail
: "${SUPABASE_ACCESS_TOKEN:?}" "${SUPABASE_PROJECT_REF:?}"
if [ "${1:-}" = "-f" ]; then jq -Rs '{query: .}' "$2" > /tmp/sql-body.json
else jq -n --arg q "$1" '{query: $q}' > /tmp/sql-body.json; fi
curl -sS --fail-with-body -X POST "https://api.supabase.com/v1/projects/$SUPABASE_PROJECT_REF/database/query" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" --data @/tmp/sql-body.json
