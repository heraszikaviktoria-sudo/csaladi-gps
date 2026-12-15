// Points that could not be sent (no mobile data, tunnel, lift) wait here and are
// sent in order once the connection is back, so the route has no gaps.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Fix, saveMyLocation } from './supabase';

const KEY = 'location-outbox';
const MAX_KEPT = 3000; // about 12 hours of constant movement
const MAX_PER_RUN = 120; // keeps one background run short

let busy = false;

async function read(): Promise<Fix[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
  } catch {
    return [];
  }
}

export async function queueAndSend(fixes: Fix[]) {
  const pending = (await read()).concat(fixes).slice(-MAX_KEPT);
  await AsyncStorage.setItem(KEY, JSON.stringify(pending));
  await flush();
}

export async function flush() {
  if (busy) return;
  busy = true;
  try {
    let pending = await read();
    let sent = 0;
    while (pending.length && sent < MAX_PER_RUN) {
      try {
        await saveMyLocation(pending[0]);
      } catch {
        break; // still offline: try again with the next point
      }
      pending = pending.slice(1);
      sent++;
      if (sent % 10 === 0) await AsyncStorage.setItem(KEY, JSON.stringify(pending));
    }
    await AsyncStorage.setItem(KEY, JSON.stringify(pending));
  } finally {
    busy = false;
  }
}

export async function pendingCount() {
  return (await read()).length;
}
