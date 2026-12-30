import { browserApi } from "./browser-api";
import {
  DEFAULT_LOCATION_ID,
  findLocation,
  isLocationId,
  locationCoordinates,
  selectLocationTemperature
} from "./hk-locations";
import { createInFlightTaskRunner } from "./in-flight-task";
import {
  getHourlyForecastWindow,
  HOUR_MS,
  hourlyForecastIsFresh,
  hourlyForecastIssueIsCurrent,
  hourlyStationForLocation,
  type HourlyForecast,
  type HourlyForecastHour
} from "./hourly-forecast";
import { hkoPageUrl } from "./hko-links";
import { fetchHko } from "./hko-request";
import {
  hkoCurrentSchema,
  hkoForecastSchema,
  hkoHourlyRainfallSchema,
  hkoWarnsumSchema,
  hkoWarningInfoSchema,
  type HkoCurrent,
  type HkoForecast,
  type HkoValue,
  type HkoWarnsum,
  type HkoWarningInfo
} from "./hko-schemas";
import type {
  RegionalDatasetEnvelope,
  RegionalHumidityData,
  RegionalRainfallData,
  RegionalStationsData
} from "./regional-weather";
import { toolbarWarningIconAssetPath, weatherIconAssetPath } from "./local-weather-assets";
import { fetchRainNowcastNear } from "./rain-nowcast-range";
import {
  continuesAlertedSpell,
  formatRainNowcastSummary,
  parseRainNowcastCsv,
  RAIN_NOWCAST_URL,
  rainNowcastDownloadIsFresh,
  shouldNotifyRainNowcast
} from "./rain-nowcast";
import {
  parseWindCsv,
  selectCurrentWind,
  windObservationIsCurrent,
  windSnapshotIsFresh,
  WIND_URLS,
  type CurrentWind,
  type WindSnapshot
} from "./wind";
import {
  cacheSliceIsFresh,
  createEmptyWeatherData,
  updateWeatherCache,
  withWeatherSliceState
} from "./weather-cache";
import type {
  BadgeWarningCategory,
  CurrentWeather,
  ForecastDay,
  Language,
  RadarRangeKm,
  NotificationWarningCategory,
  RainNowcast,
  Settings,
  StationReading,
  TropicalCyclone,
  WarningInfo,
  WarningType,
  WeatherData,
  WeatherError,
  WeatherSliceName,
  WeatherWarning
} from "./types";

const FORECAST_TTL_MS = 120 * 60_000;
const TROPICAL_CYCLONE_TTL_MS = 60 * 60_000;
/** HKO reruns the nowcast about every 12 minutes, so reuse a download until then. */
const RAIN_NOWCAST_TTL_MS = 10 * 60_000;
const RAIN_NOWCAST_TIMEOUT_MS = 20_000;
const sliceRefreshGenerations: Record<WeatherSliceName, number> = {
  current: 0,
  forecast: 0,
  warnings: 0,
  tropicalCyclones: 0
};

export const ALL_NOTIFICATION_WARNING_CATEGORIES: NotificationWarningCategory[] = [
  "rain-amber",
  "rain-red",
  "rain-black",
  "typhoon",
  "thunderstorm",
  "heat",
  "cold",
  "landslip",
  "flooding",
  "monsoon",
  "frost",
  "fire",
  "tsunami",
  "other"
];

export const ALL_BADGE_WARNING_CATEGORIES: BadgeWarningCategory[] = [
  "rain-amber",
  "rain-red",
  "rain-black",
  "typhoon",
  "thunderstorm",
  "heat",
  "cold",
  "landslip",
  "flooding",
  "monsoon",
  "frost",
  "fire",
  "tsunami"
];

export const DEFAULT_BADGE_WARNING_CATEGORIES: BadgeWarningCategory[] = [
  "rain-amber",
  "rain-red",
  "rain-black",
  "typhoon",
  "thunderstorm",
  "heat",
  "cold"
];

export const DEFAULT_SETTINGS: Settings = {
  language: "tc",
  notifyIssued: true,
  notifyCancelled: true,
  notifyExtended: true,
  notifyUpdated: false,
  notifyWarningCategories: ALL_NOTIFICATION_WARNING_CATEGORIES,
  badgeWarningCategories: DEFAULT_BADGE_WARNING_CATEGORIES,
  badgeMode: "auto",
  location: DEFAULT_LOCATION_ID,
  notifyRainNowcast: false,
  defaultRadarRangeKm: 64,
  currentRefreshMinutes: 15,
  warningCheckMinutes: 5
};

export const WARNING_PRIORITY = [
  "WFIREB",
  "WFIRER",
  "WTCSGNL",
  "WTCSGNL1",
  "WTCSGNL3",
  "WTCSGNL8",
  "WTCSGNL9",
  "WTCSGNL10",
  "WRAINB",
  "WRAINR",
  "WRAIN",
  "WTS",
  "WHOT",
  "WCOLD",
  "WFROST",
  "WL",
  "WMSGNL",
  "TC"
] as const;

const API_ROOT = "https://data.weather.gov.hk/weatherAPI/opendata/weather.php";
const HKO_ROOT = "https://www.hko.gov.hk";
const HKO_OPEN_DATA_ROOT = "https://www.weather.gov.hk";
const HONG_KONG_OBSERVATORY_LATITUDE = 22.302711;
const HONG_KONG_OBSERVATORY_LONGITUDE = 114.177216;
const TROPICAL_CYCLONE_LIST_URL = `${HKO_OPEN_DATA_ROOT}/wxinfo/currwx/tc_list.xml`;
const TROPICAL_CYCLONE_INTENSITY_LABELS: Record<string, Record<Language, string>> = {
  LOW: {
    en: "Low Pressure Area or Extratropical Low",
    sc: "低压区或温带气旋",
    tc: "低壓區或溫帶氣旋"
  },
  ST: { en: "Severe Typhoon", sc: "强台风", tc: "強颱風" },
  STS: { en: "Severe Tropical Storm", sc: "强烈热带风暴", tc: "強烈熱帶風暴" },
  SUPERT: { en: "Super Typhoon", sc: "超强台风", tc: "超強颱風" },
  T: { en: "Typhoon", sc: "台风", tc: "颱風" },
  TD: { en: "Tropical Depression", sc: "热带低气压", tc: "熱帶低氣壓" },
  TL: {
    en: "Low Pressure Area or Extratropical Low",
    sc: "低压区或温带气旋",
    tc: "低壓區或溫帶氣旋"
  },
  TS: { en: "Tropical Storm", sc: "热带风暴", tc: "熱帶風暴" }
};
const LATEST_UV_URLS: Record<Language, string> = {
  en: "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_15min_uvindex.csv",
  sc: "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_15min_uvindex_sc.csv",
  tc: "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_15min_uvindex_uc.csv"
};
const STORAGE_KEYS = {
  settings: "settings",
  cache: "weatherCache"
} as const;

export interface LatestUvIndex {
  updatedAt: string;
  value: number;
}

export async function getSettings(): Promise<Settings> {
  const stored = await browserApi.storage.sync.get<Partial<Settings>>(STORAGE_KEYS.settings);
  return normalizeSettings(stored[STORAGE_KEYS.settings]);
}

export async function saveSettings(settings: Partial<Settings>): Promise<void> {
  const stored = await browserApi.storage.sync.get<Partial<Settings>>(STORAGE_KEYS.settings);
  await browserApi.storage.sync.set({
    [STORAGE_KEYS.settings]: normalizeSettings({ ...stored[STORAGE_KEYS.settings], ...settings })
  });
}

function normalizeSettings(settings: Partial<Settings> | undefined): Settings {
  return {
    language: isLanguage(settings?.language) ? settings.language : DEFAULT_SETTINGS.language,
    notifyIssued: booleanSetting(settings?.notifyIssued, DEFAULT_SETTINGS.notifyIssued),
    notifyCancelled: booleanSetting(settings?.notifyCancelled, DEFAULT_SETTINGS.notifyCancelled),
    notifyExtended: booleanSetting(settings?.notifyExtended, DEFAULT_SETTINGS.notifyExtended),
    notifyUpdated: booleanSetting(settings?.notifyUpdated, DEFAULT_SETTINGS.notifyUpdated),
    notifyWarningCategories: normalizeNotificationWarningCategories(
      settings?.notifyWarningCategories
    ),
    badgeWarningCategories: normalizeBadgeWarningCategories(settings?.badgeWarningCategories),
    badgeMode:
      settings?.badgeMode === "auto" ||
      settings?.badgeMode === "temperature" ||
      settings?.badgeMode === "humidity" ||
      settings?.badgeMode === "warning" ||
      settings?.badgeMode === "off"
        ? settings.badgeMode
        : DEFAULT_SETTINGS.badgeMode,
    location: isLocationId(settings?.location) ? settings.location : DEFAULT_SETTINGS.location,
    notifyRainNowcast: booleanSetting(
      settings?.notifyRainNowcast,
      DEFAULT_SETTINGS.notifyRainNowcast
    ),
    defaultRadarRangeKm: isRadarRangeKm(settings?.defaultRadarRangeKm)
      ? settings.defaultRadarRangeKm
      : DEFAULT_SETTINGS.defaultRadarRangeKm,
    currentRefreshMinutes: refreshInterval(
      settings?.currentRefreshMinutes,
      10,
      120,
      DEFAULT_SETTINGS.currentRefreshMinutes
    ),
    warningCheckMinutes: refreshInterval(
      settings?.warningCheckMinutes,
      5,
      60,
      DEFAULT_SETTINGS.warningCheckMinutes
    )
  };
}

function isLanguage(value: unknown): value is Language {
  return value === "tc" || value === "sc" || value === "en";
}

function isRadarRangeKm(value: unknown): value is RadarRangeKm {
  return value === 256 || value === 128 || value === 64;
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function refreshInterval(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, value));
}

function normalizeNotificationWarningCategories(
  categories: Partial<Settings>["notifyWarningCategories"] | undefined
): NotificationWarningCategory[] {
  if (!Array.isArray(categories)) return ALL_NOTIFICATION_WARNING_CATEGORIES;
  const selected = new Set<NotificationWarningCategory>();
  for (const category of categories as string[]) {
    if (category === "rain") {
      selected.add("rain-amber");
      selected.add("rain-red");
      selected.add("rain-black");
    } else if (
      ALL_NOTIFICATION_WARNING_CATEGORIES.includes(category as NotificationWarningCategory)
    ) {
      selected.add(category as NotificationWarningCategory);
    }
  }
  return ALL_NOTIFICATION_WARNING_CATEGORIES.filter((category) => selected.has(category));
}

