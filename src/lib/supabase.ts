import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const key = process.env.EXPO_PUBLIC_SUPABASE_KEY ?? '';

export const isConfigured = url.startsWith('https://') && key.length > 20;

export const supabase = createClient(url || 'https://invalid.local', key || 'missing', {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

export type Role = 'parent' | 'child';

export type Member = {
  user_id: string;
  family_id: string;
  name: string;
  role: Role;
};

export type MemberLocation = {
  user_id: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  sharing: boolean;
  updated_at: string;
};

/** Gives the device a silent anonymous account the first time the app opens. */
export async function ensureSignedIn(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session.user.id;
  const { data: signed, error } = await supabase.auth.signInAnonymously();
  if (error || !signed.user) throw error ?? new Error('Bejelentkezés sikertelen');
  return signed.user.id;
}

export async function saveMyLocation(
  latitude: number,
  longitude: number,
  accuracy: number | null,
  sharing = true,
) {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return;
  await supabase.from('locations').upsert({
    user_id: userId,
    latitude,
    longitude,
    accuracy,
    sharing,
    updated_at: new Date().toISOString(),
  });
}

export async function markSharingStopped() {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return;
  await supabase
    .from('locations')
    .update({ sharing: false, updated_at: new Date().toISOString() })
    .eq('user_id', userId);
}
