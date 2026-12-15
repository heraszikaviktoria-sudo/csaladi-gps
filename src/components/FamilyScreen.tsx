import Constants from 'expo-constants';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  Vibration,
  View,
} from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';
import { askIgnoreBatteryOptimization, openXiaomiAutostart } from '../lib/battery';
import { isSharing, startSharing, stopSharing } from '../lib/locationTask';
import { checkIncomingMessages, FamilyMessage, setupNotifications } from '../lib/messages';
import { pickAndUploadAvatar } from '../lib/profile';
import { Member, MemberLocation, supabase } from '../lib/supabase';
import { colors, memberColors, timeAgo } from '../lib/theme';

type Props = { me: Member; onLeft: () => void };

// Android needs a Google Maps key for the map; without it the screen shows no map.
const showMap = Platform.OS === 'ios' || Constants.expoConfig?.extra?.hasAndroidMapsKey === true;
const QUICK_STATUSES = ['Úton vagyok haza', 'Minden rendben', 'Késni fogok', 'Hívj fel'];

export default function FamilyScreen({ me, onLeft }: Props) {
  const [members, setMembers] = useState<Member[]>([]);
  const [locations, setLocations] = useState<Record<string, MemberLocation>>({});
  const [familyName, setFamilyName] = useState('');
  const [code, setCode] = useState('');
  const [sharing, setSharing] = useState(false);
  const [lastMessage, setLastMessage] = useState<{ from: string; body: string } | null>(null);
  const [phone, setPhone] = useState(me.phone ?? '');
  const [, tick] = useState(0);
  const mapRef = useRef<MapView>(null);
  const fitted = useRef(false);

  const myself = members.find((m) => m.user_id === me.user_id) ?? me;

  const load = useCallback(async () => {
    const [m, l, f] = await Promise.all([
      supabase.from('members').select('*').order('created_at'),
      supabase.from('locations').select('*'),
      supabase.from('families').select('name, code').single(),
    ]);
    if (m.data) setMembers(m.data as Member[]);
    if (l.data) {
      const map: Record<string, MemberLocation> = {};
      (l.data as MemberLocation[]).forEach((x) => (map[x.user_id] = x));
      setLocations(map);
    }
    if (f.data) {
      setFamilyName(f.data.name);
      setCode(f.data.code);
    }
  }, []);

  const showMessages = useCallback(
    (msgs: FamilyMessage[], all: Member[]) => {
      const last = msgs[msgs.length - 1];
      if (last) setLastMessage({ from: all.find((x) => x.user_id === last.from_user)?.name ?? 'Család', body: last.body });
    },
    [],
  );

  useEffect(() => {
    load();
    isSharing().then(setSharing);
    setupNotifications().catch(() => {});
    const channel = supabase
      .channel(`family-${me.family_id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, (payload) => {
        const row = payload.new as MemberLocation;
        if (row?.user_id) setLocations((prev) => ({ ...prev, [row.user_id]: row }));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, () => load())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'family_messages' }, () => {
        checkIncomingMessages().then((msgs) => supabase.from('members').select('*').then((r) => showMessages(msgs, (r.data as Member[]) ?? [])));
      })
      .subscribe();
    const timer = setInterval(() => {
      load();
      tick((n) => n + 1);
    }, 60_000);
    return () => {
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [load, me.family_id, showMessages]);

  const colorOf = useMemo(() => {
    const map: Record<string, string> = {};
    members.forEach((m, i) => (map[m.user_id] = memberColors[i % memberColors.length]));
    return map;
  }, [members]);

  const visible = members.filter((m) => locations[m.user_id]?.sharing);

  useEffect(() => {
    if (!showMap || fitted.current || visible.length === 0) return;
    fitted.current = true;
    const coords = visible.map((m) => ({ latitude: locations[m.user_id].latitude, longitude: locations[m.user_id].longitude }));
    setTimeout(() => mapRef.current?.fitToCoordinates(coords, { edgePadding: { top: 80, right: 80, bottom: 80, left: 80 }, animated: true }), 300);
  }, [visible, locations]);

  async function toggleSharing(value: boolean) {
    if (!value) {
      await stopSharing();
      setSharing(false);
      return;
    }
    const result = await startSharing();
    if (result === 'ok') {
      setSharing(true);
      if (Platform.OS === 'android') {
        Alert.alert(
          'Akkumulátor-beállítás',
          'Hogy a telefon ne állítsa le a megosztást, engedélyezd a következő ablakban, hogy az app korlátozás nélkül fusson.',
          [{ text: 'Rendben', onPress: () => askIgnoreBatteryOptimization() }],
        );
      }
    } else {
      Alert.alert(
        'Engedély szükséges',
        result === 'no-background'
          ? 'A folyamatos megosztáshoz a helyhozzáférést „Mindig” értékre kell állítani a Beállításokban.'
          : 'Engedélyezd a helyhozzáférést a Beállításokban.',
        [
          { text: 'Mégse', style: 'cancel' },
          { text: 'Beállítások', onPress: () => Linking.openSettings() },
        ],
      );
    }
  }

  async function setStatus(text: string | null) {
    const { error } = await supabase.rpc('set_my_profile', text ? { new_status: text } : { clear_status: true });
    if (error) Alert.alert('Hiba', 'Nem sikerült elküldeni.');
    load();
  }

  async function sendSos() {
    Vibration.vibrate(400);
    const { error } = await supabase.rpc('send_sos');
    Alert.alert(error ? 'Hiba' : 'SOS elküldve', error ? 'Nem sikerült elküldeni. Hívd fel a szüleidet!' : 'A családod értesítést kapott, és látja, hol vagy.');
  }

  async function changePhoto() {
    try {
      if (await pickAndUploadAvatar(me.user_id)) load();
    } catch {
      Alert.alert('Hiba', 'Nem sikerült feltölteni a képet.');
    }
  }

  async function savePhone() {
    await supabase.rpc('set_my_phone', { new_phone: phone });
    load();
  }

  function inviteOthers() {
    Share.share({ message: `Csatlakozz a "${familyName}" családhoz a Családi GPS appban! Meghívókód: ${code}` });
  }

  function leave() {
    Alert.alert('Kilépés', 'Kilépsz a családból? A helymegosztás leáll.', [
      { text: 'Mégse', style: 'cancel' },
      {
        text: 'Kilépés',
        style: 'destructive',
        onPress: async () => {
          await stopSharing();
          await supabase.from('members').delete().eq('user_id', me.user_id);
          onLeft();
        },
      },
    ]);
  }

  const Avatar = ({ m, size }: { m: Member; size: number }) =>
    m.avatar_url ? (
      <Image source={{ uri: m.avatar_url }} style={{ width: size, height: size, borderRadius: size / 2 }} />
    ) : (
      <View style={[styles.dot, { width: size, height: size, borderRadius: size / 2, backgroundColor: colorOf[m.user_id] ?? colors.primary }]}>
        <Text style={[styles.dotText, { fontSize: size * 0.42 }]}>{m.name.slice(0, 1).toUpperCase()}</Text>
      </View>
    );

  return (
    <View style={styles.flex}>
      {showMap ? (
        <MapView ref={mapRef} style={styles.mapSmall} showsUserLocation={sharing}
          initialRegion={{ latitude: 47.4979, longitude: 19.0402, latitudeDelta: 3, longitudeDelta: 3 }}>
          {visible.map((m) => (
            <Marker key={m.user_id} coordinate={{ latitude: locations[m.user_id].latitude, longitude: locations[m.user_id].longitude }}
              title={m.name} description={`Frissítve: ${timeAgo(locations[m.user_id].updated_at)}`} pinColor={colorOf[m.user_id]} />
          ))}
        </MapView>
      ) : null}

      <SafeAreaView edges={showMap ? ['bottom'] : ['top', 'bottom']} style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.headerRow}>
            <Pressable onPress={changePhoto} accessibilityLabel="Profilkép módosítása">
              <Avatar m={myself} size={56} />
              <Text style={styles.photoHint}>Kép</Text>
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={styles.family}>{familyName}</Text>
              <Text style={styles.muted}>
                {myself.name} · {myself.relation ?? (myself.role === 'parent' ? 'Szülő' : 'Gyerek')}
              </Text>
            </View>
          </View>

          {lastMessage ? (
            <Pressable onPress={() => setLastMessage(null)} style={styles.message}>
              <Text style={styles.messageFrom}>{lastMessage.from} üzent:</Text>
              <Text style={styles.messageBody}>{lastMessage.body}</Text>
            </Pressable>
          ) : null}

          <View style={styles.card}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Helyzetem megosztása</Text>
              <Text style={styles.muted}>{sharing ? 'A családod látja, hol vagy.' : 'Most senki nem látja a helyzeted.'}</Text>
            </View>
            <Switch value={sharing} onValueChange={toggleSharing} trackColor={{ true: colors.primary }} />
          </View>

          <Text style={styles.section}>Gyors üzenet a családnak</Text>
          <View style={styles.chips}>
            {QUICK_STATUSES.map((s) => (
              <Pressable key={s} onPress={() => setStatus(s)} style={[styles.chip, myself.status_text === s && styles.chipOn]}>
                <Text style={[styles.chipText, myself.status_text === s && { color: '#fff' }]}>{s}</Text>
              </Pressable>
            ))}
            {myself.status_text ? (
              <Pressable onPress={() => setStatus(null)} style={styles.chip}>
                <Text style={styles.chipText}>Törlés</Text>
              </Pressable>
            ) : null}
          </View>

          <Pressable onLongPress={sendSos} delayLongPress={1500} style={({ pressed }) => [styles.sos, pressed && { opacity: 0.85 }]}
            accessibilityLabel="SOS: tartsd nyomva">
            <Text style={styles.sosText}>SOS</Text>
            <Text style={styles.sosHint}>Tartsd nyomva, ha bajban vagy</Text>
          </Pressable>

          {Platform.OS === 'android' && sharing ? (
            <>
              <Text style={styles.muted}>Ha a megosztás magától leáll:</Text>
              <View style={styles.batteryButtons}>
                <Pressable onPress={askIgnoreBatteryOptimization} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>Akkumulátor</Text>
                </Pressable>
                <Pressable onPress={openXiaomiAutostart} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>Automatikus indítás</Text>
                </Pressable>
              </View>
            </>
          ) : null}

          <Text style={styles.section}>Család</Text>
          {members.map((m) => {
            const loc = locations[m.user_id];
            const status = !loc ? 'Még nem osztott helyet' : loc.sharing ? timeAgo(loc.updated_at) : 'Megosztás kikapcsolva';
            return (
              <View key={m.user_id} style={styles.member}>
                <Avatar m={m} size={44} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.memberName}>
                    {m.name}
                    {m.user_id === me.user_id ? ' (te)' : ''}
                  </Text>
                  <Text style={styles.muted}>
                    {m.relation ?? (m.role === 'parent' ? 'Szülő' : 'Gyerek')} · {m.status_text ? `„${m.status_text}”` : status}
                  </Text>
                </View>
                {m.phone && m.user_id !== me.user_id ? (
                  <Pressable onPress={() => Linking.openURL(`tel:${m.phone}`)} style={styles.call}>
                    <Text style={styles.smallBtnText}>Hívás</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}

          <Text style={styles.section}>Telefonszámom</Text>
          <View style={styles.phoneRow}>
            <TextInput value={phone} onChangeText={setPhone} placeholder="+36 30 123 4567" keyboardType="phone-pad" style={styles.input} onEndEditing={savePhone} />
          </View>

          <View style={styles.batteryButtons}>
            <Pressable onPress={inviteOthers} style={styles.smallBtn}>
              <Text style={styles.smallBtnText}>Meghívás · {code}</Text>
            </Pressable>
            <Pressable onPress={leave} style={[styles.smallBtn, { backgroundColor: '#FBEAEA' }]}>
              <Text style={[styles.smallBtnText, { color: colors.danger }]}>Kilépés</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  mapSmall: { height: 260 },
  content: { padding: 20, gap: 12 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  photoHint: { fontSize: 11, color: colors.muted, textAlign: 'center', marginTop: 2 },
  family: { fontSize: 22, fontWeight: '800', color: colors.text },
  muted: { color: colors.muted, fontSize: 13, marginTop: 2 },
  message: { backgroundColor: '#FFF4E0', borderRadius: 14, padding: 14 },
  messageFrom: { fontSize: 13, color: '#8A5A00', fontWeight: '600' },
  messageBody: { fontSize: 20, fontWeight: '800', color: colors.text, marginTop: 2 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderRadius: 16, padding: 16 },
  cardTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  section: { fontSize: 15, fontWeight: '700', color: colors.text, marginTop: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 15, fontWeight: '600', color: colors.text },
  sos: { backgroundColor: colors.danger, borderRadius: 18, paddingVertical: 18, alignItems: 'center' },
  sosText: { color: '#fff', fontSize: 26, fontWeight: '900', letterSpacing: 2 },
  sosHint: { color: '#FFE3E0', fontSize: 13, marginTop: 2 },
  batteryButtons: { flexDirection: 'row', gap: 8 },
  smallBtn: { flex: 1, backgroundColor: colors.primaryLight, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  smallBtnText: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  member: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  memberName: { fontSize: 16, fontWeight: '600', color: colors.text },
  dot: { alignItems: 'center', justifyContent: 'center' },
  dotText: { color: '#fff', fontWeight: '800' },
  call: { backgroundColor: colors.primaryLight, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  phoneRow: { flexDirection: 'row' },
  input: { flex: 1, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, fontSize: 16, color: colors.text },
});
