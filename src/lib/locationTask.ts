import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { markSharingStopped, saveMyLocation } from './supabase';

export const LOCATION_TASK = 'family-location-sharing';

type TaskData = { locations?: Location.LocationObject[] };

// Must be defined at module scope so it also runs when the app is in the background.
TaskManager.defineTask<TaskData>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const last = data.locations[data.locations.length - 1];
  try {
    await saveMyLocation(last.coords.latitude, last.coords.longitude, last.coords.accuracy ?? null);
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
    const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    await saveMyLocation(now.coords.latitude, now.coords.longitude, now.coords.accuracy ?? null);
  } catch {
    // ignore, background updates will follow
  }

  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.Balanced,
    distanceInterval: 50, // meters
    timeInterval: 60_000, // Android: at most once a minute
    deferredUpdatesInterval: 60_000,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.Other,
    showsBackgroundLocationIndicator: true, // iOS: blue indicator, the child sees it
    foregroundService: {
      // Android: permanent notification, the child sees it
      notificationTitle: 'Helymegosztás bekapcsolva',
      notificationBody: 'A családod látja, hol vagy.',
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
