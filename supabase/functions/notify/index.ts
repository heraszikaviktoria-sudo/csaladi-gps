// Supabase Edge Function: sends a push notification to the parents' phones
// when someone arrives at or leaves a saved place.
// Called by a database trigger with the new event's id; the event itself is read
// from the database, so a forged request can only repeat a real event.
import webpush from 'npm:web-push@3';
import { createClient } from 'npm:@supabase/supabase-js@2';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

webpush.setVapidDetails(
  'mailto:noreply@example.com',
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!,
);

Deno.serve(async (req) => {
  const body = await req.json().catch(() => null);
  const id = body?.record?.id;
  if (!id) return new Response('ignored');
  const { data: ev } = await supabase.from('place_events').select('*').eq('id', id).single();
  if (!ev) return new Response('ignored');
  // only fresh events
  if (Date.now() - new Date(ev.created_at).getTime() > 10 * 60_000) return new Response('old');

  const { data: place } = await supabase.from('places').select('*').eq('id', ev.place_id).single();
  if (!place) return new Response('no place');
  if (ev.kind === 'arrive' && !place.notify_arrive) return new Response('muted');
  if (ev.kind === 'leave' && !place.notify_leave) return new Response('muted');

  const { data: mover } = await supabase.from('members').select('name').eq('user_id', ev.user_id).single();
  const { data: parents } = await supabase
    .from('members')
    .select('user_id')
    .eq('family_id', ev.family_id)
    .eq('role', 'parent')
    .neq('user_id', ev.user_id);
  const ids = (parents ?? []).map((p) => p.user_id);
  if (!ids.length) return new Response('nobody');

  const { data: subs } = await supabase.from('push_subscriptions').select('*').in('user_id', ids);
  const name = mover?.name ?? 'Valaki';
  const payload = JSON.stringify({
    title: ev.kind === 'arrive' ? `${name} megérkezett` : `${name} elindult`,
    body: ev.kind === 'arrive' ? `Itt van: ${place.name}` : `Elment innen: ${place.name}`,
  });

  await Promise.all(
    (subs ?? []).map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          { TTL: 3600 },
        );
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) {
          await supabase.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
        }
      }
    }),
  );
  return new Response('ok');
});
