// Supabase Edge Function: sends push notifications to family members' phones.
// Called by database triggers with {table, record: {id}}; the row itself is read
// from the database, so a forged request can only repeat a real, fresh event.
import webpush from 'npm:web-push@3';
import { createClient } from 'npm:@supabase/supabase-js@2';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

webpush.setVapidDetails(
  'mailto:noreply@example.com',
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!,
);

type Msg = { title: string; body: string };
type Built = { msg: Msg; familyId: string; senderId: string; parentsOnly: boolean; createdAt: string; recipients?: string[] | null };

async function buildPlaceEvent(id: number): Promise<Built | null> {
  const { data: ev } = await supabase.from('place_events').select('*').eq('id', id).single();
  if (!ev) return null;
  const { data: place } = await supabase.from('places').select('*').eq('id', ev.place_id).single();
  const { data: mover } = await supabase.from('members').select('name, notify_places, role, location_visible_to').eq('user_id', ev.user_id).single();
  if (!place || !mover || !mover.notify_places) return null;
  if (ev.kind === 'arrive' && !place.notify_arrive) return null;
  if (ev.kind === 'leave' && !place.notify_leave) return null;
  return {
    familyId: ev.family_id, senderId: ev.user_id, parentsOnly: true, createdAt: ev.created_at,
    // a parent who shares their position with only some people is reported only to them
    recipients: mover.role === 'child' ? null : mover.location_visible_to,
    msg: ev.kind === 'arrive'
      ? { title: `${mover.name} megérkezett`, body: `Itt van: ${place.name}` }
      : { title: `${mover.name} elindult`, body: `Elment innen: ${place.name}` },
  };
}

async function buildAlert(id: number): Promise<Built | null> {
  const { data: a } = await supabase.from('family_alerts').select('*').eq('id', id).single();
  if (!a) return null;
  const { data: who } = await supabase.from('members').select('name').eq('user_id', a.user_id).single();
  const name = who?.name ?? 'Valaki';
  let msg: Msg;
  if (a.kind === 'sos') msg = { title: `SOS – ${name} segítséget kér!`, body: 'Nyisd meg a térképet, hogy lásd, hol van.' };
  else if (a.kind === 'noshow') msg = { title: `${name} nem érkezett meg időben`, body: `Még nincs itt: ${a.message}` };
  else msg = { title: name, body: a.message ?? '' };
  return { familyId: a.family_id, senderId: a.user_id, parentsOnly: a.kind !== 'sos', createdAt: a.created_at, msg, recipients: a.recipients };
}

Deno.serve(async (req) => {
  const body = await req.json().catch(() => null);
  const id = body?.record?.id;
  if (!id) return new Response('ignored');
  const built = body.table === 'family_alerts' ? await buildAlert(id) : await buildPlaceEvent(id);
  if (!built) return new Response('skip');
  // only fresh events
  if (Date.now() - new Date(built.createdAt).getTime() > 10 * 60_000) return new Response('old');

  let q = supabase.from('members').select('user_id').eq('family_id', built.familyId).neq('user_id', built.senderId);
  // the sender chose who may see it (e.g. a status shared with one person only)
  if (built.recipients) q = q.in('user_id', built.recipients.length ? built.recipients : ['00000000-0000-0000-0000-000000000000']);
  else if (built.parentsOnly) q = q.eq('role', 'parent');
  const { data: targets } = await q;
  const ids = (targets ?? []).map((p: { user_id: string }) => p.user_id);
  if (!ids.length) return new Response('nobody');

  const { data: subs } = await supabase.from('push_subscriptions').select('*').in('user_id', ids);
  const payload = JSON.stringify(built.msg);
  await Promise.all(
    (subs ?? []).map(async (s: { endpoint: string; p256dh: string; auth: string }) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          { TTL: 3600, urgency: 'high' },
        );
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await supabase.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      }
    }),
  );
  return new Response('ok');
});
