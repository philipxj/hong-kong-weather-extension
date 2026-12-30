import { browserApi } from "./browser-api";
import { findLocation } from "./hk-locations";
import { createInFlightTaskRunner } from "./in-flight-task";
import { fetchHko } from "./hko-request";
import type { LocationId } from "./hk-locations";
import type { Language } from "./types";
import {
  parseAwsLatestReadings,
  parseHourlyRainfall,
  parseRegionalStations
} from "./weather-service";

export type RegionalRegion = "all" | "hk-island" | "kowloon" | "new-territories";
export type RegionalDatasetKey = "stations" | "rainfall" | "humidity";

export const REGIONAL_REGIONS: readonly RegionalRegion[] = [
  "all",
  "hk-island",
  "kowloon",
  "new-territories"
];

export const REGIONAL_DATASET_TTL_MS: Record<RegionalDatasetKey, number> = {
  stations: 10 * 60_000,
  rainfall: 10 * 60_000,
  humidity: 5 * 60_000
};

/** Source observation timestamps older than this are never presented as current. */
const REGIONAL_MAX_SOURCE_AGE_MS = 3 * 60 * 60_000;
const REGIONAL_FUTURE_SOURCE_TOLERANCE_MS = 5 * 60_000;
export const REGIONAL_CACHE_KEY = "regionalWeatherCache";

export const REGIONAL_RHRREAD_URLS: Record<Language, string> = {
  tc: "https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc",
  sc: "https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=sc",
  en: "https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=en"
};

export const REGIONAL_HOURLY_RAINFALL_URLS: Record<Language, string> = {
  tc: "https://data.weather.gov.hk/weatherAPI/opendata/hourlyRainfall.php?lang=tc",
  sc: "https://data.weather.gov.hk/weatherAPI/opendata/hourlyRainfall.php?lang=sc",
  en: "https://data.weather.gov.hk/weatherAPI/opendata/hourlyRainfall.php?lang=en"
};

/** HKO website AWS feed; see docs/api.md for provenance and attribution. */
export const REGIONAL_AWS_READINGS_URL =
  "https://www.hko.gov.hk/wxinfo/awsgis/latestReadings_AWS1_v2.txt";

export interface RegionalDatasetEnvelope<T> {
  data: T;
  sourceTime: string | null;
}

export interface RegionalStationsData {
  /** Exact rhrread station name in the active language -> temperature in °C. */
  temperatures: Record<string, number>;
  /** District aggregates from rhrread; kept separate from station rows. */
  rainfallByDistrict: Record<string, { max: number; main: boolean }>;
  rainfallInterval: { start: string | null; end: string | null };
  /** HKO headquarters humidity from rhrread; kept separate from station rows. */
  humidityByPlace: Record<string, number>;
}

export interface RegionalRainfallData {
  /** Exact station name in the active language -> past-hour rainfall in mm, null when unavailable. */
  byStation: Record<string, number | null>;
}

export interface RegionalHumidityData {
  /** HKO AWS station code -> relative humidity in %, null when unavailable. */
  byCode: Record<string, number | null>;
}

export interface RegionalDatasetSlot<T> {
  data: T | null;
  sourceTime: string | null;
  fetchedAt: string | null;
  stale: boolean;
  error: string | null;
}

export interface RegionalWeatherSnapshot {
  language: Language;
  stations: RegionalDatasetSlot<RegionalStationsData>;
  rainfall: RegionalDatasetSlot<RegionalRainfallData>;
  humidity: RegionalDatasetSlot<RegionalHumidityData>;
}

export interface RegionalStationDefinition {
  /** Exact HKO rhrread temperature station name per API language. */
  place: Record<Language, string>;
  /** HKO AWS station code providing relative humidity for the same physical station. */
  awsCode: string;
  region: Exclude<RegionalRegion, "all">;
  /** Existing HONG_KONG_LOCATIONS entry, or null when the station cannot select a district. */
  locationId: LocationId | null;
}

