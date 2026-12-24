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
  await page.click('#locate'); ok(true, 'locate button');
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

  ok(errors.length === 0, 'no script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(failures ? failures + ' check(s) failed' : 'All checks passed');
  process.exit(failures ? 1 : 0);
})();
