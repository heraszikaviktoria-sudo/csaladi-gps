// Installs new versions of the app's own code without a new APK. The update is downloaded when the app
// is opened and takes over the next time it is opened, so nothing changes while someone is using it.
import * as Updates from 'expo-updates';
import { AppState } from 'react-native';

const CHECK_EVERY = 10 * 60_000;
// Coming back sooner is usually from the photo picker or a permission screen: do not interrupt that.
const AWAY_LONG_ENOUGH = 5 * 60_000;

let lastCheck = 0;
let ready = false;
let leftAt = 0;

async function check() {
  if (ready || Date.now() - lastCheck < CHECK_EVERY) return;
  lastCheck = Date.now();
  if ((await Updates.checkForUpdateAsync()).isAvailable) {
    await Updates.fetchUpdateAsync();
    ready = true;
  }
}

export function watchForUpdates() {
  if (!Updates.isEnabled) return () => {};
  check().catch(() => {}); // offline: the next opening tries again
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'background') leftAt = Date.now();
    if (state !== 'active') return;
    if (ready && leftAt && Date.now() - leftAt > AWAY_LONG_ENOUGH) Updates.reloadAsync().catch(() => {});
    else check().catch(() => {});
  });
  return () => sub.remove();
}
