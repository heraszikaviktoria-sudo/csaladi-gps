import AsyncStorage from '@react-native-async-storage/async-storage';

export type Mode = 'dark' | 'light';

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
export type Palette = (typeof THEMES)[ThemeName];

// Light mode: the same accents, darkened so that they stay readable on a light background.
const lightBase = { onPrimary: '#FFFFFF', text: '#1B1512', card: '#FFFFFF', danger: '#C62828' };
const LIGHT: Record<ThemeName, Palette> = {
  narancs: { ...lightBase, label: 'Világos–narancs', primary: '#B8430A', primaryLight: 'rgba(184,67,10,0.12)', bg: '#FBF6F2', muted: '#6A5A50', border: 'rgba(184,67,10,0.28)' },
  bordo: { ...lightBase, label: 'Világos–bordó', primary: '#A3154C', primaryLight: 'rgba(163,21,76,0.10)', bg: '#FBF5F7', muted: '#6B5660', border: 'rgba(163,21,76,0.26)' },
  lila: { ...lightBase, label: 'Világos–lila', primary: '#6B2FBF', primaryLight: 'rgba(107,47,191,0.10)', bg: '#F8F5FC', muted: '#5F566D', border: 'rgba(107,47,191,0.26)' },
  zold: { ...lightBase, label: 'Világos–méregzöld', primary: '#0B6B43', primaryLight: 'rgba(11,107,67,0.10)', bg: '#F4F9F6', muted: '#52625A', border: 'rgba(11,107,67,0.26)' },
};
export const palette = (name: ThemeName, m: Mode): Palette => (m === 'light' ? LIGHT : THEMES)[name];

// Mutable: screens rebuild their styles when the theme changes.
export const colors: Palette = { ...THEMES.narancs };
export let themeName: ThemeName = 'narancs';
export let mode: Mode = 'dark';
const listeners = new Set<() => void>();
export function onThemeChange(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export function applyTheme(name: string, newMode: Mode = mode) {
  const n = (name in THEMES ? name : 'narancs') as ThemeName;
  themeName = n;
  mode = newMode;
  Object.assign(colors, palette(n, newMode));
  listeners.forEach((cb) => cb());
}
export async function loadTheme() {
  const [name, savedMode] = await Promise.all([AsyncStorage.getItem('theme'), AsyncStorage.getItem('mode')]);
  applyTheme(name ?? 'narancs', savedMode === 'light' ? 'light' : 'dark');
}
export async function saveTheme(name: ThemeName) {
  await AsyncStorage.setItem('theme', name);
  applyTheme(name);
}
export async function saveMode(m: Mode) {
  await AsyncStorage.setItem('mode', m);
  applyTheme(themeName, m);
}


export const memberColors = ['#E8590C', '#3A86FF', '#C77DFF', '#2EC4A0', '#FF4D6D', '#F5B700'];

/** e.g. „dec. 24. 21:10” (Hermes has no Hungarian month names on every phone) */
export function when(iso: string): string {
  const d = new Date(iso);
  const months = ['jan.', 'febr.', 'márc.', 'ápr.', 'máj.', 'jún.', 'júl.', 'aug.', 'szept.', 'okt.', 'nov.', 'dec.'];
  const two = (n: number) => String(n).padStart(2, '0');
  return `${months[d.getMonth()]} ${d.getDate()}. ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function timeAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'most';
  if (mins < 60) return `${mins} perce`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} órája`;
  return `${Math.round(hours / 24)} napja`;
}
