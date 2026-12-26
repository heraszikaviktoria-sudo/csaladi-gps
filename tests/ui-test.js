// Clicks through every button and map view of the parent app in demo mode.
// Map tiles are replaced with small fake styles, so it runs without internet.
// Usage: node tests/ui-test.js   (serves web/ itself on a free port)
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'web');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(req.url.split('?')[0].split('#')[0]).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
const fakeStyle = (name, color) => JSON.stringify({
  version: 8, name,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sprite: 'https://tiles.openfreemap.org/sprites/' + name,
  sources: { openmaptiles: { type: 'vector', tiles: ['https://tiles.openfreemap.org/t/{z}/{x}/{y}.pbf'], maxzoom: 14 } },
  layers: [{ id: 'bg-' + name, type: 'background', paint: { 'background-color': color } }],
});

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failures++; };

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = 'http://localhost:' + server.address().port + '/';
  // BROWSER=webkit + REAL_MAP=1 runs it like an iPhone with the real map tiles (in CI, where the internet is open)
  const pw = require('playwright');
  const browser = await pw[process.env.BROWSER || 'chromium'].launch();
  const page = process.env.BROWSER === 'webkit'
    ? await (await browser.newContext({ ...pw.devices['iPhone 13'] })).newPage()
    : await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|AJAXError|404/.test(m.text())) errors.push(m.text()); });
  if (!process.env.REAL_MAP) await page.route(/^https?:\/\/(?!localhost)/, (route) => {
    const u = route.request().url();
    // the real OpenFreeMap styles (copied into tests/fixtures), tagged with a name so the test can tell them apart
    for (const n of ['dark', 'liberty']) if (u.endsWith('/styles/' + n)) {
      const st = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n + '.json'), 'utf8'));
      st.name = n;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(st) });
    }
    return route.fulfill({ status: 404, body: '' });
  });

  await page.goto(base + '#demo');
  await page.waitForFunction(() => window.__map && window.__map.isStyleLoaded());
  const hasOverlays = () => page.evaluate(() => ['places-fill', 'acc-fill', 'route-line'].every((id) => !!window.__map.getLayer(id)));
  // real styles carry no name: tell them apart by a layer only that style has
  const styleName = () => page.evaluate(() => {
    const st = window.__map.getStyle();
    if (st.name) return st.name;
    const ids = st.layers.map((l) => l.id);
    return ids.includes('sat') ? 'sat' : ids.length > 80 ? 'liberty' : 'dark';
  });
  const waitStyle = async (n) => { for (let i = 0; i < 60; i++) { if (await page.evaluate(() => window.__map.isStyleLoaded()) && (await styleName()) === n) return; await page.waitForTimeout(250); } };

  console.log('Map views');
  ok((await styleName()) === 'dark', 'starts with the dark street map');
  for (const v of ['light', 'dark', 'sat', 'dark', 'light', 'sat', 'light', 'light', 'dark']) {
    await page.click('#layersBtn');
    await page.click('#layers button[data-view="' + v + '"]');
    const want = v === 'light' ? 'liberty' : v;
    await waitStyle(want);
    ok((await styleName()) === want, 'switch to ' + v + ' → shows ' + want);
    ok(await hasOverlays(), '  places, accuracy and route layers present');
    if (await page.isVisible('#layers')) await page.click('#layersBtn');   // tapping the active view keeps the menu open
    const active = await page.$eval('#layers button.on[data-view]:not([data-view="3d"])', (b) => b.dataset.view).catch(() => null);
    ok(active === v, '  menu highlights ' + v);
  }

  console.log('Readability over the light map');
  await page.click('#layersBtn');
  const bg = await page.$eval('#layers', (e) => getComputedStyle(e).backgroundColor);
  const alpha = (bg.match(/rgba?\(([^)]+)\)/) || [, '0,0,0,0'])[1].split(',').map(Number)[3] ?? 1;
  ok(alpha >= 0.8, 'map-view menu has a solid dark background (' + bg + ')');
  await page.click('#layersBtn');

  console.log('3D buildings');
  for (const v of ['dark', 'light']) {
    await page.click('#layersBtn');
    await page.click('#layers button[data-view="' + v + '"]').catch(() => {});
    await waitStyle(v === 'light' ? 'liberty' : 'dark');
    if (!(await page.isVisible('#layers'))) await page.click('#layersBtn');
    await page.click('#btn3d');
    ok(await page.evaluate(() => !!window.__map.getLayer('bld3d')), v + ': 3D on adds buildings');
    await page.click('#btn3d');
    ok(await page.evaluate(() => !window.__map.getLayer('bld3d')), v + ': 3D off removes buildings');
    await page.click('#layersBtn');
  }
  await page.click('#layersBtn'); await page.click('#btn3d');
  await page.click('#layers button[data-view="dark"]').catch(() => {});
  await page.click('#layers button[data-view="light"]').catch(async () => { await page.click('#layersBtn'); await page.click('#layers button[data-view="light"]'); });
  await waitStyle('liberty');
  ok(await page.evaluate(() => !!window.__map.getLayer('bld3d')), '3D stays on after changing map view');
  if (!(await page.isVisible('#layers'))) await page.click('#layersBtn');
  await page.click('#btn3d');
  if (await page.isVisible('#layers')) await page.click('#layersBtn');

  console.log('Tabs and buttons');
  for (const t of ['route', 'places', 'family']) {
    await page.click('#tabs button[data-tab="' + t + '"]');
    ok(await page.isVisible('#tab-' + t), 'tab ' + t + ' opens');
  }
  // the place in the middle of the map's visible part, above the panel
  const mid = () => page.evaluate(() => {
    const m = document.getElementById('map'), h = parseFloat(document.getElementById('sheet').style.getPropertyValue('--sh'));
    const c = window.__map.unproject([m.clientWidth / 2, m.clientHeight / 2 + (100 - h) / 2]);
    return [c.lat, c.lng, window.__map.getZoom()];
  });
  const meAt = await page.evaluate(async () => { const l = (await window.CSALADI_GPS_DEMO_CLIENT.from('locations').select('*')).data.find((x) => x.user_id === 'me'); return [l.latitude, l.longitude]; });
  await page.click('#locate'); await page.waitForTimeout(1200);
  let c1 = await mid();
  ok(Math.abs(c1[0] - meAt[0]) < 1e-4 && Math.abs(c1[1] - meAt[1]) < 1e-4 && c1[2] >= 16, 'locate button: goes to my own place');
  await page.click('#locate'); await page.waitForTimeout(1500);
  ok((await mid())[2] < c1[2], 'a second tap shows everybody');
  await page.click('#rail button[data-id="kid"]'); await page.waitForTimeout(1200);
  c1 = await mid();
  await page.click('#locate'); await page.waitForTimeout(1200); await page.click('#locate'); await page.waitForTimeout(1500);
  ok((await mid())[2] < c1[2], 'also after opening a family member');
  await page.click('#addPlaceFab'); await page.waitForTimeout(400);
  ok(await page.evaluate(() => document.activeElement.id === 'placeQuery'), '+ button opens the address box, ready to type');
  await page.click('#addPlace');
  ok(await page.isVisible('#pickHint'), 'picking on the map shows the hint');
  await page.waitForTimeout(400);
  await page.mouse.click(200, 300);
  await page.waitForTimeout(400);
  ok(await page.isVisible('#placeName'), 'a tap on the map asks for the name');
  await page.click('#placeCancel');
  ok(!(await page.isVisible('#placeNew')), 'and it can be cancelled');
  await page.click('#settingsBtn');
  ok(await page.isVisible('#tab-family'), 'settings opens the family tab');

  console.log('Places by address');
  const asked = [];
  let answer = () => true;
  page.on('dialog', (d) => {
    asked.push(d.message());
    if (!answer(d.message())) return d.dismiss();
    if (d.message().includes('új neve')) return d.accept('Mama háza');
    return d.accept();
  });
  await page.click('#tabs button[data-tab="places"]');
  await page.fill('#placeQuery', 'Bartók Béla út 10');
  await page.click('#placeSearch');
  await page.waitForSelector('[data-hit]');
  ok(true, 'address search lists results');
  const before = await page.$$eval('#placeList .place', (x) => x.length);
  await page.click('[data-hit]'); await page.waitForTimeout(400);
  ok(/Bartók/.test(await page.textContent('#placeAddr')) && (await page.inputValue('#placeName')) === '', 'shows the chosen address with an empty name box');
  await page.click('#placeSave'); await page.waitForTimeout(200);
  ok((await page.$$eval('#placeList .place', (x) => x.length)) === before, 'nothing is saved without a name');
  await page.fill('#placeName', 'Edzés'); await page.click('#placeSave'); await page.waitForTimeout(400);
  ok((await page.$$eval('#placeList .place', (x) => x.length)) === before + 1, 'place added from the address');
  const placeNames = () => page.$$eval('.placelbl', (x) => x.map((e) => e.textContent));
  ok((await placeNames()).includes('Edzés'), 'the name is on the map');
  await page.click('#placeList .place:last-child [data-ren]'); await page.waitForTimeout(400);
  ok((await page.textContent('#placeList .place:last-child .pn')) === 'Mama háza' && (await placeNames()).includes('Mama háza') && !(await placeNames()).includes('Edzés'), 'place renamed in the list and on the map');
  await page.fill('#placeQuery', 'Bartók Béla út 10, nincs'); await page.click('#placeSearch'); await page.waitForSelector('[data-hit]');
  ok(/házszámot nem találom/.test(await page.textContent('[data-hit]')), 'tells when only the street was found');
  await page.fill('#placeQuery', '');
  const off = await page.evaluate(() => [...document.querySelectorAll('.pinwrap')].map((e) => [getComputedStyle(e).position, e.offsetLeft, e.offsetTop].join()));
  ok(off.length === 3 && off.every((x) => x === 'absolute,0,0'), 'family pins stand exactly where the people are');
  const last = '#placeList .place:last-child';
  ok(await page.$eval(last + ' [data-f="notify_arrive"]', (e) => e.checked) && await page.$eval(last + ' [data-f="notify_leave"]', (e) => e.checked), 'arrive and leave alerts start switched on');
  await page.click(last + ' [data-f="notify_leave"]'); await page.waitForTimeout(300);
  ok(!(await page.$eval(last + ' [data-f="notify_leave"]', (e) => e.checked)), 'leave alert can be switched off on its own');
  await page.click('#placeHere'); await page.waitForTimeout(400);
  await page.fill('#placeName', 'Itt'); await page.press('#placeName', 'Enter'); await page.waitForTimeout(400);
  ok((await page.$$eval('#placeList .place', (x) => x.length)) === before + 2, 'place added where I am now');
  await page.click('#tabs button[data-tab="family"]');

  console.log('Themes');
  const look = () => page.evaluate(() => ({
    fab: getComputedStyle(document.getElementById('locate')).borderTopColor,
    tab: getComputedStyle(document.querySelector('#tabs button.on')).backgroundImage,
    rail: getComputedStyle(document.querySelector('#rail button')).backgroundColor,
  }));
  const seen = {};
  for (const t of ['bordo', 'lila', 'zold', 'narancs']) {
    await page.click('#themes button[data-theme="' + t + '"]');
    const cur = await page.evaluate(() => document.documentElement.dataset.theme || 'narancs');
    ok(cur === t, 'theme ' + t);
    const l = await look();
    for (const k of Object.keys(l)) {
      ok(!Object.values(seen).some((p) => p[k] === l[k]), '  ' + t + ': ' + k + ' colour follows the theme');
    }
    seen[t] = l;
  }

  console.log('Member detail');
  await page.click('#list .member >> nth=1');
  ok(await page.isVisible('#tab-detail'), 'tapping a member opens the detail');
  await page.click('#tab-detail [data-msg] >> nth=0');
  await page.click('#detBack');
  await page.click('#list .member >> nth=0');
  await page.click('#tab-detail [data-status] >> nth=0');
  await page.waitForTimeout(300);
  ok(/Elküldve neki/.test(await page.textContent('#toast')), 'own status sent to the chosen people');
  await page.uncheck('#locAll');
  await page.waitForTimeout(300);
  ok(/Csak ők látják/.test(await page.textContent('#toast')), 'location shared with chosen people only');
  await page.uncheck('[data-locshare="kid"]');
  await page.waitForTimeout(300);
  ok(/Csak ők látják: Apa/.test(await page.textContent('#toast')), 'location hidden from one member');
  await page.check('#locAll');
  await page.waitForTimeout(300);
  ok(/egész család/.test(await page.textContent('#toast')), 'location shared with everyone again');
  await page.fill('#myNameIn', 'Viki');
  await page.click('#myNameSave'); await page.waitForTimeout(300);
  ok(/Elmentve: Viki/.test(await page.textContent('#toast')), 'own name can be changed');
  await page.fill('#famNameIn', 'Próba család');
  await page.click('#famNameSave'); await page.waitForTimeout(400);
  ok((await page.textContent('#fname')) === 'Próba család', 'family name can be changed');
  await page.click('#detBack');
  await page.click('#fname'); await page.waitForTimeout(300);
  ok(await page.isVisible('#myNameIn'), 'tapping the family name opens my profile');

  console.log('The same person twice (after a reinstall)');
  await page.click('#detBack');
  await page.evaluate(async () => {
    const c = window.CSALADI_GPS_DEMO_CLIENT, list = (await c.from('members').select('*')).data;
    const kid = list.find((m) => m.user_id === 'kid');
    // the old copy stopped reporting before the new one joined
    c.from('members').insert({ ...kid, id: undefined, user_id: 'kid0', created_at: new Date(Date.now() - 864e5).toISOString() });
    kid.created_at = new Date(Date.now() - 6e5).toISOString();
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(400);
  const twins = await page.$$eval('#list .member', (x) => x.filter((e) => e.querySelector('.twin')).map((e) => e.dataset.id + ':' + e.querySelector('.twin').textContent));
  ok(twins.length === 2 && twins.some((t) => /^kid0:Valószínűleg régi/.test(t)) && twins.some((t) => /^kid:Kétszer/.test(t)), 'only the unused copy is marked as old: ' + twins.join(' | '));
  await page.click('#list .member[data-id="kid"]');
  asked.length = 0; answer = () => false;
  await page.click('#detRemove'); await page.waitForTimeout(300);
  ok(asked.length === 1 && /most használt/.test(asked[0]) && !!(await page.$('#detRemove')), 'removing the copy in use asks for an extra confirmation, and can be stopped');
  answer = () => true; asked.length = 0;
  await page.click('#detBack');
  await page.click('#list .member[data-id="kid0"]');
  await page.click('#detRemove'); await page.waitForTimeout(400);
  ok(asked.length === 1 && /régi példányt/.test(asked[0]), 'the old copy is removed after one question');
  ok((await page.$$('#list .member')).length === 3 && !(await page.$('#list .twin')) && !!(await page.$('#list .member[data-id="kid"]')), 'the copy in use stays, the marks are gone');
  await page.click('#list .member >> nth=0');

  console.log('Removing a member');
  const names = () => page.$$eval('#list .mname', (x) => x.map((e) => e.textContent).join(' | '));
  await page.click('#detBack');
  await page.click('#list .member >> nth=0');
  ok(!(await page.$('#detRemove')), 'no remove button on my own profile');
  await page.click('#detBack');
  await page.click('#list .member:has-text("Apa")');
  await page.click('#detRemove'); await page.waitForTimeout(400);
  ok(!/Apa/.test(await names()) && /Gyerek/.test(await names()), 'the removed member leaves the list, the others stay (' + (await names()) + ')');
  ok((await page.$$('#rail button')).length === 2 && (await page.$$('.pinwrap')).length === 2, 'and leaves the map');
  await page.evaluate(async () => {
    await window.CSALADI_GPS_DEMO_CLIENT.rpc('remove_member', { target: 'me' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(400);
  ok(await page.isVisible('#onboardNote') && !(await page.isVisible('#main')), 'a removed member sees why the family is gone');
  ok((await page.$$('.pinwrap')).length === 0, 'and no longer sees anyone on the map');

  console.log('The chosen map after reopening the app');
  for (const [v, want] of [['light', 'liberty'], ['dark', 'dark']]) {
    await page.reload(); await page.waitForTimeout(500);
    await page.click('#layersBtn'); await page.click('#layers button[data-view="' + v + '"]'); await waitStyle(want);
    await page.reload();
    await page.waitForFunction(() => window.__map && window.__map.isStyleLoaded()); await waitStyle(want);
    ok((await styleName()) === want, v + ' map is still there');
  }

  console.log('Joining again with a name that is already in the family');
  const join = async (name) => {
    await page.reload(); await page.waitForTimeout(500);
    await page.evaluate(() => { document.getElementById('onboard').classList.remove('hidden'); document.getElementById('main').classList.add('hidden'); });
    await page.click('#btnJoin'); await page.fill('#myname', name); await page.fill('#code', 'DEMO42');
    asked.length = 0; await page.click('#btnGo'); await page.waitForTimeout(400);
    return page.evaluate(() => window.__joined);
  };
  answer = () => true;
  let j = await join('gyerek');
  ok(j[0] === 'rejoin_family' && j[1].old_member === 'kid' && asked.length === 1, 'yes, it is me: takes over the old membership');
  answer = () => false;
  j = await join('Gyerek');
  ok(j[0] === 'join_family' && asked.length === 1, 'no, someone else: joins as a separate member');
  j = await join('Nagyi');
  ok(j[0] === 'join_family' && asked.length === 0, 'a new name is not asked anything');

  console.log('Profile picture and phone number');
  await page.goto(base + '#demo'); await page.reload();
  await page.waitForFunction(() => window.__map && window.__map.isStyleLoaded());
  await page.click('#fname'); await page.waitForTimeout(400);
  await page.fill('#myPhoneIn', '+36 30 111 2222');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(300);
  ok((await page.inputValue('#myPhoneIn')) === '+36 30 111 2222', 'a refresh does not erase a number being typed');
  await page.click('#phoneSave'); await page.waitForTimeout(300);
  ok(/elmentve: \+36 30 111 2222/.test(await page.textContent('#toast')) && (await page.inputValue('#myPhoneIn')) === '+36 30 111 2222', 'the phone number is saved, confirmed and stays visible');
  // left half red, right half blue, twice as wide as tall
  const photo = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 600;
    const x = c.getContext('2d'); x.fillStyle = '#f00'; x.fillRect(0, 0, 600, 600); x.fillStyle = '#00f'; x.fillRect(600, 0, 600, 600);
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64');
  const choose = async () => { await page.setInputFiles('#photoInput', { name: 'kep.png', mimeType: 'image/png', buffer: photo }); await page.waitForSelector('#cropper:not(.hidden)'); };
  const box = () => page.evaluate(() => { const r = document.getElementById('cropBox').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; });
  const pixels = () => page.evaluate(async () => {
    const i = new Image(); i.src = window.CSALADI_GPS_DEMO_CLIENT && (await window.CSALADI_GPS_DEMO_CLIENT.from('members').select('*')).data[0].avatar_url; await i.decode();
    const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0);
    const at = (p) => { const d = x.getImageData(Math.round(i.width * p), i.height / 2, 1, 1).data; return d[0] > 128 ? 'red' : 'blue'; };
    return i.width + ' ' + at(0.1) + ' ' + at(0.4) + ' ' + at(0.9);
  });
  await choose();
  await page.click('#cropCancel');
  ok(await page.isHidden('#cropper'), 'choosing a picture can be cancelled');
  await choose();
  await page.click('#cropSave'); await page.waitForSelector('#cropper', { state: 'hidden' });
  ok((await pixels()) === '480 red red blue', 'without moving the middle of the picture is saved');
  await choose();
  let b = await box();
  await page.mouse.move(b.x, b.y); await page.mouse.down(); await page.mouse.move(b.x + b.w, b.y, { steps: 5 }); await page.mouse.up();
  await page.click('#cropSave'); await page.waitForSelector('#cropper', { state: 'hidden' });
  ok((await pixels()) === '480 red red red', 'the picture can be moved');
  await choose();
  const zoomed = await page.evaluate(() => {
    const el = document.getElementById('cropBox'), r = el.getBoundingClientRect(), y = r.top + r.height / 2;
    el.setPointerCapture = () => {};
    const send = (t, id, x) => el.dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: r.left + x, clientY: y, bubbles: true }));
    send('pointerdown', 1, r.width * 0.6); send('pointerdown', 2, r.width * 0.7);
    send('pointermove', 2, r.width * 0.9); send('pointerup', 1, 0); send('pointerup', 2, 0);
    return +document.getElementById('cropZoom').value;
  });
  ok(zoomed > 2.8 && zoomed < 3.2, 'two fingers zoom in');
  await page.click('#cropSave'); await page.waitForSelector('#cropper', { state: 'hidden' });
  ok((await pixels()) === '480 red blue blue', 'the zoomed part is saved');

  console.log('Position filter');
  const { steadyFix } = require('../web/steady.js');
  const T = 1.8e12, at = (m, accuracy, sec, more) => ({ latitude: 47.5 + m / 111195, longitude: 19, accuracy, speed: 1, heading: 0, timestamp: T + sec * 1000, ...more });
  const home = at(0, 8, 0);
  ok(steadyFix(null, at(0, 900, 0)).accuracy === 900, 'the very first position is kept, however rough');
  ok(steadyFix(home, at(60, 100, 20)) === null, 'a rough guess near the known place does not move the marker');
  const kept = steadyFix(home, at(60, 100, 400));
  ok(kept.latitude === 47.5 && kept.accuracy === 8 && kept.timestamp === T + 400000 && kept.speed === null, 'after 5 minutes only its time is renewed');
  ok(steadyFix(home, at(700, 900, 400)) === null, 'a cell tower guess never renews the place');
  ok(steadyFix(home, at(3000, 500, 30)) === null, 'a sudden far jump from a rough guess is dropped');
  ok(steadyFix(home, at(3000, 500, 300)).accuracy === 500, 'a lasting far guess is accepted');
  ok(steadyFix(home, at(600, 60, 60)).latitude > 47.505, 'a real move is accepted even with middling accuracy');
  ok(steadyFix(home, at(6, 9, 20)) === null, 'trembling of a still phone is dropped');
  ok(steadyFix(home, at(6, 9, 320)) !== null, 'a still phone reports every 5 minutes');
  ok(steadyFix(home, at(15, 10, 15)) !== null, 'walking is followed');
  ok(steadyFix(at(0, 90, 0), at(6, 9, 15)).accuracy === 9, 'a rough position is replaced by a sharper one nearby');
  ok(steadyFix(home, at(500, 5, -60)) === null, 'a late, older position is dropped');

  console.log('Own position on the page');
  await page.addInitScript(() => {
    window.CSALADI_GPS_TEST_GEO = true;
    navigator.geolocation.watchPosition = (cb) => { window.__geo = cb; return 1; };
    navigator.geolocation.getCurrentPosition = (yes, no) => (window.__here ? yes({ coords: window.__here, timestamp: Date.now() }) : no({ code: 1 }));
  });
  await page.goto(base + '#demo'); await page.reload();
  await page.waitForFunction(() => window.__geo);
  await page.evaluate(() => {
    const c = window.CSALADI_GPS_DEMO_CLIENT, from = c.from;
    c.from = (t) => { const o = from(t); if (t === 'locations') o.upsert = (row) => { window.__saved = [row.latitude, row.accuracy]; return o; }; return o; };
  });
  const geo = (latitude, accuracy) => page.evaluate(async ([latitude, accuracy]) => {
    window.__saved = null;
    await window.__geo({ coords: { latitude, longitude: 19.05, accuracy, speed: null, heading: null }, timestamp: Date.now() });
    return window.__saved;
  }, [latitude, accuracy]);
  ok((await geo(48.1, 1500)) === null && /Pontos hely/.test(await page.textContent('#toast')), 'a circle of kilometres is not saved, and it tells how to switch on the exact position');
  ok(String(await geo(48.2, 12)) === '48.2,12', 'a sharp position is saved');
  await page.waitForTimeout(5100);
  ok((await geo(48.2005, 120)) === null, 'a rough one nearby does not move it');
  ok(String(await geo(48.201, 9)) === '48.201,9', 'a sharp move is followed');
  await page.evaluate(() => window.__map.jumpTo({ center: [19, 47], zoom: 10 }));
  await page.evaluate(() => { window.__here = { latitude: 48.2011, longitude: 19.05, accuracy: 6 }; });
  await page.click('#locate'); await page.waitForTimeout(1500);
  c1 = await mid();
  ok(Math.abs(c1[0] - 48.2011) < 1e-4 && /Itt vagy/.test(await page.textContent('#toast')), 'locate button: goes to the freshly measured place');
  await page.evaluate(() => { window.__here = null; window.__map.jumpTo({ center: [19, 47], zoom: 10 }); });
  await page.click('#locate'); await page.waitForTimeout(300);
  ok(/Nincs engedély/.test(await page.textContent('#toast')), 'without permission it says what to switch on');

  ok(errors.length === 0, 'no script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(failures ? failures + ' check(s) failed' : 'All checks passed');
  process.exit(failures ? 1 : 0);
})();
