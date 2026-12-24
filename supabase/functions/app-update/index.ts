// Supabase Edge Function: tells the installed Android app where its newest code is (Expo Updates protocol v1).
// The files are public on GitHub Pages, but Pages cannot send the headers the protocol needs.
const SITE = 'https://heraszikaviktoria-sudo.github.io/csaladi-gps/updates';
const headers = { 'expo-protocol-version': '1', 'expo-sfv-version': '0', 'cache-control': 'private, max-age=0' };

Deno.serve(async (req) => {
  const platform = req.headers.get('expo-platform') ?? '';
  const runtime = req.headers.get('expo-runtime-version') ?? '';
  if (platform !== 'android' || !/^[0-9a-f]{16}$/.test(runtime)) return new Response('bad request', { status: 400, headers });
  const res = await fetch(`${SITE}/${platform}/${runtime}/manifest.json`).catch(() => null);
  // nothing published for this APK: "no update"
  if (res?.status === 404) return new Response(null, { status: 204, headers });
  if (!res?.ok) return new Response('unavailable', { status: 502, headers });
  return new Response(await res.text(), { headers: { ...headers, 'content-type': 'application/expo+json' } });
});
