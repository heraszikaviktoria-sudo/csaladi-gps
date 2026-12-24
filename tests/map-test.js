// Renders the Android app's map page (the HTML inside FamilyMap.tsx) in a browser and checks
// that the map starts and shows the family's markers. Run: node tests/map-test.js
const fs = require('fs'), path = require('path'), http = require('http');
const pw = require('playwright');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'FamilyMap.tsx'), 'utf8');
const tpl = src.slice(src.indexOf('return `<!doctype html>') + 7, src.indexOf('</html>`;') + 8);
// evaluated as a real template string, exactly as the app does it (escapes and the light / dark choices included)
const page = (lib, fallback, light) => new Function('MAPLIBRE', 'FALLBACK', 'accent', 'light', 'return ' + tpl)(lib, fallback, '#9B5DE5', !!light);
const vendor = path.join(__dirname, '..', 'web', 'vendor');
let failures = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) failures++; };

const server = http.createServer((req, res) => {
  const u = req.url.split('?')[0];
  if (u.startsWith('/vendor/')) { const f = path.join(vendor, u.slice(8)); if (fs.existsSync(f)) return res.end(fs.readFileSync(f)); }
  if (u === '/map-cdn.html') return res.end(page('/vendor', '/vendor'));
  if (u === '/map-light.html') return res.end(page('/vendor', '/vendor', true));
  if (u === '/map-fallback.html') return res.end(page('/nincs-ilyen', '/vendor'));   // CDN down → own copy
  res.writeHead(404); res.end();
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = 'http://localhost:' + server.address().port;
  const browser = await pw[process.env.BROWSER || 'chromium'].launch();
  for (const which of ['cdn', 'fallback', 'light']) {
    console.log('Map page (' + which + ')');
    const p = await browser.newPage({ viewport: { width: 390, height: 300 } });
    const errors = [], styles = [];
    p.on('pageerror', (e) => errors.push(e.message));
    if (!process.env.REAL_MAP) await p.route(/^https?:\/\/(?!localhost)/, (route) => {
      const u = route.request().url();
      for (const n of ['dark', 'liberty']) if (u.endsWith('/styles/' + n)) { styles.push(n); return route.fulfill({ contentType: 'application/json', body: fs.readFileSync(path.join(__dirname, 'fixtures', n + '.json')) }); }
      return route.fulfill({ status: 404, body: '' });
    });
    await p.goto(base + '/map-' + which + '.html');
    await p.waitForFunction(() => window.__map && window.__map.isStyleLoaded(), null, { timeout: 15000 }).catch(() => {});
    ok(await p.evaluate(() => !!(window.__map && window.__map.isStyleLoaded())), 'map starts');
    await p.evaluate(() => window.setPeople([
      { id: 'a', name: 'Anya', color: '#9B5DE5', lat: 47.5, lng: 19.04, accuracy: 10, avatar: null, me: true },
      { id: 'b', name: 'Gyerek', color: '#3A86FF', lat: 47.51, lng: 19.05, accuracy: 10, avatar: null, me: false },
    ]));
    await p.evaluate(() => window.setPlaces([{ id: 'm', name: 'Mama', lat: 47.505, lng: 19.045, radius: 150 }]));
    await p.waitForTimeout(1500);
    const off = await p.evaluate(() => people.map((q) => {
      const at = window.__map.project([q.lng, q.lat]), r = markers[q.id].getElement().querySelector('.pin').getBoundingClientRect();
      return Math.round(Math.hypot(r.x + r.width / 2 - at.x, r.y + r.height / 2 - at.y));
    }));
    ok(off.every((d) => d <= 2), 'pins stand exactly where the people are (off by ' + off.join(', ') + ' px)');
    ok((await p.$$eval('.place', (x) => x.map((e) => e.textContent).join())) === 'Mama' && await p.evaluate(() => !!window.__map.getLayer('places-fill')), 'saved place has its name and circle');
    if (!process.env.REAL_MAP) ok(styles[0] === (which === 'light' ? 'liberty' : 'dark'), 'street map colours: ' + styles[0]);
    await p.evaluate(() => { window.ReactNativeWebView = { postMessage: (m) => { window.__sent = m; } }; });
    await p.click('#mode');
    ok(await p.evaluate(() => window.__sent === 'mode'), 'light / dark button tells the app');
    ok((await p.$$('.pin')).length === 2, 'both family members are on the map');
    await p.click('#sat'); await p.waitForTimeout(800);
    ok(await p.evaluate(() => !!window.__map.getLayer('s')), 'satellite button works');
    ok(await p.evaluate(() => !!window.__map.getLayer('places-fill')), 'place circles stay on the satellite map');
    await p.click('#sat'); await p.click('#d3'); await p.waitForTimeout(800);
    ok(await p.evaluate(() => !!window.__map.getLayer('b3d')), '3D button works');
    const msg = await p.evaluate(() => getComputedStyle(document.getElementById('msg')).display === 'none' ? '' : document.getElementById('msg').textContent);
    ok(!msg, 'no problem message on a working map' + (msg ? ': ' + msg : ''));
    ok(errors.length === 0, 'no script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
    await p.close();
  }
  if (!process.env.REAL_MAP) {
    console.log('Map page (style unreachable)');
    const p = await browser.newPage({ viewport: { width: 390, height: 300 } });
    await p.route(/^https?:\/\/(?!localhost)/, (route) => route.fulfill({ status: 404, body: '' }));
    await p.goto(base + '/map-cdn.html');
    await p.waitForFunction(() => getComputedStyle(document.getElementById('msg')).display !== 'none', null, { timeout: 15000 }).catch(() => {});
    const why = await p.textContent('#msg');
    ok(/nem töltődött be/.test(why), 'the family sees why the map is missing: ' + why);
    await p.close();
  }
  await browser.close(); server.close();
  console.log(failures ? failures + ' check(s) failed' : 'All checks passed');
  process.exit(failures ? 1 : 0);
})();