function normalizeBadgeWarningCategories(
  categories: Partial<Settings>["badgeWarningCategories"] | undefined
): BadgeWarningCategory[] {
  if (!Array.isArray(categories)) return DEFAULT_BADGE_WARNING_CATEGORIES;
  const selected = new Set<BadgeWarningCategory>();
  for (const category of categories as string[]) {
    if (category === "rain") {
      selected.add("rain-amber");
      selected.add("rain-red");
      selected.add("rain-black");
    } else if (ALL_BADGE_WARNING_CATEGORIES.includes(category as BadgeWarningCategory)) {
      selected.add(category as BadgeWarningCategory);
    }
  }
  return ALL_BADGE_WARNING_CATEGORIES.filter((category) => selected.has(category));
}

const OCF_HKT_OFFSET_MS = 8 * HOUR_MS;

// OCF (an internal website feed) returns JSON despite its .xml suffix.
// LastModified and ForecastHour are Hong Kong calendar times.
function parseOcfHkt(value: unknown, digits: 10 | 14): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value);
  if (!new RegExp(`^\\d{${digits}}$`).test(text)) return null;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(4, 6));
  const day = Number(text.slice(6, 8));
  const hour = Number(text.slice(8, 10));
  const minute = digits === 14 ? Number(text.slice(10, 12)) : 0;
  const second = digits === 14 ? Number(text.slice(12, 14)) : 0;
  const local = Date.UTC(year, month - 1, day, hour, minute, second);
  const d = new Date(local);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day ||
    d.getUTCHours() !== hour ||
    d.getUTCMinutes() !== minute ||
    d.getUTCSeconds() !== second
  )
    return null;
  return local - OCF_HKT_OFFSET_MS;
}

function ocfObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function ocfNumberInRange(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : null;
}

const OCF_WEATHER_ICON_CODES = new Set([
  50, 51, 52, 53, 54, 60, 62, 63, 70, 71, 72, 73, 74, 75, 76, 77, 701, 711, 721, 741, 751, 702, 712,
  722, 742, 752
]);

export function parseHourlyForecast(
  raw: unknown,
  stationCode: string,
  now = Date.now()
): HourlyForecast | null {
  const source = ocfObject(raw);
  if (
    !source ||
    source.StationCode !== stationCode ||
    !Array.isArray(source.HourlyWeatherForecast)
  ) {
    return null;
  }
  const issuedAt = parseOcfHkt(source.LastModified, 14);
  if (issuedAt === null || !hourlyForecastIssueIsCurrent(issuedAt, now)) return null;
  const rows = new Map<number, HourlyForecastHour>();
  const icons = new Map<number, number>();
  for (const value of source.HourlyWeatherForecast) {
    const row = ocfObject(value);
    if (!row) continue;
    const time = parseOcfHkt(row.ForecastHour, 10);
    if (time === null || rows.has(time)) continue;
    const temperature = ocfNumberInRange(row.ForecastTemperature, -50, 60);
    const humidity = ocfNumberInRange(row.ForecastRelativeHumidity, 0, 100);
    const icon = row.ForecastWeather;
    // Observed OCF codes appear only at 02, 05, 08, ... 23 HKT, closing
    // each 00–02, 03–05, ... period. Do not carry a code into the next period.
    if (
      typeof icon === "number" &&
      OCF_WEATHER_ICON_CODES.has(icon) &&
      new Date(time + OCF_HKT_OFFSET_MS).getUTCHours() % 3 === 2
    ) {
      icons.set(time, icon);
    }
    rows.set(time, { time, temperature, humidity, icon: null });
  }
  const hours = [...rows.values()]
    .sort((a, b) => a.time - b.time)
    .map((row) => {
      const localHour = new Date(row.time + OCF_HKT_OFFSET_MS).getUTCHours();
      return { ...row, icon: icons.get(row.time + (2 - (localHour % 3)) * HOUR_MS) ?? null };
    });
  const forecast = { stationCode, issuedAt, fetchedAt: now, hours };
  return getHourlyForecastWindow(forecast, now).some(
    (row) => row.temperature !== null || row.humidity !== null || row.icon !== null
  )
    ? forecast
    : null;
}

const runHourlyForecastTask = createInFlightTaskRunner<HourlyForecast | null>();

/** Independent optional slice; the existing weather cache and alarms are unchanged. */
export async function refreshHourlyForecast(
  settings: Pick<Settings, "location">,
  { force = false } = {}
): Promise<HourlyForecast | null> {
  const station = hourlyStationForLocation(settings.location);
  if (!station) return null;
  return runHourlyForecastTask(station.code, async () => {
    const key = `hourlyForecast:${station.code}`;
    try {
      const stored = await browserApi.storage.local.get<HourlyForecast>(key);
      const cached = stored[key];
      if (!force && hourlyForecastIsFresh(cached, station.code)) return cached ?? null;
      const raw = await fetchHko<unknown>(
        `https://maps.weather.gov.hk/ocf/dat/${station.code}.xml`,
        {
          timeoutMs: 8_000,
          retryDelaysMs: [250],
          readResponse: (response) => response.json() as Promise<unknown>
        }
      );
      const forecast = parseHourlyForecast(raw, station.code);
      if (!forecast) return null;
      // An out-of-order or rolled-back response must not replace a newer issue.
      if (cached && cached.issuedAt > forecast.issuedAt) {
        return hourlyForecastIsFresh(cached, station.code) ? cached : null;
      }
      await browserApi.storage.local.set({ [key]: forecast });
      return forecast;
    } catch {
      // This optional source must never hide the seven-day forecast.
      return null;
    }
  });
}

const runCurrentWindTask = createInFlightTaskRunner<WindSnapshot | null>();

function currentWindSnapshot(
  snapshot: WindSnapshot | null | undefined,
  now: number
): WindSnapshot | null {
  return snapshot && windObservationIsCurrent(snapshot.observedAt, now) ? snapshot : null;
}

/**
 * Independent 10-minute regional wind observation. It never writes to weatherCache,
 * so a slow or failed CSV cannot make weather, warnings or imagery stale.
 * The download coalesces per language, while station selection stays per caller.
 */
export async function refreshCurrentWind(
  settings: Settings | null = null,
  { force = false } = {}
): Promise<CurrentWind | null> {
  const activeSettings = settings ?? (await getSettings());
  const language = activeSettings.language;
  const key = `currentWind:${language}`;
  const now = Date.now();
  const snapshot = await runCurrentWindTask(language, async () => {
    try {
      const stored = await browserApi.storage.local.get<WindSnapshot>(key);
      const cached = stored[key];
      if (!force && windSnapshotIsFresh(cached, now)) return cached ?? null;
      const csv = await fetchHko(WIND_URLS[language], {
        readResponse: (response) => response.text()
      });
      const parsed = parseWindCsv(csv, language, Date.now());
      // Keep the last valid snapshot on a stale, rolled-back or malformed response,
      // but never present an expired observation as current.
      if (!parsed || (cached && cached.observedAt > parsed.observedAt)) {
        return currentWindSnapshot(cached, Date.now());
      }
      await browserApi.storage.local.set({ [key]: parsed });
      return parsed;
    } catch {
      try {
        const stored = await browserApi.storage.local.get<WindSnapshot>(key);
        return currentWindSnapshot(stored[key], Date.now());
      } catch {
        return null;
      }
    }
  });
  return selectCurrentWind(
    currentWindSnapshot(snapshot, Date.now()),
    activeSettings.location,
    language
  );
}

export async function getCachedWeather(): Promise<WeatherData | null> {
  const stored = await browserApi.storage.local.get<WeatherData>(STORAGE_KEYS.cache);
  return stored[STORAGE_KEYS.cache] ?? null;
}

export interface RefreshWeatherOptions {
  force?: boolean;
  now?: number;
}

export async function refreshWeather(
  settings: Settings | null = null,
  options: RefreshWeatherOptions = {}
): Promise<WeatherData> {
  const activeSettings = settings ?? (await getSettings());
  const cached = await getCachedWeather();
  const matchingCache = cached?.language === activeSettings.language ? cached : null;
  const force = options.force ?? true;
  const now = options.now ?? Date.now();
  const tasks: Array<{
    slice: WeatherSliceName;
    generation: number;
    promise: Promise<WeatherData>;
  }> = [];
  const addTask = (slice: WeatherSliceName, promise: Promise<WeatherData>): void => {
    tasks.push({ slice, promise, generation: sliceRefreshGenerations[slice] });
  };

  if (
    force ||
    !cacheSliceIsFresh(matchingCache, "current", activeSettings.currentRefreshMinutes * 60_000, now)
  ) {
    addTask("current", refreshCurrentWeather(activeSettings));
  }
  if (force || !cacheSliceIsFresh(matchingCache, "forecast", FORECAST_TTL_MS, now)) {
    addTask("forecast", refreshForecast(activeSettings));
  }
  if (
    force ||
    !cacheSliceIsFresh(matchingCache, "warnings", activeSettings.warningCheckMinutes * 60_000, now)
  ) {
    addTask("warnings", refreshWeatherWarnings(activeSettings));
  }
  if (
    force ||
    !cacheSliceIsFresh(matchingCache, "tropicalCyclones", TROPICAL_CYCLONE_TTL_MS, now)
  ) {
    addTask("tropicalCyclones", refreshTropicalCyclones(activeSettings));
  }

  const results = await Promise.allSettled(tasks.map((task) => task.promise));
  let refreshed = await getCachedWeather();
  for (const [index, result] of results.entries()) {
    const task = tasks[index];
    if (!task || !isLatestSliceRefresh(task.slice, task.generation)) continue;
    if (result.status !== "rejected" || refreshed?.language !== activeSettings.language) continue;
    refreshed = await recordSliceError(
      task.slice,
      result.reason,
      activeSettings.language,
      task.generation
    );
  }

  const firstFailure = results.find((result) => result.status === "rejected");
  if (refreshed?.language !== activeSettings.language && firstFailure?.status === "rejected") {
    throw firstFailure.reason;
  }
  return refreshed?.language === activeSettings.language
    ? refreshed
    : createEmptyWeatherData(activeSettings.language);
}

