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
import { SafeAreaView } from 'react-native-safe-area-context';
import { askIgnoreBatteryOptimization, openXiaomiAutostart } from '../lib/battery';
import { isPrecise, resumeSharing, startSharing, stopSharing } from '../lib/locationTask';
import { checkFamilyEvents, checkIncomingMessages, FamilyMessage, setupNotifications } from '../lib/messages';
import { pickAndUploadAvatar } from '../lib/profile';
import FamilyMap from './FamilyMap';
import PlacesSection, { type Place } from './PlacesSection';
import { clearOutbox, flush as flushOutbox } from '../lib/outbox';
import { isStillMember, Member, MemberLocation, supabase } from '../lib/supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { colors, memberColors, mode, onThemeChange, palette, saveMode, saveTheme, ThemeName, themeName, THEMES, timeAgo, when } from '../lib/theme';

type Props = { me: Member; onLeft: () => void };

const QUICK_STATUSES = ['Úton vagyok haza', 'Minden rendben', 'Késni fogok', 'Hívj fel'];

async function warnIfApproximate(): Promise<boolean> {
  if (await isPrecise()) return false;
  Alert.alert(
    'Pontatlan a helyzet',
    'A telefon csak körülbelüli helyzetet ad az appnak. Nyisd meg a Beállításokat, majd: Engedélyek → Hely → Pontos hely használata: kapcsold be.',
    [
      { text: 'Később', style: 'cancel' },
      { text: 'Beállítások', onPress: () => Linking.openSettings() },
    ],
  );
  return true;
}