export interface RegionalStationRow {
  place: string;
  districtName: string | null;
  region: Exclude<RegionalRegion, "all">;
  locationId: LocationId | null;
  temperature: number | null | undefined;
  humidity: number | null | undefined;
  rainfall: number | null | undefined;
}

/**
 * The 27 rhrread temperature stations, paired only with their identical HKO AWS station
 * (from https://www.hko.gov.hk/en/wxinfo/awsgis/files/irwip-station-config-aws.js, checked
 * 2026-12-30). `locationId` comes from HONG_KONG_LOCATIONS.temperatureStation; stations without
 * a mapped district are display-only and never silently change the Overview selection.
 */
export const REGIONAL_STATIONS: readonly RegionalStationDefinition[] = [
  def(["香港公園", "香港公园", "Hong Kong Park"], "HKP", "hk-island", "central-western"),
  def(["跑馬地", "跑马地", "Happy Valley"], "HPV", "hk-island", "wan-chai"),
  def(["筲箕灣", "筲箕湾", "Shau Kei Wan"], "SKW", "hk-island", "eastern"),
  def(["黃竹坑", "黄竹坑", "Wong Chuk Hang"], "HKS", "hk-island", "southern"),
  def(["赤柱", "赤柱", "Stanley"], "STY", "hk-island", null),
  def(["京士柏", "京士柏", "King's Park"], "KP", "kowloon", "yau-tsim-mong"),
  def(["深水埗", "深水埗", "Sham Shui Po"], "SSP", "kowloon", "sham-shui-po"),
  def(["九龍城", "九龙城", "Kowloon City"], "KLT", "kowloon", "kowloon-city"),
  def(["黃大仙", "黄大仙", "Wong Tai Sin"], "WTS", "kowloon", "wong-tai-sin"),
  def(["觀塘", "观塘", "Kwun Tong"], "KTG", "kowloon", "kwun-tong"),
  def(["香港天文台", "香港天文台", "Hong Kong Observatory"], "HKO", "kowloon", null),
  def(["啟德跑道公園", "启德跑道公园", "Kai Tak Runway Park"], "SE1", "kowloon", null),
  def(["青衣", "青衣", "Tsing Yi"], "TY1", "new-territories", "kwai-tsing"),
  def(
    ["荃灣城門谷", "荃湾城门谷", "Tsuen Wan Shing Mun Valley"],
    "TW",
    "new-territories",
    "tsuen-wan"
  ),
  def(["屯門", "屯门", "Tuen Mun"], "TU1", "new-territories", "tuen-mun"),
  def(["元朗公園", "元朗公园", "Yuen Long Park"], "YLP", "new-territories", "yuen-long"),
  def(["打鼓嶺", "打鼓岭", "Ta Kwu Ling"], "TKL", "new-territories", "north"),
  def(["大埔", "大埔", "Tai Po"], "YCT", "new-territories", "tai-po"),
  def(["沙田", "沙田", "Sha Tin"], "SHA", "new-territories", "sha-tin"),
  def(["將軍澳", "将军澳", "Tseung Kwan O"], "JKB", "new-territories", "sai-kung"),
  def(["赤鱲角", "赤鱲角", "Chek Lap Kok"], "HKA", "new-territories", "islands"),
  def(["流浮山", "流浮山", "Lau Fau Shan"], "LFS", "new-territories", null),
  def(["西貢", "西贡", "Sai Kung"], "SKG", "new-territories", null),
  def(["長洲", "长洲", "Cheung Chau"], "CCH", "new-territories", null),
  def(["石崗", "石岗", "Shek Kong"], "SEK", "new-territories", null),
  def(["荃灣可觀", "荃湾可观", "Tsuen Wan Ho Koon"], "TWN", "new-territories", null),
  def(["大美督", "大美督", "Tai Mei Tuk"], "PLC", "new-territories", null)
];