export async function refreshCurrentWeather(
  settings: Settings | null = null
): Promise<WeatherData> {
  const generation = beginSliceRefresh("current");
  const activeSettings = settings ?? (await getSettings());
  const lang = toHkoLang(activeSettings.language);

  try {
    const [current, latestUv] = await Promise.all([
      fetchHkoJson(`${API_ROOT}?dataType=rhrread&lang=${lang}`, hkoCurrentSchema),
      fetchLatestUv(activeSettings.language).catch(() => null)
    ]);
    const fetchedAt = new Date().toISOString();
    const { next } = await updateWeatherCache((cached) => {
      if (!isLatestSliceRefresh("current", generation)) {
        return cached ?? createEmptyWeatherData(activeSettings.language);
      }
      const base = cacheForLanguage(cached, activeSettings.language);
      return withWeatherSliceState(
        {
          ...base,
          current: normalizeCurrentWeather(current, base.warnings, activeSettings, latestUv)
        },
        "current",
        { fetchedAt, stale: false, error: null }
      );
    });
    return next;
  } catch (error) {
    if (!isLatestSliceRefresh("current", generation)) {
      return latestCacheOrThrow(error);
    }
    return recordSliceError("current", error, activeSettings.language, generation);
  }
}

export async function refreshForecast(settings: Settings | null = null): Promise<WeatherData> {
  const generation = beginSliceRefresh("forecast");
  const activeSettings = settings ?? (await getSettings());
  const lang = toHkoLang(activeSettings.language);

  try {
    const forecast = await fetchHkoJson(`${API_ROOT}?dataType=fnd&lang=${lang}`, hkoForecastSchema);
    const fetchedAt = new Date().toISOString();
    const { next } = await updateWeatherCache((cached) => {
      if (!isLatestSliceRefresh("forecast", generation)) {
        return cached ?? createEmptyWeatherData(activeSettings.language);
      }
      const base = cacheForLanguage(cached, activeSettings.language);
      return withWeatherSliceState({ ...base, forecast: normalizeForecast(forecast) }, "forecast", {
        fetchedAt,
        stale: false,
        error: null
      });
    });
    return next;
  } catch (error) {
    if (!isLatestSliceRefresh("forecast", generation)) {
      return latestCacheOrThrow(error);
    }
    return recordSliceError("forecast", error, activeSettings.language, generation);
  }
}

export async function refreshWeatherWarnings(
  settings: Settings | null = null
): Promise<WeatherData> {
  const generation = beginSliceRefresh("warnings");
  const activeSettings = settings ?? (await getSettings());
  const lang = toHkoLang(activeSettings.language);
  const cachedBeforeFetch = await getCachedWeather();

  try {
    const warnsum = await fetchHkoJson(
      `${API_ROOT}?dataType=warnsum&lang=${lang}`,
      hkoWarnsumSchema
    );
    const canReuseWarningInfo =
      cachedBeforeFetch?.language === activeSettings.language &&
      warningSummaryFingerprint(warnsum) ===
        warningFingerprintFromCachedWarnings(cachedBeforeFetch.warnings);
    const warningInfo = canReuseWarningInfo
      ? cachedWarningInfoAsHko(cachedBeforeFetch.warningInfo)
      : await fetchHkoJson(`${API_ROOT}?dataType=warningInfo&lang=${lang}`, hkoWarningInfoSchema);
    const warnings = normalizeWarnings(warnsum, warningInfo);
    const fetchedAt = new Date().toISOString();
    const { previous, next } = await updateWeatherCache((cached) => {
      if (!isLatestSliceRefresh("warnings", generation)) {
        return cached ?? createEmptyWeatherData(activeSettings.language);
      }
      const base = cacheForLanguage(cached, activeSettings.language);
      return withWeatherSliceState(
        {
          ...base,
          current: {
            ...base.current,
            warningSummary: warnings.map((warning) => warning.name).join(", ")
          },
          warnings,
          warningInfo: normalizeWarningInfo(warningInfo)
        },
        "warnings",
        { fetchedAt, stale: false, error: null }
      );
    });
    await reconcileWarningNotifications(previous, next, activeSettings);
    return next;
  } catch (error) {
    if (!isLatestSliceRefresh("warnings", generation)) {
      return latestCacheOrThrow(error);
    }
    return recordSliceError("warnings", error, activeSettings.language, generation);
  }
}

export async function refreshTropicalCyclones(
  settings: Settings | null = null
): Promise<WeatherData> {
  const generation = beginSliceRefresh("tropicalCyclones");
  const activeSettings = settings ?? (await getSettings());
  try {
    const tropicalCyclones = await fetchTropicalCyclones(activeSettings.language);
    const fetchedAt = new Date().toISOString();
    const { next } = await updateWeatherCache((cached) => {
      if (!isLatestSliceRefresh("tropicalCyclones", generation)) {
        return cached ?? createEmptyWeatherData(activeSettings.language);
      }
      const base = cacheForLanguage(cached, activeSettings.language);
      return withWeatherSliceState({ ...base, tropicalCyclones }, "tropicalCyclones", {
        fetchedAt,
        stale: false,
        error: null
      });
    });
    return next;
  } catch (error) {
    if (!isLatestSliceRefresh("tropicalCyclones", generation)) {
      return latestCacheOrThrow(error);
    }
    return recordSliceError("tropicalCyclones", error, activeSettings.language, generation);
  }
}

/**
 * Loads the half-hourly rain nowcast for the selected location, unless this location's last
 * download is under ten minutes old. It is best effort and kept apart from the weather slices:
 * a failure keeps the previous cache untouched and never marks the weather data as stale.
 */
export interface RefreshRainNowcastOptions extends RefreshWeatherOptions {
  /**
   * Fall back to the whole 2.7 MB file when the ranged download fails. Default true; background
   * polling only allows it while rain is plausible.
   */
  allowFullDownload?: boolean;
}

export async function refreshRainNowcast(
  settings: Settings | null = null,
  options: RefreshRainNowcastOptions = {}
): Promise<WeatherData | null> {
  const activeSettings = settings ?? (await getSettings());
  const cached = await getCachedWeather();
  const matchingCache = cached?.language === activeSettings.language ? cached : null;
  if (
    !options.force &&
    rainNowcastDownloadIsFresh(
      matchingCache?.rainNowcast,
      activeSettings.location,
      options.now ?? Date.now(),
      RAIN_NOWCAST_TTL_MS
    )
  ) {
    return matchingCache;
  }

  const { latitude, longitude } = locationCoordinates(activeSettings.location);
  let parsed: ReturnType<typeof parseRainNowcastCsv> = null;
  try {
    parsed = await fetchRainNowcastNear(latitude, longitude, fetchRainNowcastRange);
  } catch {
    // Fall through to the whole file, if allowed.
  }
  if (!parsed && options.allowFullDownload !== false) {
    try {
      parsed = parseRainNowcastCsv(
        await fetchHko(RAIN_NOWCAST_URL, {
          readResponse: (response) => response.text(),
          timeoutMs: RAIN_NOWCAST_TIMEOUT_MS
        }),
        latitude,
        longitude
      );
    } catch {
      // Best effort: keep showing the last nowcast, if any.
    }
  }

  // The download can outlast a settings change; never store or announce a stale result.
  const latestSettings = await getSettings();
  if (
    !parsed ||
    latestSettings.language !== activeSettings.language ||
    latestSettings.location !== activeSettings.location
  ) {
    return getCachedWeather();
  }

  const now = Date.now();
  const nowcast: RainNowcast = {
    locationId: activeSettings.location,
    updatedAt: parsed.updatedAt,
    fetchedAt: new Date(now).toISOString(),
    steps: parsed.steps
  };
  let written = false;
  let sendAlert = false;
  const { next } = await updateWeatherCache((current) => {
    if (current && current.language !== activeSettings.language) return current;
    const previous = current?.rainNowcast;
    // Overlapping downloads can finish out of order; keep the newer HKO run.
    if (previous?.locationId === nowcast.locationId && previous.updatedAt > nowcast.updatedAt) {
      return current ?? createEmptyWeatherData(activeSettings.language);
    }
    written = true;
    sendAlert = latestSettings.notifyRainNowcast && shouldNotifyRainNowcast(previous, nowcast, now);
    return {
      ...(current ?? createEmptyWeatherData(activeSettings.language)),
      rainNowcast: {
        ...nowcast,
        alerted: sendAlert || continuesAlertedSpell(previous, nowcast, now)
      }
    };
  });
  const summary =
    written && sendAlert ? formatRainNowcastSummary(nowcast, latestSettings.language, now) : null;
  if (summary) {
    const copy = notificationCopy(latestSettings.language);
    const place =
      findLocation(latestSettings.location)?.name[latestSettings.language] ?? copy.defaultRainArea;
    await notify(copy.rainNowcastTitle, `${place}${copy.rainAreaSeparator}${summary}`);
  }
  return next;
}

function fetchRainNowcastRange(start: number, end: number): Promise<string | null> {
  return fetchHko(RAIN_NOWCAST_URL, {
    headers: { Range: `bytes=${start}-${end}` },
    readResponse: async (response) => {
      if (response.status !== 206) {
        // The server ignored the range and is sending the whole file; stop it.
        await response.body?.cancel();
        return null;
      }
      return response.text();
    }
  });
}

/** A one-shot alarm is recreated after each actual wake, not a persistent JS timer.
 * Browsers may delay alarms (sleep, worker suspension or minimum interval).
 */
export const TOOLBAR_BADGE_ALARM = "toolbar-badge";
const BADGE_ROTATION_MS = 30_000;
const BADGE_ROTATION_KEY = "toolbarBadgeRotation";
const TEMPERATURE_BADGE_COLOR = "#2f5f98";
const HUMIDITY_BADGE_COLOR = "#00796b";
const GENERIC_WARNING_ICON = "assets/generated/toolbar-warning.png";
const DEFAULT_ACTION_ICON = {
  16: "assets/generated/weather-mark-16.png",
  32: "assets/generated/weather-mark-32.png",
  48: "assets/generated/weather-mark-48.png",
  128: "assets/generated/weather-mark-128.png"
};

type BadgePhase = "temperature" | "humidity";
interface BadgeRotation {
  phase: BadgePhase;
  nextAt: number;
}

// All production calls run in the background context. Read the latest cache/settings
// inside the queue so an older in-flight refresh cannot overwrite newer badge state.
let badgeUpdateQueue: Promise<void> = Promise.resolve();
export function updateBadge(
  data: WeatherData | null = null,
  settings: Settings | null = null
): Promise<void> {
  const operation = badgeUpdateQueue.then(() => reconcileToolbarBadge(data, settings));
  badgeUpdateQueue = operation.catch(() => undefined);
  return operation;
}

