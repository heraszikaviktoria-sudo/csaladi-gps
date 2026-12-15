import * as ImagePicker from 'expo-image-picker';
import { supabase } from './supabase';

/** Lets the user pick a square photo and saves it as their profile picture. Returns false if cancelled. */
export async function pickAndUploadAvatar(userId: string): Promise<boolean> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.5,
  });
  if (res.canceled || !res.assets?.length) return false;
  const body = await (await fetch(res.assets[0].uri)).arrayBuffer();
  const path = `${userId}.jpg`;
  const { error } = await supabase.storage.from('avatars').upload(path, body, { upsert: true, contentType: 'image/jpeg' });
  if (error) throw error;
  const url = supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl + `?v=${Date.now()}`;
  const { error: e2 } = await supabase.rpc('set_my_profile', { new_avatar_url: url });
  if (e2) throw e2;
  return true;
}
