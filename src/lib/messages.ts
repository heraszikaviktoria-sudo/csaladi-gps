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
