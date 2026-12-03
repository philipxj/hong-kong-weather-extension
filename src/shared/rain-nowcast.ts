import type { Language, RainNowcast, RainNowcastStep, WeatherData, WarningType } from "./types";
import type { LocationId } from "./hk-locations";

export const RAIN_NOWCAST_URL =
  "https://data.weather.gov.hk/weatherAPI/hko_data/F3/Gridded_rainfall_nowcast.csv";

/** Half-hourly rainfall at or above this amount counts as rain (HKO's lowest nowcast band). */
export const RAIN_THRESHOLD_MM = 0.5;
/** Grid spacing is about 2 km, so this radius always takes in the nearest few grid points. */
const SEARCH_RADIUS_KM = 2.5;
const KM_PER_LATITUDE_DEGREE = 111.2;
/** A nowcast older than this no longer describes the next two hours. */
export const RAIN_NOWCAST_MAX_AGE_MS = 45 * 60_000;
/** How long an earlier wet nowcast still suppresses a repeat notification. */
const NOTIFICATION_MEMORY_MS = 60 * 60_000;

const RAINY_WARNING_TYPES = new Set<WarningType>([
  "rain-amber",
  "rain-red",
  "rain-black",
  "thunderstorm"
]);
/** HKO weather icons for showers, rain, heavy rain and thunderstorms. */
const RAINY_ICONS = new Set([53, 54, 62, 63, 64, 65]);

export interface ParsedRainNowcast {
  updatedAt: string;
  steps: RainNowcastStep[];
}

/** Latitude and longitude half-widths of the box that holds the 2.5 km search circle. */
export function rainNowcastSearchWindow(latitude: number): {
  latitudeWindow: number;
  longitudeWindow: number;
} {
  const kmPerLongitudeDegree = KM_PER_LATITUDE_DEGREE * Math.cos((latitude * Math.PI) / 180);
  return {
    latitudeWindow: SEARCH_RADIUS_KM / KM_PER_LATITUDE_DEGREE,
    longitudeWindow: SEARCH_RADIUS_KM / kmPerLongitudeDegree
  };
}

export function parseRainNowcastCsv(
  text: string,
  latitude: number,
  longitude: number
): ParsedRainNowcast | null {
  const kmPerLongitudeDegree = KM_PER_LATITUDE_DEGREE * Math.cos((latitude * Math.PI) / 180);
  const { latitudeWindow, longitudeWindow } = rainNowcastSearchWindow(latitude);
  const byEndTime = new Map<string, number>();
  let updatedAt = "";

  for (const line of text.split(/\r?\n/)) {
    const [runTime, endTime, latText, lonText, rainText] = line.split(",");
    if (!runTime || !endTime || !/^\d{12}$/.test(runTime) || !/^\d{12}$/.test(endTime)) continue;
    const pointLatitude = Number(latText);
    const pointLongitude = Number(lonText);
    if (
      Math.abs(pointLatitude - latitude) > latitudeWindow ||
      Math.abs(pointLongitude - longitude) > longitudeWindow
    ) {
      continue;
    }
    const northKm = (pointLatitude - latitude) * KM_PER_LATITUDE_DEGREE;
    const eastKm = (pointLongitude - longitude) * kmPerLongitudeDegree;
    if (Math.hypot(northKm, eastKm) > SEARCH_RADIUS_KM) continue;

    const rainfall = Number(rainText);
    if (!Number.isFinite(rainfall) || rainfall < 0) continue;
    updatedAt = runTime;
    byEndTime.set(endTime, Math.max(byEndTime.get(endTime) ?? 0, rainfall));
  }

  if (!byEndTime.size) return null;
  return {
    updatedAt,
    steps: [...byEndTime.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([endTime, rainfallMm]) => ({ endTime, rainfallMm }))
  };
}

