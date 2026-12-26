#!/usr/bin/env bash
# Live check after setup: a new anonymous user creates a family, sets a status and reads it back,
# exactly as the apps do. The test family and user are deleted afterwards.
set -euo pipefail
: "${SUPABASE_URL:?}" "${SUPABASE_KEY:?}"
H=(-H "apikey: $SUPABASE_KEY" -H "Content-Type: application/json")
fail() { echo "::error::Élő próba hiba: $1"; exit 1; }

R=$(curl -sS -X POST "$SUPABASE_URL/auth/v1/signup" "${H[@]}" --data '{}')
TOKEN=$(echo "$R" | jq -r '.access_token // empty')
UID_=$(echo "$R" | jq -r '.user.id // empty')
[ -n "$TOKEN" ] || fail "névtelen belépés: $(echo "$R" | jq -c '{code, msg: (.msg // .message // .error_description)}')"
A=(-H "Authorization: Bearer $TOKEN")
cleanup() { curl -sS -o /dev/null -X DELETE "$SUPABASE_URL/storage/v1/object/avatars/$UID_.jpg" -H "apikey: $SUPABASE_KEY" "${A[@]}" || true
  ./scripts/sql.sh "delete from public.families where id in (select family_id from public.members where user_id = '$UID_'); delete from auth.users where id = '$UID_';" > /dev/null || true; }
trap cleanup EXIT

R=$(curl -sS -X POST "$SUPABASE_URL/rest/v1/rpc/create_family" "${H[@]}" "${A[@]}" --data '{"family_name":"Próba","my_name":"Próba"}')
echo "$R" | jq -e 'type == "string" and length == 6' > /dev/null || fail "család létrehozása: $R"

R=$(curl -sS "$SUPABASE_URL/rest/v1/members?select=name,role" "${H[@]}" "${A[@]}")
echo "$R" | jq -e '.[0].role == "parent"' > /dev/null || fail "tagok olvasása: $R"

R=$(curl -sS -X POST "$SUPABASE_URL/rest/v1/locations" "${H[@]}" "${A[@]}" -H "Prefer: resolution=merge-duplicates" \
  --data "{\"user_id\":\"$UID_\",\"latitude\":47.5,\"longitude\":19.04,\"accuracy\":10,\"sharing\":true,\"updated_at\":\"$(date -u +%FT%TZ)\"}")
[ -z "$R" ] || fail "hely mentése: $R"

R=$(curl -sS -X POST "$SUPABASE_URL/rest/v1/rpc/set_my_profile" "${H[@]}" "${A[@]}" --data '{"new_status":"Próba","share_with":[]}')
[ "$R" = "" ] || [ "$R" = "null" ] || fail "állapot: $R"

# twice: the second upload overwrites the first one
printf '\xff\xd8\xff\xd9' > /tmp/avatar.jpg
for i in 1 2; do
  R=$(curl -sS -w ' %{http_code}' -X POST "$SUPABASE_URL/storage/v1/object/avatars/$UID_.jpg" -H "apikey: $SUPABASE_KEY" "${A[@]}" \
    -H "Content-Type: image/jpeg" -H "x-upsert: true" --data-binary @/tmp/avatar.jpg)
  [ "${R##* }" = 200 ] || fail "profilkép feltöltése ($i.): $R"
done

R=$(curl -sS -X POST "$SUPABASE_URL/rest/v1/rpc/set_my_phone" "${H[@]}" "${A[@]}" --data '{"new_phone":"+36 30 000 0000"}')
R=$(curl -sS "$SUPABASE_URL/rest/v1/members?select=phone" "${H[@]}" "${A[@]}")
echo "$R" | jq -e '.[0].phone == "+36 30 000 0000"' > /dev/null || fail "telefonszám: $R"

echo "Élő próba rendben: belépés, család, tagok, hely, állapot, profilkép, telefonszám."
