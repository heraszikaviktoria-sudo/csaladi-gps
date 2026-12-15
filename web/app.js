(function () {
  const cfg = window.CSALADI_GPS_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const COLORS = ['#2E7D5B', '#3367D6', '#E67E22', '#8E44AD', '#C0392B', '#16A085'];
  const MODES = {
    stop: { label: 'Egy helyen', icon: '📍', color: '#6B7C74' },
    walk: { label: 'Gyalog', icon: '🚶', color: '#2E7D5B' },
    bike: { label: 'Kerékpár, roller vagy lassú jármű', icon: '🚲', color: '#E67E22' },
    vehicle: { label: 'Járművel (busz, troli, villamos, autó)', icon: '🚌', color: '#3367D6' },
  };

  if (!cfg.supabaseUrl || cfg.supabaseUrl.includes('xxxx')) {
    document.body.innerHTML = '<p style="padding:40px;text-align:center">Hiányzó beállítás: töltsd ki a config.js fájlt.</p>';
    return;
  }
  let swReg = null;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then((r) => (swReg = r)).catch(() => {});

  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });

  // ---------- state ----------
  let me = null;
  let members = [];
  let locations = {};
  let places = [];
  let presence = [];
  let map = null;
  let view = '2d';
  const markers = {}; // user_id -> { marker, el, pos:[lng,lat] }
  let fitted = false;
  let channel = null;
  let mode = 'create';
  let picking = false;
  let tab = 'family';

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const hm = (d) => d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });

  function timeAgo(iso) {
    const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return 'most';
    if (mins < 60) return mins + ' perce';
    const h = Math.round(mins / 60);
    if (h < 24) return h + ' órája';
    return Math.round(h / 24) + ' napja';
  }

  function dist(a, b) { // meters, [lat,lng]
    const R = 6371000, toR = Math.PI / 180;
    const dLat = (b[0] - a[0]) * toR, dLng = (b[1] - a[1]) * toR;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  function circle(lat, lng, radius) {
    const pts = [];
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * 2 * Math.PI;
      const dLat = (radius * Math.cos(a)) / 111320;
      const dLng = (radius * Math.sin(a)) / (111320 * Math.cos((lat * Math.PI) / 180));
      pts.push([lng + dLng, lat + dLat]);
    }
    return pts;
  }

  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add('hidden'), 5000);
  }

  async function ensureSignedIn() {
    const { data } = await sb.auth.getSession();
    if (data.session) return data.session.user.id;
    const { data: s, error } = await sb.auth.signInAnonymously();
    if (error) throw error;
    return s.user.id;
  }

  async function start() {
    try {
      const uid = await ensureSignedIn();
      const { data, error } = await sb.from('members').select('user_id, family_id, name, role').eq('user_id', uid).maybeSingle();
      if (error) throw error;
      me = data;
      if (me) showMain(); else showOnboard();
    } catch (e) {
      document.body.innerHTML = '<p style="padding:40px;text-align:center">Nem sikerült kapcsolódni. Ellenőrizd az internetet, és nyisd meg újra.</p>';
    }
  }

  // ---------- onboarding ----------
  function showOnboard() {
    $('main').classList.add('hidden');
    $('onboard').classList.remove('hidden');
    $('choose').classList.remove('hidden');
    $('form').classList.add('hidden');
  }
  function openForm(m) {
    mode = m;
    $('choose').classList.add('hidden');
    $('form').classList.remove('hidden');
    $('createFields').classList.toggle('hidden', m !== 'create');
    $('joinFields').classList.toggle('hidden', m !== 'join');
    $('btnGo').textContent = m === 'create' ? 'Létrehozás' : 'Csatlakozás';
  }
  $('btnCreate').onclick = () => openForm('create');
  $('btnJoin').onclick = () => openForm('join');
  $('btnBack').onclick = showOnboard;
  $('btnGo').onclick = async () => {
    const name = $('myname').value.trim();
    if (!name) return alert('Add meg a neved.');
    $('btnGo').disabled = true;
    let res;
    if (mode === 'create') {
      const family = $('family').value.trim();
      if (!family) { $('btnGo').disabled = false; return alert('Add meg a család nevét.'); }
      res = await sb.rpc('create_family', { family_name: family, my_name: name });
    } else {
      const code = $('code').value.trim().toUpperCase();
      if (code.length < 6) { $('btnGo').disabled = false; return alert('A kód 6 karakter.'); }
      res = await sb.rpc('join_family', { invite_code: code, my_name: name, my_role: 'parent' });
    }
    $('btnGo').disabled = false;
    if (res.error) return alert(String(res.error.message).includes('invalid_code') ? 'Ilyen kód nincs. Ellenőrizd.' : 'Nem sikerült. Próbáld újra.');
    start();
  };

  // ---------- map ----------
  const STYLE_2D = 'https://tiles.openfreemap.org/styles/liberty';
  const STYLE_SAT = {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      sat: {
        type: 'raster', tileSize: 256, maxzoom: 19,
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        attribution: 'Esri World Imagery',
      },
    },
    layers: [{ id: 'sat', type: 'raster', source: 'sat' }],
  };

  function initMap() {
    map = new maplibregl.Map({
      container: 'map',
      style: STYLE_2D,
      center: [19.0402, 47.4979],
      zoom: 7,
      attributionControl: { compact: true },
      maxPitch: 70,
    });
    map.on('style.load', addOverlays);
    map.on('click', (e) => {
      if (!picking) return;
      picking = false;
      $('pickHint').classList.add('hidden');
      createPlace(e.lngLat.lat, e.lngLat.lng);
    });
  }

  function addOverlays() {
    // 3D buildings for the 3D view (OpenFreeMap vector data)
    if (view === '3d' && map.getSource('openmaptiles') && !map.getLayer('bld3d')) {
      map.addLayer({
        id: 'bld3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
        paint: {
          'fill-extrusion-color': '#d8d3cb',
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.85,
        },
      });
    }
    const empty = { type: 'FeatureCollection', features: [] };
    for (const id of ['places', 'accuracy', 'route']) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
    if (!map.getLayer('places-fill')) {
      map.addLayer({ id: 'places-fill', type: 'fill', source: 'places', paint: { 'fill-color': '#8E44AD', 'fill-opacity': 0.12 } });
      map.addLayer({ id: 'places-line', type: 'line', source: 'places', paint: { 'line-color': '#8E44AD', 'line-width': 2, 'line-dasharray': [2, 2] } });
      map.addLayer({ id: 'acc-fill', type: 'fill', source: 'accuracy', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.15 } });
      map.addLayer({ id: 'route-line', type: 'line', source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': 5, 'line-opacity': 0.85 } });
      map.addLayer({ id: 'route-stops', type: 'circle', source: 'route', filter: ['==', ['get', 'kind'], 'stop'],
        paint: { 'circle-radius': 7, 'circle-color': '#fff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 } });
    }
    drawPlaces();
    drawAccuracy();
    if (routeGeo) map.getSource('route').setData(routeGeo);
  }

  function setView(v) {
    view = v;
    document.querySelectorAll('#views button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    const wantSat = v === 'sat';
    const isSat = map.getStyle() && map.getStyle().sources && map.getStyle().sources.sat;
    if (wantSat !== !!isSat) map.setStyle(wantSat ? STYLE_SAT : STYLE_2D);
    else addOverlays();
    if (v === '3d') map.easeTo({ pitch: 60, bearing: -20, zoom: Math.max(map.getZoom(), 16), duration: 800 });
    else map.easeTo({ pitch: 0, bearing: 0, duration: 800 });
    if (v !== '3d' && map.getLayer('bld3d')) map.removeLayer('bld3d');
  }
  document.querySelectorAll('#views button').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $('locate').onclick = () => fitAll(true);

  function fitAll(force) {
    const pts = members.map((m) => locations[m.user_id]).filter((l) => l && l.sharing).map((l) => [l.longitude, l.latitude]);
    if (!pts.length) return;
    if (!force && fitted) return;
    fitted = true;
    if (pts.length === 1) map.easeTo({ center: pts[0], zoom: 16 });
    else {
      const b = new maplibregl.LngLatBounds(pts[0], pts[0]);
      pts.forEach((p) => b.extend(p));
      map.fitBounds(b, { padding: 70, maxZoom: 16 });
    }
  }

  // Smoothly glides a marker to its new position.
  function animateMarker(entry, to) {
    const from = entry.pos.slice();
    const t0 = performance.now();
    const dur = Math.min(2500, Math.max(600, dist([from[1], from[0]], [to[1], to[0]]) * 8));
    cancelAnimationFrame(entry.raf);
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      entry.pos = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e];
      entry.marker.setLngLat(entry.pos);
      if (k < 1) entry.raf = requestAnimationFrame(step);
    };
    entry.raf = requestAnimationFrame(step);
  }

  function drawMarkers() {
    const seen = {};
    members.forEach((m) => {
      const loc = locations[m.user_id];
      if (!loc || !loc.sharing) return;
      seen[m.user_id] = true;
      const to = [loc.longitude, loc.latitude];
      let entry = markers[m.user_id];
      if (!entry) {
        const el = document.createElement('div');
        el.className = 'pin';
        el.onclick = (ev) => { ev.stopPropagation(); focusMember(m.user_id); };
        const marker = new maplibregl.Marker({ element: el }).setLngLat(to).addTo(map);
        entry = markers[m.user_id] = { marker, el, pos: to, raf: 0 };
      } else if (entry.pos[0] !== to[0] || entry.pos[1] !== to[1]) {
        animateMarker(entry, to);
      }
      entry.el.style.background = colorOf(m.user_id);
      entry.el.textContent = m.name.slice(0, 1).toUpperCase();
    });
    Object.keys(markers).forEach((id) => {
      if (!seen[id]) { markers[id].marker.remove(); delete markers[id]; }
    });
  }

  function drawAccuracy() {
    if (!map || !map.getSource('accuracy')) return;
    const features = members
      .map((m) => ({ m, l: locations[m.user_id] }))
      .filter((x) => x.l && x.l.sharing && x.l.accuracy)
      .map((x) => ({
        type: 'Feature',
        properties: { color: colorOf(x.m.user_id) },
        geometry: { type: 'Polygon', coordinates: [circle(x.l.latitude, x.l.longitude, Math.max(5, x.l.accuracy))] },
      }));
    map.getSource('accuracy').setData({ type: 'FeatureCollection', features });
  }

  function drawPlaces() {
    if (!map || !map.getSource('places')) return;
    map.getSource('places').setData({
      type: 'FeatureCollection',
      features: places.map((p) => ({
        type: 'Feature', properties: { name: p.name },
        geometry: { type: 'Polygon', coordinates: [circle(p.latitude, p.longitude, p.radius)] },
      })),
    });
  }

  function focusMember(uid) {
    const l = locations[uid];
    if (!l || !l.sharing) return;
    map.easeTo({ center: [l.longitude, l.latitude], zoom: Math.max(map.getZoom(), 16) });
  }

  // ---------- data ----------
  function showMain() {
    $('onboard').classList.add('hidden');
    $('main').classList.remove('hidden');
    const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    $('installHint').classList.toggle('hidden', !!standalone);
    if (!map) initMap();
    load();
    subscribe();
  }

  async function load() {
    const [m, l, f, p, pr] = await Promise.all([
      sb.from('members').select('user_id, family_id, name, role').order('created_at'),
      sb.from('locations').select('*'),
      sb.from('families').select('name, code').single(),
      sb.from('places').select('*').order('created_at'),
      sb.from('place_presence').select('*').eq('inside', true),
    ]);
    if (m.data) {
      members = m.data;
      if (!members.find((x) => x.user_id === me.user_id)) { me = null; return showOnboard(); }
    }
    if (l.data) { locations = {}; l.data.forEach((x) => (locations[x.user_id] = x)); }
    if (p.data) places = p.data;
    if (pr.data) presence = pr.data;
    if (f.data) {
      $('fname').textContent = f.data.name;
      const inv = $('invite');
      inv.textContent = 'Meghívás · ' + f.data.code;
      inv.classList.remove('hidden');
      inv.onclick = () => share(f.data.name, f.data.code);
    }
    renderAll();
  }

  function subscribe() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel('family-' + me.family_id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, (p) => {
        if (!p.new || !p.new.user_id) return;
        locations[p.new.user_id] = p.new;
        drawMarkers();
        drawAccuracy();
        renderMembers();
        if (tab === 'route' && $('routeWho').value === p.new.user_id && $('routeDay').value === '0') loadRoute();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'places' }, load)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'place_events' }, (p) => {
        const ev = p.new;
        const who = members.find((x) => x.user_id === ev.user_id);
        const pl = places.find((x) => x.id === ev.place_id);
        if (who && pl) toast(ev.kind === 'arrive' ? who.name + ' megérkezett: ' + pl.name : who.name + ' elindult innen: ' + pl.name);
        sb.from('place_presence').select('*').eq('inside', true).then((r) => { if (r.data) { presence = r.data; renderMembers(); } });
      })
      .subscribe();
  }

  function colorOf(uid) {
    const i = members.findIndex((m) => m.user_id === uid);
    return COLORS[(i < 0 ? 0 : i) % COLORS.length];
  }

  function renderAll() {
    drawMarkers();
    drawAccuracy();
    drawPlaces();
    fitAll(false);
    renderMembers();
    renderPlaces();
    renderRouteWho();
  }

  function placeNameOf(uid) {
    const pr = presence.find((x) => x.user_id === uid);
    const pl = pr && places.find((p) => p.id === pr.place_id);
    return pl ? pl.name : null;
  }

  function speedText(l) {
    if (l.speed == null) return '';
    const kmh = l.speed * 3.6;
    if (kmh < 2.5) return '';
    return ' · ' + Math.round(kmh) + ' km/h';
  }

  function renderMembers() {
    $('list').innerHTML = members.map((m) => {
      const loc = locations[m.user_id];
      const at = placeNameOf(m.user_id);
      let status = 'Még nem osztott helyet';
      if (loc && !loc.sharing) status = 'Megosztás kikapcsolva';
      else if (loc) {
        status = (at ? 'Itt van: ' + esc(at) + ' · ' : '') + timeAgo(loc.updated_at) + speedText(loc) +
          (loc.accuracy ? ' · ±' + Math.round(loc.accuracy) + ' m' : '');
      }
      const isMe = m.user_id === me.user_id;
      return '<div class="member" data-id="' + m.user_id + '">' +
        '<div class="dot" style="background:' + colorOf(m.user_id) + '">' + esc(m.name.slice(0, 1).toUpperCase()) + '</div>' +
        '<div style="flex:1"><div class="mname">' + esc(m.name) + (isMe ? ' (te)' : '') + '</div>' +
        '<div class="muted">' + (m.role === 'parent' ? 'Szülő' : 'Gyerek') + ' · ' + status + '</div></div>' +
        (me.role === 'parent' && !isMe ? '<button class="link small" data-remove="' + m.user_id + '">✕</button>' : '') +
        '</div>';
    }).join('');
  }

  $('list').onclick = async (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      const m = members.find((x) => x.user_id === rm.dataset.remove);
      if (m && confirm('Biztosan eltávolítod ' + m.name + ' tagot a családból?')) {
        await sb.from('members').delete().eq('user_id', m.user_id);
        load();
      }
      return;
    }
    const row = e.target.closest('.member');
    if (row) focusMember(row.dataset.id);
  };

  // ---------- tabs ----------
  document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => {
    tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
    ['family', 'route', 'places'].forEach((t) => $('tab-' + t).classList.toggle('hidden', t !== tab));
    if (tab === 'route') loadRoute();
    else clearRoute();
    if (tab === 'places') updatePushUi();
  }));

  // ---------- route / timeline ----------
  let routeGeo = null;

  function renderRouteWho() {
    const sel = $('routeWho');
    const cur = sel.value;
    const opts = members.filter((m) => m.user_id !== me.user_id || locations[m.user_id]);
    sel.innerHTML = opts.map((m) => '<option value="' + m.user_id + '">' + esc(m.name) + '</option>').join('');
    const child = opts.find((m) => m.role === 'child');
    sel.value = cur && opts.find((m) => m.user_id === cur) ? cur : child ? child.user_id : opts[0] ? opts[0].user_id : '';
  }
  $('routeWho').onchange = loadRoute;
  $('routeDay').onchange = loadRoute;

  function clearRoute() {
    routeGeo = null;
    if (map && map.getSource('route')) map.getSource('route').setData({ type: 'FeatureCollection', features: [] });
  }

  async function loadRoute() {
    const uid = $('routeWho').value;
    if (!uid) return;
    const daysAgo = Number($('routeDay').value);
    const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - daysAgo);
    const to = new Date(from); to.setDate(to.getDate() + 1);
    let rows = [];
    for (let page = 0; page < 10; page++) {
      const { data } = await sb.from('location_history').select('latitude, longitude, accuracy, speed, recorded_at')
        .eq('user_id', uid).gte('recorded_at', from.toISOString()).lt('recorded_at', to.toISOString())
        .order('recorded_at').range(page * 1000, page * 1000 + 999);
      if (!data || !data.length) break;
      rows = rows.concat(data);
      if (data.length < 1000) break;
    }
    const segs = analyse(rows);
    renderTimeline(segs);
    drawRoute(segs, uid);
  }

  function classify(speed) {
    if (speed < 0.7) return 'stop';
    if (speed < 2.5) return 'walk';      // < 9 km/h
    if (speed < 6) return 'bike';        // < 22 km/h
    return 'vehicle';
  }

  // Splits the day's points into stays and journeys, and guesses how each journey was made.
  function analyse(rows) {
    const pts = rows
      .filter((r) => !r.accuracy || r.accuracy <= 80)
      .map((r) => ({ lat: r.latitude, lng: r.longitude, t: new Date(r.recorded_at).getTime(), s: r.speed }));
    if (!pts.length) return [];
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].s == null && i > 0) {
        const dt = (pts[i].t - pts[i - 1].t) / 1000;
        pts[i].s = dt > 0 ? dist([pts[i - 1].lat, pts[i - 1].lng], [pts[i].lat, pts[i].lng]) / dt : 0;
      }
      if (pts[i].s == null) pts[i].s = 0;
    }
    // smooth speed with a 5-point median
    const sm = pts.map((p, i) => {
      const w = pts.slice(Math.max(0, i - 2), i + 3).map((x) => x.s).sort((a, b) => a - b);
      return w[Math.floor(w.length / 2)];
    });
    let segs = [];
    pts.forEach((p, i) => {
      let k = classify(sm[i]);
      // a long silence between two nearby points means the phone was resting
      if (i > 0 && p.t - pts[i - 1].t > 10 * 60000 && dist([p.lat, p.lng], [pts[i - 1].lat, pts[i - 1].lng]) < 150) k = 'stop';
      const last = segs[segs.length - 1];
      if (last && last.kind === k) last.pts.push(p);
      else segs.push({ kind: k, pts: last ? [last.pts[last.pts.length - 1], p] : [p] });
    });
    // fold very short pieces (< 2 min) into the previous one
    const merged = [];
    segs.forEach((s) => {
      const dur = s.pts[s.pts.length - 1].t - s.pts[0].t;
      const prev = merged[merged.length - 1];
      if (prev && (dur < 2 * 60000 || prev.kind === s.kind)) prev.pts = prev.pts.concat(s.pts.slice(1));
      else merged.push(s);
    });
    // journeys: dominant mode by time; stays shorter than 4 min become part of the journey
    const out = [];
    merged.forEach((s) => {
      const dur = s.pts[s.pts.length - 1].t - s.pts[0].t;
      const prev = out[out.length - 1];
      if (s.kind === 'stop' && dur < 4 * 60000 && prev && prev.kind !== 'stop') { prev.pts = prev.pts.concat(s.pts.slice(1)); return; }
      if (prev && prev.kind === s.kind) { prev.pts = prev.pts.concat(s.pts.slice(1)); return; }
      out.push(s);
    });
    out.forEach((s) => {
      s.from = new Date(s.pts[0].t);
      s.to = new Date(s.pts[s.pts.length - 1].t);
      s.km = 0;
      for (let i = 1; i < s.pts.length; i++) s.km += dist([s.pts[i - 1].lat, s.pts[i - 1].lng], [s.pts[i].lat, s.pts[i].lng]) / 1000;
      const c = s.pts[Math.floor(s.pts.length / 2)];
      s.place = places.find((p) => dist([p.latitude, p.longitude], [c.lat, c.lng]) <= p.radius);
    });
    return out;
  }

  function renderTimeline(segs) {
    if (!segs.length) { $('timeline').innerHTML = '<p class="muted" style="text-align:center;padding:16px">Erre a napra nincs útvonal.</p>'; return; }
    $('timeline').innerHTML = segs.slice().reverse().map((s) => {
      const m = MODES[s.kind];
      const title = s.kind === 'stop' ? (s.place ? 'Itt volt: ' + esc(s.place.name) : 'Egy helyen tartózkodott') : m.label;
      const mins = Math.max(1, Math.round((s.to - s.from) / 60000));
      const extra = s.kind === 'stop' ? mins + ' perc' : s.km.toFixed(1).replace('.', ',') + ' km · ' + mins + ' perc';
      return '<div class="seg"><div class="ico" style="background:' + m.color + '22">' + m.icon + '</div>' +
        '<div><div class="t">' + title + '</div><div class="muted">' + hm(s.from) + ' – ' + hm(s.to) + ' · ' + extra + '</div></div></div>';
    }).join('');
  }

  function drawRoute(segs, uid) {
    const features = [];
    segs.forEach((s) => {
      const color = MODES[s.kind].color;
      if (s.kind === 'stop') {
        const c = s.pts[Math.floor(s.pts.length / 2)];
        features.push({ type: 'Feature', properties: { color, kind: 'stop' }, geometry: { type: 'Point', coordinates: [c.lng, c.lat] } });
      } else {
        features.push({ type: 'Feature', properties: { color, kind: 'move' },
          geometry: { type: 'LineString', coordinates: s.pts.map((p) => [p.lng, p.lat]) } });
      }
    });
    routeGeo = { type: 'FeatureCollection', features };
    if (map.getSource('route')) map.getSource('route').setData(routeGeo);
    const all = segs.flatMap((s) => s.pts);
    if (all.length) {
      const b = new maplibregl.LngLatBounds([all[0].lng, all[0].lat], [all[0].lng, all[0].lat]);
      all.forEach((p) => b.extend([p.lng, p.lat]));
      map.fitBounds(b, { padding: 60, maxZoom: 16 });
    }
  }

  // ---------- places ----------
  function renderPlaces() {
    const parent = me.role === 'parent';
    $('addPlace').classList.toggle('hidden', !parent);
    if (!places.length) {
      $('placeList').innerHTML = '<p class="muted" style="text-align:center;padding:12px">Még nincs hely. Adj hozzá pl. Otthon, Iskola, Mama.</p>';
      return;
    }
    $('placeList').innerHTML = places.map((p) =>
      '<div class="place" data-id="' + p.id + '">' +
        '<div class="row"><div class="pn">' + esc(p.name) + '</div>' +
        (parent ? '<button class="link small" data-del="' + p.id + '">Törlés</button>' : '') + '</div>' +
        '<div class="toggles">' +
          '<label><input type="checkbox" data-f="notify_arrive"' + (p.notify_arrive ? ' checked' : '') + (parent ? '' : ' disabled') + '> Érkezéskor</label>' +
          '<label><input type="checkbox" data-f="notify_leave"' + (p.notify_leave ? ' checked' : '') + (parent ? '' : ' disabled') + '> Induláskor</label>' +
          '<select data-f="radius"' + (parent ? '' : ' disabled') + '>' +
            [75, 100, 150, 250, 500].map((r) => '<option value="' + r + '"' + (p.radius === r ? ' selected' : '') + '>' + r + ' m</option>').join('') +
          '</select>' +
        '</div></div>').join('');
  }

  $('placeList').onchange = async (e) => {
    const row = e.target.closest('.place');
    const f = e.target.dataset.f;
    if (!row || !f) return;
    const val = f === 'radius' ? Number(e.target.value) : e.target.checked;
    const { error } = await sb.from('places').update({ [f]: val }).eq('id', row.dataset.id);
    if (error) { alert('Nem sikerült menteni.'); load(); }
    else { const p = places.find((x) => x.id === row.dataset.id); if (p) p[f] = val; drawPlaces(); }
  };
  $('placeList').onclick = async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const p = places.find((x) => x.id === del.dataset.del);
      if (p && confirm('Törlöd ezt a helyet: ' + p.name + '?')) { await sb.from('places').delete().eq('id', p.id); load(); }
      return;
    }
    const row = e.target.closest('.place');
    if (row && e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT') {
      const p = places.find((x) => x.id === row.dataset.id);
      if (p) map.easeTo({ center: [p.longitude, p.latitude], zoom: 16 });
    }
  };
  $('addPlace').onclick = () => {
    picking = true;
    $('pickHint').classList.remove('hidden');
  };
  async function createPlace(lat, lng) {
    const name = (prompt('Mi legyen a hely neve? (pl. Otthon, Iskola, Mama)') || '').trim();
    if (!name) return;
    const { error } = await sb.from('places').insert({ name: name.slice(0, 40), latitude: lat, longitude: lng, radius: 150 });
    if (error) alert('Nem sikerült menteni.');
    load();
  }

  // ---------- push notifications ----------
  function b64ToBytes(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  async function updatePushUi() {
    const btn = $('pushBtn'), info = $('pushInfo');
    const supported = 'PushManager' in window && 'Notification' in window && cfg.vapidPublicKey && !cfg.vapidPublicKey.startsWith('IDE_');
    if (!supported) {
      btn.classList.add('hidden');
      info.textContent = window.navigator.standalone === false || !('PushManager' in window)
        ? 'Értesítésekhez előbb tedd a főképernyőre (Safari → Megosztás → Főképernyőhöz adás), és onnan nyisd meg.'
        : '';
      return;
    }
    const reg = swReg || (await navigator.serviceWorker.ready);
    const sub = await reg.pushManager.getSubscription();
    btn.classList.remove('hidden');
    btn.textContent = sub ? 'Értesítések kikapcsolása ezen a telefonon' : 'Értesítések bekapcsolása ezen a telefonon';
    info.textContent = sub ? 'Ez a telefon értesítést kap a bekapcsolt helyekről.' : '';
    btn.onclick = async () => {
      if (sub) {
        await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        await sub.unsubscribe();
        return updatePushUi();
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { alert('Az értesítések engedélyezése szükséges.'); return; }
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.vapidPublicKey) });
      const j = s.toJSON();
      const { error } = await sb.from('push_subscriptions').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
      if (error) alert('Nem sikerült menteni a feliratkozást.');
      updatePushUi();
    };
  }

  // ---------- misc ----------
  function share(name, code) {
    const text = 'Csatlakozz a "' + name + '" családhoz a Családi GPS appban! Meghívókód: ' + code;
    if (navigator.share) navigator.share({ text }).catch(() => {});
    else prompt('Másold ki és küldd el:', text);
  }

  $('leave').onclick = async () => {
    if (!confirm('Kilépsz a családból?')) return;
    await sb.from('members').delete().eq('user_id', me.user_id);
    me = null;
    if (channel) sb.removeChannel(channel);
    showOnboard();
  };

  document.addEventListener('visibilitychange', () => { if (!document.hidden && me) load(); });
  setInterval(() => { if (me && !document.hidden) renderMembers(); }, 30000);

  start();
})();
