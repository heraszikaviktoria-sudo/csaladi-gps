// Places (Otthon, Iskola, Mama...): add by typing an address or where I am now,
// and switch the arrive / leave alerts on or off for each place. Parents only can change them.
import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { colors, onThemeChange } from '../lib/theme';

type Place = { id: string; name: string; latitude: number; longitude: number; radius: number; notify_arrive: boolean; notify_leave: boolean };
type Hit = { label: string; lat: number; lng: number; name: string };

const UA = { 'User-Agent': 'CsaladiGPS/1.0 (family app)', 'Accept-Language': 'hu' };

async function geocode(q: string): Promise<Hit[]> {
  try {
    const r = await fetch(
      'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=hu&q=' + encodeURIComponent(q),
      { headers: UA },
    );
    if (r.ok) {
      const j = (await r.json()) as { display_name: string; lat: string; lon: string; name?: string }[];
      if (j.length) return j.map((x) => ({ label: x.display_name, lat: +x.lat, lng: +x.lon, name: x.name || q }));
    }
  } catch {}
  try {
    const r = await fetch('https://photon.komoot.io/api/?limit=5&q=' + encodeURIComponent(q), { headers: UA });
    const j = (await r.json()) as { features: { geometry: { coordinates: number[] }; properties: Record<string, string> }[] };
    return j.features.map((f) => {
      const p = f.properties;
      return {
        label: [p.name, p.street && `${p.street}${p.housenumber ? ' ' + p.housenumber : ''}`, p.city].filter(Boolean).join(', '),
        lat: f.geometry.coordinates[1],
        lng: f.geometry.coordinates[0],
        name: p.name || q,
      };
    });
  } catch {
    return [];
  }
}

export default function PlacesSection({ canEdit }: { canEdit: boolean }) {
  const [places, setPlaces] = useState<Place[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [pending, setPending] = useState<{ lat: number; lng: number } | null>(null);
  const [name, setName] = useState('');

  const load = useCallback(async () => {
    const { data } = await supabase.from('places').select('*').order('created_at');
    if (data) setPlaces(data as Place[]);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function search() {
    if (query.trim().length < 3) return Alert.alert('Keresés', 'Írj be egy címet vagy helynevet.');
    setHits(null);
    const h = await geocode(query.trim());
    setHits(h);
    if (!h.length) Alert.alert('Nincs találat', 'Próbáld pontosabban, településsel együtt.');
  }

  async function here() {
    try {
      const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setPending({ lat: p.coords.latitude, lng: p.coords.longitude });
      setName('');
    } catch {
      Alert.alert('Hiba', 'Nem sikerült meghatározni a helyzeted.');
    }
  }

  async function save() {
    if (!pending || !name.trim()) return Alert.alert('Név', 'Adj nevet a helynek, pl. Otthon, Iskola, Mama.');
    const { error } = await supabase.from('places').insert({
      name: name.trim().slice(0, 40), latitude: pending.lat, longitude: pending.lng, radius: 150, notify_arrive: true, notify_leave: true,
    });
    if (error) return Alert.alert('Hiba', 'Nem sikerült menteni.');
    setPending(null); setHits(null); setQuery(''); setName('');
    load();
  }

  async function toggle(p: Place, field: 'notify_arrive' | 'notify_leave') {
    const value = !p[field];
    setPlaces((all) => all.map((x) => (x.id === p.id ? { ...x, [field]: value } : x)));
    const { error } = await supabase.from('places').update({ [field]: value }).eq('id', p.id);
    if (error) { Alert.alert('Hiba', 'Nem sikerült menteni.'); load(); }
  }

  function remove(p: Place) {
    Alert.alert('Törlés', `Törlöd ezt a helyet: ${p.name}?`, [
      { text: 'Mégse', style: 'cancel' },
      { text: 'Törlés', style: 'destructive', onPress: async () => { await supabase.from('places').delete().eq('id', p.id); load(); } },
    ]);
  }

  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.section}>Helyek és értesítések</Text>
      {places.length === 0 ? <Text style={styles.muted}>Még nincs hely. Adj hozzá pl. Otthon, Iskola, Mama.</Text> : null}
      {places.map((p) => (
        <View key={p.id} style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.title}>{p.name}</Text>
            {canEdit ? (
              <Pressable onPress={() => remove(p)}><Text style={[styles.link, { color: colors.danger }]}>Törlés</Text></Pressable>
            ) : null}
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Értesítés érkezéskor</Text>
            <Switch value={p.notify_arrive} disabled={!canEdit} onValueChange={() => toggle(p, 'notify_arrive')} trackColor={{ true: colors.primary }} />
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Értesítés induláskor</Text>
            <Switch value={p.notify_leave} disabled={!canEdit} onValueChange={() => toggle(p, 'notify_leave')} trackColor={{ true: colors.primary }} />
          </View>
        </View>
      ))}

      {canEdit ? (
        <View style={{ gap: 8 }}>
          <View style={styles.row}>
            <TextInput value={query} onChangeText={setQuery} onSubmitEditing={search} placeholder="Cím, pl. Bartók Béla út 10, Szeged"
              placeholderTextColor={colors.muted} style={styles.input} />
            <Pressable onPress={search} style={styles.btn}><Text style={styles.btnText}>Keresés</Text></Pressable>
          </View>
          {hits?.map((h, i) => (
            <Pressable key={i} onPress={() => { setPending({ lat: h.lat, lng: h.lng }); setName(h.name); setHits(null); }} style={styles.hit}>
              <Text style={styles.label}>{h.label}</Text>
            </Pressable>
          ))}
          <Pressable onPress={here} style={styles.btn}><Text style={styles.btnText}>+ Ahol most vagyok</Text></Pressable>
          {pending ? (
            <View style={styles.row}>
              <TextInput value={name} onChangeText={setName} placeholder="A hely neve, pl. Otthon" autoFocus
                placeholderTextColor={colors.muted} style={styles.input} />
              <Pressable onPress={save} style={styles.btn}><Text style={styles.btnText}>Mentés</Text></Pressable>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  section: { fontSize: 15, fontWeight: '700', color: colors.text, marginTop: 8 },
  muted: { color: colors.muted, fontSize: 13 },
  card: { backgroundColor: colors.card, borderRadius: 16, padding: 14, gap: 6, borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 17, fontWeight: '700', color: colors.text, flex: 1 },
  label: { fontSize: 15, color: colors.text, flexShrink: 1 },
  link: { fontWeight: '700' },
  input: { flex: 1, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, fontSize: 16, color: colors.text },
  btn: { backgroundColor: colors.primaryLight, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, alignItems: 'center' },
  btnText: { color: colors.primary, fontWeight: '700' },
  hit: { padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
});

let styles = makeStyles();
onThemeChange(() => {
  styles = makeStyles();
});