async function reconcileToolbarBadge(
  data: WeatherData | null,
  settings: Settings | null
): Promise<void> {
  const activeSettings = settings ?? (await getSettings());
  const cached = data ?? (await getCachedWeather());
  // A different-language cache could contain different station names and warning text.
  const weather = cached?.language === activeSettings.language ? cached : null;
  const now = Date.now();
  const language = activeSettings.language;
  const warningsFetchedAt = Date.parse(
    weather?.sliceStates?.warnings.fetchedAt ?? weather?.fetchedAt ?? ""
  );
  // Cache age matters after sleep/restart, even if the previous fetch succeeded.
  const warningsFreshUntil = warningsFetchedAt + activeSettings.warningCheckMinutes * 2 * 60_000;
  const staleWarnings = Boolean(
    weather &&
    ((weather.sliceStates?.warnings.stale ?? weather.stale) ||
      !Number.isFinite(warningsFetchedAt) ||
      warningsFetchedAt > now ||
      warningsFreshUntil <= now)
  );
  const activeWarnings = staleWarnings
    ? []
    : (weather?.warnings ?? []).filter((warning) => warningIsUnexpired(warning, now));
  const highestWarning = getHighestPriorityWarning(
    getActionBadgeWarnings(activeWarnings, activeSettings.badgeWarningCategories)
  );
  const temperature = weather
    ? selectLocationTemperature(weather.current, activeSettings.location, language)
    : { value: null, locationName: null };
  const humidity = weather ? selectBadgeHumidity(weather.current, activeSettings) : null;
  const temperatureBadge = formatTemperatureBadge(temperature.value);
  const humidityBadge = formatHumidityBadge(humidity?.value ?? null);
  const mode = activeSettings.badgeMode;
  const rotating = mode === "auto" && Boolean(temperatureBadge && humidityBadge);
  const rotation = await reconcileBadgeRotation(rotating, now);
  const expiryTimes = activeWarnings
    .map((warning) => Date.parse(warning.expireTime))
    .filter((expiry) => Number.isFinite(expiry) && expiry > now);
  const warningCacheWake = activeWarnings.length ? warningsFreshUntil : Infinity;
  const nextWake = Math.min(rotation?.nextAt ?? Infinity, warningCacheWake, ...expiryTimes);
  await reconcileBadgeAlarm(Number.isFinite(nextWake) ? nextWake : null, now);

  const warningBadge = highestWarning
    ? formatWarningBadgeForLanguage(highestWarning, language)
    : "";
  const text = formatActionBadgeText(
    mode,
    warningBadge,
    temperatureBadge,
    humidityBadge,
    rotation?.phase
  );
  const isHumidity =
    mode === "humidity" ||
    (mode === "auto" && (rotation?.phase === "humidity" || !temperatureBadge));
  const warningColor = mode === "warning" ? (highestWarning?.badge ?? "") : "";

  await updateActionIcon(weather?.current.icon ?? null, highestWarning);
  await browserApi.action.setBadgeBackgroundColor({
    color:
      mode === "warning"
        ? badgeBackgroundColor(warningColor)
        : isHumidity
          ? HUMIDITY_BADGE_COLOR
          : TEMPERATURE_BADGE_COLOR
  });
  await browserApi.action.setBadgeTextColor({
    color: mode === "warning" ? badgeTextColor(warningColor) : "#ffffff"
  });
  await browserApi.action.setBadgeText({ text });
  await browserApi.action.setTitle({
    title: formatActionTitle(
      language,
      temperature.locationName,
      temperatureBadge,
      humidityBadge,
      humidity?.place ?? null,
      activeWarnings,
      staleWarnings,
      Boolean(weather && (weather.sliceStates?.current.stale ?? weather.stale))
    )
  });
}

function warningIsUnexpired(warning: WeatherWarning, now: number): boolean {
  if (!warning.expireTime) return true;
  const expiry = Date.parse(warning.expireTime);
  return Number.isFinite(expiry) && expiry > now;
}

function selectBadgeHumidity(
  current: CurrentWeather,
  settings: Settings
): { value: number | null; place: string | null } {
  const station = findLocation(settings.location)?.temperatureStation[settings.language];
  const local = station
    ? current.humidities?.find(
        (reading) => reading.place === station && validHumidity(reading.value)
      )
    : undefined;
  return local ?? { value: current.humidity, place: current.humidityPlace ?? null };
}

