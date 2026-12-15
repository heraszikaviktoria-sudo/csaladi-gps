#!/usr/bin/env bash
# Looks up the project URL and public (anon) key with the Supabase CLI.
set -euo pipefail
: "${SUPABASE_ACCESS_TOKEN:?}" "${SUPABASE_PROJECT_REF:?}"
KEY=$(supabase projects api-keys --project-ref "$SUPABASE_PROJECT_REF" -o json \
  | jq -r 'map(select(.name=="anon" or .type=="publishable")) | .[0].api_key')
if [ -z "$KEY" ] || [ "$KEY" = "null" ]; then echo "No public key found" >&2; exit 1; fi
echo "SUPABASE_URL=https://${SUPABASE_PROJECT_REF}.supabase.co" >> "$GITHUB_ENV"
echo "SUPABASE_KEY=$KEY" >> "$GITHUB_ENV"
