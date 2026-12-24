const crypto = require('crypto'), fs = require('fs'), path = require('path');

// Updates reach only the APKs with the same native parts. Any change in these files needs a new APK.
const nativeParts = () => {
  const h = crypto.createHash('sha256');
  for (const f of ['package-lock.json', 'app.json', 'app.config.js']) h.update(fs.readFileSync(path.join(__dirname, f)));
  return h.digest('hex').slice(0, 16);
};

module.exports = ({ config }) => {
  config.android = config.android || {};
  // every cloud build gets a higher number, so a new APK always installs as an update
  if (process.env.GITHUB_RUN_NUMBER) config.android.versionCode = Number(process.env.GITHUB_RUN_NUMBER) + 1;
  // Extra Android permission for the battery-optimisation prompt.
  config.android.permissions = [
    ...(config.android.permissions || []),
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  ];
  // Automatic updates come from our own Supabase function (supabase/functions/app-update).
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
  config.runtimeVersion = nativeParts();
  config.updates = url.startsWith('https://') ? { url: url + '/functions/v1/app-update' } : { enabled: false };
  return config;
};
