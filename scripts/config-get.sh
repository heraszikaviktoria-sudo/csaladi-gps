#!/usr/bin/env bash
# Prints one value from the private settings table (empty if missing).
set -euo pipefail
./scripts/sql.sh "select value from private.app_config where key = '$1'" | jq -r '.[0].value // empty'
