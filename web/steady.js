// Decides what to do with a newly measured position. Used by the web page and by the phone app.
// Indoors a phone often answers with a guess based on Wi-Fi or cell towers, 50-2000 m off. Such a guess
// must not move somebody whose exact place is already known.
// prev: the last saved position or null; next: the new one ({ latitude, longitude, accuracy, timestamp, ... }).
// Returns the position to save, or null when there is nothing worth saving.
function steadyFix(prev, next) {
  if (!prev) return next;
  const GOOD = 40, GUESS = 200, KEEP_FRESH = 5 * 60000; // meters, meters, ms
  const acc = next.accuracy == null ? 30 : next.accuracy, was = prev.accuracy == null ? 30 : prev.accuracy;
  const age = next.timestamp - prev.timestamp;
  if (age < 0 && age > -3600000) return null; // arrived late
  const r = Math.PI / 180, k = Math.cos(prev.latitude * r);
  const moved = 6371000 * r * Math.hypot(next.latitude - prev.latitude, (next.longitude - prev.longitude) * k);
  const due = age >= KEEP_FRESH || age < 0;

  if (acc > GOOD && was < acc && moved <= acc + was) {
    // A worse measurement that agrees with the known place: the place stays, only its time is renewed.
    return acc <= GUESS && due
      ? { ...prev, ...next, latitude: prev.latitude, longitude: prev.longitude, accuracy: prev.accuracy, speed: null, heading: null }
      : null;
  }
  if (acc > GUESS && age >= 0 && age < 2 * 60000) return null; // a sudden far jump from a rough guess
  const better = was - acc > 5 && acc < was * 0.7;
  if (moved < Math.max(10, acc / 2) && !better && !due) return null; // the usual trembling of a phone that lies still
  return next;
}
if (typeof module !== 'undefined') module.exports = { steadyFix };
