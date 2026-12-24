import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import FamilyScreen from '../components/FamilyScreen';
import Onboarding from '../components/Onboarding';
import { ensureSignedIn, isConfigured, Member, supabase } from '../lib/supabase';
import { colors, loadTheme, mode, onThemeChange, themeName } from '../lib/theme';

export default function Home() {
  const [userId, setUserId] = useState<string | null>(null);
  const [me, setMe] = useState<Member | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState(`${themeName}-${mode}`);

  useEffect(() => onThemeChange(() => setTheme(`${themeName}-${mode}`)), []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await loadTheme().catch(() => {});
      const id = await ensureSignedIn();
      setUserId(id);
      const { data, error: e } = await supabase
        .from('members')
        .select('user_id, family_id, name, role')
        .eq('user_id', id)
        .maybeSingle();
      if (e) throw e;
      setMe(data as Member | null);
    } catch (e) {
      setError('Nem sikerült kapcsolódni. Ellenőrizd az internetet, majd indítsd újra az appot.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isConfigured) load();
    else setLoading(false);
  }, [load]);

  if (!isConfigured) {
    return (
      <Center>
        <Text style={styles.title}>Hiányzó beállítás</Text>
        <Text style={styles.text}>
          Töltsd ki a .env fájlban a Supabase címet és kulcsot (lásd TELEPITES.md).
        </Text>
      </Center>
    );
  }
  if (loading) {
    return (
      <Center>
        <ActivityIndicator size="large" color={colors.primary} />
      </Center>
    );
  }
  if (error || !userId) {
    return (
      <Center>
        <Text style={styles.text}>{error}</Text>
      </Center>
    );
  }
  if (!me) return <Onboarding key={theme} onDone={load} />;
  return <FamilyScreen key={theme} me={me} onLeft={load} />;
}

function Center({ children }: { children: React.ReactNode }) {
  return <SafeAreaView style={styles.center}>{children}</SafeAreaView>;
}

const makeStyles = () => StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.bg },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 12, color: colors.text },
  text: { fontSize: 16, textAlign: 'center', color: colors.text },
});

let styles = makeStyles();
onThemeChange(() => {
  styles = makeStyles();
});
