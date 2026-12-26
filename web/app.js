(function () {
  const cfg = window.CSALADI_GPS_CONFIG || {};
  const DEMO = !!window.CSALADI_GPS_DEMO;
  const $ = (id) => document.getElementById(id);
  const COLORS = ['#E8590C', '#3A86FF', '#C77DFF', '#2EC4A0', '#FF4D6D', '#F5B700'];
  const RELATIONS = ['Anya', 'Apa', 'Gyerek', 'Testvér', 'Nagymama', 'Nagypapa', 'Nagynéni', 'Nagybácsi', 'Egyéb'];
  const QUICK_TO_CHILD = ['Szeretlek ❤', 'Lassíts!', 'Hívj fel', 'Gyere haza', 'Hol vagy?'];
  const MY_STATUSES = ['Úton vagyok haza', 'Minden rendben', 'Késni fogok', 'Hívj fel'];
  const THEMES = { narancs: '#0B0B0C', bordo: '#0B0B0C', lila: '#0B0B0C', zold: '#0B0B0C' };
  const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--o1').trim() || '#FF8A3D';
  const MODES = {
    stop: { label: 'Egy helyen', color: '#8A97A6' },
    walk: { label: 'Gyalog', color: '#34C77B' },
    bike: { label: 'Kerékpár, roller vagy lassú jármű', color: '#E67E22' },
    vehicle: { label: 'Járművel (busz, troli, villamos, autó)', color: '#4C8DFF' },
  };

  let swReg = null;
  if (!DEMO && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then((r) => (swReg = r)).catch(() => {});

  const sb = DEMO ? window.CSALADI_GPS_DEMO_CLIENT : window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });

  // ---------- state ----------
  let me = null, members = [], locations = {}, places = [], presence = [], family = null;
  let map = null, view = 'dark', threeD = false, fitted = false, channel = null;
  let mode = 'create', picking = false, tab = 'family', expanded = false, detailId = null;
  const markers = {};

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const hm = (d) => new Date(d).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
  const when = (d) => new Date(d).toLocaleString('hu-HU', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const minsSince = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  function ago(iso) {
    const m = minsSince(iso);
    if (m < 1) return 'most';
    if (m < 60) return m + ' perce';
    if (m < 1440) return Math.round(m / 60) + ' órája';
    return Math.round(m / 1440) + ' napja';
  }
  function duration(iso) {
    const m = minsSince(iso);
    if (m < 60) return m + ' perce';
    return Math.floor(m / 60) + ' óra ' + (m % 60) + ' perce';
  }
  function dist(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const x = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function circle(lat, lng, radius) {
    const pts = [];
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * 2 * Math.PI;
      pts.push([lng + (radius * Math.sin(a)) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (radius * Math.cos(a)) / 111320]);
    }
    return pts;
  }
  function toast(text, ms) {
    const t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add('hidden'), ms || 5000);
  }
  const memberById = (id) => members.find((m) => m.user_id === id);
  // the first member (usually the family's creator) takes the theme colour, the others keep distinct colours
  const colorOf = (uid) => { const i = Math.max(0, members.findIndex((m) => m.user_id === uid)) % COLORS.length; return i === 0 ? accent() : COLORS[i]; };
  // Two members with the same name are usually one person after a reinstall. The old copy joined earlier
  // and has sent no position since the newer one joined.
  const twinsOf = (m) => members.filter((x) => x !== m && x.name.trim().toLowerCase() === m.name.trim().toLowerCase());
  const isOldCopy = (m) => {
    const loc = locations[m.user_id];
    return twinsOf(m).some((x) => new Date(x.created_at) > new Date(m.created_at) && (!loc || new Date(loc.updated_at) <= new Date(x.created_at)));
  };
  function avatarHtml(m) {
    return m.avatar_url ? '<img src="' + esc(m.avatar_url) + '" alt="">' : esc(m.name.slice(0, 1).toUpperCase());
  }
  function classify(speed) {
    if (speed == null || speed < 0.7) return 'stop';
    if (speed < 2.5) return 'walk';
    if (speed < 6) return 'bike';
    return 'vehicle';
  }
  function liveMode(loc) {
    if (!loc || !loc.sharing || minsSince(loc.updated_at) > 5) return 'stop';
    return classify(loc.speed);
  }
  function placeOf(uid) {
    const pr = presence.find((x) => x.user_id === uid && x.inside);
    const pl = pr && places.find((p) => p.id === pr.place_id);
    return pl ? { place: pl, since: pr.since } : null;
  }
  function statusLine(m) {
    const loc = locations[m.user_id];
    if (!loc) return { main: 'Még nem osztott helyet', sub: '' };
    if (!loc.sharing) return { main: 'Megosztás kikapcsolva', sub: 'Utoljára ' + ago(loc.updated_at) };
    const at = placeOf(m.user_id);
    const md = liveMode(loc);
    if (md !== 'stop') {
      return { main: (md === 'walk' ? 'Gyalog megy' : md === 'vehicle' ? 'Járművel utazik' : 'Úton') + ' · ' + Math.round((loc.speed || 0) * 3.6) + ' km/h', sub: 'Frissítve ' + ago(loc.updated_at) };
    }
    if (at) return { main: at.place.name, sub: hm(at.since) + ' óta · ' + ago(loc.updated_at) + ' frissült' };
    return { main: 'Egy helyen', sub: 'Frissítve ' + ago(loc.updated_at) + (loc.accuracy ? ' · ±' + Math.round(loc.accuracy) + ' m' : '') };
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
      const { data, error } = await sb.from('members').select('*').eq('user_id', uid).maybeSingle();
      if (error) throw error;
      me = data;
      if (me) showMain(); else showOnboard();
    } catch (e) {
      document.body.innerHTML = '<p style="padding:40px;text-align:center;color:#F7F1EC">Nem sikerült kapcsolódni. Ellenőrizd az internetet, és nyisd meg újra.</p>';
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
      const fam = $('family').value.trim();
      if (!fam) { $('btnGo').disabled = false; return alert('Add meg a család nevét.'); }
      res = await sb.rpc('create_family', { family_name: fam, my_name: name });
    } else {
      const code = $('code').value.trim().toUpperCase();
      if (code.length < 6) { $('btnGo').disabled = false; return alert('A kód 6 karakter.'); }
      // after a reinstall the phone is a new account: ask before a second copy of the same person appears
      const { data: twins } = await sb.rpc('same_name_members', { invite_code: code, my_name: name });
      const old = (twins || []).find((t) => confirm('Már van ilyen nevű tag a családban: ' + t.name + ' (csatlakozott: ' + when(t.joined_at) + ').\n\nTe vagy az, csak újratelepítetted az appot?\n\nOK = igen, én vagyok\nMégse = nem, másik személy vagyok'));
      res = old
        ? await sb.rpc('rejoin_family', { invite_code: code, old_member: old.user_id })
        : await sb.rpc('join_family', { invite_code: code, my_name: name, my_role: 'parent' });
    }
    $('btnGo').disabled = false;
    if (res.error) {
      const msg = String(res.error.message || '');
      if (msg.includes('invalid_code')) return alert('Ilyen kód nincs. Ellenőrizd.');
      if (msg.includes('already_in_family')) return start();
      return alert('Nem sikerült. Próbáld újra.\n(' + msg.slice(0, 120) + ')');
    }
    start();
  };

  // ---------- map ----------
  const STYLES = {
    dark: 'https://tiles.openfreemap.org/styles/dark',
    light: 'https://tiles.openfreemap.org/styles/liberty',
    sat: {
      version: 8, name: 'sat',
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        sat: { type: 'raster', tileSize: 256, maxzoom: 19, attribution: 'Esri World Imagery',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'] },
      },
      layers: [{ id: 'sat', type: 'raster', source: 'sat' }],
    },
  };
  // the chosen map (light, dark, satellite) stays after closing the app
  try { const v = localStorage.getItem('mapView'); if (v && Object.keys(STYLES).includes(v)) view = v; } catch (e) {}
  function initMap() {
    map = new maplibregl.Map({ container: 'map', style: STYLES[view], center: [19.0402, 47.4979], zoom: 7, maxPitch: 70, attributionControl: { compact: true } });
    map.on('style.load', addOverlays);
    // place names would pile up on a zoomed-out map
    const far = () => map.getContainer().classList.toggle('far', map.getZoom() < 11);
    map.on('zoom', far); far();
    if (window.CSALADI_GPS_DEMO) window.__map = map;   // for the automated UI test
    map.on('click', (e) => {
      if (!picking) return;
      picking = false;
      $('pickHint').classList.add('hidden');
      createPlace(e.lngLat.lat, e.lngLat.lng, 'Kijelölve a térképen');
    });
  }
  function addOverlays() {
    if (threeD && map.getSource('openmaptiles') && !map.getLayer('bld3d')) {
      map.addLayer({
        id: 'bld3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
        paint: {
          'fill-extrusion-color': view === 'dark' ? '#3A2A22' : '#D8D3CB',
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.9,
        },
      });
    }
    const empty = { type: 'FeatureCollection', features: [] };
    for (const id of ['places', 'accuracy', 'route']) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
    if (!map.getLayer('places-fill')) {
      map.addLayer({ id: 'places-fill', type: 'fill', source: 'places', paint: { 'fill-color': accent(), 'fill-opacity': 0.14 } });
      map.addLayer({ id: 'places-line', type: 'line', source: 'places', paint: { 'line-color': accent(), 'line-width': 2, 'line-dasharray': [2, 2] } });
      map.addLayer({ id: 'acc-fill', type: 'fill', source: 'accuracy', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.18 } });
      map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': 5, 'line-opacity': 0.9 } });
      map.addLayer({ id: 'route-stops', type: 'circle', source: 'route', filter: ['==', ['get', 'kind'], 'stop'],
        paint: { 'circle-radius': 7, 'circle-color': '#fff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 } });
    }
    drawPlaces();
    drawAccuracy();
    if (routeGeo) map.getSource('route').setData(routeGeo);
  }
  function renderLayersMenu() {
    document.querySelectorAll('#layers button').forEach((b) => b.classList.toggle('on', b.dataset.view === '3d' ? threeD : b.dataset.view === view));
    $('btn3d').textContent = '3D épületek: ' + (threeD ? 'be' : 'ki');
  }
  function setView(v) {
    if (v === '3d') {
      threeD = !threeD;
      if (threeD) { addOverlays(); map.easeTo({ pitch: 60, bearing: -20, zoom: Math.max(map.getZoom(), 16.5), duration: 800 }); }
      else { if (map.getLayer('bld3d')) map.removeLayer('bld3d'); map.easeTo({ pitch: 0, bearing: 0, duration: 800 }); }
    } else if (v !== view) {
      view = v;
      try { localStorage.setItem('mapView', v); } catch (e) {}
      // full reload: diffing between the light and dark styles can leave the old one on screen
      map.setStyle(STYLES[v], { diff: false });
      $('layers').classList.add('hidden');
    }
    renderLayersMenu();
  }
  document.querySelectorAll('#layers button').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $('layersBtn').onclick = () => { $('layers').classList.toggle('hidden'); renderLayersMenu(); };
  // Centers a place in the part of the map above the panel. The map keeps a "padding" for good and adds it to
  // the next fitBounds, which then has no room left and does nothing, so the shift is given as an offset.
  const shiftUp = () => [0, (100 - sheetHeight()) / 2];
  const goTo = (l, zoom) => map.easeTo({ center: [l.longitude, l.latitude], zoom, offset: shiftUp() });
  // First tap: my own place. When the map already shows it: everybody.
  $('locate').onclick = () => {
    const mine = () => (me && locations[me.user_id] && locations[me.user_id].sharing ? locations[me.user_id] : null);
    const known = mine(), near = () => Math.max(16, map.getZoom());
    setExpanded(false);
    const box = $('map'), at = known && map.project([known.longitude, known.latitude]);
    const shown = known && !map.isMoving() && map.getZoom() >= 15 && Math.hypot(at.x - box.clientWidth / 2, at.y - box.clientHeight / 2 - shiftUp()[1]) < 40;
    if (shown && members.some((m) => m.user_id !== me.user_id && locations[m.user_id] && locations[m.user_id].sharing)) {
      toast('Mindenki a térképen', 2000);
      return fitAll(true);
    }
    if (known) goTo(known, near());
    if (!canLocate()) return known ? toast('Itt vagy.', 2000) : fitAll(true);
    toast('Helyzeted keresése…', 20000);
    // a tap also (re)starts my own position: iPhone asks for permission more reliably after a tap
    if (shareMeOn() && (!known || minsSince(known.updated_at) > 2)) {
      if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch);
      geoWatch = null;
      startShareMe();
    }
    navigator.geolocation.getCurrentPosition((pos) => {
      const k = mine(), p = pos.coords;
      // a rough measurement does not lead away from the place that is already known better
      goTo(k && k.accuracy != null && k.accuracy < p.accuracy && minsSince(k.updated_at) < 10 ? k : p, near());
      toast(p.accuracy > 100 && !(k && k.accuracy <= 100) ? 'Itt vagy, de csak ' + Math.round(p.accuracy) + ' méteres pontossággal.' : 'Itt vagy.', 2500);
    }, geoError, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  };
  $('addPlaceFab').onclick = () => { setTab('places'); setExpanded(true); $('tab-places').scrollTop = 0; if (me && me.role === 'parent') $('placeQuery').focus(); };

  function fitAll(force) {
    const pts = members.map((m) => locations[m.user_id]).filter((l) => l && l.sharing).map((l) => [l.longitude, l.latitude]);
    if (!pts.length || (!force && fitted)) return;
    fitted = true;
    const pad = { top: 120, bottom: sheetHeight() + 40, left: 60, right: 80 };
    if (pts.length === 1) map.easeTo({ center: pts[0], zoom: 16, offset: shiftUp() });
    else {
      const b = new maplibregl.LngLatBounds(pts[0], pts[0]);
      pts.forEach((p) => b.extend(p));
      map.fitBounds(b, { padding: pad, maxZoom: 16.5 });
    }
  }

  function badgeSvg(md) {
    if (md === 'walk') {
      return '<svg width="18" height="18" viewBox="0 0 24 24"><g fill="#34C77B">' +
        '<g class="f1"><ellipse cx="8.5" cy="9" rx="3" ry="4.6"/><circle cx="8.5" cy="16" r="1.8"/></g>' +
        '<g class="f2"><ellipse cx="15.5" cy="12" rx="3" ry="4.6"/><circle cx="15.5" cy="19" r="1.8"/></g></g></svg>';
    }
    if (md === 'vehicle' || md === 'bike') {
      const c = md === 'bike' ? '#E67E22' : '#4C8DFF';
      return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="' + c + '" stroke-width="2" stroke-linecap="round">' +
        '<g class="speedlines"><path d="M1 9h3M0 13h4"/></g>' +
        '<g class="bus"><rect x="6" y="5" width="15" height="12" rx="3" fill="' + c + '" stroke="none"/>' +
        '<rect x="8" y="7.5" width="11" height="4" rx="1" fill="#fff" stroke="none"/>' +
        '<circle cx="10" cy="19" r="1.8" fill="#1C2B24" stroke="none"/><circle cx="17" cy="19" r="1.8" fill="#1C2B24" stroke="none"/></g></svg>';
    }
    return '';
  }

  function animateMarker(entry, to) {
    const from = entry.pos.slice(), t0 = performance.now();
    const dur = Math.min(2500, Math.max(600, dist([from[1], from[0]], [to[1], to[0]]) * 8));
    cancelAnimationFrame(entry.raf);
    const stepFn = (t) => {
      const k = Math.min(1, (t - t0) / dur), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      entry.pos = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e];
      entry.marker.setLngLat(entry.pos);
      if (k < 1) entry.raf = requestAnimationFrame(stepFn);
    };
    entry.raf = requestAnimationFrame(stepFn);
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
        el.className = 'pinwrap';
        el.onclick = (ev) => { ev.stopPropagation(); openDetail(m.user_id); };
        const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(to).addTo(map);
        entry = markers[m.user_id] = { marker, el, pos: to, raf: 0, key: '' };
      } else if (entry.pos[0] !== to[0] || entry.pos[1] !== to[1]) {
        animateMarker(entry, to);
      }
      const md = liveMode(loc);
      const at = md === 'stop' ? placeOf(m.user_id) : null;
      const bubble = at ? 'itt van ' + duration(at.since) : '';
      const key = [m.avatar_url, m.name, md, bubble, colorOf(m.user_id)].join('|');
      if (entry.key !== key) {
        entry.key = key;
        entry.el.innerHTML =
          (bubble ? '<div class="bubble">' + esc(bubble) + '</div>' : '') +
          '<div class="pin" style="background:' + colorOf(m.user_id) + '"><span>' + avatarHtml(m) + '</span></div>' +
          (md !== 'stop' ? '<div class="badge">' + badgeSvg(md) + '</div>' : '');
      }
    });
    Object.keys(markers).forEach((id) => { if (!seen[id]) { markers[id].marker.remove(); delete markers[id]; } });
  }
  function drawAccuracy() {
    if (!map || !map.getSource('accuracy')) return;
    map.getSource('accuracy').setData({
      type: 'FeatureCollection',
      features: members.map((m) => ({ m, l: locations[m.user_id] })).filter((x) => x.l && x.l.sharing && x.l.accuracy).map((x) => ({
        type: 'Feature', properties: { color: colorOf(x.m.user_id) },
        geometry: { type: 'Polygon', coordinates: [circle(x.l.latitude, x.l.longitude, Math.max(5, x.l.accuracy))] },
      })),
    });
  }
  function drawPlaces() {
    if (!map || !map.getSource('places')) return;
    map.getSource('places').setData({
      type: 'FeatureCollection',
      features: places.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circle(p.latitude, p.longitude, p.radius)] } })),
    });
  }
  // the name of each saved place, under its centre (family pins stand above it)
  let placeMarkers = [];
  function drawPlaceNames() {
    if (!map) return;
    placeMarkers.forEach((m) => m.remove());
    placeMarkers = places.map((p) => {
      const el = document.createElement('div');
      el.className = 'placelbl';
      el.textContent = p.name;
      return new maplibregl.Marker({ element: el, anchor: 'top', offset: [0, 6] }).setLngLat([p.longitude, p.latitude]).addTo(map);
    });
  }
  function focusMember(uid) {
    const l = locations[uid];
    if (!l || !l.sharing) return;
    goTo(l, Math.max(map.getZoom(), 16.5));
  }

  // ---------- sheet ----------
  function sheetHeight() { return expanded ? Math.round(window.innerHeight * 0.72) : Math.round(Math.min(330, window.innerHeight * 0.4)); }
  function setExpanded(v) {
    expanded = v;
    const h = sheetHeight();
    $('sheet').style.setProperty('--sh', h + 'px');
    $('fabs').style.bottom = (h + 14) + 'px';
    $('layers').style.bottom = (h + 14) + 'px';
  }
  $('handle').onclick = () => setExpanded(!expanded);
  window.addEventListener('resize', () => setExpanded(expanded));
  let touchY = null;
  $('handle').addEventListener('touchstart', (e) => { touchY = e.touches[0].clientY; }, { passive: true });
  $('handle').addEventListener('touchend', (e) => {
    if (touchY == null) return;
    const dy = e.changedTouches[0].clientY - touchY;
    if (Math.abs(dy) > 30) setExpanded(dy < 0);
    touchY = null;
  });
  function setTab(t) {
    tab = t;
    detailId = null;
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === t));
    ['family', 'route', 'places', 'detail'].forEach((x) => $('tab-' + x).classList.toggle('hidden', x !== t));
    if (t === 'route') loadRoute(); else clearRoute();
    if (t === 'places') updatePushUi();
  }
  document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  $('settingsBtn').onclick = () => { setTab('family'); setExpanded(true); };
  $('fname').onclick = () => { if (me) { openDetail(me.user_id); setExpanded(true); } };
  function applyTheme(t) {
    if (!THEMES[t]) t = 'narancs';
    if (t === 'narancs') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    try { localStorage.setItem('theme', t); } catch (e) {}
    $('themes').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.theme === t));
    if (typeof drawMarkers === 'function' && members.length) { drawMarkers(); renderRail(); renderMembers(); }
    if (map && map.getLayer && map.getLayer('places-fill')) {
      map.setPaintProperty('places-fill', 'fill-color', accent());
      map.setPaintProperty('places-line', 'line-color', accent());
    }
  }
  $('themes').querySelectorAll('button').forEach((b) => (b.onclick = () => applyTheme(b.dataset.theme)));
  applyTheme((() => { try { return localStorage.getItem('theme'); } catch (e) { return null; } })());

  // ---------- data ----------
  function showMain() {
    $('onboard').classList.add('hidden');
    $('main').classList.remove('hidden');
    const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    $('installHint').classList.toggle('hidden', !!standalone || DEMO);
    if (!map) initMap();
    setExpanded(false);
    load();
    subscribe();
    if (shareMeOn()) startShareMe();
  }
  // Not in the family any more (left or was removed): stop sending my position and following the others.
  function leftFamily(note) {
    if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch);
    geoWatch = null;
    if (channel) sb.removeChannel(channel);
    channel = null; me = null; detailId = null;
    members = []; locations = {}; places = []; presence = []; family = null; fitted = false;
    if (map) { drawMarkers(); drawAccuracy(); drawPlaces(); drawPlaceNames(); clearRoute(); }
    showOnboard();
    $('onboardNote').textContent = note || '';
    $('onboardNote').classList.toggle('hidden', !note);
  }
  async function load() {
    const [m, l, f, p, pr, ms] = await Promise.all([
      sb.from('members').select('*').order('created_at'),
      sb.from('locations').select('*'),
      sb.from('families').select('name, code').single(),
      sb.from('places').select('*').order('created_at'),
      sb.from('place_presence').select('*').eq('inside', true),
      sb.from('member_status').select('*'),
    ]);
    if (!me) return;   // left the family while this was loading
    if (m.data) {
      members = m.data;
      const st = {};
      (ms.data || []).forEach((x) => (st[x.user_id] = x));
      members.forEach((x) => {
        const v = st[x.user_id];
        x.status_text = v ? v.text : null; x.status_at = v ? v.updated_at : null; x.status_to = v ? v.visible_to : null;
      });
      const mine = memberById(me.user_id);
      if (!mine) {
        // the server must confirm it: a lapsed sign-in also returns an empty list
        const { data: still, error } = await sb.rpc('still_member');
        if (!me || error || still !== false) return;
        return leftFamily('Már nem vagy tagja ennek a családnak. Új meghívókóddal újra csatlakozhatsz.');
      }
      me = mine;
    }
    if (l.data) { locations = {}; l.data.forEach((x) => (locations[x.user_id] = x)); }
    if (p.data) { places = p.data; drawPlaceNames(); }
    if (pr.data) presence = pr.data;
    if (f.data) { family = f.data; $('fname').textContent = f.data.name; }
    renderAll();
  }
  function subscribe() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel('family-' + me.family_id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, (p) => {
        if (!p.new || !p.new.user_id) return;
        locations[p.new.user_id] = p.new;
        drawMarkers(); drawAccuracy(); renderRail(); renderMembers();
        if (detailId === p.new.user_id) refreshDetail();
        if (tab === 'route' && $('routeWho').value === p.new.user_id && $('routeDay').value === '0') loadRoute();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'places' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'member_status' }, load)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'families' }, load)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'place_events' }, (p) => {
        const ev = p.new, who = memberById(ev.user_id), pl = places.find((x) => x.id === ev.place_id);
        if (who && pl) toast(ev.kind === 'arrive' ? who.name + ' megérkezett: ' + pl.name : who.name + ' elindult innen: ' + pl.name);
        sb.from('place_presence').select('*').eq('inside', true).then((r) => { if (r.data) { presence = r.data; renderAll(); } });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'family_alerts' }, (p) => {
        const a = p.new, who = memberById(a.user_id);
        if (!who || a.user_id === me.user_id) return;
        if (a.kind === 'sos') showSos(who);
        else if (a.kind === 'noshow') toast(who.name + ' nem érkezett meg időben: ' + a.message, 10000);
        else toast(who.name + ': ' + a.message);
        load();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'family_messages' }, (p) => {
        const msg = p.new, who = memberById(msg.from_user);
        if (msg.to_user === me.user_id && who) toast(who.name + ': ' + msg.body, 8000);
      })
      .subscribe();
  }
  function showSos(who) {
    $('sos').innerHTML = '<b>SOS – ' + esc(who.name) + ' segítséget kér!</b>A térkép a helyzetére ugrott.<button id="sosOk">Láttam</button>';
    $('sos').classList.remove('hidden');
    $('sosOk').onclick = () => $('sos').classList.add('hidden');
    focusMember(who.user_id);
    openDetail(who.user_id);
  }

  function renderAll() {
    drawMarkers(); drawAccuracy(); drawPlaces(); fitAll(false);
    renderRail(); renderMembers(); renderPlaces(); renderRouteWho();
    if (detailId) refreshDetail();
  }
  function renderRail() {
    $('rail').innerHTML = members.map((m) => '<button data-id="' + m.user_id + '" aria-label="' + esc(m.name) + '" style="background:' + colorOf(m.user_id) + '">' + avatarHtml(m) + '</button>').join('');
  }
  $('rail').onclick = (e) => { const b = e.target.closest('[data-id]'); if (b) { focusMember(b.dataset.id); openDetail(b.dataset.id); } };

  function renderMembers() {
    $('list').innerHTML = members.map((m) => {
      const st = statusLine(m);
      const rel = m.relation || (m.role === 'parent' ? 'Szülő' : 'Gyerek');
      return '<div class="member" data-id="' + m.user_id + '">' +
        '<div class="dot" style="background:' + colorOf(m.user_id) + '">' + avatarHtml(m) + '</div>' +
        '<div style="flex:1"><div class="mname">' + esc(m.name) + (m.user_id === me.user_id ? ' (te)' : '') + (rel !== m.name ? ' <span class="muted">· ' + esc(rel) + '</span>' : '') + '</div>' +
        '<div class="mstat">' + esc(st.main) + '</div>' +
        (twinsOf(m).length ? '<div class="twin">' + (isOldCopy(m) ? 'Valószínűleg régi példány' : 'Kétszer szereplő név') + ' · csatlakozott: ' + when(m.created_at) + '</div>' : '') +
        '<div class="muted">' + esc(m.status_text ? '„' + m.status_text + '” · ' + ago(m.status_at) : st.sub) + '</div></div></div>';
    }).join('');
  }
  $('list').onclick = (e) => { const row = e.target.closest('.member'); if (row) { focusMember(row.dataset.id); openDetail(row.dataset.id); } };

  // ---------- member detail ----------
  function openDetail(uid) {
    detailId = uid;
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.remove('on'));
    ['family', 'route', 'places'].forEach((x) => $('tab-' + x).classList.add('hidden'));
    $('tab-detail').classList.remove('hidden');
    clearRoute();
    setExpanded(true);
    renderDetail();
  }
  // whom my status goes to: last choice, otherwise the other parents
  function shareTargets(others) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('shareWith') || 'null'); } catch (e) {}
    const ids = others.map((x) => x.user_id);
    if (Array.isArray(saved)) { const k = saved.filter((id) => ids.includes(id)); if (k.length) return k; }
    const parents = others.filter((x) => x.role === 'parent').map((x) => x.user_id);
    return parents.length ? parents : ids;
  }
  // The parent's own position. iPhone lets a web app read the location only while it is open.
  let geoWatch = null, lastSent = 0, roughTold = false;
  function shareMeOn() { try { return localStorage.getItem('shareMe') !== '0'; } catch (e) { return true; } }
  function geoError(err) {
    if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch);
    geoWatch = null;   // a tap on the locate button tries again
    if (err.code === 1) toast('Nincs engedély a helyzetedhez. Beállítások → Adatvédelem és biztonság → Helymeghatározás → Safari webhelyek → Az app használata közben. Utána nyisd meg újra az appot.', 12000);
    else toast('Nem sikerült meghatározni a helyzeted. Menj ablak közelébe vagy szabad ég alá, és koppints a célkereszt gombra.', 8000);
  }
  const canLocate = () => !!navigator.geolocation && (!window.CSALADI_GPS_DEMO || !!window.CSALADI_GPS_TEST_GEO);
  function startShareMe() {
    if (!canLocate() || geoWatch != null) return;
    geoWatch = navigator.geolocation.watchPosition(async (pos) => {
      const c = pos.coords, nowT = Date.now();
      const prev = locations[me.user_id];
      // iPhone answers with a circle of several kilometres when the exact position is switched off for Safari
      if (c.accuracy >= 1000 && !roughTold) {
        roughTold = true;
        toast('Az iPhone csak körülbelüli helyzetet ad. Beállítások → Adatvédelem és biztonság → Helymeghatározás → Safari webhelyek → Pontos hely: kapcsold be.', 12000);
      }
      const fix = steadyFix(prev && prev.sharing ? { ...prev, timestamp: new Date(prev.updated_at).getTime() } : null,
        { latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy, speed: c.speed, heading: c.heading, timestamp: pos.timestamp });
      if (!fix) return;
      const sharper = prev && prev.accuracy - fix.accuracy > 20; // the first rough answer is replaced at once
      if (nowT - lastSent < 5000 && !sharper) return;
      lastSent = nowT;
      const row = { user_id: me.user_id, latitude: fix.latitude, longitude: fix.longitude, accuracy: fix.accuracy,
        speed: fix.speed != null && fix.speed >= 0 ? fix.speed : null, heading: fix.heading != null && fix.heading >= 0 ? fix.heading : null,
        sharing: true, updated_at: new Date(fix.timestamp).toISOString() };
      locations[me.user_id] = { ...(prev || {}), ...row };
      drawMarkers(); drawAccuracy(); renderRail(); renderMembers();
      await sb.from('locations').upsert(row);
    }, geoError,
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  }
  async function stopShareMe() {
    if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch);
    geoWatch = null;
    if (!window.CSALADI_GPS_DEMO) await sb.from('locations').update({ sharing: false, updated_at: new Date().toISOString() }).eq('user_id', me.user_id);
  }
  // Redrawing would erase what is being typed, so it waits until the field is left.
  function refreshDetail() {
    const a = document.activeElement;
    if (a && $('tab-detail').contains(a) && /^(INPUT|SELECT)$/.test(a.tagName) && a.type !== 'checkbox') return;
    renderDetail();
  }
  function renderDetail() {
    const m = memberById(detailId);
    if (!m) return setTab('family');
    const loc = locations[m.user_id];
    const st = statusLine(m);
    const isMe = m.user_id === me.user_id;
    const online = loc && minsSince(loc.updated_at) < 10 && loc.sharing;
    const parent = me.role === 'parent';
    let h = '<div class="det"><button class="small" id="detBack">‹ Vissza</button>' +
      '<div class="row"><h2>' + esc(m.name) + (online ? ' <span class="online" title="Elérhető"></span>' : '') + '</h2>' +
      (loc && loc.battery != null ? '<span class="bat">🔋 ' + loc.battery + '%</span>' : '') + '</div>' +
      '<div class="muted">' + esc(m.relation || (m.role === 'parent' ? 'Szülő' : 'Gyerek')) + '</div>' +
      '<div class="card"><div class="mstat" style="font-size:20px">' + esc(st.main) + '</div><div class="muted">' + esc(st.sub) + '</div>' +
      (m.status_text ? '<div style="margin-top:8px;font-weight:600">„' + esc(m.status_text) + '” <span class="muted">· ' + ago(m.status_at) + '</span></div>' : '') + '</div>';

    if (!isMe) {
      h += '<div class="chipRow">' + QUICK_TO_CHILD.map((q) => '<button class="chip" data-msg="' + esc(q) + '">' + esc(q) + '</button>').join('') + '</div>';
      h += '<div class="actions">' +
        (m.phone ? '<a href="tel:' + esc(m.phone) + '">Hívás</a><a href="sms:' + esc(m.phone) + '">SMS</a>' : '<span class="muted" style="flex:1;text-align:center">Telefonszámot a saját appjában adhat meg.</span>') +
        '</div>';
      h += '<div class="card"><div class="row"><b>Hely-értesítések</b><button class="switch' + (m.notify_places ? ' on' : '') + '" id="detNotify" aria-label="Hely-értesítések"' + (parent ? '' : ' disabled') + '><span></span></button></div>' +
        '<div class="muted">Érkezéskor és induláskor értesítést kapsz a bekapcsolt helyekről.</div></div>';
      if (parent && places.length) {
        h += '<div class="card"><b>Értesíts, ha nem ér oda időre</b>' +
          '<div class="row" style="margin-top:8px"><select id="nsPlace">' + places.map((p) => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('') + '</select>' +
          '<input id="nsTime" type="time" value="' + defaultTime() + '"></div>' +
          '<button class="btn sec" id="nsSave" style="margin-top:10px;padding:12px">Figyelés indítása</button></div>';
      }
      if (parent) {
        h += '<div class="card"><b>Kapcsolat a családban</b><div class="row" style="margin-top:8px"><select id="relSel">' +
          RELATIONS.map((r) => '<option' + (r === m.relation ? ' selected' : '') + '>' + r + '</option>').join('') + '</select></div></div>';
      }
    } else {
      const others = members.filter((x) => x.user_id !== me.user_id);
      const chosen = shareTargets(others);
      const seenBy = (m.status_to || []).map((id) => (memberById(id) || {}).name).filter(Boolean);
      h += '<div class="card"><b>Állapotom</b>' +
        (m.status_text ? '<div class="muted" style="margin-top:4px">Most: „' + esc(m.status_text) + '” · ' + (seenBy.length ? 'látja: ' + esc(seenBy.join(', ')) : 'senki nem látja') + '</div>' : '') +
        '<div style="margin-top:10px;font-weight:700">Kivel osztod meg?</div>' +
        (others.length ? '<div class="toggles">' + others.map((x) => '<label><input type="checkbox" data-share="' + esc(x.user_id) + '"' + (chosen.includes(x.user_id) ? ' checked' : '') + '> ' + esc(x.name) + ' <span class="muted">(' + esc(x.relation || (x.role === 'parent' ? 'Szülő' : 'Gyerek')) + ')</span></label>').join('') + '</div>'
          : '<div class="muted">Még nincs más a családban.</div>') +
        '<button class="chip" data-invite style="margin-top:8px">+ Új személy</button>' +
        '<div class="chipRow">' + MY_STATUSES.map((q) => '<button class="chip" data-status="' + esc(q) + '">' + esc(q) + '</button>').join('') +
        '<button class="chip" data-status="">Törlés</button></div>' +
        '<div class="row" style="margin-top:8px"><input id="ownStatus" maxlength="60" placeholder="Saját szöveg, pl. 10 perc és otthon"><button class="chip" id="ownStatusSend">Küldés</button></div></div>' +
        '<div class="card"><div class="row"><b>Helyzetem megosztása</b><button class="switch' + (shareMeOn() ? ' on' : '') + '" id="shareMe" aria-label="Helyzetem megosztása"><span></span></button></div>' +
        '<div class="muted">iPhone-on akkor frissül, amikor az app nyitva van.</div>' +
        (others.length ? '<div style="margin-top:10px;font-weight:700">Kik látják?</div><div class="toggles">' +
          '<label><input type="checkbox" id="locAll"' + (m.location_visible_to == null ? ' checked' : '') + '> Mindenki a családban</label>' +
          others.map((x) => '<label><input type="checkbox" data-locshare="' + esc(x.user_id) + '"' +
            (m.location_visible_to == null || m.location_visible_to.includes(x.user_id) ? ' checked' : '') +
            (m.location_visible_to == null ? ' disabled' : '') + '> ' + esc(x.name) + '</label>').join('') + '</div>' : '') +
        '<button class="chip" data-invite style="margin-top:8px">+ Új személy</button>' +
        '</div>' +
        '<div class="card"><b>Profilom</b>' +
          '<div class="row" style="margin-top:8px"><input id="myNameIn" maxlength="40" value="' + esc(m.name) + '" aria-label="Nevem"><button class="chip" id="myNameSave">Mentés</button></div>' +
          '<div style="margin-top:10px;font-weight:700">Telefonszámom</div><div class="row" style="margin-top:6px"><input id="myPhoneIn" type="tel" maxlength="30" placeholder="+36 30 123 4567" value="' + esc(m.phone || '') + '" aria-label="Telefonszámom"><button class="chip" id="phoneSave">Mentés</button></div>' +
          (parent && family ? '<div style="margin-top:10px;font-weight:700">Család neve</div><div class="row" style="margin-top:6px"><input id="famNameIn" maxlength="60" value="' + esc(family.name) + '" aria-label="Család neve"><button class="chip" id="famNameSave">Mentés</button></div>' : '') +
        '</div>' +
        '<div class="actions"><button id="photoBtn">Profilkép</button></div>' +
        '<div class="card"><b>Kapcsolat a családban</b><div class="row" style="margin-top:8px"><select id="relSel">' +
        RELATIONS.map((r) => '<option' + (r === m.relation ? ' selected' : '') + '>' + r + '</option>').join('') + '</select></div></div>';
      if (family) h += '<div class="actions"><button id="detInvite">Új családtag meghívása</button></div>';
    }
    if (!isMe && parent && twinsOf(m).length) {
      h += '<div class="card"><b>' + (isOldCopy(m) ? 'Valószínűleg régi példány' : 'Két ilyen nevű tag van') + '</b><div class="muted">Csatlakozott: ' + when(m.created_at) +
        '<br>Utolsó helyzet: ' + (loc ? when(loc.updated_at) : 'még nem küldött') + '<br>' +
        (isOldCopy(m) ? 'Az újabb példány csatlakozása óta nem jelentkezett. Ezt lehet eltávolítani.' : 'Ez lehet a most használt példány. Előbb nézd meg a másikat is.') + '</div></div>';
    }
    if (!isMe && parent) h += '<button class="btn danger" id="detRemove">Eltávolítás a családból</button>';
    h += '</div>';
    $('tab-detail').innerHTML = h;

    $('detBack').onclick = () => { setTab('family'); setExpanded(false); };
    $('tab-detail').querySelectorAll('[data-msg]').forEach((b) => (b.onclick = async () => {
      const { error } = await sb.rpc('send_message', { to_member: m.user_id, msg: b.dataset.msg });
      toast(error ? 'Nem sikerült elküldeni.' : 'Elküldve: ' + b.dataset.msg);
    }));
    const sendStatus = async (v) => {
      let args = { clear_status: true };
      if (v) {
        const ids = [...$('tab-detail').querySelectorAll('[data-share]')].filter((c) => c.checked).map((c) => c.dataset.share);
        if (!ids.length) return toast('Jelöld be, ki lássa.');
        try { localStorage.setItem('shareWith', JSON.stringify(ids)); } catch (e) {}
        args = { new_status: v, share_with: ids };
      }
      const { error } = await sb.rpc('set_my_profile', args);
      if (error) return toast('Nem sikerült elküldeni.');
      const names = v ? args.share_with.map((id) => (memberById(id) || {}).name).filter(Boolean).join(', ') : '';
      toast(v ? 'Elküldve neki: ' + names : 'Állapot törölve');
      load();
    };
    $('tab-detail').querySelectorAll('[data-status]').forEach((b) => (b.onclick = () => sendStatus(b.dataset.status)));
    if ($('ownStatusSend')) $('ownStatusSend').onclick = () => { const v = $('ownStatus').value.trim(); if (v) sendStatus(v); };
    if ($('shareMe')) $('shareMe').onclick = async () => {
      const on = !shareMeOn();
      try { localStorage.setItem('shareMe', on ? '1' : '0'); } catch (e) {}
      if (on) startShareMe(); else await stopShareMe();
      toast(on ? 'A családod látja, hol vagy.' : 'A helyzeted rejtve.');
      renderDetail();
    };
    const saveLocShare = async () => {
      const all = $('locAll').checked;
      const ids = [...$('tab-detail').querySelectorAll('[data-locshare]')].filter((c) => c.checked).map((c) => c.dataset.locshare);
      const { error } = await sb.rpc('set_location_visibility', { visible_to: all ? null : ids });
      if (error) return toast('Nem sikerült menteni.');
      toast(all ? 'Az egész család látja, hol vagy.' : ids.length ? 'Csak ők látják: ' + ids.map((id) => (memberById(id) || {}).name).join(', ') : 'Most senki nem látja, hol vagy.');
      load();
    };
    if ($('locAll')) $('locAll').onchange = saveLocShare;
    $('tab-detail').querySelectorAll('[data-locshare]').forEach((c) => (c.onchange = saveLocShare));
    if ($('detRemove')) $('detRemove').onclick = async () => {
      const twin = twinsOf(m).length, old = isOldCopy(m);
      const about = twin ? ' (csatlakozott: ' + when(m.created_at) + ')' : '';
      if (twin && !old && !confirm('Figyelem! Ez lehet a most használt példány' + about + ', nem a régi. Biztosan ezt akarod eltávolítani?')) return;
      if (!confirm(old
        ? 'Eltávolítod a régi példányt: ' + m.name + about + '?\n\nA másik ' + m.name + ' megmarad. A régi példány útvonala törlődik. A család új meghívókódot kap.'
        : 'Eltávolítod a családból: ' + m.name + about + '?\n\nTöbbé nem látjátok egymás helyzetét. Az eddigi útvonala törlődik. A család új meghívókódot kap.')) return;
      const { error } = await sb.rpc('remove_member', { target: m.user_id });
      if (error) return toast('Nem sikerült eltávolítani. Próbáld újra.');
      toast(m.name + ' már nem tagja a családnak.');
      setTab('family');
      load();
    };
    if ($('detNotify')) $('detNotify').onclick = async () => {
      await sb.rpc('set_member_notify', { target: m.user_id, enabled: !m.notify_places });
      m.notify_places = !m.notify_places;
      renderDetail();
    };
    if ($('nsSave')) $('nsSave').onclick = async () => {
      const [hh, mm] = $('nsTime').value.split(':').map(Number);
      const due = new Date(); due.setHours(hh, mm, 0, 0);
      if (due < new Date()) due.setDate(due.getDate() + 1);
      const { error } = await sb.from('arrival_watches').insert({ user_id: m.user_id, place_id: $('nsPlace').value, due_at: due.toISOString() });
      toast(error ? 'Nem sikerült menteni.' : 'Rendben, ' + hm(due) + '-kor szólok, ha nem ért oda.');
    };
    if ($('relSel')) $('relSel').onchange = async () => { await sb.rpc('set_relation', { target: m.user_id, rel: $('relSel').value }); load(); };
    if ($('photoBtn')) $('photoBtn').onclick = () => $('photoInput').click();
    if ($('phoneSave')) $('phoneSave').onclick = async () => {
      const v = $('myPhoneIn').value.trim();
      $('myPhoneIn').blur();
      const { error } = await sb.rpc('set_my_phone', { new_phone: v });
      toast(error ? 'Nem sikerült menteni.' : v ? 'Telefonszám elmentve: ' + v : 'Telefonszám törölve');
      load();
    };
    if ($('myNameSave')) $('myNameSave').onclick = async () => {
      const v = $('myNameIn').value.trim();
      $('myNameIn').blur();
      if (!v) return toast('Írd be a neved.');
      const { error } = await sb.rpc('set_my_name', { new_name: v });
      toast(error ? 'Nem sikerült menteni.' : 'Elmentve: ' + v);
      load();
    };
    if ($('famNameSave')) $('famNameSave').onclick = async () => {
      const v = $('famNameIn').value.trim();
      $('famNameIn').blur();
      if (!v) return toast('Írd be a család nevét.');
      const { error } = await sb.rpc('set_family_name', { new_name: v });
      toast(error ? 'Nem sikerült menteni.' : 'A család új neve: ' + v);
      load();
    };
    if ($('detInvite')) $('detInvite').onclick = () => share(family.name, family.code);
    // "+ Új személy": invite someone; once they join they appear in these lists to tick
    $('tab-detail').querySelectorAll('[data-invite]').forEach((b) => (b.onclick = () => family && share(family.name, family.code)));
  }
  function defaultTime() {
    const d = new Date(Date.now() + 60 * 60000);
    return String(d.getHours()).padStart(2, '0') + ':' + String(Math.floor(d.getMinutes() / 5) * 5).padStart(2, '0');
  }

  // The chosen picture opens in a round window; it can be moved and zoomed before it is saved.
  const crop = { x: 0, y: 0, z: 1, fit: 1, box: 1, touches: new Map(), url: null };
  $('photoInput').onchange = () => {
    const file = $('photoInput').files[0];
    $('photoInput').value = '';
    if (!file) return;
    const img = $('cropImg');
    img.onload = () => {
      $('cropper').classList.remove('hidden');
      crop.box = $('cropBox').clientWidth;
      crop.fit = crop.box / Math.min(img.naturalWidth, img.naturalHeight);
      crop.z = 1;
      crop.x = (crop.box - img.naturalWidth * crop.fit) / 2;
      crop.y = (crop.box - img.naturalHeight * crop.fit) / 2;
      crop.touches.clear();
      placeCrop();
    };
    img.onerror = () => { closeCrop(); toast('Ezt a képet nem sikerült megnyitni. Válassz másikat.'); };
    crop.url = URL.createObjectURL(file);
    img.src = crop.url;
  };
  function placeCrop() {
    const img = $('cropImg'), s = crop.fit * crop.z;
    // the picture always fills the window
    crop.x = Math.min(0, Math.max(crop.box - img.naturalWidth * s, crop.x));
    crop.y = Math.min(0, Math.max(crop.box - img.naturalHeight * s, crop.y));
    img.style.transform = 'translate(' + crop.x + 'px,' + crop.y + 'px) scale(' + s + ')';
    $('cropZoom').value = crop.z;
  }
  function zoomCrop(z, cx, cy) {
    z = Math.min(6, Math.max(1, z));
    crop.x = cx - (cx - crop.x) * z / crop.z;
    crop.y = cy - (cy - crop.y) * z / crop.z;
    crop.z = z;
    placeCrop();
  }
  function closeCrop() {
    $('cropper').classList.add('hidden');
    if (crop.url) URL.revokeObjectURL(crop.url);
    crop.url = null;
  }
  const cropMid = () => {
    const p = [...crop.touches.values()], r = $('cropBox').getBoundingClientRect();
    const a = p[0], b = p[1] || p[0];
    return { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top, d: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  $('cropBox').onpointerdown = (e) => { $('cropBox').setPointerCapture(e.pointerId); crop.touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); };
  $('cropBox').onpointermove = (e) => {
    if (!crop.touches.has(e.pointerId)) return;
    const was = cropMid();
    crop.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = cropMid();
    crop.x += now.x - was.x; crop.y += now.y - was.y;
    zoomCrop(was.d && now.d ? crop.z * now.d / was.d : crop.z, now.x, now.y);
  };
  $('cropBox').onpointerup = $('cropBox').onpointercancel = (e) => crop.touches.delete(e.pointerId);
  $('cropZoom').oninput = () => zoomCrop(+$('cropZoom').value, crop.box / 2, crop.box / 2);
  $('cropCancel').onclick = closeCrop;
  $('cropSave').onclick = async () => {
    const btn = $('cropSave');
    if (btn.disabled) return;
    btn.disabled = true; btn.textContent = 'Mentés…';
    try {
      const size = 480, s = crop.fit * crop.z, c = document.createElement('canvas');
      c.width = c.height = size;
      c.getContext('2d').drawImage($('cropImg'), -crop.x / s, -crop.y / s, crop.box / s, crop.box / s, 0, 0, size, size);
      const blob = await new Promise((yes, no) => c.toBlob((b) => (b ? yes(b) : no(new Error('kép'))), 'image/jpeg', 0.85));
      let url;
      if (DEMO) url = URL.createObjectURL(blob);
      else {
        const path = me.user_id + '.jpg';
        const { error } = await sb.storage.from('avatars').upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
        if (error) throw error;
        url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl + '?v=' + Date.now();
      }
      const { error } = await sb.rpc('set_my_profile', { new_avatar_url: url });
      if (error) throw error;
      closeCrop();
      toast('Profilkép elmentve');
      load();
    } catch (e) {
      toast('Nem sikerült feltölteni a képet. Hiba: ' + ((e && e.message) || 'ismeretlen'), 10000);
    }
    btn.disabled = false; btn.textContent = 'Mentés';
  };

  // ---------- route / timeline ----------
  let routeGeo = null;
  function renderRouteWho() {
    const sel = $('routeWho'), cur = sel.value;
    sel.innerHTML = members.map((m) => '<option value="' + m.user_id + '">' + esc(m.name) + '</option>').join('');
    const child = members.find((m) => m.role === 'child');
    sel.value = cur && memberById(cur) ? cur : child ? child.user_id : members[0] ? members[0].user_id : '';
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
    const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - Number($('routeDay').value));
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
    if (DEMO && uid !== 'kid') rows = [];
    const segs = analyse(rows);
    renderTimeline(segs);
    drawRoute(segs);
  }
  function analyse(rows) {
    const pts = rows.filter((r) => !r.accuracy || r.accuracy <= 80)
      .map((r) => ({ lat: r.latitude, lng: r.longitude, t: new Date(r.recorded_at).getTime(), s: r.speed }));
    if (!pts.length) return [];
    pts.forEach((p, i) => {
      if (p.s == null && i > 0) { const dt = (p.t - pts[i - 1].t) / 1000; p.s = dt > 0 ? dist([pts[i - 1].lat, pts[i - 1].lng], [p.lat, p.lng]) / dt : 0; }
      if (p.s == null) p.s = 0;
    });
    const sm = pts.map((p, i) => { const w = pts.slice(Math.max(0, i - 2), i + 3).map((x) => x.s).sort((a, b) => a - b); return w[Math.floor(w.length / 2)]; });
    const segs = [];
    pts.forEach((p, i) => {
      let k = classify(sm[i]);
      if (i > 0 && p.t - pts[i - 1].t > 10 * 60000 && dist([p.lat, p.lng], [pts[i - 1].lat, pts[i - 1].lng]) < 150) k = 'stop';
      const last = segs[segs.length - 1];
      if (last && last.kind === k) last.pts.push(p);
      else segs.push({ kind: k, pts: last ? [last.pts[last.pts.length - 1], p] : [p] });
    });
    const merged = [];
    segs.forEach((s) => {
      const dur = s.pts[s.pts.length - 1].t - s.pts[0].t, prev = merged[merged.length - 1];
      if (prev && (dur < 2 * 60000 || prev.kind === s.kind)) prev.pts = prev.pts.concat(s.pts.slice(1)); else merged.push(s);
    });
    const out = [];
    merged.forEach((s) => {
      const dur = s.pts[s.pts.length - 1].t - s.pts[0].t, prev = out[out.length - 1];
      if (s.kind === 'stop' && dur < 4 * 60000 && prev && prev.kind !== 'stop') { prev.pts = prev.pts.concat(s.pts.slice(1)); return; }
      if (prev && prev.kind === s.kind) { prev.pts = prev.pts.concat(s.pts.slice(1)); return; }
      out.push(s);
    });
    out.forEach((s) => {
      s.from = s.pts[0].t; s.to = s.pts[s.pts.length - 1].t; s.km = 0;
      for (let i = 1; i < s.pts.length; i++) s.km += dist([s.pts[i - 1].lat, s.pts[i - 1].lng], [s.pts[i].lat, s.pts[i].lng]) / 1000;
      const c = s.pts[Math.floor(s.pts.length / 2)];
      s.place = places.find((p) => dist([p.latitude, p.longitude], [c.lat, c.lng]) <= p.radius);
    });
    return out;
  }
  function renderTimeline(segs) {
    if (!segs.length) { $('timeline').innerHTML = '<p class="muted" style="text-align:center;padding:16px">Erre a napra nincs útvonal.</p>'; return; }
    $('timeline').innerHTML = segs.slice().reverse().map((s) => {
      const md = MODES[s.kind];
      const title = s.kind === 'stop' ? (s.place ? 'Itt volt: ' + esc(s.place.name) : 'Egy helyen tartózkodott') : md.label;
      const mins = Math.max(1, Math.round((s.to - s.from) / 60000));
      const extra = s.kind === 'stop' ? mins + ' perc' : s.km.toFixed(1).replace('.', ',') + ' km · ' + mins + ' perc';
      return '<div class="seg"><div class="ico" style="background:' + md.color + '22">' + (s.kind === 'stop' ? '' : badgeSvg(s.kind === 'walk' ? 'walk' : s.kind)) +
        (s.kind === 'stop' ? '<span style="width:10px;height:10px;border-radius:5px;background:' + md.color + '"></span>' : '') + '</div>' +
        '<div><div class="t">' + title + '</div><div class="muted">' + hm(s.from) + ' – ' + hm(s.to) + ' · ' + extra + '</div></div></div>';
    }).join('');
  }
  function drawRoute(segs) {
    const features = segs.map((s) => {
      const color = MODES[s.kind].color;
      if (s.kind === 'stop') { const c = s.pts[Math.floor(s.pts.length / 2)]; return { type: 'Feature', properties: { color, kind: 'stop' }, geometry: { type: 'Point', coordinates: [c.lng, c.lat] } }; }
      return { type: 'Feature', properties: { color, kind: 'move' }, geometry: { type: 'LineString', coordinates: s.pts.map((p) => [p.lng, p.lat]) } };
    });
    routeGeo = { type: 'FeatureCollection', features };
    if (map.getSource('route')) map.getSource('route').setData(routeGeo);
    const all = segs.flatMap((s) => s.pts);
    if (all.length) {
      const b = new maplibregl.LngLatBounds([all[0].lng, all[0].lat], [all[0].lng, all[0].lat]);
      all.forEach((p) => b.extend([p.lng, p.lat]));
      map.fitBounds(b, { padding: { top: 120, bottom: sheetHeight() + 30, left: 50, right: 80 }, maxZoom: 16 });
    }
  }

  // ---------- places ----------
  function renderPlaces() {
    const parent = me.role === 'parent';
    $('placeAdd').classList.toggle('hidden', !parent);
    if (!places.length) { $('placeList').innerHTML = '<p class="muted" style="text-align:center;padding:12px">Még nincs hely. Adj hozzá pl. Otthon, Iskola, Mama.</p>'; return; }
    $('placeList').innerHTML = places.map((p) =>
      '<div class="place" data-id="' + p.id + '"><div class="row"><div class="pn">' + esc(p.name) + '</div>' +
      (parent ? '<span><button class="small" data-ren="' + p.id + '">Átnevezés</button><button class="small" data-del="' + p.id + '">Törlés</button></span>' : '') + '</div>' +
      '<div class="toggles">' +
      '<label><input type="checkbox" data-f="notify_arrive"' + (p.notify_arrive ? ' checked' : '') + (parent ? '' : ' disabled') + '> Érkezéskor</label>' +
      '<label><input type="checkbox" data-f="notify_leave"' + (p.notify_leave ? ' checked' : '') + (parent ? '' : ' disabled') + '> Induláskor</label>' +
      '<select data-f="radius"' + (parent ? '' : ' disabled') + '>' + [75, 100, 150, 250, 500].map((r) => '<option value="' + r + '"' + (p.radius === r ? ' selected' : '') + '>' + r + ' m</option>').join('') + '</select>' +
      '</div></div>').join('');
  }
  $('placeList').onchange = async (e) => {
    const row = e.target.closest('.place'), f = e.target.dataset.f;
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
    const ren = e.target.closest('[data-ren]');
    if (ren) {
      const p = places.find((x) => x.id === ren.dataset.ren);
      const name = ((p && prompt('Mi legyen a hely új neve?', p.name)) || '').trim().slice(0, 40);
      if (!name || name === p.name) return;
      const { error } = await sb.from('places').update({ name }).eq('id', p.id);
      if (error) alert('Nem sikerült menteni.');
      load();
      return;
    }
    const row = e.target.closest('.place');
    if (row && e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT') {
      const p = places.find((x) => x.id === row.dataset.id);
      if (p) goTo(p, 16);
    }
  };
  // address search: OpenStreetMap's free geocoder (Nominatim), Photon as a fallback
  // was a house number typed? (postcodes and "11. kerület" are not house numbers)
  const wantsHouse = (q) => /(^|[^\d])\d{1,3}([^\d]|$)/.test(q.replace(/\d+\.?\s*ker/gi, ''));
  async function geocode(q) {
    const house = wantsHouse(q);
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&accept-language=hu&countrycodes=hu&q=' + encodeURIComponent(q));
      if (r.ok) { const j = await r.json(); if (j.length) return j.map((x) => ({ label: x.display_name, lat: +x.lat, lng: +x.lon, name: x.category === 'highway' ? '' : x.name || '', street: house && x.category === 'highway' })); }
    } catch (e) {}
    try {
      const r = await fetch('https://photon.komoot.io/api/?limit=5&lang=de&q=' + encodeURIComponent(q));
      const j = await r.json();
      return (j.features || []).map((f) => {
        const p = f.properties;
        return { label: [p.name, p.street && (p.street + (p.housenumber ? ' ' + p.housenumber : '')), p.city].filter(Boolean).join(', '), lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], name: p.osm_key === 'highway' ? '' : p.name || '', street: house && p.osm_key === 'highway' };
      });
    } catch (e) { return null; }
  }
  let placeHits = [];
  async function searchPlaces() {
    const q = $('placeQuery').value.trim();
    if (q.length < 3) return toast('Írj be egy címet vagy helynevet.');
    closeNewPlace(); $('placeQuery').blur(); setExpanded(true);
    $('placeResults').innerHTML = '<p class="muted">Keresés…</p>';
    placeHits = (DEMO ? [{ label: q + ' (minta találat), Budapest', lat: 47.505, lng: 19.06, name: '', street: wantsHouse(q) && /nincs/.test(q) }] : await geocode(q)) || [];
    $('placeResults').innerHTML = placeHits.length
      ? placeHits.map((h, i) => '<button class="result" data-hit="' + i + '">' + esc(h.label) + (h.street ? '<div class="muted">A házszámot nem találom, ez csak az utca.</div>' : '') + '</button>').join('')
      : '<p class="muted">Nincs találat. Próbáld pontosabban, településsel együtt.</p>';
  }
  $('placeSearch').onclick = searchPlaces;
  $('placeQuery').onkeydown = (e) => { if (e.key === 'Enter') searchPlaces(); };
  $('placeResults').onclick = (e) => {
    const b = e.target.closest('[data-hit]');
    if (!b) return;
    const h = placeHits[+b.dataset.hit];
    $('placeResults').innerHTML = ''; $('placeQuery').value = '';
    createPlace(h.lat, h.lng, h.label, h.name);
  };
  $('placeHere').onclick = () => {
    const mine = me && locations[me.user_id];
    if (mine && mine.sharing && minsSince(mine.updated_at) < 10) return createPlace(mine.latitude, mine.longitude, 'Ahol most vagyok');
    if (!navigator.geolocation) return toast('Nem érem el a helyzeted.');
    toast('Helyzeted keresése…', 3000);
    navigator.geolocation.getCurrentPosition((pos) => createPlace(pos.coords.latitude, pos.coords.longitude, 'Ahol most vagyok'),
      () => toast('Nem sikerült meghatározni a helyzeted.'), { enableHighAccuracy: true, timeout: 20000 });
  };
  function startPicking() { closeNewPlace(); picking = true; $('pickHint').classList.remove('hidden'); }
  $('addPlace').onclick = () => { setExpanded(false); startPicking(); };
  // the chosen spot waits here until it gets a name
  let newPlace = null;
  function createPlace(lat, lng, label, suggested) {
    newPlace = { lat, lng };
    if (tab !== 'places') setTab('places');
    setExpanded(true);
    $('placeAddr').textContent = label;
    $('placeName').value = (suggested || '').slice(0, 40);
    $('placeNew').classList.remove('hidden');
    $('tab-places').scrollTop = 0;
    $('placeName').focus();
  }
  function closeNewPlace() { newPlace = null; $('placeNew').classList.add('hidden'); $('placeName').blur(); }
  async function savePlace() {
    const at = newPlace, name = $('placeName').value.trim();
    if (!at) return;
    if (!name) return toast('Írd be a hely nevét, pl. Mama.');
    newPlace = null;   // a second tap must not save it twice
    const { error } = await sb.from('places').insert({ name, latitude: at.lat, longitude: at.lng, radius: 150, notify_arrive: true, notify_leave: true });
    if (error) { newPlace = at; return toast('Nem sikerült menteni. Próbáld újra.'); }
    closeNewPlace();
    setExpanded(false);
    goTo({ longitude: at.lng, latitude: at.lat }, 16);
    toast(name + ' elmentve. Lent külön kapcsolhatod az érkezés és az indulás értesítőt.', 6000);
    load();
  }
  $('placeSave').onclick = savePlace;
  $('placeCancel').onclick = closeNewPlace;
  $('placeName').onkeydown = (e) => { if (e.key === 'Enter') savePlace(); };

  // ---------- push notifications ----------
  function b64ToBytes(b64) {
    const raw = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  async function updatePushUi() {
    const btn = $('pushBtn'), info = $('pushInfo');
    const ok = !DEMO && 'PushManager' in window && 'Notification' in window && cfg.vapidPublicKey && !cfg.vapidPublicKey.startsWith('IDE_');
    if (!ok) {
      btn.classList.add('hidden');
      info.textContent = DEMO ? '' : 'Értesítésekhez előbb tedd a főképernyőre (Safari → Megosztás → Főképernyőhöz adás), és onnan nyisd meg.';
      return;
    }
    const reg = swReg || (await navigator.serviceWorker.ready);
    const sub = await reg.pushManager.getSubscription();
    btn.classList.remove('hidden');
    btn.textContent = sub ? 'Értesítések kikapcsolása ezen a telefonon' : 'Értesítések bekapcsolása ezen a telefonon';
    info.textContent = sub ? 'Ez a telefon értesítést kap: érkezés, indulás, SOS, üzenetek.' : '';
    btn.onclick = async () => {
      if (sub) { await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); return updatePushUi(); }
      if ((await Notification.requestPermission()) !== 'granted') return alert('Az értesítések engedélyezése szükséges.');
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
  $('invite').onclick = () => family && share(family.name, family.code);
  $('leave').onclick = async () => {
    if (!confirm('Kilépsz a családból?')) return;
    await sb.from('members').delete().eq('user_id', me.user_id);
    leftFamily();
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && me) load(); });
  setInterval(() => { if (me && !document.hidden) { renderMembers(); drawMarkers(); if (detailId) refreshDetail(); } }, 30000);

  start();
})();