function def(
  [tc, sc, en]: [string, string, string],
  awsCode: string,
  region: Exclude<RegionalRegion, "all">,
  locationId: LocationId | null
): RegionalStationDefinition {
  return { place: { tc, sc, en }, awsCode, region, locationId };
}

export function emptyRegionalSlot<T>(): RegionalDatasetSlot<T> {
  return { data: null, sourceTime: null, fetchedAt: null, stale: true, error: null };
}

export function emptyRegionalSnapshot(language: Language): RegionalWeatherSnapshot {
  return {
    language,
    stations: emptyRegionalSlot<RegionalStationsData>(),
    rainfall: emptyRegionalSlot<RegionalRainfallData>(),
    humidity: emptyRegionalSlot<RegionalHumidityData>()
  };
}

export function formatRegionalValue(value: number | null | undefined, unit?: string): string {
  if (value == null || !Number.isFinite(value)) return "--";
  const formatted = Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
  return unit ? `${formatted} ${unit}` : formatted;
}

export function isRegionalSlotStale<T>(
  slot: RegionalDatasetSlot<T>,
  ttlMs: number,
  now = Date.now()
): boolean {
  if (!slot.data || slot.error) return true;
  const fetchedAt = slot.fetchedAt ? Date.parse(slot.fetchedAt) : Number.NaN;
  if (!Number.isFinite(fetchedAt) || fetchedAt > now + 5 * 60_000 || now - fetchedAt > ttlMs) {
    return true;
  }
  const sourceTime = slot.sourceTime ? Date.parse(slot.sourceTime) : Number.NaN;
  if (!Number.isFinite(sourceTime)) return true;
  return (
    now - sourceTime > REGIONAL_MAX_SOURCE_AGE_MS ||
    sourceTime > now + REGIONAL_FUTURE_SOURCE_TOLERANCE_MS
  );
}

export function filterRegionalRows(
  rows: readonly RegionalStationRow[],
  region: RegionalRegion
): RegionalStationRow[] {
  return region === "all" ? [...rows] : rows.filter((row) => row.region === region);
}

/** Only exact same-station values enter a row; district aggregates and other stations never do. */
export function assembleRegionalRows(
  snapshot: RegionalWeatherSnapshot,
  language: Language,
  region: RegionalRegion = "all"
): RegionalStationRow[] {
  const temperatures = snapshot.stations.data?.temperatures ?? {};
  const rainfallByStation = snapshot.rainfall.data?.byStation;
  const humidityByCode = snapshot.humidity.data?.byCode;
  if (!snapshot.stations.data && !rainfallByStation && !humidityByCode) return [];
  return REGIONAL_STATIONS.filter((station) => region === "all" || station.region === region).map(
    (station) => {
      const place = station.place[language];
      return {
        place,
        districtName: station.locationId ? districtNameFor(station.locationId, language) : null,
        region: station.region,
        locationId: station.locationId,
        temperature: Object.hasOwn(temperatures, place) ? temperatures[place] : undefined,
        humidity:
          humidityByCode && Object.hasOwn(humidityByCode, station.awsCode)
            ? humidityByCode[station.awsCode]
            : undefined,
        rainfall:
          rainfallByStation && Object.hasOwn(rainfallByStation, place)
            ? rainfallByStation[place]
            : undefined
      };
    }
  );
}

function districtNameFor(locationId: LocationId, language: Language): string | null {
  return findLocation(locationId)?.name[language] ?? null;
}

export async function getCachedRegionalWeather(
  language: Language
): Promise<RegionalWeatherSnapshot | null> {
  const stored = await browserApi.storage.local.get<RegionalWeatherSnapshot>(REGIONAL_CACHE_KEY);
  const cached = stored[REGIONAL_CACHE_KEY];
  if (!cached || cached.language !== language) return null;
  return withRegionalStaleness(cached, Date.now());
}

