import '../lib/locationTask';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { mode, onThemeChange } from '../lib/theme';
import { watchForUpdates } from '../lib/updates';

export default function RootLayout() {
  const [look, setLook] = useState(mode);
  useEffect(() => onThemeChange(() => setLook(mode)), []);
  useEffect(() => watchForUpdates(), []);
  return (
    <>
      <StatusBar style={look === 'light' ? 'dark' : 'light'} />
      <Stack screenOptions={{ headerShown: false }} />
    </>
  );
}
