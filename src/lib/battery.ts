import Constants from 'expo-constants';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';

const pkg = Constants.expoConfig?.android?.package ?? 'hu.csaladigps.app';

/** Asks Android to exclude the app from battery optimization (system dialog). */
export async function askIgnoreBatteryOptimization() {
  if (Platform.OS !== 'android') return;
  try {
    await IntentLauncher.startActivityAsync('android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS', {
      data: `package:${pkg}`,
    });
  } catch {
    await Linking.openSettings();
  }
}

/** Xiaomi / Redmi / POCO: opens the "Autostart" list; falls back to the app's settings page. */
export async function openXiaomiAutostart() {
  if (Platform.OS !== 'android') return;
  try {
    await IntentLauncher.startActivityAsync('android.intent.action.MAIN', {
      packageName: 'com.miui.securitycenter',
      className: 'com.miui.permcenter.autostart.AutoStartManagementActivity',
    });
  } catch {
    await Linking.openSettings();
  }
}
