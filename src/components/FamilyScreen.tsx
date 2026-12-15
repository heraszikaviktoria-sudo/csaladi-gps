import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Constants from 'expo-constants';
import { Alert, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';
import { askIgnoreBatteryOptimization, openXiaomiAutostart } from '../lib/battery';
import { isSharing, startSharing, stopSharing } from '../lib/locationTask';
import { Member, MemberLocation, supabase } from '../lib/supabase';
import { colors, memberColors, timeAgo } from '../lib/theme';

type Props = { me: Member; onLeft: () => void };

// Android needs a Google Maps key for the map; without it the screen shows the list only.
const showMap = Platform.OS === 'ios' || Constants.expoConfig?.extra?.hasAndroidMapsKey === true;

export default function FamilyScreen({ me, onLeft }: Props) {
  const [members, setMembers] = useState<Member[]>([]);
  const [locations, setLocations] = useState<Record<string, MemberLocation>>({});
  const [familyName, setFamilyName] = useState('');
  const [code, setCode] = useState('');
  const [sharing, setSharing] = useState(false);
  const [, tick] = useState(0);
  const mapRef = useRef<MapView>(null);
  const fitted = useRef(false);

  const load = useCallback(async () => {
    const [m, l, f] = await Promise.all([
      supabase.from('members').select('user_id, family_id, name, role').order('created_at'),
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

  useEffect(() => {
    load();
    isSharing().then(setSharing);
    const channel = supabase
      .channel(`family-${me.family_id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, (payload) => {
        const row = payload.new as MemberLocation;
        if (row?.user_id) setLocations((prev) => ({ ...prev, [row.user_id]: row }));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, () => load())
      .subscribe();
    // Fallback refresh + keeps the "x minutes ago" labels fresh.
    const timer = setInterval(() => {
      load();
      tick((n) => n + 1);
    }, 60_000);
    return () => {
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [load, me.family_id]);

  const colorOf = useMemo(() => {
    const map: Record<string, string> = {};
    members.forEach((m, i) => (map[m.user_id] = memberColors[i % memberColors.length]));
    return map;
  }, [members]);

  const visible = members.filter((m) => locations[m.user_id]?.sharing);

  useEffect(() => {
    if (fitted.current || visible.length === 0) return;
    fitted.current = true;
    const coords = visible.map((m) => ({
      latitude: locations[m.user_id].latitude,
      longitude: locations[m.user_id].longitude,
    }));
    setTimeout(() => {
      mapRef.current?.fitToCoordinates(coords, {
        edgePadding: { top: 80, right: 80, bottom: 80, left: 80 },
        animated: true,
      });
    }, 300);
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

  function focusOn(userId: string) {
    const loc = locations[userId];
    if (!loc?.sharing) return;
    mapRef.current?.animateToRegion(
      { latitude: loc.latitude, longitude: loc.longitude, latitudeDelta: 0.01, longitudeDelta: 0.01 },
      500,
    );
  }

  function inviteOthers() {
    Share.share({
      message: `Csatlakozz a "${familyName}" családhoz a Családi GPS appban! Meghívókód: ${code}`,
    });
  }

  function removeMember(m: Member) {
    if (me.role !== 'parent' || m.user_id === me.user_id) return;
    Alert.alert('Eltávolítás', `Biztosan eltávolítod ${m.name} tagot a családból?`, [
      { text: 'Mégse', style: 'cancel' },
      {
        text: 'Eltávolítás',
        style: 'destructive',
        onPress: async () => {
          await supabase.from('members').delete().eq('user_id', m.user_id);
          load();
        },
      },
    ]);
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

  return (
    <View style={styles.flex}>
      {showMap ? (
      <MapView
        ref={mapRef}
        style={styles.flex}
        showsUserLocation={sharing}
        initialRegion={{ latitude: 47.4979, longitude: 19.0402, latitudeDelta: 3, longitudeDelta: 3 }}
      >
        {visible.map((m) => {
          const loc = locations[m.user_id];
          return (
            <Marker
              key={m.user_id}
              coordinate={{ latitude: loc.latitude, longitude: loc.longitude }}
              title={m.name}
              description={`Frissítve: ${timeAgo(loc.updated_at)}`}
              pinColor={colorOf[m.user_id]}
            />
          );
        })}
      </MapView>
      ) : (
        <SafeAreaView edges={['top']} style={styles.noMap}>
          <Text style={styles.noMapIcon}>📍</Text>
          <Text style={styles.noMapText}>{sharing ? 'A helyzeted meg van osztva a családdal.' : 'A helymegosztás ki van kapcsolva.'}</Text>
        </SafeAreaView>
      )}

      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <View style={styles.headerRow}>
          <Text style={styles.family}>{familyName}</Text>
          {me.role === 'parent' && code ? (
            <Pressable onPress={inviteOthers} style={styles.invite}>
              <Text style={styles.inviteText}>Meghívás · {code}</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.shareRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.shareTitle}>Helyzetem megosztása</Text>
            <Text style={styles.muted}>{sharing ? 'A családod látja, hol vagy.' : 'Most senki nem látja a helyzeted.'}</Text>
          </View>
          <Switch value={sharing} onValueChange={toggleSharing} trackColor={{ true: colors.primary }} />
        </View>

        {Platform.OS === 'android' && sharing ? (
          <View style={styles.batteryRow}>
            <Text style={styles.muted}>Ha a megosztás magától leáll:</Text>
            <View style={styles.batteryButtons}>
              <Pressable onPress={askIgnoreBatteryOptimization} style={styles.smallBtn}>
                <Text style={styles.smallBtnText}>Akkumulátor</Text>
              </Pressable>
              <Pressable onPress={openXiaomiAutostart} style={styles.smallBtn}>
                <Text style={styles.smallBtnText}>Automatikus indítás</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <ScrollView style={{ maxHeight: 220 }}>
          {members.map((m) => {
            const loc = locations[m.user_id];
            const status = !loc ? 'Még nem osztott helyet' : loc.sharing ? timeAgo(loc.updated_at) : 'Megosztás kikapcsolva';
            return (
              <Pressable key={m.user_id} onPress={() => focusOn(m.user_id)} onLongPress={() => removeMember(m)} style={styles.member}>
                <View style={[styles.dot, { backgroundColor: colorOf[m.user_id] }]}>
                  <Text style={styles.dotText}>{m.name.slice(0, 1).toUpperCase()}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.memberName}>
                    {m.name}
                    {m.user_id === me.user_id ? ' (te)' : ''}
                  </Text>
                  <Text style={styles.muted}>
                    {m.role === 'parent' ? 'Szülő' : 'Gyerek'} · {status}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>

        <Pressable onPress={leave} style={styles.leave}>
          <Text style={styles.leaveText}>Kilépés a családból</Text>
        </Pressable>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  noMap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryLight, padding: 24 },
  noMapIcon: { fontSize: 64 },
  noMapText: { fontSize: 17, color: colors.text, textAlign: 'center', marginTop: 12 },
  batteryRow: { marginBottom: 8 },
  batteryButtons: { flexDirection: 'row', gap: 8, marginTop: 6 },
  smallBtn: { flex: 1, backgroundColor: colors.primaryLight, borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  smallBtnText: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 16,
    marginTop: -20,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 8,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  family: { fontSize: 20, fontWeight: '800', color: colors.text, flexShrink: 1 },
  invite: { backgroundColor: colors.primaryLight, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20 },
  inviteText: { color: colors.primary, fontWeight: '700' },
  shareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bg,
    borderRadius: 14,
    padding: 14,
    marginBottom: 8,
  },
  shareTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  muted: { color: colors.muted, fontSize: 13, marginTop: 2 },
  member: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12 },
  dot: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dotText: { color: '#fff', fontWeight: '800', fontSize: 17 },
  memberName: { fontSize: 16, fontWeight: '600', color: colors.text },
  leave: { alignItems: 'center', paddingVertical: 12 },
  leaveText: { color: colors.danger, fontSize: 14 },
});