/** 0 = dry, 1 = light, 2 = moderate, 3 = heavy, for the popup's half-hour bars. */
export function rainNowcastLevel(rainfallMm: number): 0 | 1 | 2 | 3 {
  if (rainfallMm < RAIN_THRESHOLD_MM) return 0;
  if (rainfallMm < 2.5) return 1;
  if (rainfallMm < 10) return 2;
  return 3;
}

const HALF_HOUR_MS = 30 * 60_000;

/** Converts an HKO "YYYYMMDDHHmm" Hong Kong time stamp to epoch milliseconds. */
export function hkoTimestampToEpoch(value: string): number {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value);
  if (!match) return Number.NaN;
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0] = match.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour - 8, minute);
}

/** Half hours that have not ended yet at `now`; earlier rows describe rain that is over. */
export function upcomingRainNowcastSteps(
  nowcast: Pick<RainNowcast, "steps">,
  now: number
): RainNowcastStep[] {
  return nowcast.steps.filter((step) => hkoTimestampToEpoch(step.endTime) > now);
}

/** Milliseconds until the first upcoming wet half hour starts (0 if under way), or null if dry. */
export function msUntilRain(nowcast: Pick<RainNowcast, "steps">, now: number): number | null {
  const wet = upcomingRainNowcastSteps(nowcast, now).find(
    (step) => step.rainfallMm >= RAIN_THRESHOLD_MM
  );
  if (!wet) return null;
  return Math.max(0, hkoTimestampToEpoch(wet.endTime) - HALF_HOUR_MS - now);
}

/**
 * Whether the nowcast describes this location and HKO issued it recently enough to trust.
 * Uses HKO's issue time, not the download time: the same run can be served for a while.
 */
export function rainNowcastIsCurrent(
  nowcast: RainNowcast | null | undefined,
  locationId: LocationId,
  now: number,
  maxAgeMs = RAIN_NOWCAST_MAX_AGE_MS
): nowcast is RainNowcast {
  if (!nowcast || nowcast.locationId !== locationId) return false;
  const issuedAt = hkoTimestampToEpoch(nowcast.updatedAt);
  return Number.isFinite(issuedAt) && now - issuedAt <= maxAgeMs;
}

/** Whether the download is recent enough to skip another request. */
export function rainNowcastDownloadIsFresh(
  nowcast: RainNowcast | null | undefined,
  locationId: LocationId,
  now: number,
  ttlMs: number
): boolean {
  if (!nowcast || nowcast.locationId !== locationId) return false;
  const fetchedAt = Date.parse(nowcast.fetchedAt);
  return Number.isFinite(fetchedAt) && fetchedAt <= now && now - fetchedAt <= ttlMs;
}

const SUMMARY: Record<
  Language,
  {
    dry: (span: string) => string;
    now: string;
    minutes: (value: number) => string;
    hours: (value: number) => string;
    span: (minutes: number) => string;
  }
> = {
  tc: {
    dry: (span) => `預計未來${span}沒有雨`,
    now: "30 分鐘內有雨",
    minutes: (value) => `約 ${value} 分鐘後有雨`,
    hours: (value) => `約 ${value} 小時後有雨`,
    span: (minutes) =>
      minutes >= 120 ? "兩小時" : minutes < 60 ? ` ${minutes} 分鐘` : ` ${minutes / 60} 小時`
  },
  sc: {
    dry: (span) => `预计未来${span}没有雨`,
    now: "30 分钟内有雨",
    minutes: (value) => `约 ${value} 分钟后有雨`,
    hours: (value) => `约 ${value} 小时后有雨`,
    span: (minutes) =>
      minutes >= 120 ? "两小时" : minutes < 60 ? ` ${minutes} 分钟` : ` ${minutes / 60} 小时`
  },
  en: {
    dry: (span) => `No rain expected in the next ${span}`,
    now: "Rain within 30 min",
    minutes: (value) => `Rain in about ${value} min`,
    hours: (value) => `Rain in about ${value} ${value === 1 ? "hour" : "hours"}`,
    span: (minutes) =>
      minutes < 60 ? `${minutes} min` : `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}`
  }
};

