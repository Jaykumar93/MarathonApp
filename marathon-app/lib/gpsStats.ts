/**
 * Kept dependency-free (no expo-location/supabase import) so the actual
 * distance/pace/split math is unit-testable directly, same reasoning as
 * lib/activityStats.ts and lib/timeFormat.ts.
 */
export interface RoutePoint {
  lat: number;
  lng: number;
  /** ms since epoch. */
  timestamp: number;
  /** Meters above sea level, when the device provides one. */
  altitude?: number | null;
  /** Horizontal accuracy radius in meters, when the device reports one - kept for debugging/future use; the actual noise filtering happens before a point is ever recorded (see RunTrackingContext's MIN_ACCEPTABLE_ACCURACY_METERS), not here. */
  accuracy?: number | null;
  /** Compass heading in degrees (0 = north, clockwise), when the device reports one - drives the live map's direction arrow. Unreliable at low speed, same as any GPS-derived heading, so it's just a display hint, never used in distance/pace math. */
  heading?: number | null;
}

export interface Split {
  /** 1-indexed km number. */
  km: number;
  /** Seconds to cover this split (may be a partial km for the last split). */
  seconds: number;
  /** Actual distance covered in this split, meters - equals 1000 except possibly the last split. */
  distanceMeters: number;
}

const EARTH_RADIUS_METERS = 6371000;

/** Great-circle distance between two points, in meters. */
export function haversineDistanceMeters(a: RoutePoint, b: RoutePoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
}

// Faster than any realistic sustained running pace (~2:05/km) - a
// consecutive-fix jump quicker than this is a GPS glitch (a single noisy
// reading still inside its own accuracy radius, or a stray reflection),
// not a real move. Deliberately generous rather than tuned to a "typical"
// pace, so it only ever rejects genuine glitches, never a real fast stretch.
const MAX_PLAUSIBLE_SPEED_METERS_PER_SECOND = 8;

/**
 * Whether the movement implied between two consecutive fixes is physically
 * plausible for a runner. This is what actually catches the case a pure
 * accuracy-radius check (see RunTrackingContext's MIN_ACCEPTABLE_ACCURACY_METERS)
 * misses: two fixes that are each individually "accurate enough" on their
 * own, but whose reported positions still drifted apart by more than a
 * person could really have covered in that time - a single one of these
 * can otherwise dominate a short pace window and read as an absurd speed.
 */
export function isPlausibleMovement(a: RoutePoint, b: RoutePoint): boolean {
  const seconds = (b.timestamp - a.timestamp) / 1000;
  if (seconds <= 0) return false;
  return haversineDistanceMeters(a, b) / seconds <= MAX_PLAUSIBLE_SPEED_METERS_PER_SECOND;
}

const NORMAL_ACCURACY_LIMIT_METERS = 30;
const RELAXED_ACCURACY_LIMIT_METERS = 50;
const RELAX_AFTER_MS = 15_000;

/**
 * The worst GPS accuracy (metres) a fix may report and still count. 30 normally; once nothing has been
 * accepted for 15 seconds (a cold GPS after a pause, tree cover) it loosens to 50 so the route recovers
 * instead of staying frozen, and it tightens again after the next accepted fix.
 */
export function acceptableAccuracyMeters(msSinceLastAccepted: number): number {
  return msSinceLastAccepted > RELAX_AFTER_MS ? RELAXED_ACCURACY_LIMIT_METERS : NORMAL_ACCURACY_LIMIT_METERS;
}

/** Sum of consecutive-point distances along the whole route, in meters. */
export function computeRouteDistanceMeters(points: RoutePoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineDistanceMeters(points[i - 1], points[i]);
  }
  return total;
}

/**
 * Per-km splits (seconds to cover each 1000m), computed by walking the
 * route and interpolating the timestamp at each exact km boundary rather
 * than just bucketing whichever GPS points happen to fall nearest it - a
 * ~10m-interval GPS trace rarely lands exactly on a km mark, so a naive
 * "which point is closest to 1000m" approach drifts split times by however
 * far the nearest recorded point happens to be from the true boundary.
 */
export function computeSplits(points: RoutePoint[]): Split[] {
  if (points.length < 2) return [];

  const splits: Split[] = [];
  let kmBoundaryMeters = 1000;
  let cumulativeMeters = 0;
  let splitStartTime = points[0].timestamp;
  let km = 1;

  for (let i = 1; i < points.length; i++) {
    const segmentMeters = haversineDistanceMeters(points[i - 1], points[i]);
    const segmentStart = cumulativeMeters;
    const segmentEnd = cumulativeMeters + segmentMeters;

    while (segmentEnd >= kmBoundaryMeters && segmentMeters > 0) {
      const fraction = (kmBoundaryMeters - segmentStart) / segmentMeters;
      const boundaryTime = points[i - 1].timestamp + fraction * (points[i].timestamp - points[i - 1].timestamp);
      splits.push({ km, seconds: (boundaryTime - splitStartTime) / 1000, distanceMeters: 1000 });
      splitStartTime = boundaryTime;
      km++;
      kmBoundaryMeters += 1000;
    }
    cumulativeMeters = segmentEnd;
  }

  // Final partial split, if the run didn't end exactly on a km boundary.
  const remainder = cumulativeMeters - (kmBoundaryMeters - 1000);
  if (remainder > 0) {
    const lastTime = points[points.length - 1].timestamp;
    splits.push({ km, seconds: (lastTime - splitStartTime) / 1000, distanceMeters: remainder });
  }

  return splits;
}

