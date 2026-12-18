import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { supabase } from './supabase';

const LAST_SEEN_KEY = 'messages-last-seen';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function setupNotifications() {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('family', {
      name: 'Üzenetek a családtól',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  await Notifications.requestPermissionsAsync();
}

export type FamilyMessage = { id: number; from_user: string; body: string; created_at: string };

/** Shows a phone notification for every family message that arrived since the last check. */
export async function checkIncomingMessages(): Promise<FamilyMessage[]> {
  const { data: session } = await supabase.auth.getSession();
  const me = session.session?.user.id;
  if (!me) return [];
  const lastSeen = (await AsyncStorage.getItem(LAST_SEEN_KEY)) ?? new Date(Date.now() - 60 * 60000).toISOString();
  const { data } = await supabase
    .from('family_messages')
    .select('id, from_user, body, created_at')
    .eq('to_user', me)
    .gt('created_at', lastSeen)
    .order('created_at');
  if (!data?.length) return [];
  const { data: senders } = await supabase.from('members').select('user_id, name');
  const nameOf = (id: string) => senders?.find((s) => s.user_id === id)?.name ?? 'Család';
  for (const m of data as FamilyMessage[]) {
    await Notifications.scheduleNotificationAsync({
      content: { title: nameOf(m.from_user), body: m.body },
      trigger: Platform.OS === 'android' ? { channelId: 'family' } : null,
    });
  }
  await AsyncStorage.setItem(LAST_SEEN_KEY, data[data.length - 1].created_at);
  return data as FamilyMessage[];
}

const EVENTS_SEEN_KEY = 'events-last-seen';
const ALERTS_SEEN_KEY = 'alerts-last-seen';

async function notify(title: string, body: string) {
  await Notifications.scheduleNotificationAsync({
    content: { title, body },
    trigger: Platform.OS === 'android' ? { channelId: 'family' } : null,
  });
}

/**
 * Arrive / leave alerts for places, SOS and shared statuses as phone notifications on Android
 * (the iPhone app gets these as web push). Runs with every location update and when the app is open.
 */
export async function checkFamilyEvents() {
  const { data: session } = await supabase.auth.getSession();
  const me = session.session?.user.id;
  if (!me) return;
  const { data: members } = await supabase.from('members').select('user_id, name, role, notify_places');
  const mine = members?.find((m) => m.user_id === me);
  if (!mine) return;
  const nameOf = (id: string) => members?.find((m) => m.user_id === id)?.name ?? 'Valaki';
  const hourAgo = new Date(Date.now() - 60 * 60000).toISOString();

  if (mine.role === 'parent') {
    const since = (await AsyncStorage.getItem(EVENTS_SEEN_KEY)) ?? hourAgo;
    const { data: events } = await supabase.from('place_events').select('*').gt('created_at', since).neq('user_id', me).order('created_at');
    if (events?.length) {
      const { data: places } = await supabase.from('places').select('id, name, notify_arrive, notify_leave');
      for (const ev of events) {
        const place = places?.find((p) => p.id === ev.place_id);
        const mover = members?.find((m) => m.user_id === ev.user_id);
        if (!place || !mover?.notify_places) continue;
        if (ev.kind === 'arrive' && place.notify_arrive) await notify(`${mover.name} megérkezett`, `Itt van: ${place.name}`);
        if (ev.kind === 'leave' && place.notify_leave) await notify(`${mover.name} elindult`, `Elment innen: ${place.name}`);
      }
      await AsyncStorage.setItem(EVENTS_SEEN_KEY, events[events.length - 1].created_at);
    }
  }

  const since = (await AsyncStorage.getItem(ALERTS_SEEN_KEY)) ?? hourAgo;
  const { data: alerts } = await supabase.from('family_alerts').select('*').gt('created_at', since).neq('user_id', me).order('created_at');
  if (alerts?.length) {
    for (const a of alerts) {
      const forMe = a.kind === 'sos' || (a.recipients ? a.recipients.includes(me) : mine.role === 'parent');
      if (!forMe) continue;
      const who = nameOf(a.user_id);
      if (a.kind === 'sos') await notify(`SOS – ${who} segítséget kér!`, 'Nyisd meg az appot, hogy lásd, hol van.');
      else if (a.kind === 'noshow') await notify(`${who} nem érkezett meg időben`, `Még nincs itt: ${a.message}`);
      else await notify(who, a.message ?? '');
    }
    await AsyncStorage.setItem(ALERTS_SEEN_KEY, alerts[alerts.length - 1].created_at);
  }
}
