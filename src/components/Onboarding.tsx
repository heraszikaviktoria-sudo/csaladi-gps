import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RELATIONS, roleForRelation, supabase } from '../lib/supabase';
import { colors, onThemeChange, when } from '../lib/theme';

type Mode = 'choose' | 'create' | 'join';

export default function Onboarding({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<Mode>('choose');
  const [name, setName] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [code, setCode] = useState('');
  const [relation, setRelation] = useState('Gyerek');
  const [busy, setBusy] = useState(false);

  async function create() {
    if (!name.trim() || !familyName.trim()) {
      Alert.alert('Hiányzó adat', 'Add meg a neved és a család nevét.');
      return;
    }
    setBusy(true);
    const { error } = await supabase.rpc('create_family', {
      family_name: familyName.trim(),
      my_name: name.trim(),
    });
    setBusy(false);
    if (error) Alert.alert('Hiba', 'Nem sikerült létrehozni a családot.');
    else onDone();
  }

  // After a reinstall the phone is a new account. Ask, so that the same person does not appear twice;
  // people who only share a name stay separate.
  function askIfSame(t: { name: string; joined_at: string }): Promise<boolean | null> {
    return new Promise((resolve) =>
      Alert.alert(
        `Már van ${t.name} nevű tag`,
        `Csatlakozott: ${when(t.joined_at)}\n\nTe vagy az, csak újratelepítetted az appot?`,
        [
          { text: 'Mégse', style: 'cancel', onPress: () => resolve(null) },
          { text: 'Nem, másik személy', onPress: () => resolve(false) },
          { text: 'Igen, én vagyok', onPress: () => resolve(true) },
        ],
        { cancelable: false },
      ),
    );
  }

  async function join() {
    if (!name.trim() || code.trim().length < 6) {
      Alert.alert('Hiányzó adat', 'Add meg a neved és a 6 jegyű kódot.');
      return;
    }
    setBusy(true);
    const { data: twins } = await supabase.rpc('same_name_members', { invite_code: code.trim(), my_name: name.trim() });
    let old: string | null = null;
    for (const t of (twins ?? []) as { user_id: string; name: string; joined_at: string }[]) {
      const same = await askIfSame(t);
      if (same === null) return setBusy(false);
      if (same) {
        old = t.user_id;
        break;
      }
    }
    const { error } = old
      ? await supabase.rpc('rejoin_family', { invite_code: code.trim(), old_member: old })
      : await supabase.rpc('join_family', { invite_code: code.trim(), my_name: name.trim(), my_role: roleForRelation(relation) });
    if (!error && !old) {
      const { data } = await supabase.auth.getSession();
      if (data.session) await supabase.rpc('set_relation', { target: data.session.user.id, rel: relation });
    }
    setBusy(false);
    if (error) {
      Alert.alert('Hiba', error.message.includes('invalid_code') ? 'Ilyen kód nincs. Kérd el újra.' : 'Nem sikerült csatlakozni.');
    } else onDone();
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <Text style={styles.logo}>📍</Text>
          <Text style={styles.title}>Családi GPS</Text>
          <Text style={styles.subtitle}>Lássátok egymást a térképen. Reklámok nélkül.</Text>

          {mode === 'choose' && (
            <>
              <Button label="Új családot hozok létre" onPress={() => setMode('create')} />
              <Button label="Van meghívókódom" variant="secondary" onPress={() => setMode('join')} />
            </>
          )}

          {mode !== 'choose' && (
            <>
              <Text style={styles.label}>A neved</Text>
              <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="pl. Anya" maxLength={40} />
            </>
          )}

          {mode === 'create' && (
            <>
              <Text style={styles.label}>A család neve</Text>
              <TextInput style={styles.input} value={familyName} onChangeText={setFamilyName} placeholder="pl. Kovács család" maxLength={40} />
              <Button label="Létrehozás" onPress={create} busy={busy} />
            </>
          )}

          {mode === 'join' && (
            <>
              <Text style={styles.label}>Meghívókód</Text>
              <TextInput
                style={[styles.input, styles.code]}
                value={code}
                onChangeText={(t) => setCode(t.toUpperCase())}
                placeholder="ABC123"
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={6}
              />
              <Text style={styles.label}>Ki vagy a családban?</Text>
              <View style={[styles.row, { flexWrap: 'wrap' }]}>
                {RELATIONS.map((r) => (
                  <Chip key={r} label={r} active={relation === r} onPress={() => setRelation(r)} />
                ))}
              </View>
              <Button label="Csatlakozás" onPress={join} busy={busy} />
            </>
          )}

          {mode !== 'choose' && (
            <Pressable onPress={() => setMode('choose')} style={styles.back}>
              <Text style={styles.backText}>Vissza</Text>
            </Pressable>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Button(props: { label: string; onPress: () => void; variant?: 'secondary'; busy?: boolean }) {
  const secondary = props.variant === 'secondary';
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.busy}
      style={({ pressed }) => [styles.button, secondary && styles.buttonSecondary, pressed && { opacity: 0.8 }]}
    >
      {props.busy ? (
        <ActivityIndicator color={colors.onPrimary} />
      ) : (
        <Text style={[styles.buttonText, secondary && { color: colors.primary }]}>{props.label}</Text>
      )}
    </Pressable>
  );
}

function Chip(props: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={props.onPress} style={[styles.chip, props.active && styles.chipActive]}>
      <Text style={[styles.chipText, props.active && { color: colors.onPrimary }]}>{props.label}</Text>
    </Pressable>
  );
}

const makeStyles = () => StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  container: { padding: 24, paddingTop: 48 },
  logo: { fontSize: 56, textAlign: 'center' },
  title: { fontSize: 30, fontWeight: '800', textAlign: 'center', color: colors.text, marginTop: 8 },
  subtitle: { fontSize: 16, textAlign: 'center', color: colors.muted, marginTop: 6, marginBottom: 32 },
  label: { fontSize: 14, fontWeight: '600', color: colors.text, marginTop: 16, marginBottom: 6 },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 14,
    fontSize: 17,
    color: colors.text,
  },
  code: { letterSpacing: 6, fontSize: 22, textAlign: 'center', fontWeight: '700' },
  row: { flexDirection: 'row', gap: 10 },
  chip: { minWidth: 96, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.primary, alignItems: 'center' },
  chipActive: { backgroundColor: colors.primary },
  chipText: { fontSize: 16, fontWeight: '600', color: colors.primary },
  button: { backgroundColor: colors.primary, padding: 16, borderRadius: 14, alignItems: 'center', marginTop: 20 },
  buttonSecondary: { backgroundColor: colors.primaryLight },
  buttonText: { color: colors.onPrimary, fontSize: 17, fontWeight: '700' },
  back: { alignItems: 'center', marginTop: 20 },
  backText: { color: colors.muted, fontSize: 15 },
});

let styles = makeStyles();
onThemeChange(() => {
  styles = makeStyles();
});
