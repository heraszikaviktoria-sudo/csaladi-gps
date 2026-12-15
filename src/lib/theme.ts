export const colors = {
  primary: '#2E7D5B',
  primaryLight: '#E3F2EA',
  bg: '#F7F9F8',
  card: '#FFFFFF',
  text: '#1C2B24',
  muted: '#6B7C74',
  danger: '#C0392B',
  border: '#DDE5E1',
};

export const memberColors = ['#2E7D5B', '#3367D6', '#E67E22', '#8E44AD', '#C0392B', '#16A085'];

export function timeAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'most';
  if (mins < 60) return `${mins} perce`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} órája`;
  return `${Math.round(hours / 24)} napja`;
}