export function formatRainNowcastSummary(
  nowcast: Pick<RainNowcast, "steps">,
  language: Language,
  now: number
): string {
  const copy = SUMMARY[language];
  const waitMs = msUntilRain(nowcast, now);
  if (waitMs == null) {
    // Only claim the dry spell the remaining half hours actually cover, rounded down.
    const lastEnd = Math.max(...nowcast.steps.map((step) => hkoTimestampToEpoch(step.endTime)));
    const coveredMinutes = Math.floor((lastEnd - now) / HALF_HOUR_MS) * 30;
    return copy.dry(copy.span(Math.max(30, Math.min(120, coveredMinutes))));
  }
  const minutes = Math.round(waitMs / 600_000) * 10;
  if (minutes < 10) return copy.now;
  if (minutes < 60) return copy.minutes(minutes);
  return copy.hours(Math.round(minutes / 30) / 2);
}

/**
 * Whether rain is plausible enough to justify the whole 2.7 MB nowcast file when the ~100 KB
 * ranged download fails:
 * a rain or thunderstorm warning, a showery current weather icon, rain recorded somewhere in
 * the past hour, or a recent nowcast for this location that still expects rain.
 */
export function rainIsPlausible(
  weather: WeatherData | null,
  locationId: LocationId,
  now: number
): boolean {
  if (!weather) return false;
  if (weather.warnings.some((warning) => RAINY_WARNING_TYPES.has(warning.type))) return true;
  if (RAINY_ICONS.has(Number(weather.current.icon))) return true;
  if ((weather.current.rainfall ?? 0) > 0) return true;
  return (
    rainNowcastIsCurrent(weather.rainNowcast, locationId, now, NOTIFICATION_MEMORY_MS) &&
    msUntilRain(weather.rainNowcast, now) != null
  );
}

/**
 * Decides whether this nowcast should raise a rain alert. One alert per wet spell: a run that
 * continues a spell already alerted for (same location, previous run within the hour) stays
 * quiet. Runs older than 45 minutes and half hours already over never alert.
 */
export function shouldNotifyRainNowcast(
  previous: RainNowcast | null | undefined,
  next: RainNowcast,
  now: number
): boolean {
  if (!rainNowcastIsCurrent(next, next.locationId, now)) return false;
  if (msUntilRain(next, now) == null) return false;
  return !continuesAlertedSpell(previous, next, now);
}

/**
 * Whether `next` belongs to a wet spell that already had an alert: the previous run was alerted,
 * is under an hour old, and its rain runs into the next run's rain with at most one dry half
 * hour between. A later shower after a longer dry gap is a new spell and alerts again.
 */
export function continuesAlertedSpell(
  previous: RainNowcast | null | undefined,
  next: RainNowcast,
  now: number
): boolean {
  if (previous?.alerted !== true) return false;
  if (!rainNowcastIsCurrent(previous, next.locationId, now, NOTIFICATION_MEMORY_MS)) return false;
  const nextRainStartsAt = firstWetEnd(upcomingRainNowcastSteps(next, now)) - HALF_HOUR_MS;
  const previousWetEnds = previous.steps
    .filter((step) => step.rainfallMm >= RAIN_THRESHOLD_MM)
    .map((step) => hkoTimestampToEpoch(step.endTime));
  if (!Number.isFinite(nextRainStartsAt) || !previousWetEnds.length) return false;
  return nextRainStartsAt <= Math.max(...previousWetEnds) + HALF_HOUR_MS;
}

function firstWetEnd(steps: RainNowcastStep[]): number {
  const wet = steps.find((step) => step.rainfallMm >= RAIN_THRESHOLD_MM);
  return wet ? hkoTimestampToEpoch(wet.endTime) : Number.NaN;
}
