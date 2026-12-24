import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { checkFamilyEvents, checkIncomingMessages } from './messages';
import { queueAndSend } from './outbox';
import { Fix, markSharingStopped } from './supabase';

async function batteryPercent(): Promise<number | null> {
  try {
    const lvl = await Battery.getBatteryLevelAsync();
    return lvl >= 0 ? Math.round(lvl * 100) : null;
  } catch {
    return null;
  }
}

function toFix(l: Location.LocationObject, battery: number | null): Fix {
  return {
    latitude: l.coords.latitude,
    longitude: l.coords.longitude,
    accuracy: l.coords.accuracy ?? null,
    speed: l.coords.speed ?? null,
    heading: l.coords.heading ?? null,
    battery,
    timestamp: l.timestamp,
  };
}

export const LOCATION_TASK = 'family-location-sharing';

type TaskData = { locations?: Location.LocationObject[] };

// Must be defined at module scope so it also runs when the app is in the background.
TaskManager.defineTask<TaskData>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  try {
    // Every point is saved, so the route history has no gaps.
    const battery = await batteryPercent();
    if (!(await queueAndSend(data.locations.map((l) => toFix(l, battery))))) {
      // Removed from the family: the phone stops watching its position, even if the app is never opened.
      await Location.stopLocationUpdatesAsync(LOCATION_TASK);
      return;
    }
    // Messages from the family ("Szeretlek", "Hívj fel"...) appear as phone notifications.
    await checkIncomingMessages();
    await checkFamilyEvents();
  } catch {
    // Network is down: the next update will try again.
  }
});

export type StartResult = 'ok' | 'no-foreground' | 'no-background';

export async function startSharing(): Promise<StartResult> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return 'no-foreground';
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') return 'no-background';

  // Send one position right away so the family sees it immediately.
  try {
    const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest });
    await queueAndSend([toFix(now, await batteryPercent())]);
  } catch {
    // ignore, background updates will follow
  }

  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    // GPS-level precision; a new point every ~15 m or 15 s while moving.
    accuracy: Location.Accuracy.Highest,
    distanceInterval: 15, // meters
    timeInterval: 15_000, // Android
    deferredUpdatesInterval: 15_000,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.OtherNavigation,
    showsBackgroundLocationIndicator: true, // iOS: blue indicator, the child sees it
    foregroundService: {
      // Android: permanent notification, the child sees it
      // Android requires this notification while sharing; it is silent and cannot be removed.
      notificationTitle: 'Családi GPS',
      notificationBody: 'Helymegosztás bekapcsolva',
      notificationColor: '#2E7D5B',
    },
  });
  return 'ok';
}

export async function stopSharing() {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
  try {
    await markSharingStopped();
  } catch {
    // ignore
  }
}

export async function isSharing() {
  try {
    return await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    return false;
  }
}