export default function FamilyScreen({ me, onLeft }: Props) {
  const [members, setMembers] = useState<Member[]>([]);
  const [locations, setLocations] = useState<Record<string, MemberLocation>>({});
  const [familyName, setFamilyName] = useState('');
  const [code, setCode] = useState('');
  const [sharing, setSharing] = useState(false);
  const [lastMessage, setLastMessage] = useState<{ from: string; body: string } | null>(null);
  const [phone, setPhone] = useState(me.phone ?? '');
  const [myName, setMyName] = useState(me.name);
  const [famName, setFamName] = useState<string | null>(null);
  const [shareWith, setShareWith] = useState<string[]>([]);
  const [shareLoaded, setShareLoaded] = useState(false);
  const [ownText, setOwnText] = useState('');
  const [, tick] = useState(0);
  const [places, setPlaces] = useState<Place[]>([]);
  const leaving = useRef(false);

  const myself = members.find((m) => m.user_id === me.user_id) ?? me;

  const loadPlaces = useCallback(async () => {
    const { data } = await supabase.from('places').select('*').order('created_at');
    if (data) setPlaces(data as Place[]);
  }, []);

  const load = useCallback(async () => {
    const [m, l, f, st] = await Promise.all([
      supabase.from('members').select('*').order('created_at'),
      supabase.from('locations').select('*'),
      supabase.from('families').select('name, code').single(),
      supabase.from('member_status').select('*'),
    ]);
    if (m.data && !m.data.some((x) => x.user_id === me.user_id)) {
      if (leaving.current || (await isStillMember()) || leaving.current) return;
      leaving.current = true;
      await stopSharing();
      await clearOutbox();
      Alert.alert('Családi GPS', 'Már nem vagy tagja ennek a családnak. A helymegosztás leállt. Új meghívókóddal újra csatlakozhatsz.');
      onLeft();
      return;
    }
    if (m.data) {
      // a status is only returned to the people its author chose
      const byUser: Record<string, { text: string; updated_at: string; visible_to: string[] }> = {};
      (st.data ?? []).forEach((x: { user_id: string; text: string; updated_at: string; visible_to: string[] }) => (byUser[x.user_id] = x));
      setMembers(
        (m.data as Member[]).map((x) => ({
          ...x,
          status_text: byUser[x.user_id]?.text ?? null,
          status_at: byUser[x.user_id]?.updated_at ?? null,
          status_to: byUser[x.user_id]?.visible_to ?? null,
        })),
      );
    }
    if (l.data) {
      const map: Record<string, MemberLocation> = {};
      (l.data as MemberLocation[]).forEach((x) => (map[x.user_id] = x));
      setLocations(map);
    }
    if (f.data) {
      setFamilyName(f.data.name);
      setCode(f.data.code);
    }
  }, [me.user_id, onLeft]);

  const showMessages = useCallback(
    (msgs: FamilyMessage[], all: Member[]) => {
      const last = msgs[msgs.length - 1];
      if (last) setLastMessage({ from: all.find((x) => x.user_id === last.from_user)?.name ?? 'Család', body: last.body });
    },
    [],
  );

  useEffect(() => {
    load();
    loadPlaces();
    flushOutbox().catch(() => {});
    resumeSharing().then((on) => {
      setSharing(on);
      if (on) warnIfApproximate();
    });
    setupNotifications().catch(() => {});
    const channel = supabase
      .channel(`family-${me.family_id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, (payload) => {
        const row = payload.new as MemberLocation;
        if (row?.user_id) setLocations((prev) => ({ ...prev, [row.user_id]: row }));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'member_status' }, () => load())
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'families' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'places' }, () => loadPlaces())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'place_events' }, () => { checkFamilyEvents().catch(() => {}); })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'family_alerts' }, () => { checkFamilyEvents().catch(() => {}); })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'family_messages' }, () => {
        checkIncomingMessages().then((msgs) => supabase.from('members').select('*').then((r) => showMessages(msgs, (r.data as Member[]) ?? [])));
      })
      .subscribe();
    const timer = setInterval(() => {
      load();
      loadPlaces();
      tick((n) => n + 1);
    }, 60_000);
    return () => {
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [load, loadPlaces, me.family_id, showMessages]);

  const colorOf = useMemo(() => {
    const map: Record<string, string> = {};
    members.forEach((m, i) => (map[m.user_id] = memberColors[i % memberColors.length]));
    return map;
  }, [members]);

  const visible = members.filter((m) => locations[m.user_id]?.sharing);
  const others = members.filter((m) => m.user_id !== me.user_id);

  useEffect(() => {
    if (shareLoaded || others.length === 0) return;
    setShareLoaded(true);
    AsyncStorage.getItem('shareWith').then((raw) => {
      let saved: string[] = [];
      try {
        saved = JSON.parse(raw ?? '[]');
      } catch {}
      const ids = others.map((o) => o.user_id);
      const kept = saved.filter((id) => ids.includes(id));
      const parents = others.filter((o) => o.role === 'parent').map((o) => o.user_id);
      setShareWith(kept.length ? kept : parents.length ? parents : ids);
    });
  }, [others, shareLoaded]);


  async function toggleSharing(value: boolean) {
    if (!value) {
      await stopSharing();
      setSharing(false);
      return;
    }
    const result = await startSharing();
    if (result === 'ok') {
      setSharing(true);
      if (await warnIfApproximate()) return;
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
    const to = shareWith.filter((id) => others.some((o) => o.user_id === id)); // a removed member may still be saved here
    if (text && to.length === 0) {
      Alert.alert('Kinek küldjem?', 'Jelöld be, ki láthatja az üzeneted.');
      return;
    }
    const { error } = await supabase.rpc(
      'set_my_profile',
      text ? { new_status: text, share_with: to } : { clear_status: true },
    );
    if (error) Alert.alert('Hiba', 'Nem sikerült elküldeni.');
    load();
  }

  async function setLocationVisibility(ids: string[] | null) {
    const { error } = await supabase.rpc('set_location_visibility', { visible_to: ids });
    if (error) Alert.alert('Hiba', 'Nem sikerült menteni.');
    load();
  }

  function toggleLocationViewer(o: Member) {
    if (myself.role === 'child' && o.role === 'parent') return; // parents always see a child
    const current = myself.location_visible_to ?? others.map((x) => x.user_id);
    const next = current.includes(o.user_id) ? current.filter((x) => x !== o.user_id) : [...current, o.user_id];
    setLocationVisibility(next);
  }

  function toggleShare(id: string) {
    const next = shareWith.includes(id) ? shareWith.filter((x) => x !== id) : [...shareWith, id];
    setShareWith(next);
    AsyncStorage.setItem('shareWith', JSON.stringify(next)).catch(() => {});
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

  async function saveMyName() {
    const v = myName.trim();
    if (!v) return Alert.alert('Hiba', 'Írd be a neved.');
    const { error } = await supabase.rpc('set_my_name', { new_name: v });
    Alert.alert(error ? 'Hiba' : 'Elmentve', error ? 'Nem sikerült menteni.' : `Az új neved: ${v}`);
    load();
  }

  async function saveFamilyName() {
    const v = (famName ?? familyName).trim();
    if (!v) return Alert.alert('Hiba', 'Írd be a család nevét.');
    const { error } = await supabase.rpc('set_family_name', { new_name: v });
    Alert.alert(error ? 'Hiba' : 'Elmentve', error ? 'Nem sikerült menteni.' : `A család új neve: ${v}`);
    setFamName(null);
    load();
  }

  async function savePhone() {
    const v = phone.trim();
    const { error } = await supabase.rpc('set_my_phone', { new_phone: v });
    Alert.alert(error ? 'Hiba' : 'Elmentve', error ? 'Nem sikerült menteni.' : v ? `A telefonszámod: ${v}` : 'A telefonszám törölve.');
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
          leaving.current = true;
          await stopSharing();
          await clearOutbox();
          await supabase.from('members').delete().eq('user_id', me.user_id);
          onLeft();
        },
      },
    ]);
  }

  // Two members with the same name are usually one person after a reinstall. The old copy joined earlier
  // and has sent no position since the newer one joined.
  const twinsOf = (m: Member) => members.filter((x) => x !== m && x.name.trim().toLowerCase() === m.name.trim().toLowerCase());
  const isOldCopy = (m: Member) => {
    const loc = locations[m.user_id];
    return twinsOf(m).some(
      (x) => new Date(x.created_at ?? 0) > new Date(m.created_at ?? 0) && (!loc || new Date(loc.updated_at) <= new Date(x.created_at ?? 0)),
    );
  };

  function removeMember(m: Member) {
    const twin = twinsOf(m).length > 0;
    const old = isOldCopy(m);
    const loc = locations[m.user_id];
    const about = twin
      ? `Csatlakozott: ${when(m.created_at ?? '')}\nUtolsó helyzet: ${loc ? when(loc.updated_at) : 'még nem küldött'}\n\n` +
        (old ? 'Ez valószínűleg a régi példány, a másik megmarad.\n\n' : 'Figyelem! Ez lehet a most használt példány, nem a régi.\n\n')
      : '';
    Alert.alert(
      `Eltávolítod: ${m.name}?`,
      old
        ? about + 'A régi példány útvonala törlődik. A család új meghívókódot kap.'
        : about + 'Többé nem látjátok egymás helyzetét. Az eddigi útvonala törlődik. A család új meghívókódot kap.',
      [
        { text: 'Mégse', style: 'cancel' },
        {
          text: 'Eltávolítás',
          style: 'destructive',
          onPress: async () => {
            const { error } = await supabase.rpc('remove_member', { target: m.user_id });
            if (error) Alert.alert('Hiba', 'Nem sikerült eltávolítani. Próbáld újra.');
            load();
          },
        },
      ],
    );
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
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.bg }}>
        <FamilyMap
          height={300}
          accent={colors.primary}
          light={mode === 'light'}
          onToggleLight={() => saveMode(mode === 'light' ? 'dark' : 'light')}
          places={places.map((p) => ({ id: p.id, name: p.name, lat: p.latitude, lng: p.longitude, radius: p.radius }))}
          people={visible.map((m) => ({
            id: m.user_id,
            name: m.name,
            color: colorOf[m.user_id] ?? colors.primary,
            lat: locations[m.user_id].latitude,
            lng: locations[m.user_id].longitude,
            accuracy: locations[m.user_id].accuracy ?? null,
            avatar: m.avatar_url ?? null,
            me: m.user_id === me.user_id,
          }))}
        />
      </SafeAreaView>

      <SafeAreaView edges={['bottom']} style={styles.flex}>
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

          {others.length ? (
            <>
              <Text style={styles.muted}>Kik látják a helyzetem?</Text>
              <View style={styles.chips}>
                <Pressable onPress={() => setLocationVisibility(null)}
                  style={[styles.chip, myself.location_visible_to == null && styles.chipOn]}>
                  <Text style={[styles.chipText, myself.location_visible_to == null && { color: colors.onPrimary }]}>Mindenki</Text>
                </Pressable>
                {others.map((o) => {
                  const on = myself.location_visible_to == null || myself.location_visible_to.includes(o.user_id)
                    || (myself.role === 'child' && o.role === 'parent');
                  return (
                    <Pressable key={o.user_id} onPress={() => toggleLocationViewer(o)} style={[styles.chip, on && styles.chipOn]}
                      accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                      <Text style={[styles.chipText, on && { color: colors.onPrimary }]}>{on ? '✓ ' : ''}{o.name}</Text>
                    </Pressable>
                  );
                })}
                <Pressable onPress={inviteOthers} style={styles.chip} accessibilityLabel="Új személy meghívása">
                  <Text style={styles.chipText}>+ Új személy</Text>
                </Pressable>
              </View>
              {myself.role === 'child' ? <Text style={styles.muted}>A szüleid mindig látják, hol vagy.</Text> : null}
            </>
          ) : null}

          <Text style={styles.section}>Gyors üzenet</Text>
          <Text style={styles.muted}>Ki láthatja?</Text>
          <View style={styles.chips}>
            {others.map((o) => {
              const on = shareWith.includes(o.user_id);
              return (
                <Pressable key={o.user_id} onPress={() => toggleShare(o.user_id)} style={[styles.chip, on && styles.chipOn]}
                  accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                  <Text style={[styles.chipText, on && { color: colors.onPrimary }]}>{on ? '✓ ' : ''}{o.name}</Text>
                </Pressable>
              );
            })}
            <Pressable onPress={inviteOthers} style={styles.chip} accessibilityLabel="Új személy meghívása">
              <Text style={styles.chipText}>+ Új személy</Text>
            </Pressable>
          </View>
          {myself.status_text ? (
            <Text style={styles.muted}>
              Most: „{myself.status_text}” · látja:{' '}
              {(myself.status_to ?? []).map((id) => members.find((x) => x.user_id === id)?.name).filter(Boolean).join(', ') || 'senki'}
            </Text>
          ) : null}
          <View style={styles.chips}>
            {QUICK_STATUSES.map((s) => (
              <Pressable key={s} onPress={() => setStatus(s)} style={[styles.chip, myself.status_text === s && styles.chipOn]}>
                <Text style={[styles.chipText, myself.status_text === s && { color: colors.onPrimary }]}>{s}</Text>
              </Pressable>
            ))}
            {myself.status_text ? (
              <Pressable onPress={() => setStatus(null)} style={styles.chip}>
                <Text style={styles.chipText}>Törlés</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={styles.phoneRow}>
            <TextInput value={ownText} onChangeText={setOwnText} maxLength={60} placeholder="Saját szöveg"
              placeholderTextColor={colors.muted} style={styles.input} />
            <Pressable onPress={() => { if (ownText.trim()) { setStatus(ownText.trim()); setOwnText(''); } }} style={styles.call}>
              <Text style={styles.smallBtnText}>Küldés</Text>
            </Pressable>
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
                  {twinsOf(m).length ? (
                    <Text style={styles.twin}>
                      {isOldCopy(m) ? 'Valószínűleg régi példány' : 'Kétszer szereplő név'} · csatlakozott: {when(m.created_at ?? '')}
                    </Text>
                  ) : null}
                  {myself.role === 'parent' && m.user_id !== me.user_id ? (
                    <Pressable onPress={() => removeMember(m)} hitSlop={8} style={styles.remove} accessibilityLabel={`${m.name} eltávolítása a családból`}>
                      <Text style={styles.removeText}>Eltávolítás</Text>
                    </Pressable>
                  ) : null}
                </View>
                {m.phone && m.user_id !== me.user_id ? (
                  <Pressable onPress={() => Linking.openURL(`tel:${m.phone}`)} style={styles.call}>
                    <Text style={styles.smallBtnText}>Hívás</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}

          <Text style={styles.section}>Profilom</Text>
          <View style={styles.phoneRow}>
            <TextInput value={myName} onChangeText={setMyName} maxLength={40} placeholder="Nevem"
              placeholderTextColor={colors.muted} style={styles.input} />
            <Pressable onPress={saveMyName} style={styles.call}><Text style={styles.smallBtnText}>Mentés</Text></Pressable>
          </View>
          {myself.role === 'parent' ? (
            <>
              <Text style={styles.muted}>Család neve</Text>
              <View style={styles.phoneRow}>
                <TextInput value={famName ?? familyName} onChangeText={setFamName} maxLength={60} placeholder="Család neve"
                  placeholderTextColor={colors.muted} style={styles.input} />
                <Pressable onPress={saveFamilyName} style={styles.call}><Text style={styles.smallBtnText}>Mentés</Text></Pressable>
              </View>
            </>
          ) : null}

          <Text style={styles.section}>Telefonszámom</Text>
          <View style={styles.phoneRow}>
            <TextInput value={phone} onChangeText={setPhone} placeholder="+36 30 123 4567" keyboardType="phone-pad" style={styles.input} />
            <Pressable onPress={savePhone} style={styles.call}><Text style={styles.smallBtnText}>Mentés</Text></Pressable>
          </View>

          <PlacesSection canEdit={myself.role === 'parent'} places={places} setPlaces={setPlaces} load={loadPlaces} />

          <View style={styles.card}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Világos mód</Text>
              <Text style={styles.muted}>Világos képernyő és világos térkép.</Text>
            </View>
            <Switch value={mode === 'light'} onValueChange={(on) => { saveMode(on ? 'light' : 'dark'); }} trackColor={{ true: colors.primary }}
              accessibilityLabel="Világos mód" />
          </View>

          <Text style={styles.section}>Téma</Text>
          <View style={styles.chips}>
            {(Object.keys(THEMES) as ThemeName[]).map((t) => [t, palette(t, mode)] as const).map(([t, p]) => (
              <Pressable key={t} onPress={() => saveTheme(t)}
                style={[styles.chip, { borderColor: p.primary, borderWidth: 2 }, themeName === t && { backgroundColor: p.primary }]}>
                <Text style={[styles.chipText, themeName === t && { color: p.onPrimary }]}>{p.label}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.batteryButtons}>
            <Pressable onPress={inviteOthers} style={styles.smallBtn}>
              <Text style={styles.smallBtnText}>Meghívás · {code}</Text>
            </Pressable>
            <Pressable onPress={leave} style={[styles.smallBtn, { backgroundColor: 'rgba(255,77,77,0.15)' }]}>
              <Text style={[styles.smallBtnText, { color: colors.danger }]}>Kilépés</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 12 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  photoHint: { fontSize: 11, color: colors.muted, textAlign: 'center', marginTop: 2 },
  family: { fontSize: 22, fontWeight: '800', color: colors.text },
  muted: { color: colors.muted, fontSize: 13, marginTop: 2 },
  message: { backgroundColor: 'rgba(255,122,46,0.18)', borderWidth: 1, borderColor: colors.primary, borderRadius: 14, padding: 14 },
  messageFrom: { fontSize: 13, color: colors.primary, fontWeight: '600' },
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
  sosHint: { color: '#FFE9E2', fontSize: 13, marginTop: 2 },
  batteryButtons: { flexDirection: 'row', gap: 8 },
  smallBtn: { flex: 1, backgroundColor: colors.primaryLight, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  smallBtnText: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  member: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  memberName: { fontSize: 16, fontWeight: '600', color: colors.text },
  dot: { alignItems: 'center', justifyContent: 'center' },
  dotText: { color: '#fff', fontWeight: '800' },
  twin: { color: colors.primary, fontSize: 13, fontWeight: '600', marginTop: 2 },
  remove: { alignSelf: 'flex-start', paddingVertical: 6 },
  removeText: { color: colors.danger, fontWeight: '700', fontSize: 14 },
  call: { backgroundColor: colors.primaryLight, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  phoneRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: { flex: 1, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, fontSize: 16, color: colors.text },
});

let styles = makeStyles();
onThemeChange(() => {
  styles = makeStyles();
});