/** Sums only the positive (gain) and negative (loss) altitude deltas between consecutive points that report one. */
export function computeElevationGainLoss(points: RoutePoint[]): { gainMeters: number; lossMeters: number } {
  let gain = 0;
  let loss = 0;
  let prevAltitude: number | null = null;

  for (const p of points) {
    if (p.altitude == null) continue;
    if (prevAltitude != null) {
      const delta = p.altitude - prevAltitude;
      if (delta > 0) gain += delta;
      else loss += -delta;
    }
    prevAltitude = p.altitude;
  }

  return { gainMeters: gain, lossMeters: loss };
}

// Slower than any pace worth showing (even a very slow walk is well under
// this) - a real-but-tiny recorded distance over a real time span (e.g.
// standing still after GPS-noise filtering leaves a few meters of genuine
// jitter) divides out to a huge but technically-correct number, not a
// meaningful pace. Treated the same as "not enough distance yet" rather
// than displayed or spoken aloud as-is.
const MAX_MEANINGFUL_PACE_SECONDS_PER_KM = 1800;

/** Average pace in seconds/km over the whole route. Null if there's no meaningful distance yet. */
export function computeAveragePaceSecondsPerKm(distanceMeters: number, durationSeconds: number): number | null {
  if (distanceMeters <= 0) return null;
  const paceSecondsPerKm = durationSeconds / (distanceMeters / 1000);
  return paceSecondsPerKm <= MAX_MEANINGFUL_PACE_SECONDS_PER_KM ? paceSecondsPerKm : null;
}

/** The live pace looks at roughly this many seconds of the route: short enough to follow a change in effort, long enough that GPS jitter averages out. */
export const LIVE_PACE_WINDOW_SECONDS = 20;
/** When the runner is slow (or the fixes sparse) and the short window covers less than this, it widens, up to the longer window below. */
const LIVE_PACE_MIN_DISTANCE_METERS = 25;
const LIVE_PACE_MAX_WINDOW_SECONDS = 45;

/**
 * The pace shown live while running. It follows a change of effort within seconds: a 20 second window
 * (the old 60 second one lagged by half a minute), widened only when too little ground was covered in it to
 * trust (a slow jog, a stop, a poor-signal stretch), and null when the runner is effectively standing still.
 */
export function computeLivePaceSecondsPerKm(points: RoutePoint[]): number | null {
  if (points.length < 2) return null;
  const latest = points[points.length - 1];
  const paceOver = (windowSeconds: number) => {
    const cutoff = latest.timestamp - windowSeconds * 1000;
    let start = points.length - 1;
    while (start > 0 && points[start - 1].timestamp >= cutoff) start--;
    // One fix just before the window gives the first step its true start.
    if (start > 0) start--;
    const windowPoints = points.slice(start);
    if (windowPoints.length < 2) return { distance: 0, pace: null as number | null };
    const distance = computeRouteDistanceMeters(windowPoints);
    const seconds = (windowPoints[windowPoints.length - 1].timestamp - windowPoints[0].timestamp) / 1000;
    return { distance, pace: computeAveragePaceSecondsPerKm(distance, seconds) };
  };
  const short = paceOver(LIVE_PACE_WINDOW_SECONDS);
  if (short.distance >= LIVE_PACE_MIN_DISTANCE_METERS && short.pace !== null) return short.pace;
  return paceOver(LIVE_PACE_MAX_WINDOW_SECONDS).pace;
}

/**
 * A live "current pace" reading, computed over only the last `windowSeconds`
 * of the route rather than the whole run - the average-since-start figure
 * `computeAveragePaceSecondsPerKm` gives barely moves late in a run (one
 * slow km buried in ten fast ones), which isn't what "current pace" means
 * to someone actually running. Falls back to the whole route if it's
 * shorter than the window (nothing else to compute a "recent" figure from
 * yet).
 */
export function computeRecentPaceSecondsPerKm(points: RoutePoint[], windowSeconds = 60): number | null {
  if (points.length < 2) return null;
  const latest = points[points.length - 1];
  const cutoff = latest.timestamp - windowSeconds * 1000;

  let windowStartIndex = points.length - 1;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].timestamp <= cutoff) {
      windowStartIndex = i;
      break;
    }
    windowStartIndex = i;
  }

  const windowPoints = points.slice(windowStartIndex);
  if (windowPoints.length < 2) return null;

  const distanceMeters = computeRouteDistanceMeters(windowPoints);
  const durationSeconds = (windowPoints[windowPoints.length - 1].timestamp - windowPoints[0].timestamp) / 1000;
  return computeAveragePaceSecondsPerKm(distanceMeters, durationSeconds);
}
