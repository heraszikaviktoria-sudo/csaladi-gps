// Points that could not be sent (no mobile data, tunnel, lift) wait here and are
// sent in order once the connection is back, so the route has no gaps.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Fix, isNotMemberError, saveMyLocation } from './supabase';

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

/** Returns false when this phone was removed from the family. */
export async function queueAndSend(fixes: Fix[]): Promise<boolean> {
  const pending = (await read()).concat(fixes).slice(-MAX_KEPT);
  await AsyncStorage.setItem(KEY, JSON.stringify(pending));
  return flush();
}

/** Points recorded for one family must never reach another one. */
export async function clearOutbox() {
  await AsyncStorage.removeItem(KEY);
}

export async function flush(): Promise<boolean> {
  if (busy) return true;
  busy = true;
  try {
    let pending = await read();
    let sent = 0;
    while (pending.length && sent < MAX_PER_RUN) {
      try {
        await saveMyLocation(pending[0]);
      } catch (e) {
        if (isNotMemberError(e)) {
          await clearOutbox();
          return false;
        }
        break; // still offline: try again with the next point
      }
      pending = pending.slice(1);
      sent++;
      if (sent % 10 === 0) await AsyncStorage.setItem(KEY, JSON.stringify(pending));
    }
    await AsyncStorage.setItem(KEY, JSON.stringify(pending));
    return true;
  } finally {
    busy = false;
  }
}

export async function pendingCount() {
  return (await read()).length;
}