export async function refreshRegionalWeather(
  language: Language,
  { force = false }: { force?: boolean } = {}
): Promise<RegionalWeatherSnapshot> {
  const current = (await getCachedRegionalWeather(language)) ?? emptyRegionalSnapshot(language);
  const [stations, rainfall, humidity] = (await Promise.all([
    runRegionalDatasetTask(`stations:${language}`, () =>
      runRegionalDataset(
        current.stations,
        REGIONAL_DATASET_TTL_MS.stations,
        force,
        REGIONAL_RHRREAD_URLS[language],
        (raw) => parseRegionalStations(raw)
      )
    ),
    runRegionalDatasetTask(`rainfall:${language}`, () =>
      runRegionalDataset(
        current.rainfall,
        REGIONAL_DATASET_TTL_MS.rainfall,
        force,
        REGIONAL_HOURLY_RAINFALL_URLS[language],
        (raw) => parseHourlyRainfall(raw)
      )
    ),
    runRegionalDatasetTask(`humidity:${language}`, () =>
      runRegionalDataset(
        current.humidity,
        REGIONAL_DATASET_TTL_MS.humidity,
        force,
        REGIONAL_AWS_READINGS_URL,
        (raw) => parseAwsLatestReadings(typeof raw === "string" ? raw : "")
      )
    )
  ])) as [
    RegionalDatasetSlot<RegionalStationsData>,
    RegionalDatasetSlot<RegionalRainfallData>,
    RegionalDatasetSlot<RegionalHumidityData>
  ];
  const next: RegionalWeatherSnapshot = { language, stations, rainfall, humidity };
  await browserApi.storage.local.set({ [REGIONAL_CACHE_KEY]: next });
  return next;
}

const runRegionalDatasetTask = createInFlightTaskRunner<unknown>();

async function runRegionalDataset<T>(
  previous: RegionalDatasetSlot<T>,
  ttlMs: number,
  force: boolean,
  url: string,
  parse: (value: unknown) => RegionalDatasetEnvelope<T> | null
): Promise<RegionalDatasetSlot<T>> {
  if (!force && previous.data && !isRegionalSlotStale(previous, ttlMs)) return previous;
  try {
    const raw = await fetchRegionalResource(url);
    const parsed = parse(raw);
    if (!parsed) throw new Error("HKO regional response missing required fields");
    const next: RegionalDatasetSlot<T> = {
      data: parsed.data,
      sourceTime: parsed.sourceTime,
      fetchedAt: new Date().toISOString(),
      stale: false,
      error: null
    };
    if (isRegionalSlotStale(next, ttlMs)) {
      return {
        ...(previous.data ? previous : next),
        stale: true,
        error: "Source observation time is outside the valid window"
      };
    }
    return next;
  } catch (error) {
    return {
      ...previous,
      stale: true,
      error: error instanceof Error ? error.message : "HKO regional request failed"
    };
  }
}

async function fetchRegionalResource(url: string): Promise<unknown> {
  const response = await fetchHko(url, { retryDelaysMs: [], timeoutMs: 8_000 });
  return url.endsWith(".txt") ? response.text() : response.json();
}

function withRegionalStaleness(
  snapshot: RegionalWeatherSnapshot,
  now: number
): RegionalWeatherSnapshot {
  return {
    ...snapshot,
    stations: withSlotStaleness(snapshot.stations, REGIONAL_DATASET_TTL_MS.stations, now),
    rainfall: withSlotStaleness(snapshot.rainfall, REGIONAL_DATASET_TTL_MS.rainfall, now),
    humidity: withSlotStaleness(snapshot.humidity, REGIONAL_DATASET_TTL_MS.humidity, now)
  };
}

function withSlotStaleness<T>(
  slot: RegionalDatasetSlot<T>,
  ttlMs: number,
  now: number
): RegionalDatasetSlot<T> {
  const stale = isRegionalSlotStale(slot, ttlMs, now);
  return stale === slot.stale ? slot : { ...slot, stale };
}
