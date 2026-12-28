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
  if (!rainNowcastIsCurrent(nowcast, locationId, now)) return false;
  const fetchedAt = Date.parse(nowcast.fetchedAt);
  return Number.isFinite(fetchedAt) && fetchedAt <= now && now - fetchedAt <= ttlMs;
}

type RainLevel = 1 | 2 | 3;

const SUMMARY: Record<
  Language,
  {
    level: Record<RainLevel, string>;
    now: (rain: string) => string;
    minutes: (rain: string, value: number) => string;
    hours: (rain: string, value: number) => string;
    heavier: (time: string, rain: string) => string;
  }
> = {
  tc: {
    level: { 1: "微雨", 2: "中雨", 3: "大雨" },
    now: (rain) => `30 分鐘內有${rain}`,
    minutes: (rain, value) => `約 ${value} 分鐘後有${rain}`,
    hours: (rain, value) => `約 ${value} 小時後有${rain}`,
    heavier: (time, rain) => `，${time} 起轉${rain}`
  },
  sc: {
    level: { 1: "微雨", 2: "中雨", 3: "大雨" },
    now: (rain) => `30 分钟内有${rain}`,
    minutes: (rain, value) => `约 ${value} 分钟后有${rain}`,
    hours: (rain, value) => `约 ${value} 小时后有${rain}`,
    heavier: (time, rain) => `，${time} 起转${rain}`
  },
  en: {
    level: { 1: "light", 2: "moderate", 3: "heavy" },
    now: (rain) => `${capitalize(rain)} rain within 30 min`,
    minutes: (rain, value) => `${capitalize(rain)} rain in ~${value} min`,
    hours: (rain, value) =>
      `${capitalize(rain)} rain in ~${value} ${value === 1 ? "hour" : "hours"}`,
    heavier: (time, rain) => `, ${rain} from ${time}`
  }
};

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Hong Kong clock time ("16:18") a half-hour step starts. */
function stepStartClock(step: RainNowcastStep): string {
  const start = hkoTimestampToEpoch(step.endTime) - HALF_HOUR_MS;
  return new Date(start + 8 * 60 * 60_000).toISOString().slice(11, 16);
}

/**
 * When rain arrives and how heavy, plus when it turns heavier if a later half hour is wetter,
 * or null when the remaining half hours stay dry.
 */
export function formatRainNowcastSummary(
  nowcast: Pick<RainNowcast, "steps">,
  language: Language,
  now: number
): string | null {
  const copy = SUMMARY[language];
  const steps = upcomingRainNowcastSteps(nowcast, now);
  const firstWet = steps.findIndex((step) => rainNowcastLevel(step.rainfallMm) > 0);
  const waitMs = msUntilRain(nowcast, now);
  const first = steps[firstWet];
  if (!first || waitMs == null) return null;
  const firstLevel = rainNowcastLevel(first.rainfallMm) as RainLevel;
  const rain = copy.level[firstLevel];
  const minutes = Math.round(waitMs / 600_000) * 10;
  const arrival =
    minutes < 10
      ? copy.now(rain)
      : minutes < 60
        ? copy.minutes(rain, minutes)
        : copy.hours(rain, Math.round(minutes / 30) / 2);
  const later = steps.slice(firstWet + 1);
  const peak = Math.max(0, ...later.map((step) => rainNowcastLevel(step.rainfallMm)));
  const peakStep = later.find((step) => rainNowcastLevel(step.rainfallMm) === peak);
  if (peak <= firstLevel || !peakStep) return arrival;
  return arrival + copy.heavier(stepStartClock(peakStep), copy.level[peak as RainLevel]);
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
 * Whether `next` belongs to the wet spell that already had an alert: the previous run was
 * alerted, is under an hour old, and the next run's rain starts within one dry half hour of the
 * end of the previous run's first wet spell (the one it alerted for). A later shower after a
 * longer dry gap is a new spell and alerts again, even if the previous run already showed it.
 */
export function continuesAlertedSpell(
  previous: RainNowcast | null | undefined,
  next: RainNowcast,
  now: number
): boolean {
  if (previous?.alerted !== true) return false;
  if (!rainNowcastIsCurrent(previous, next.locationId, now, NOTIFICATION_MEMORY_MS)) return false;
  const nextRainStartsAt = firstWetEnd(upcomingRainNowcastSteps(next, now)) - HALF_HOUR_MS;
  const alertedSpellEnd = firstWetSpellEnd(
    upcomingRainNowcastSteps(previous, Date.parse(previous.fetchedAt))
  );
  if (!Number.isFinite(nextRainStartsAt) || !Number.isFinite(alertedSpellEnd)) return false;
  return nextRainStartsAt <= alertedSpellEnd + HALF_HOUR_MS;
}

/** End of the first wet spell, which runs on across at most one dry half hour. */
function firstWetSpellEnd(steps: RainNowcastStep[]): number {
  let end = Number.NaN;
  let dryRun = 0;
  for (const step of steps) {
    if (step.rainfallMm >= RAIN_THRESHOLD_MM) {
      end = hkoTimestampToEpoch(step.endTime);
      dryRun = 0;
    } else if (Number.isFinite(end) && ++dryRun > 1) {
      break;
    }
  }
  return end;
}

function firstWetEnd(steps: RainNowcastStep[]): number {
  const wet = steps.find((step) => step.rainfallMm >= RAIN_THRESHOLD_MM);
  return wet ? hkoTimestampToEpoch(wet.endTime) : Number.NaN;
}
