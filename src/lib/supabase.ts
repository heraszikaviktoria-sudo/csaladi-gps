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
  created_at?: string;
  family_id: string;
  name: string;
  role: Role;
  relation?: string | null;
  avatar_url?: string | null;
  status_text?: string | null;
  status_at?: string | null;
  status_to?: string[] | null;
  location_visible_to?: string[] | null;
  phone?: string | null;
};

export const RELATIONS = ['Gyerek', 'Testvér', 'Anya', 'Apa', 'Nagymama', 'Nagypapa', 'Egyéb'];
export const roleForRelation = (rel: string): Role => (rel === 'Gyerek' || rel === 'Testvér' ? 'child' : 'parent');

export type MemberLocation = {
  user_id: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  battery?: number | null;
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

export type Fix = {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  speed: number | null; // m/s
  heading: number | null;
  battery: number | null; // 0-100
  timestamp: number;
};

export async function saveMyLocation(fix: Fix) {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return;
  const { error } = await supabase.from('locations').upsert({
    user_id: userId,
    latitude: fix.latitude,
    longitude: fix.longitude,
    accuracy: fix.accuracy,
    speed: fix.speed != null && fix.speed >= 0 ? fix.speed : null,
    heading: fix.heading != null && fix.heading >= 0 ? fix.heading : null,
    battery: fix.battery,
    sharing: true,
    updated_at: new Date(fix.timestamp).toISOString(),
  });
  if (error) throw error;
}

/** The server no longer knows this phone as a family member: the position has no member row to belong to. */
export const isNotMemberError = (e: unknown) => (e as { code?: string } | null)?.code === '23503';

/** false only when the server says so; no connection or a lapsed sign-in is not a removal. */
export async function isStillMember(): Promise<boolean> {
  const { data, error } = await supabase.rpc('still_member');
  return !!error || data !== false;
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
