// Places (Otthon, Iskola, Mama...): add by typing an address or where I am now,
// and switch the arrive / leave alerts on or off for each place. Parents only can change them.
import * as Location from 'expo-location';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { colors, onThemeChange } from '../lib/theme';

export type Place = { id: string; name: string; latitude: number; longitude: number; radius: number; notify_arrive: boolean; notify_leave: boolean };
type Hit = { label: string; lat: number; lng: number; name: string; street: boolean };

const UA = { 'User-Agent': 'CsaladiGPS/1.0 (family app)', 'Accept-Language': 'hu' };

// was a house number typed? (postcodes and "11. kerület" are not house numbers)
const wantsHouse = (q: string) => /(^|[^\d])\d{1,3}([^\d]|$)/.test(q.replace(/\d+\.?\s*ker/gi, ''));

async function geocode(q: string): Promise<Hit[]> {
  const house = wantsHouse(q);
  try {
    const r = await fetch(
      'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=hu&q=' + encodeURIComponent(q),
      { headers: UA },
    );
    if (r.ok) {
      const j = (await r.json()) as { display_name: string; lat: string; lon: string; name?: string; category?: string }[];
      if (j.length) return j.map((x) => ({ label: x.display_name, lat: +x.lat, lng: +x.lon, name: x.category === 'highway' ? '' : x.name || '', street: house && x.category === 'highway' }));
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
        name: p.osm_key === 'highway' ? '' : p.name || '',
        street: house && p.osm_key === 'highway',
      };
    });
  } catch {
    return [];
  }
}

type Props = { canEdit: boolean; places: Place[]; setPlaces: React.Dispatch<React.SetStateAction<Place[]>>; load: () => Promise<void> };

export default function PlacesSection({ canEdit, places, setPlaces, load }: Props) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [pending, setPending] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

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
      setPending({ lat: p.coords.latitude, lng: p.coords.longitude, label: 'Ahol most vagyok' });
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

  async function rename() {
    const next = renaming?.name.trim().slice(0, 40);
    if (!renaming || !next) return Alert.alert('Név', 'Adj nevet a helynek, pl. Otthon, Iskola, Mama.');
    const { error } = await supabase.from('places').update({ name: next }).eq('id', renaming.id);
    if (error) return Alert.alert('Hiba', 'Nem sikerült menteni.');
    setRenaming(null);
    load();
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
          {renaming?.id === p.id ? (
            <View style={styles.row}>
              <TextInput value={renaming.name} onChangeText={(t) => setRenaming({ id: p.id, name: t })} onSubmitEditing={rename} maxLength={40} autoFocus
                accessibilityLabel="A hely új neve" style={styles.input} />
              <Pressable onPress={rename} style={styles.btn}><Text style={styles.btnText}>Mentés</Text></Pressable>
            </View>
          ) : (
            <View style={styles.row}>
              <Text style={styles.title}>{p.name}</Text>
              {canEdit ? (
                <>
                  <Pressable hitSlop={8} onPress={() => setRenaming({ id: p.id, name: p.name })}><Text style={[styles.link, { color: colors.primary }]}>Átnevezés</Text></Pressable>
                  <Pressable hitSlop={8} onPress={() => remove(p)}><Text style={[styles.link, { color: colors.danger }]}>Törlés</Text></Pressable>
                </>
              ) : null}
            </View>
          )}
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
            <TextInput value={query} onChangeText={setQuery} onSubmitEditing={search} placeholder="Cím, pl. Kárász utca 5, Szeged"
              placeholderTextColor={colors.muted} style={styles.input} />
            <Pressable onPress={search} style={styles.btn}><Text style={styles.btnText}>Keresés</Text></Pressable>
          </View>
          {hits?.map((h, i) => (
            <Pressable key={i} onPress={() => { setPending({ lat: h.lat, lng: h.lng, label: h.label }); setName(h.name); setHits(null); }} style={styles.hit}>
              <Text style={styles.label}>{h.label}</Text>
              {h.street ? <Text style={styles.muted}>A házszámot nem találom, ez csak az utca.</Text> : null}
            </Pressable>
          ))}
          <Pressable onPress={here} style={styles.btn}><Text style={styles.btnText}>+ Ahol most vagyok</Text></Pressable>
          {pending ? (
            <>
              <Text style={styles.muted}>{pending.label}</Text>
              <View style={styles.row}>
                <TextInput value={name} onChangeText={setName} onSubmitEditing={save} placeholder="A hely neve, pl. Mama" autoFocus maxLength={40}
                  placeholderTextColor={colors.muted} style={styles.input} />
                <Pressable onPress={save} style={styles.btn}><Text style={styles.btnText}>Mentés</Text></Pressable>
              </View>
            </>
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
