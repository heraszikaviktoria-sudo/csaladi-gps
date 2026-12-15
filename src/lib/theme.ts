import AsyncStorage from '@react-native-async-storage/async-storage';

const base = {
  onPrimary: '#FFFFFF',
  bg: '#0E0C0B',
  card: '#1C1714',
  text: '#F7F1EC',
  danger: '#FF4D4D',
};

export const THEMES = {
  narancs: { ...base, label: 'Fekete–narancs', primary: '#FF7A2E', primaryLight: 'rgba(255,122,46,0.16)', onPrimary: '#1A0B03', muted: '#C9B8AC', border: 'rgba(255,138,61,0.28)', card: '#1C1714' },
  bordo: { ...base, label: 'Fekete–bordó', primary: '#C2185B', primaryLight: 'rgba(194,24,91,0.18)', muted: '#C8B3BA', border: 'rgba(194,24,91,0.32)', card: '#1C1216' },
  lila: { ...base, label: 'Fekete–lila', primary: '#9B5DE5', primaryLight: 'rgba(155,93,229,0.18)', muted: '#BDB3CC', border: 'rgba(155,93,229,0.32)', card: '#17121F' },
  zold: { ...base, label: 'Fekete–méregzöld', primary: '#1FA46B', primaryLight: 'rgba(31,164,107,0.18)', muted: '#B3C6BC', border: 'rgba(31,164,107,0.32)', card: '#111A16' },
};
export type ThemeName = keyof typeof THEMES;

// Mutable: screens rebuild their styles when the theme changes.
export const colors = { ...THEMES.narancs };
export let themeName: ThemeName = 'narancs';
const listeners = new Set<() => void>();
export function onThemeChange(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export function applyTheme(name: string) {
  const n = (name in THEMES ? name : 'narancs') as ThemeName;
  themeName = n;
  Object.assign(colors, THEMES[n]);
  listeners.forEach((cb) => cb());
}
export async function loadTheme() {
  applyTheme((await AsyncStorage.getItem('theme')) ?? 'narancs');
}
export async function saveTheme(name: ThemeName) {
  await AsyncStorage.setItem('theme', name);
  applyTheme(name);
}


export const memberColors = ['#E8590C', '#3A86FF', '#C77DFF', '#2EC4A0', '#FF4D6D', '#F5B700'];

export function timeAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'most';
  if (mins < 60) return `${mins} perce`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} órája`;
  return `${Math.round(hours / 24)} napja`;
}
