// Turns the output of "npx expo export --platform android" into an update the installed app can download.
// Usage: node scripts/build-app-update.js <export folder> <site folder> <public address of the site>
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const [from, site, address] = process.argv.slice(2);
const hash = (algo, data, enc) => crypto.createHash(algo).update(data).digest(enc);

(async () => {
  const config = JSON.parse(execFileSync('npx', ['expo', 'config', '--type', 'public', '--json'], { encoding: 'utf8' }));
  const runtime = config.runtimeVersion;
  const meta = JSON.parse(fs.readFileSync(path.join(from, 'metadata.json'), 'utf8')).fileMetadata.android;
  const dir = `updates/android/${runtime}`;
  const out = path.join(site, dir);
  fs.mkdirSync(out, { recursive: true });

  const file = (rel, ext, contentType) => {
    const data = fs.readFileSync(path.join(from, rel));
    const key = hash('md5', data, 'hex');
    fs.writeFileSync(path.join(out, key + ext), data);
    return { hash: hash('sha256', data, 'base64url'), key, fileExtension: ext, contentType, url: `${address}/${dir}/${key}${ext}` };
  };
  const types = { png: 'image/png', jpg: 'image/jpeg', ttf: 'font/ttf' };
  const launchAsset = file(meta.bundle, '.hbc', 'application/javascript');
  const assets = meta.assets.map((a) => file(a.path, '.' + a.ext, types[a.ext] || 'application/octet-stream'));
  const content = hash('sha256', JSON.stringify([launchAsset.hash, assets.map((a) => a.hash)]), 'hex');

  // The same code published again keeps its id and date, so the phone does not download it twice.
  const live = await fetch(`${address}/${dir}/manifest.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const same = live && live.extra && live.extra.content === content;
  const createdAt = same ? live.createdAt : new Date().toISOString();
  const h = hash('sha256', content + createdAt, 'hex');
  const id = same ? live.id : `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;

  fs.writeFileSync(path.join(out, 'manifest.json'),
    JSON.stringify({ id, createdAt, runtimeVersion: runtime, launchAsset, assets, metadata: {}, extra: { content, expoClient: config } }));
  console.log(`${same ? 'Változatlan' : 'Új'} frissítés: ${id} (${runtime}), ${assets.length + 1} fájl`);
})().catch((e) => { console.error(e); process.exit(1); });
