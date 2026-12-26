// Demo mode: open the page with #demo to try it with sample data, without an account.
(function () {
  const cfg = window.CSALADI_GPS_CONFIG || {};
  const unconfigured = !cfg.supabaseUrl || cfg.supabaseUrl.includes('xxxx');
  if (location.hash !== '#demo' && !unconfigured) return;
  window.CSALADI_GPS_DEMO = true;

  const H = { lat: 47.5113, lng: 19.0475 };   // Otthon
  const S = { lat: 47.5186, lng: 19.0644 };   // Iskola
  const M = { lat: 47.5005, lng: 19.0703 };   // Mama
  const now = Date.now();
  const iso = (t) => new Date(t).toISOString();
  const members = [
    { user_id: 'me', family_id: 'f', name: 'Anya', role: 'parent', relation: 'Anya', avatar_url: null, status_text: null, status_at: null, phone: '+36 30 000 0000', notify_places: true, created_at: iso(now - 9e6) },
    { user_id: 'kid', family_id: 'f', name: 'Gyerek', role: 'child', relation: 'Gyerek', avatar_url: null, status_text: 'Úton vagyok haza', status_at: iso(now - 4 * 60000), phone: '+36 30 000 0001', notify_places: true, created_at: iso(now - 8e6) },
    { user_id: 'dad', family_id: 'f', name: 'Apa', role: 'parent', relation: 'Apa', avatar_url: null, status_text: null, status_at: null, phone: null, notify_places: true, created_at: iso(now - 7e6) },
  ];
  const places = [
    { id: 'p1', family_id: 'f', name: 'Otthon', latitude: H.lat, longitude: H.lng, radius: 120, notify_arrive: true, notify_leave: true },
    { id: 'p2', family_id: 'f', name: 'Iskola', latitude: S.lat, longitude: S.lng, radius: 150, notify_arrive: true, notify_leave: false },
    { id: 'p3', family_id: 'f', name: 'Mama', latitude: M.lat, longitude: M.lng, radius: 100, notify_arrive: true, notify_leave: true },
  ];
  // the child's way home from school: walk, tram, walk
  const path = [];
  const seg = (a, b, n, speed) => { for (let i = 0; i < n; i++) path.push({ lat: a.lat + (b.lat - a.lat) * i / n, lng: a.lng + (b.lng - a.lng) * i / n, speed }); };
  const stop1 = { lat: 47.5168, lng: 19.0608 }, stop2 = { lat: 47.5122, lng: 19.0512 };
  seg(S, stop1, 8, 1.4); seg(stop1, stop2, 12, 8.5); seg(stop2, H, 8, 1.3);
  let step = 0;
  const locs = {
    me: { user_id: 'me', latitude: H.lat - 0.0002, longitude: H.lng + 0.0003, accuracy: 12, speed: 0, battery: 64, sharing: true, updated_at: iso(now) },
    kid: { user_id: 'kid', latitude: path[0].lat, longitude: path[0].lng, accuracy: 6, speed: 1.4, battery: 88, sharing: true, updated_at: iso(now) },
    dad: { user_id: 'dad', latitude: M.lat + 0.0002, longitude: M.lng, accuracy: 9, speed: 0, battery: 41, sharing: true, updated_at: iso(now - 16 * 60000) },
  };
  const presence = [
    { user_id: 'me', place_id: 'p1', inside: true, since: iso(now - 75 * 60000) },
    { user_id: 'dad', place_id: 'p3', inside: true, since: iso(now - 16 * 60000) },
  ];
  const history = [];
  let t = new Date(); t.setHours(7, 35, 0, 0); t = t.getTime();
  const pushH = (p, dt) => { t += dt; history.push({ latitude: p.lat, longitude: p.lng, accuracy: 8, speed: p.speed, recorded_at: iso(t) }); };
  for (let i = 0; i < 6; i++) pushH({ ...H, speed: 0 }, 60000);
  const back = path.slice().reverse();
  back.forEach((p) => pushH(p, 40000));
  for (let i = 0; i < 20; i++) pushH({ ...S, speed: 0 }, 5 * 60000);

  const member_status = [
    { user_id: 'kid', family_id: 'f', text: 'Úton vagyok haza', visible_to: ['me', 'dad'], updated_at: iso(now - 4 * 60000) },
    { user_id: 'dad', family_id: 'f', text: 'Indulok haza 10 perc múlva', visible_to: ['me'], updated_at: iso(now - 2 * 60000) },
  ];
  let famName = 'Kovács család';
  const data = { member_status, members, places, place_presence: presence, location_history: history, arrival_watches: [], family_messages: [], push_subscriptions: [] };
  const handlers = [];
  function emit(table, row) { handlers.filter((h) => h.table === table).forEach((h) => h.cb({ new: row })); }

  setInterval(() => {
    step = (step + 1) % path.length;
    const p = path[step];
    Object.assign(locs.kid, { latitude: p.lat, longitude: p.lng, speed: p.speed, updated_at: iso(Date.now()) });
    emit('locations', { ...locs.kid });
  }, 2500);

  function q(table) {
    let rows = () => table === 'locations' ? Object.values(locs) : table === 'families' ? [{ name: famName, code: 'DEMO42' }] : (data[table] || []);
    const filters = [];
    const o = {
      select: () => o, order: () => o, range: () => o, gte: () => o, lt: () => o, neq: () => o, in: () => o,
      eq: (k, v) => { filters.push([k, v]); return o; },
      update: (vals) => { o._upd = vals; return o; },
      insert: (row) => { (data[table] = data[table] || []).push({ id: 'x' + Math.random(), ...row }); return o; },
      upsert: () => o, delete: () => { o._del = true; return o; },
      maybeSingle: () => Promise.resolve({ data: members[0] }),
      single: () => Promise.resolve({ data: rows()[0] }),
      then: (res, rej) => {
        let r = rows().filter((x) => filters.every(([k, v]) => x[k] === v || k === 'inside'));
        if (o._upd) r.forEach((x) => Object.assign(x, o._upd));
        return Promise.resolve({ data: r, error: null }).then(res, rej);
      },
    };
    return o;
  }
  window.CSALADI_GPS_DEMO_CLIENT = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }), signInAnonymously: async () => ({ data: { user: { id: 'me' } } }) },
    from: q,
    rpc: async (fn, args) => {
      if (fn === 'set_my_profile' && args.new_status) {
        const i = member_status.findIndex((x) => x.user_id === 'me'); if (i >= 0) member_status.splice(i, 1);
        member_status.push({ user_id: 'me', family_id: 'f', text: args.new_status, visible_to: args.share_with || ['dad'], updated_at: iso(Date.now()) });
      }
      if (fn === 'set_my_profile' && args.clear_status) { const i = member_status.findIndex((x) => x.user_id === 'me'); if (i >= 0) member_status.splice(i, 1); }
      if (fn === 'set_my_profile' && args.new_avatar_url) members[0].avatar_url = args.new_avatar_url;
      if (fn === 'set_member_notify') members.find((m) => m.user_id === args.target).notify_places = args.enabled;
      if (fn === 'set_location_visibility') members[0].location_visible_to = args.visible_to;
      if (fn === 'set_my_phone') members[0].phone = args.new_phone || null;
      if (fn === 'set_my_name') members[0].name = args.new_name;
      if (fn === 'set_family_name') famName = args.new_name;
      if (fn === 'remove_member') { members.splice(members.findIndex((m) => m.user_id === args.target), 1); delete locs[args.target]; }
      if (fn === 'set_relation') members.find((m) => m.user_id === args.target).relation = args.rel;
      if (fn === 'same_name_members') return { data: members.filter((m) => m.user_id !== 'me' && m.name.toLowerCase() === args.my_name.trim().toLowerCase()).map((m) => ({ ...m, joined_at: m.created_at })), error: null };
      if (fn === 'rejoin_family' || fn === 'join_family') window.__joined = [fn, args];   // for the automated UI test
      if (fn === 'still_member') return { data: members.some((m) => m.user_id === 'me'), error: null };
      return { data: null, error: null };
    },
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: '' } }) }) },
    channel() { const c = { on(_e, f, cb) { handlers.push({ table: f.table, cb }); return c; }, subscribe() { return c; } }; return c; },
    removeChannel() {},
  };
})();