function validHumidity(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

async function reconcileBadgeRotation(
  rotating: boolean,
  now: number
): Promise<BadgeRotation | null> {
  const stored = await browserApi.storage.local.get<BadgeRotation | null>(BADGE_ROTATION_KEY);
  const previous = stored?.[BADGE_ROTATION_KEY];
  if (!rotating) {
    if (previous) await browserApi.storage.local.set({ [BADGE_ROTATION_KEY]: null });
    return null;
  }
  const valid =
    previous &&
    (previous.phase === "temperature" || previous.phase === "humidity") &&
    Number.isFinite(previous.nextAt) &&
    previous.nextAt <= now + BADGE_ROTATION_MS;
  if (valid && previous.nextAt > now) return previous;
  const rotation: BadgeRotation = {
    // One delayed wake advances one phase, then starts a fresh interval.
    phase: valid && previous.phase === "temperature" ? "humidity" : "temperature",
    nextAt: now + BADGE_ROTATION_MS
  };
  await browserApi.storage.local.set({ [BADGE_ROTATION_KEY]: rotation });
  return rotation;
}

async function reconcileBadgeAlarm(nextAt: number | null, now: number): Promise<void> {
  const alarm = await browserApi.alarms.get(TOOLBAR_BADGE_ALARM);
  if (nextAt === null) {
    if (alarm) await browserApi.alarms.clear(TOOLBAR_BADGE_ALARM);
    return;
  }
  // Chrome 120+ supports 30s, while other browsers may clamp a shorter delay.
  // Match an already-scheduled (possibly clamped) alarm without resetting it.
  const when = Math.max(now + BADGE_ROTATION_MS, nextAt);
  if (alarm && alarm.scheduledTime >= nextAt && alarm.scheduledTime <= when + BADGE_ROTATION_MS)
    return;
  await browserApi.alarms.create(TOOLBAR_BADGE_ALARM, { when });
}

async function updateActionIcon(
  icon: CurrentWeather["icon"],
  warning: WeatherWarning | null
): Promise<void> {
  const weatherPath = weatherIconAssetPath(icon);
  const paths = warning
    ? [toolbarWarningIconAssetPath(warning), GENERIC_WARNING_ICON, weatherPath]
    : [weatherPath];
  for (const path of paths) {
    if (!path) continue;
    try {
      await browserApi.action.setIcon({ path });
      return;
    } catch {
      // A missing or unsupported bundled icon must not block badge/title updates.
    }
  }
  try {
    await browserApi.action.setIcon({ path: DEFAULT_ACTION_ICON });
  } catch {
    // The manifest supplies the default action icon even if the action API fails.
  }
}

export async function sendTestNotification(language: Language): Promise<NotificationTestResult> {
  const copy = notificationCopy(language);
  const id = await createTestNotification(copy.testTitle, copy.testMessage);
  const activeNotifications = await browserApi.notifications.getAll();
  return {
    id,
    permission: "unknown",
    visibleInChrome: Boolean(activeNotifications[id])
  };
}

export function getHighestPriorityWarning(warnings: WeatherWarning[] = []): WeatherWarning | null {
  if (!warnings.length) return null;
  return [...warnings].sort((a, b) => b.priority - a.priority)[0] ?? null;
}

export function getSignalWarnings(warnings: WeatherWarning[] = []): WeatherWarning[] {
  return warnings.filter((warning) => warning.type !== "other");
}

export function getActionBadgeWarnings(
  warnings: WeatherWarning[] = [],
  selectedCategories: BadgeWarningCategory[] = DEFAULT_BADGE_WARNING_CATEGORIES
): WeatherWarning[] {
  const selected = new Set(selectedCategories);
  return getSignalWarnings(warnings).filter((warning) => {
    const category = badgeWarningCategory(warning.type);
    return category != null && selected.has(category);
  });
}

export function formatActionBadgeText(
  badgeMode: Settings["badgeMode"],
  warningBadge: string,
  temperatureBadge: string,
  humidityBadge = "",
  phase: BadgePhase = "temperature"
): string {
  if (badgeMode === "off") return "";
  if (badgeMode === "warning") return warningBadge.slice(0, 4);
  if (badgeMode === "temperature") return temperatureBadge;
  if (badgeMode === "humidity") return humidityBadge;
  return phase === "humidity"
    ? humidityBadge || temperatureBadge
    : temperatureBadge || humidityBadge;
}

export function badgeBackgroundColor(warningBadge: string): string {
  if (isThunderstormBadge(warningBadge)) return "#ffd84d";
  if (warningBadge) return "#ffffff";
  return "#2f5f98";
}

export function badgeTextColor(warningBadge: string): string {
  if (isThunderstormBadge(warningBadge)) return "#111111";
  if (warningBadge === "紅") return "#df1d1d";
  if (warningBadge === "黃") return "#f2a900";
  if (warningBadge === "黑") return "#111111";
  if (isTyphoonBadge(warningBadge)) return "#111111";
  if (warningBadge) return "#b42318";
  return "#ffffff";
}

function isThunderstormBadge(warningBadge: string): boolean {
  return warningBadge === "雷" || warningBadge === "TS";
}

function isTyphoonBadge(warningBadge: string): boolean {
  return ["T1", "T3", "T8", "T9", "T10"].includes(warningBadge.toUpperCase());
}

export function formatWarningBadgeForLanguage(
  warning: Pick<WeatherWarning, "badge" | "code" | "type">,
  language: Language
): string {
  if (language !== "en") {
    if (language === "sc" && warning.badge === "熱") return "热";
    if (language === "sc" && warning.badge === "海嘯") return "海啸";
    return warning.badge;
  }

  if (warning.type === "rain-black") return "Blk";
  if (warning.type === "rain-red") return "Red";
  if (warning.type === "rain-amber") return "Amb";
  if (warning.type === "thunderstorm") return "TS";
  if (warning.type === "landslip") return "LS";
  if (warning.type === "flooding") return "Fld";
  if (warning.type === "monsoon") return "Mon";
  if (warning.type === "frost") return "Frst";
  if (warning.type === "fire-yellow" || warning.type === "fire-red") return "Fire";
  if (warning.type === "heat") return "Hot";
  if (warning.type === "cold") return "Cold";
  if (warning.type === "tsunami") return "Tsu";
  if (warning.type === "typhoon" && warning.badge) return warning.badge;

  return warning.code.replace(/^W/, "").slice(0, 4);
}

interface NormalizeWeatherInput {
  current: HkoCurrent;
  forecast: HkoForecast;
  latestUv?: LatestUvIndex | null;
  tropicalCyclones?: TropicalCyclone[];
  warnsum: HkoWarnsum;
  warningInfo: HkoWarningInfo;
  settings: Pick<Settings, "language">;
  fetchedAt: string;
  stale: boolean;
  error: WeatherError | null;
}

export interface NotificationTestResult {
  id: string;
  permission: string;
  visibleInChrome: boolean;
}

export function normalizeWeather({
  current,
  forecast,
  latestUv,
  tropicalCyclones = [],
  warnsum,
  warningInfo,
  settings,
  fetchedAt,
  stale,
  error
}: NormalizeWeatherInput): WeatherData {
  const warnings = normalizeWarnings(warnsum, warningInfo);
  return {
    language: settings.language,
    fetchedAt,
    stale,
    error,
    current: normalizeCurrentWeather(current, warnings, settings, latestUv),
    forecast: normalizeForecast(forecast),
    tropicalCyclones,
    warnings,
    warningInfo: normalizeWarningInfo(warningInfo)
  };
}

function normalizeCurrentWeather(
  current: HkoCurrent,
  warnings: WeatherWarning[],
  settings: Pick<Settings, "language">,
  latestUv: LatestUvIndex | null = null
): CurrentWeather {
  const rhrreadUv = current.uvindex?.data?.[0];
  const uvIndex = latestUv?.value ?? rhrreadUv?.value ?? null;
  const humidityReading = current.humidity?.data?.find((item) => typeof item.value === "number");

  return {
    temperature: firstNumber(current.temperature?.data, "value"),
    temperatures: stationReadings(current.temperature?.data),
    humidity: firstNumber(current.humidity?.data, "value"),
    humidityPlace: typeof humidityReading?.place === "string" ? humidityReading.place : undefined,
    humidities: stationReadings(current.humidity?.data),
    uvIndex,
    uvDesc: latestUv
      ? uvIndexDescription(latestUv.value, settings.language)
      : (rhrreadUv?.desc ?? ""),
    rainfall: maxNumber(current.rainfall?.data, "max"),
    icon: current.icon?.[0] ?? null,
    tips: asStringArray(current.specialWxTips),
    warningMessages: asStringArray(current.warningMessage),
    forecast: current.forecastDesc || current.generalSituation || "",
    warningSummary: warnings.map((warning) => warning.name).join(", ")
  };
}

function uvIndexDescription(value: number, language: Language): string {
  const band =
    value < 3
      ? "low"
      : value < 6
        ? "moderate"
        : value < 8
          ? "high"
          : value < 11
            ? "veryHigh"
            : "extreme";

  const labels: Record<typeof band, Record<Language, string>> = {
    low: { en: "Low", sc: "低", tc: "低" },
    moderate: { en: "Moderate", sc: "中等", tc: "中等" },
    high: { en: "High", sc: "高", tc: "高" },
    veryHigh: { en: "Very High", sc: "甚高", tc: "甚高" },
    extreme: { en: "Extreme", sc: "极高", tc: "極高" }
  };

  return labels[band][language];
}

function normalizeForecast(forecast: HkoForecast): ForecastDay[] {
  return asArray(forecast.weatherForecast)
    .slice(0, 9)
    .map<ForecastDay>((item) => ({
      date: item.forecastDate || "",
      weekday: item.week || "",
      icon: item.ForecastIcon ?? null,
      minTemp: item.forecastMintemp?.value ?? null,
      maxTemp: item.forecastMaxtemp?.value ?? null,
      humidity: formatHumidityRange(item),
      text: item.forecastWeather || "",
      wind: item.forecastWind || ""
    }));
}

function normalizeWarningInfo(warningInfo: HkoWarningInfo): WarningInfo[] {
  return asArray(warningInfo.details).map<WarningInfo>((item) => ({
    code: item.warningStatementCode || "",
    name: item.subtype || item.warningStatementCode || "",
    contents: asStringArray(item.contents).join("\n"),
    issueTime: item.issueTime || "",
    updateTime: item.updateTime || "",
    expireTime: item.expireTime || ""
  }));
}

function warningSummaryFingerprint(warnsum: HkoWarnsum): string {
  const entries = Object.entries(warnsum)
    .filter(([, item]) => !isCancelledWarning(item))
    .map(([key, item]) => [
      item.code || key,
      item.name || "",
      item.issueTime || "",
      item.updateTime || "",
      item.expireTime || ""
    ])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return JSON.stringify(entries);
}

function warningFingerprintFromCachedWarnings(warnings: WeatherWarning[]): string {
  return JSON.stringify(
    warnings
      .map((warning) => [
        warning.code,
        warning.name,
        warning.issueTime,
        warning.updateTime,
        warning.expireTime
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  );
}

function cachedWarningInfoAsHko(warningInfo: WarningInfo[]): HkoWarningInfo {
  return {
    details: warningInfo.map((info) => ({
      contents: info.contents ? [info.contents] : [],
      expireTime: info.expireTime,
      issueTime: info.issueTime,
      subtype: info.name,
      updateTime: info.updateTime,
      warningStatementCode: info.code
    }))
  };
}

function normalizeWarnings(
  warnsum: HkoWarnsum = {},
  warningInfo: HkoWarningInfo = {}
): WeatherWarning[] {
  const infoByCode = new Map(
    asArray(warningInfo.details).map((item) => [item.warningStatementCode, item])
  );

  return Object.entries(warnsum)
    .filter(([, item]) => !isCancelledWarning(item))
    .map<WeatherWarning>(([code, item]) => {
      const warningCode = item.code || code;
      const info = infoByCode.get(code);
      const warningName = [item.type, item.name || info?.subtype || ""].filter(Boolean).join("");
      const type = warningType(warningCode, warningName);
      return {
        code: warningCode,
        type,
        name: item.name || info?.subtype || code,
        badge: warningBadge(warningCode, warningName),
        priority: warningPriority(warningCode),
        issueTime: item.issueTime || info?.issueTime || "",
        updateTime: item.updateTime || info?.updateTime || "",
        expireTime: item.expireTime || info?.expireTime || "",
        contents: asStringArray(info?.contents).join("\n")
      };
    })
    .sort((a, b) => b.priority - a.priority);
}

function isCancelledWarning(item: HkoWarnsum[keyof HkoWarnsum]): boolean {
  return item.actionCode?.toUpperCase() === "CANCEL";
}

async function recordSliceError(
  slice: WeatherSliceName,
  error: unknown,
  language: Language,
  generation: number
): Promise<WeatherData> {
  const failedAt = new Date().toISOString();
  const { next } = await updateWeatherCache((cached) => {
    if (!isLatestSliceRefresh(slice, generation)) {
      return cached ?? createEmptyWeatherData(language);
    }
    if (!cached || cached.language !== language) throw error;
    const base = cacheForLanguage(cached, language);
    const previousState = base.sliceStates?.[slice];
    return withWeatherSliceState(base, slice, {
      fetchedAt: previousState?.fetchedAt ?? null,
      stale: true,
      error: {
        message: errorMessage(error, "Unable to update weather data."),
        at: failedAt
      }
    });
  });
  return next;
}

function beginSliceRefresh(slice: WeatherSliceName): number {
  const generation = sliceRefreshGenerations[slice] + 1;
  sliceRefreshGenerations[slice] = generation;
  return generation;
}

function isLatestSliceRefresh(slice: WeatherSliceName, generation: number): boolean {
  return sliceRefreshGenerations[slice] === generation;
}

async function latestCacheOrThrow(error: unknown): Promise<WeatherData> {
  const cached = await getCachedWeather();
  if (cached) return cached;
  throw error;
}

function cacheForLanguage(cached: WeatherData | null, language: Language): WeatherData {
  return cached?.language === language ? cached : createEmptyWeatherData(language);
}

async function reconcileWarningNotifications(
  previous: WeatherData | null,
  next: WeatherData,
  settings: Settings
): Promise<void> {
  const copy = notificationCopy(settings.language);
  const selectedCategories = new Set(settings.notifyWarningCategories);
  const previousCodes = new Set(previous?.warnings.map((item) => item.code) ?? []);
  const nextCodes = new Set(next.warnings.map((item) => item.code));

  if (settings.notifyIssued) {
    for (const warning of next.warnings) {
      if (!previousCodes.has(warning.code) && shouldNotifyWarning(warning, selectedCategories)) {
        await notify(copy.warningIssuedTitle, warning.name);
      }
    }
  }

  if (settings.notifyCancelled && previous?.warnings.length) {
    for (const warning of previous.warnings) {
      if (!nextCodes.has(warning.code) && shouldNotifyWarning(warning, selectedCategories)) {
        await notify(copy.warningCancelledTitle, warning.name);
      }
    }
  }

  const previousByCode = new Map(previous?.warnings.map((item) => [item.code, item]) ?? []);
  for (const warning of next.warnings) {
    const old = previousByCode.get(warning.code);
    if (!old) continue;

    if (
      settings.notifyExtended &&
      warning.expireTime &&
      old.expireTime &&
      warning.expireTime !== old.expireTime &&
      shouldNotifyWarning(warning, selectedCategories)
    ) {
      await notify(copy.warningExtendedTitle, warning.name);
    } else if (
      settings.notifyUpdated &&
      warning.updateTime &&
      old.updateTime &&
      warning.updateTime !== old.updateTime &&
      shouldNotifyWarning(warning, selectedCategories)
    ) {
      await notify(copy.warningUpdatedTitle, warning.name);
    }
  }
}

function shouldNotifyWarning(
  warning: WeatherWarning,
  selectedCategories: Set<NotificationWarningCategory>
): boolean {
  return selectedCategories.has(warningCategory(warning.type));
}

function warningCategory(type: WarningType): NotificationWarningCategory {
  if (type === "fire-yellow" || type === "fire-red") return "fire";
  return type;
}

function badgeWarningCategory(type: WarningType): BadgeWarningCategory | null {
  const category = warningCategory(type);
  return category === "other" ? null : category;
}

async function notify(title: string, message: string): Promise<void> {
  try {
    await createNotification(title, message);
  } catch {
    // Notifications may be unavailable in some extension contexts.
  }
}

async function createNotification(title: string, message: string): Promise<void> {
  await browserApi.notifications.create({
    type: "basic",
    title,
    message,
    iconUrl: browserApi.runtime.getUrl("assets/generated/weather-mark-128.png")
  });
}

async function createTestNotification(title: string, message: string): Promise<string> {
  return browserApi.notifications.createWithId("hk-weather-alerts-test", {
    type: "basic",
    title,
    message,
    iconUrl: browserApi.runtime.getUrl("assets/generated/weather-mark-128.png"),
    priority: 2,
    requireInteraction: true
  });
}

async function fetchHkoJson<T>(url: string, schema: { parse: (value: unknown) => T }): Promise<T> {
  return fetchHko(url, { readResponse: async (response) => schema.parse(await response.json()) });
}

async function fetchLatestUv(language: Language): Promise<LatestUvIndex | null> {
  return parseLatestUvCsv(await fetchHkoText(LATEST_UV_URLS[language]));
}

export function parseLatestUvCsv(text: string): LatestUvIndex | null {
  const normalized = text.replace(/^\uFEFF/, "").trim();
  if (!normalized) return null;

  const match = normalized.match(/(\d{12})\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*$/);
  if (!match) return null;

  const value = Number(match[2]);
  if (!Number.isFinite(value)) return null;

  return {
    updatedAt: match[1] ?? "",
    value
  };
}

/** Normalizes official rhrread station readings for the regional dashboard only. */
export function parseRegionalStations(
  value: unknown
): RegionalDatasetEnvelope<RegionalStationsData> | null {
  let raw: HkoCurrent;
  try {
    raw = hkoCurrentSchema.parse(value);
  } catch {
    return null;
  }
  const temperatureData = raw.temperature?.data;
  if (!temperatureData?.length) return null;

  const temperatures: Record<string, number> = {};
  for (const item of temperatureData) {
    if (
      typeof item.place === "string" &&
      typeof item.value === "number" &&
      Number.isFinite(item.value)
    ) {
      temperatures[item.place] = item.value;
    }
  }
  const rainfallByDistrict: RegionalStationsData["rainfallByDistrict"] = {};
  for (const item of raw.rainfall?.data ?? []) {
    if (
      typeof item.place === "string" &&
      typeof item.max === "number" &&
      Number.isFinite(item.max)
    ) {
      rainfallByDistrict[item.place] = {
        max: item.max,
        main: item.main === "TRUE" || item.main === true
      };
    }
  }
  const humidityByPlace: Record<string, number> = {};
  for (const item of raw.humidity?.data ?? []) {
    if (
      typeof item.place === "string" &&
      typeof item.value === "number" &&
      Number.isFinite(item.value)
    ) {
      humidityByPlace[item.place] = item.value;
    }
  }
  const sourceTime = raw.temperature?.recordTime ?? raw.rainfall?.endTime ?? raw.updateTime ?? null;
  return {
    sourceTime: validRegionalIsoTime(sourceTime),
    data: {
      temperatures,
      rainfallByDistrict,
      humidityByPlace,
      rainfallInterval: {
        start: validRegionalIsoTime(raw.rainfall?.startTime),
        end: validRegionalIsoTime(raw.rainfall?.endTime)
      }
    }
  };
}

/** Official hourlyRainfall.php: past 1 hour at automatic weather stations; "M" means missing. */
export function parseHourlyRainfall(
  value: unknown
): RegionalDatasetEnvelope<RegionalRainfallData> | null {
  let raw: ReturnType<typeof hkoHourlyRainfallSchema.parse>;
  try {
    raw = hkoHourlyRainfallSchema.parse(value);
  } catch {
    return null;
  }
  const sourceTime = validRegionalIsoTime(raw.obsTime);
  if (!sourceTime || !raw.hourlyRainfall?.length) return null;

  const byStation: Record<string, number | null> = {};
  for (const item of raw.hourlyRainfall) {
    if (!item.automaticWeatherStation) continue;
    if (item.unit && item.unit.trim().toLowerCase() !== "mm") {
      byStation[item.automaticWeatherStation] = null;
      continue;
    }
    byStation[item.automaticWeatherStation] = parseOptionalRainfallValue(item.value);
  }
  return { sourceTime, data: { byStation } };
}

function parseOptionalRainfallValue(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : null;
}

/** HKO AWS website latestReadings_AWS1_v2.txt: station-code RH readings and HKT header time. */
export function parseAwsLatestReadings(
  text: string
): RegionalDatasetEnvelope<RegionalHumidityData> | null {
  const normalized = text.replace(/^\uFEFF/, "").trim();
  if (!normalized) return null;
  const lines = normalized.split(/\r?\n/);
  const timeMatch = lines[0]?.match(
    /Latest readings recorded at (\d{1,2}):(\d{2}) Hong Kong Time (\d{1,2}) ([A-Za-z]+) (\d{4})/i
  );
  if (!timeMatch) return null;
  const month = monthNumber(timeMatch[4] ?? "");
  if (!month) return null;
  const hour = timeMatch[1]?.padStart(2, "0");
  const day = timeMatch[3]?.padStart(2, "0");
  const sourceTime = `${timeMatch[5]}-${month}-${day}T${hour}:${timeMatch[2]}:00+08:00`;
  if (!Number.isFinite(Date.parse(sourceTime))) return null;

  const header = lines[1]?.split(",").map((cell) => cell.trim().toUpperCase()) ?? [];
  const stnIndex = header.indexOf("STN");
  const rhIndex = header.indexOf("RH");
  if (stnIndex < 0 || rhIndex < 0) return null;

  const byCode: Record<string, number | null> = {};
  for (const line of lines.slice(2)) {
    const cells = line.split(",").map((cell) => cell.trim());
    const code = cells[stnIndex]?.toUpperCase();
    if (!code || !/^[A-Z0-9]+$/.test(code)) continue;
    const value = cells[rhIndex];
    byCode[code] = parseOptionalHumidityValue(value);
  }
  if (!Object.keys(byCode).length) return null;
  return { sourceTime, data: { byCode } };
}

function parseOptionalHumidityValue(value: string | undefined): number | null {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 100 ? number : null;
}

function monthNumber(name: string): string | null {
  const months = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december"
  ];
  const index = months.indexOf(name.toLowerCase());
  return index < 0 ? null : String(index + 1).padStart(2, "0");
}

function validRegionalIsoTime(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

interface TropicalCycloneListEntry {
  id: string;
  englishName: string;
  chineseName: string;
  trackDataUrl: string;
}

interface TropicalCyclonePositionInfo {
  directionFromHongKong: string | null;
  distanceKm: number | null;
  intensityCode: string | null;
  latitude: number | null;
  longitude: number | null;
  maxWindKmh: number | null;
  observedAtHkt: string | null;
}

export function parseTropicalCycloneList(script: string): TropicalCycloneListEntry[] {
  return extractXmlBlocks(script, "TropicalCyclone")
    .map((block) => {
      const id = extractXmlText(block, "TropicalCycloneID");
      const englishName = extractXmlText(block, "TropicalCycloneEnglishName");
      const chineseName = extractXmlText(block, "TropicalCycloneChineseName");
      const trackDataUrl = normalizeHkoOpenDataUrl(extractXmlText(block, "TropicalCycloneURL"));
      if (!id || !englishName || !chineseName || !trackDataUrl) return null;
      return {
        id,
        englishName,
        chineseName,
        trackDataUrl
      };
    })
    .filter((entry): entry is TropicalCycloneListEntry => Boolean(entry));
}

export function parseTropicalCycloneTrack(text: string): TropicalCyclonePositionInfo | null {
  const analysis = extractXmlBlock(text, "AnalysisInformation");
  if (!analysis) return null;

  const latitude = parseCoordinate(extractXmlText(analysis, "Latitude"), 90);
  const longitude = parseCoordinate(extractXmlText(analysis, "Longitude"), 180);
  const position = tropicalCyclonePositionFromHongKong(latitude, longitude);

  return {
    directionFromHongKong: position.directionFromHongKong,
    distanceKm: position.distanceKm,
    intensityCode: tropicalCycloneIntensityCode(extractXmlText(analysis, "Intensity")),
    latitude,
    longitude,
    maxWindKmh: parseMaximumWind(extractXmlText(analysis, "MaximumWind")),
    observedAtHkt: parseOpenDataTimeToHkt(extractXmlText(analysis, "Time"))
  };
}

export function tropicalCycloneIntensityLabel(
  code: string | null,
  language: Language
): string | null {
  const normalized = normalizedString(code)?.toUpperCase();
  if (!normalized) return null;

  return TROPICAL_CYCLONE_INTENSITY_LABELS[normalized]?.[language] ?? normalized;
}

export function tropicalCycloneDirectionLabel(
  direction: string | null,
  language: Language
): string | null {
  const normalized = normalizedString(direction)?.toUpperCase();
  if (!normalized) return null;

  const labels: Record<string, Record<Language, string>> = {
    E: { en: "east", sc: "东", tc: "東" },
    ENE: { en: "east-northeast", sc: "东北偏东", tc: "東北偏東" },
    ESE: { en: "east-southeast", sc: "东南偏东", tc: "東南偏東" },
    N: { en: "north", sc: "北", tc: "北" },
    NE: { en: "northeast", sc: "东北", tc: "東北" },
    NNE: { en: "north-northeast", sc: "东北偏北", tc: "東北偏北" },
    NNW: { en: "north-northwest", sc: "西北偏北", tc: "西北偏北" },
    NW: { en: "northwest", sc: "西北", tc: "西北" },
    S: { en: "south", sc: "南", tc: "南" },
    SE: { en: "southeast", sc: "东南", tc: "東南" },
    SSE: { en: "south-southeast", sc: "东南偏南", tc: "東南偏南" },
    SSW: { en: "south-southwest", sc: "西南偏南", tc: "西南偏南" },
    SW: { en: "southwest", sc: "西南", tc: "西南" },
    W: { en: "west", sc: "西", tc: "西" },
    WNW: { en: "west-northwest", sc: "西北偏西", tc: "西北偏西" },
    WSW: { en: "west-southwest", sc: "西南偏西", tc: "西南偏西" }
  };

  return labels[normalized]?.[language] ?? normalized;
}

export function selectPrimaryTropicalCyclone(cyclones: TropicalCyclone[]): TropicalCyclone | null {
  if (!cyclones.length) return null;
  return sortTropicalCyclones(cyclones)[0] ?? null;
}

async function fetchTropicalCyclones(language: Language): Promise<TropicalCyclone[]> {
  const listText = await fetchHkoText(TROPICAL_CYCLONE_LIST_URL);
  const xml = listText.trim().replace(/^<\?xml[\s\S]*?\?>\s*/i, "");
  if (/^<TropicalCycloneList\s*\/>$/i.test(xml)) return [];
  const root = xml.match(/^<TropicalCycloneList(?:\s[^>]*)?>([\s\S]*)<\/TropicalCycloneList>$/i);
  if (!root) {
    throw new Error("Invalid HKO tropical cyclone list data.");
  }
  const contents = (root[1] ?? "").replace(/<!--[\s\S]*?-->/g, "");
  const blocks = extractXmlBlocks(contents, "TropicalCyclone");
  const list = parseTropicalCycloneList(contents);
  const remainder = contents.replace(/<TropicalCyclone>[\s\S]*?<\/TropicalCyclone>/gi, "").trim();
  if (remainder || blocks.length !== list.length) {
    throw new Error("Invalid HKO tropical cyclone list data.");
  }
  if (!list.length) return [];

  const cyclones = await Promise.all(list.map((entry) => fetchTropicalCyclone(entry, language)));

  return sortTropicalCyclones(cyclones);
}

async function fetchTropicalCyclone(
  entry: TropicalCycloneListEntry,
  language: Language
): Promise<TropicalCyclone> {
  const position = parseTropicalCycloneTrack(await fetchHkoText(entry.trackDataUrl));
  if (!position) throw new Error("Invalid HKO tropical cyclone track data.");

  const classification = tropicalCycloneIntensityLabel(position.intensityCode, language);
  const sourceName = language === "en" ? entry.englishName : entry.chineseName;
  const name = isGenericTropicalCycloneName(sourceName, classification) ? "" : sourceName;
  const description = formatOpenDataTropicalCycloneDescription({
    distanceKm: position.distanceKm,
    directionFromHongKong: position.directionFromHongKong,
    language,
    name: name || classification || text("Tropical cyclone", "熱帶氣旋", language)
  });

  return {
    chineseName: entry.chineseName,
    classification,
    description,
    directionFromHongKong: position.directionFromHongKong,
    distanceKm: position.distanceKm,
    englishName: entry.englishName,
    id: entry.id,
    latitude: position.latitude,
    longitude: position.longitude,
    maxWindKmh: position.maxWindKmh,
    name,
    observedAtHkt: position.observedAtHkt,
    trackMapUrl: `${HKO_ROOT}/wxinfo/currwx/nwp_${entry.id}.png`,
    trackUrl: hkoPageUrl(language, `wxinfo/currwx/tc_pos.htm?tcid=${entry.id}`)
  };
}

function formatOpenDataTropicalCycloneDescription({
  distanceKm,
  directionFromHongKong,
  language,
  name
}: {
  distanceKm: number | null;
  directionFromHongKong: string | null;
  language: Language;
  name: string;
}): string {
  if (distanceKm == null) return "";
  const direction = tropicalCycloneDirectionLabel(directionFromHongKong, language);
  if (language === "en") {
    return direction
      ? `${name} was centred about ${distanceKm} km ${direction} of Hong Kong.`
      : `${name} was centred about ${distanceKm} km from Hong Kong.`;
  }
  if (language === "sc") {
    return direction
      ? `${name}位于香港以${direction}约 ${distanceKm} 公里。`
      : `${name}位于香港约 ${distanceKm} 公里外。`;
  }
  return direction
    ? `${name}位於香港以${direction}約 ${distanceKm} 公里。`
    : `${name}位於香港約 ${distanceKm} 公里外。`;
}

function isGenericTropicalCycloneName(name: string, classification: string | null): boolean {
  const normalizedName = normalizeTropicalCycloneNameForComparison(name);
  if (!normalizedName) return false;
  if (normalizedName === normalizeTropicalCycloneNameForComparison(classification)) return true;

  return Object.values(TROPICAL_CYCLONE_INTENSITY_LABELS).some((labels) =>
    Object.values(labels).some(
      (label) => normalizedName === normalizeTropicalCycloneNameForComparison(label)
    )
  );
}

function normalizeTropicalCycloneNameForComparison(value: string | null): string {
  return normalizedString(value)?.toLocaleLowerCase().replace(/\s+/g, " ") ?? "";
}

function tropicalCycloneIntensityCode(value: string): string | null {
  const normalized = normalizedString(value)?.toUpperCase().replace(/\s+/g, " ");
  if (!normalized) return null;

  const labels: Record<string, string> = {
    "LOW PRESSURE AREA OR EXTRATROPICAL LOW": "LOW",
    "EXTRATROPICAL LOW": "LOW",
    "LOW PRESSURE AREA": "LOW",
    LOW: "LOW",
    "SEVERE TROPICAL STORM": "STS",
    STS: "STS",
    "SEVERE TYPHOON": "ST",
    ST: "ST",
    "SUPER TYPHOON": "SUPERT",
    SUPERT: "SUPERT",
    "TROPICAL DEPRESSION": "TD",
    TD: "TD",
    "TROPICAL STORM": "TS",
    TS: "TS",
    TYPHOON: "T",
    T: "T"
  };

  return labels[normalized] ?? normalized;
}

function parseMaximumWind(value: string): number | null {
  return normalizedNumber(value.match(/-?\d+(?:\.\d+)?/)?.[0]);
}

function parseCoordinate(value: string, maxAbsValue: number): number | null {
  const match = normalizedString(value)?.match(/^(-?\d+(?:\.\d+)?)([NSEW])?$/i);
  if (!match) return null;
  const number = Number(match[1]);
  if (!Number.isFinite(number)) return null;
  if (Math.abs(number) > maxAbsValue) return null;
  const hemisphere = match[2]?.toUpperCase();
  return hemisphere === "S" || hemisphere === "W" ? -number : number;
}

function parseOpenDataTimeToHkt(value: string): string | null {
  const normalized = normalizedString(value);
  if (!normalized) return null;
  const timestamp = new Date(normalized).getTime();
  if (!Number.isFinite(timestamp)) return null;
  const hkt = new Date(timestamp + 8 * 60 * 60 * 1000);
  const year = hkt.getUTCFullYear();
  const month = String(hkt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(hkt.getUTCDate()).padStart(2, "0");
  const hour = String(hkt.getUTCHours()).padStart(2, "0");
  return `${year}${month}${day}${hour}`;
}

function tropicalCyclonePositionFromHongKong(
  latitude: number | null,
  longitude: number | null
): Pick<TropicalCyclonePositionInfo, "directionFromHongKong" | "distanceKm"> {
  if (latitude == null || longitude == null) {
    return { directionFromHongKong: null, distanceKm: null };
  }

  const earthRadiusKm = 6371;
  const lat1 = degreesToRadians(HONG_KONG_OBSERVATORY_LATITUDE);
  const lon1 = degreesToRadians(HONG_KONG_OBSERVATORY_LONGITUDE);
  const lat2 = degreesToRadians(latitude);
  const lon2 = degreesToRadians(longitude);
  const deltaLat = lat2 - lat1;
  const deltaLon = lon2 - lon1;
  const haversine =
    Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  const distance = 2 * earthRadiusKm * Math.asin(Math.sqrt(haversine));
  const bearing =
    (radiansToDegrees(
      Math.atan2(
        Math.sin(deltaLon) * Math.cos(lat2),
        Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon)
      )
    ) +
      360) %
    360;

  return {
    directionFromHongKong: compassDirection(bearing),
    distanceKm: Math.round(distance / 10) * 10
  };
}

function compassDirection(bearing: number): string {
  const directions = [
    "N",
    "NNE",
    "NE",
    "ENE",
    "E",
    "ESE",
    "SE",
    "SSE",
    "S",
    "SSW",
    "SW",
    "WSW",
    "W",
    "WNW",
    "NW",
    "NNW"
  ];
  return directions[Math.round(bearing / 22.5) % directions.length] ?? "N";
}

function degreesToRadians(value: number): number {
  return (value * Math.PI) / 180;
}

function radiansToDegrees(value: number): number {
  return (value * 180) / Math.PI;
}

async function fetchHkoText(url: string): Promise<string> {
  return fetchHko(url, { readResponse: (response) => response.text() });
}

function sortTropicalCyclones(cyclones: TropicalCyclone[]): TropicalCyclone[] {
  return cyclones
    .map((cyclone, index) => ({ cyclone, index }))
    .sort((a, b) => {
      if (a.cyclone.distanceKm != null && b.cyclone.distanceKm != null) {
        return a.cyclone.distanceKm - b.cyclone.distanceKm;
      }
      if (a.cyclone.distanceKm != null) return -1;
      if (b.cyclone.distanceKm != null) return 1;
      return a.index - b.index;
    })
    .map(({ cyclone }) => cyclone);
}

function normalizedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (isMissingHkoValue(trimmed)) return null;
  return trimmed;
}

function normalizedNumber(value: unknown): number | null {
  const raw = typeof value === "number" ? String(value) : typeof value === "string" ? value : null;
  const normalized = normalizedString(raw);
  if (!normalized) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function isMissingHkoValue(value: string): boolean {
  return value === "" || value === "--" || value === "-99" || value === "-9999" || value === "999";
}

function extractXmlBlocks(xml: string, tagName: string): string[] {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...xml.matchAll(new RegExp(`<${escaped}>[\\s\\S]*?</${escaped}>`, "gi"))].map(
    (match) => match[0]
  );
}

function extractXmlBlock(xml: string, tagName: string): string {
  return extractXmlBlocks(xml, tagName)[0] ?? "";
}

function extractXmlText(xml: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(new RegExp(`<${escaped}>\\s*([\\s\\S]*?)\\s*</${escaped}>`, "i"));
  return decodeXmlEntities(match?.[1] ?? "").trim();
}

function normalizeHkoOpenDataUrl(value: string): string {
  const normalized = normalizedString(value);
  if (!normalized) return "";
  if (normalized.startsWith("http://www.weather.gov.hk/")) {
    return `https://${normalized.slice("http://".length)}`;
  }
  if (normalized.startsWith("https://www.weather.gov.hk/")) return normalized;
  if (normalized.startsWith("/")) return `${HKO_OPEN_DATA_ROOT}${normalized}`;
  return normalized;
}

function decodeXmlEntities(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function toHkoLang(language: Language): Language {
  if (language === "en") return "en";
  if (language === "sc") return "sc";
  return "tc";
}

function warningPriority(code: string): number {
  const normalized = code.toUpperCase();
  if (normalized.includes("10")) return 100;
  if (normalized.includes("9")) return 95;
  if (normalized.includes("8")) return 90;
  if (normalized.includes("RAIN") && normalized.includes("B")) return 86;
  if (normalized.includes("RAIN") && normalized.includes("R")) return 82;
  if (normalized === "WL") return 78;
  if (normalized.includes("MSGNL")) return 74;
  if (normalized.includes("TC")) return 70;
  if (normalized.includes("FNTSA") || normalized.includes("FLOOD")) return 58;
  if (normalized.includes("TS")) return 60;
  if (normalized.includes("FROST")) return 55;
  if (normalized.includes("FIRE")) return 53;
  if (normalized.includes("HOT")) return 50;
  if (normalized.includes("COLD")) return 45;
  if (normalized.includes("TMW")) return 88;
  return 20;
}

function warningBadge(code: string, name: string): string {
  const value = `${code} ${name}`.toUpperCase();
  if (value.includes("WRAINB")) return "黑";
  if (value.includes("WRAINR")) return "紅";
  if (value.includes("WRAINA")) return "黃";
  if (value.includes("10")) return "T10";
  if (value.includes("9")) return "T9";
  if (value.includes("8")) return "T8";
  if (value.includes("3")) return "T3";
  if (value.includes("1")) return "T1";
  if (isLandslipWarning(code, name)) return "山";
  if (isFloodingWarning(code, name)) return "水";
  if (isMonsoonWarning(code, name)) return "季";
  if (isFrostWarning(code, name)) return "霜";
  if (isFireDangerWarning(code, name)) return "火";
  if (isTsunamiWarning(code, name)) return "海嘯";
  if (value.includes("BLACK") || value.includes("黑")) return "黑";
  if (value.includes("RED") || value.includes("紅")) return "紅";
  if (value.includes("AMBER") || value.includes("黃")) return "黃";
  if (isThunderstormWarning(code, name)) return "雷";
  if (value.includes("HOT") || value.includes("熱")) return "熱";
  if (value.includes("COLD") || value.includes("冷")) return "冷";
  return code.replace(/^W/, "").slice(0, 3);
}

function warningType(code: string, name: string): WarningType {
  const value = `${code} ${name}`.toUpperCase();
  if (value.includes("WRAINB")) return "rain-black";
  if (value.includes("WRAINR")) return "rain-red";
  if (value.includes("WRAINA")) return "rain-amber";
  if (isLandslipWarning(code, name)) return "landslip";
  if (isFloodingWarning(code, name)) return "flooding";
  if (isMonsoonWarning(code, name)) return "monsoon";
  if (isFrostWarning(code, name)) return "frost";
  if (isYellowFireDangerWarning(code, name)) return "fire-yellow";
  if (isRedFireDangerWarning(code, name)) return "fire-red";
  if (isTsunamiWarning(code, name)) return "tsunami";
  if (
    value.includes("TC") ||
    value.includes("TROPICAL") ||
    value.includes("颱") ||
    value.includes("風")
  ) {
    return "typhoon";
  }
  if (value.includes("BLACK") || value.includes("黑")) return "rain-black";
  if (value.includes("RED") || value.includes("紅")) return "rain-red";
  if (value.includes("AMBER") || value.includes("黃")) return "rain-amber";
  if (isThunderstormWarning(code, name)) {
    return "thunderstorm";
  }
  if (value.includes("HOT") || value.includes("熱")) return "heat";
  if (value.includes("COLD") || value.includes("冷")) return "cold";
  return "other";
}

function isThunderstormWarning(code: string, name: string): boolean {
  const normalizedCode = code.toUpperCase();
  const normalizedName = name.toUpperCase();
  return (
    normalizedCode === "WTS" ||
    normalizedCode.startsWith("WTS_") ||
    normalizedName.includes("THUNDER") ||
    normalizedName.includes("雷暴")
  );
}

function isLandslipWarning(code: string, name: string): boolean {
  const normalizedCode = code.toUpperCase();
  const normalizedName = name.toUpperCase();
  return normalizedCode === "WL" || normalizedName.includes("LANDSLIP") || name.includes("山泥");
}

function isFloodingWarning(code: string, name: string): boolean {
  const normalizedCode = code.toUpperCase();
  const normalizedName = name.toUpperCase();
  return (
    normalizedCode === "WFNTSA" ||
    normalizedCode.includes("FLOOD") ||
    normalizedName.includes("FLOOD") ||
    name.includes("水浸")
  );
}

function isMonsoonWarning(code: string, name: string): boolean {
  const normalizedCode = code.toUpperCase();
  const normalizedName = name.toUpperCase();
  return (
    normalizedCode.includes("MSGNL") ||
    normalizedName.includes("MONSOON") ||
    name.includes("季候風") ||
    name.includes("季候风")
  );
}

function isFrostWarning(code: string, name: string): boolean {
  const normalizedCode = code.toUpperCase();
  const normalizedName = name.toUpperCase();
  return (
    normalizedCode === "WFROST" ||
    normalizedName.includes("FROST") ||
    name.includes("霜凍") ||
    name.includes("霜冻")
  );
}

function isFireDangerWarning(code: string, name: string): boolean {
  const normalizedCode = code.toUpperCase();
  const normalizedName = name.toUpperCase();
  return (
    normalizedCode.includes("WFIRE") ||
    normalizedName.includes("FIRE") ||
    name.includes("火災") ||
    name.includes("火灾")
  );
}

function isYellowFireDangerWarning(code: string, name: string): boolean {
  const value = `${code} ${name}`.toUpperCase();
  return (
    isFireDangerWarning(code, name) &&
    (value.includes("YELLOW") ||
      value.includes("WFIREY") ||
      name.includes("黃") ||
      name.includes("黄"))
  );
}

function isRedFireDangerWarning(code: string, name: string): boolean {
  const value = `${code} ${name}`.toUpperCase();
  return (
    isFireDangerWarning(code, name) &&
    (value.includes("RED") ||
      value.includes("WFIRER") ||
      name.includes("紅") ||
      name.includes("红"))
  );
}

function isTsunamiWarning(code: string, name: string): boolean {
  const normalizedCode = code.toUpperCase();
  const normalizedName = name.toUpperCase();
  return (
    normalizedCode === "WTMW" ||
    normalizedName.includes("TSUNAMI") ||
    name.includes("海嘯") ||
    name.includes("海啸")
  );
}

function formatHumidityRange(item: NonNullable<HkoForecast["weatherForecast"]>[number]): string {
  const min = item.forecastMinrh?.value;
  const max = item.forecastMaxrh?.value;
  if (min == null && max == null) return "";
  if (min == null) return `${max}%`;
  if (max == null) return `${min}%`;
  return `${min}-${max}%`;
}

function firstNumber<T extends string>(
  items: Array<Partial<Record<T, number>>> | undefined,
  key: T
): number | null {
  const match = asArray(items).find((item) => typeof item[key] === "number");
  return match?.[key] ?? null;
}

function maxNumber<T extends string>(
  items: Array<Partial<Record<T, number>>> | undefined,
  key: T
): number | null {
  const values = asArray(items)
    .map((item) => item[key])
    .filter((value): value is number => typeof value === "number");
  return values.length ? Math.max(...values) : null;
}

function stationReadings(items: HkoValue[] | undefined): StationReading[] {
  return asArray(items).flatMap((item) =>
    typeof item.place === "string" && typeof item.value === "number"
      ? [{ place: item.place, value: item.value }]
      : []
  );
}

function asArray<T>(value: T[] | null | undefined): T[] {
  if (Array.isArray(value)) return value;
  return [];
}

function asStringArray(value: string | string[] | null | undefined): string[] {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

function text(en: string, tc: string, language: Language): string {
  return language === "en" ? en : tc;
}

function notificationCopy(language: Language): {
  defaultRainArea: string;
  rainAreaSeparator: string;
  rainNowcastTitle: string;
  testMessage: string;
  testTitle: string;
  warningCancelledTitle: string;
  warningExtendedTitle: string;
  warningIssuedTitle: string;
  warningUpdatedTitle: string;
} {
  if (language === "en") {
    return {
      defaultRainArea: "Near Tsim Sha Tsui",
      rainAreaSeparator: ": ",
      rainNowcastTitle: "Rain alert",
      testTitle: "Weather notification test",
      testMessage:
        "Notifications are working. Real alerts are only sent when warning status changes.",
      warningCancelledTitle: "Weather warning cancelled",
      warningExtendedTitle: "Weather warning extended",
      warningIssuedTitle: "Weather warning issued",
      warningUpdatedTitle: "Weather warning updated"
    };
  }

  if (language === "sc") {
    return {
      defaultRainArea: "尖沙咀一带",
      rainAreaSeparator: "：",
      rainNowcastTitle: "降雨提示",
      testTitle: "天气通知测试",
      testMessage: "通知功能正常。真正提示只会在天气警告状态有变化时发出。",
      warningCancelledTitle: "天气警告取消",
      warningExtendedTitle: "天气警告延长",
      warningIssuedTitle: "天气警告发出",
      warningUpdatedTitle: "天气警告更新"
    };
  }

  return {
    defaultRainArea: "尖沙咀一帶",
    rainAreaSeparator: "：",
    rainNowcastTitle: "降雨提示",
    testTitle: "天氣通知測試",
    testMessage: "通知功能正常。真正提示只會在天氣警告狀態有變化時發出。",
    warningCancelledTitle: "天氣警告取消",
    warningExtendedTitle: "天氣警告延長",
    warningIssuedTitle: "天氣警告發出",
    warningUpdatedTitle: "天氣警告更新"
  };
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function formatTemperatureBadge(value: number | null): string {
  return typeof value === "number" && Number.isFinite(value) ? `${Math.round(value)}°` : "";
}

function formatHumidityBadge(value: number | null): string {
  return validHumidity(value) ? `${Math.round(value)}%` : "";
}

function formatActionTitle(
  language: Language,
  locationName: string | null,
  temperatureBadge: string,
  humidityBadge: string,
  humidityPlace: string | null,
  warnings: WeatherWarning[],
  staleWarnings: boolean,
  staleReadings: boolean
): string {
  const copy = {
    tc: {
      app: "香港天氣預報",
      temperature: "氣溫",
      humidity: "相對濕度",
      territory: "全港",
      warnings: "警告",
      staleWarnings: "警告資料可能已過時",
      staleReadings: "上次快取讀數"
    },
    sc: {
      app: "香港天气预报",
      temperature: "气温",
      humidity: "相对湿度",
      territory: "全港",
      warnings: "警告",
      staleWarnings: "警告资料可能已过时",
      staleReadings: "上次缓存读数"
    },
    en: {
      app: "Hong Kong Weather",
      temperature: "temperature",
      humidity: "Relative humidity",
      territory: "territory-wide",
      warnings: "Warnings",
      staleWarnings: "Warning data may be outdated",
      staleReadings: "Cached readings"
    }
  }[language];
  const temperatureLabel = locationName ? `${locationName} ${copy.temperature}` : copy.temperature;
  const humidityLabel = `${copy.humidity} (${humidityPlace || copy.territory})`;
  return [
    copy.app,
    temperatureBadge ? `${temperatureLabel} ${temperatureBadge}` : "",
    humidityBadge ? `${humidityLabel} ${humidityBadge}` : "",
    staleReadings ? copy.staleReadings : "",
    warnings.length
      ? `${copy.warnings}: ${warnings.map((warning) => warning.name).join(", ")}`
      : "",
    staleWarnings ? copy.staleWarnings : ""
  ]
    .filter(Boolean)
    .join(" · ");
}
