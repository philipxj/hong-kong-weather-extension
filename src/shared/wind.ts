import { findLocation, type HongKongLocationId, type LocationId } from "./hk-locations";
import type { Language } from "./types";

/** Official HKO Open Data latest 10-minute regional mean wind CSV (updates every 10 minutes). */
export const WIND_URLS: Record<Language, string> = {
  tc: "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind_uc.csv",
  sc: "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind_sc.csv",
  en: "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind.csv"
};

/** HKO reruns the 10-minute wind file every 10 minutes; keep a short independent cache. */
export const WIND_REFRESH_MS = 10 * 60_000;
const MAX_OBSERVATION_AGE_MS = 30 * 60_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const HKT_OFFSET_MS = 8 * 3_600_000;
const MAX_WIND_SPEED_KMH = 300;

export type WindDirection =
  | "N"
  | "NNE"
  | "NE"
  | "ENE"
  | "E"
  | "ESE"
  | "SE"
  | "SSE"
  | "S"
  | "SSW"
  | "SW"
  | "WSW"
  | "W"
  | "WNW"
  | "NW"
  | "NNW"
  | "calm"
  | "variable";

const DIRECTION_ALIASES: Record<string, WindDirection> = {
  calm: "calm",
  無風: "calm",
  无风: "calm",
  variable: "variable",
  風向不定: "variable",
  风向不定: "variable",
  n: "N",
  north: "N",
  北: "N",
  nne: "NNE",
  "north northeast": "NNE",
  "north-northeast": "NNE",
  東北偏北: "NNE",
  东北偏北: "NNE",
  ne: "NE",
  northeast: "NE",
  東北: "NE",
  东北: "NE",
  ene: "ENE",
  "east northeast": "ENE",
  "east-northeast": "ENE",
  東北偏東: "ENE",
  东北偏东: "ENE",
  e: "E",
  east: "E",
  東: "E",
  东: "E",
  ese: "ESE",
  "east southeast": "ESE",
  "east-southeast": "ESE",
  東南偏東: "ESE",
  东南偏东: "ESE",
  se: "SE",
  southeast: "SE",
  東南: "SE",
  东南: "SE",
  sse: "SSE",
  "south southeast": "SSE",
  "south-southeast": "SSE",
  東南偏南: "SSE",
  东南偏南: "SSE",
  s: "S",
  south: "S",
  南: "S",
  ssw: "SSW",
  "south southwest": "SSW",
  "south-southwest": "SSW",
  西南偏南: "SSW",
  sw: "SW",
  southwest: "SW",
  西南: "SW",
  wsw: "WSW",
  "west southwest": "WSW",
  "west-southwest": "WSW",
  西南偏西: "WSW",
  w: "W",
  west: "W",
  西: "W",
  wnw: "WNW",
  "west northwest": "WNW",
  "west-northwest": "WNW",
  西北偏西: "WNW",
  nw: "NW",
  northwest: "NW",
  西北: "NW",
  nnw: "NNW",
  "north northwest": "NNW",
  "north-northwest": "NNW",
  西北偏北: "NNW"
};

const DIRECTION_LABELS: Record<WindDirection, Record<Language, string>> = {
  N: { tc: "北", sc: "北", en: "N" },
  NNE: { tc: "東北偏北", sc: "东北偏北", en: "NNE" },
  NE: { tc: "東北", sc: "东北", en: "NE" },
  ENE: { tc: "東北偏東", sc: "东北偏东", en: "ENE" },
  E: { tc: "東", sc: "东", en: "E" },
  ESE: { tc: "東南偏東", sc: "东南偏东", en: "ESE" },
  SE: { tc: "東南", sc: "东南", en: "SE" },
  SSE: { tc: "東南偏南", sc: "东南偏南", en: "SSE" },
  S: { tc: "南", sc: "南", en: "S" },
  SSW: { tc: "西南偏南", sc: "西南偏南", en: "SSW" },
  SW: { tc: "西南", sc: "西南", en: "SW" },
  WSW: { tc: "西南偏西", sc: "西南偏西", en: "WSW" },
  W: { tc: "西", sc: "西", en: "W" },
  WNW: { tc: "西北偏西", sc: "西北偏西", en: "WNW" },
  NW: { tc: "西北", sc: "西北", en: "NW" },
  NNW: { tc: "西北偏北", sc: "西北偏北", en: "NNW" },
  calm: { tc: "無風", sc: "无风", en: "Calm" },
  variable: { tc: "風向不定", sc: "风向不定", en: "Variable" }
};

/**
 * Only districts with an automatic weather station in HKO's regional 10-minute
 * wind dataset are mapped. Other districts intentionally fall back to the
 * Central Pier reference station and identify it in the popup.
 */
const DISTRICT_WIND_STATIONS: Partial<Record<HongKongLocationId, Record<Language, string>>> = {
  "central-western": { tc: "中環碼頭", sc: "中环码头", en: "Central Pier" },
  eastern: { tc: "北角", sc: "北角", en: "North Point" },
  southern: { tc: "黃竹坑", sc: "黄竹坑", en: "Wong Chuk Hang" },
  "yau-tsim-mong": { tc: "京士柏", sc: "京士柏", en: "King's Park" },
  "kowloon-city": { tc: "啟德", sc: "启德", en: "Kai Tak" },
  "kwai-tsing": { tc: "青衣", sc: "青衣", en: "Tsing Yi" },
  "tuen-mun": { tc: "屯門", sc: "屯门", en: "Tuen Mun" },
  "yuen-long": { tc: "濕地公園", sc: "湿地公园", en: "Wetland Park" },
  north: { tc: "打鼓嶺", sc: "打鼓岭", en: "Ta Kwu Ling" },
  "tai-po": { tc: "大埔滘", sc: "大埔滘", en: "Tai Po Kau" },
  "sha-tin": { tc: "沙田", sc: "沙田", en: "Sha Tin" },
  "sai-kung": { tc: "將軍澳", sc: "将军澳", en: "Tseung Kwan O" },
  islands: { tc: "赤鱲角", sc: "赤鱲角", en: "Chek Lap Kok" }
};

const FALLBACK_WIND_STATION: Record<Language, string> = {
  tc: "中環碼頭",
  sc: "中环码头",
  en: "Central Pier"
};

export interface WindStationReading {
  direction: WindDirection | null;
  speedKmh: number | null;
}

export interface WindSnapshot {
  language: Language;
  /** HKO observation time, YYYYMMDDHHmm in Hong Kong time. */
  observedAt: string;
  fetchedAt: number;
  rows: Record<string, WindStationReading>;
}

export interface CurrentWind extends WindStationReading {
  locationId: LocationId;
  language: Language;
  station: string;
  /** True when the reading comes from the reference station, not the district's station. */
  fallback: boolean;
  directionText: string;
  observedAt: string;
  fetchedAt: number;
}

export function parseWindDirection(raw: string): WindDirection | null {
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalized || normalized === "n/a" || normalized === "--") return null;
  return DIRECTION_ALIASES[normalized] ?? null;
}

export function windDirectionText(direction: WindDirection | null, language: Language): string {
  return direction ? DIRECTION_LABELS[direction][language] : "--";
}

export function parseWindHkt(value: string): number | null {
  if (!/^\d{12}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const hour = Number(value.slice(8, 10));
  const minute = Number(value.slice(10, 12));
  const local = Date.UTC(year, month - 1, day, hour, minute);
  const d = new Date(local);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day ||
    d.getUTCHours() !== hour ||
    d.getUTCMinutes() !== minute
  )
    return null;
  return local - HKT_OFFSET_MS;
}

export function windObservationIsCurrent(observedAt: string, now: number): boolean {
  const time = parseWindHkt(observedAt);
  if (time === null || time > now + MAX_CLOCK_SKEW_MS) return false;
  return now - time <= MAX_OBSERVATION_AGE_MS;
}

export function windSnapshotIsFresh(
  snapshot: WindSnapshot | null | undefined,
  now = Date.now()
): boolean {
  return (
    !!snapshot &&
    Number.isFinite(snapshot.fetchedAt) &&
    snapshot.fetchedAt <= now &&
    now - snapshot.fetchedAt <= WIND_REFRESH_MS &&
    windObservationIsCurrent(snapshot.observedAt, now)
  );
}

function csvCells(line: string): string[] {
  return line
    .trim()
    .split(",")
    .map((cell) => cell.trim());
}

function validHeader(cells: string[]): boolean {
  return (
    cells.length >= 4 &&
    /wind direction|風向|风向/i.test(cells[2] ?? "") &&
    /speed|風速|风速/i.test(cells[3] ?? "") &&
    /km|公里/i.test(cells[3] ?? "")
  );
}

function parseSpeed(raw: string): number | null {
  if (!raw || raw === "N/A" || raw === "--") return null;
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= MAX_WIND_SPEED_KMH ? value : null;
}

function validGust(raw: string | undefined): boolean {
  return (
    raw === undefined || raw === "" || raw === "N/A" || raw === "--" || parseSpeed(raw) !== null
  );
}

/** Strictly validates the documented HKO CSV schema; returns null on malformed or stale data. */
export function parseWindCsv(
  text: string,
  language: Language,
  now = Date.now()
): WindSnapshot | null {
  const lines = text
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (lines.length < 2 || !validHeader(csvCells(lines[0] ?? ""))) return null;

  let observedAt = "";
  const rows: Record<string, WindStationReading> = {};
  for (const line of lines.slice(1)) {
    const cells = csvCells(line);
    if (cells.length < 4) return null;
    const [timestamp, station, rawDirection, rawSpeed, rawGust] = cells;
    if (!timestamp || !station || !validGust(rawGust)) return null;
    if (!windObservationIsCurrent(timestamp, now)) return null;
    if (observedAt && observedAt !== timestamp) return null;
    observedAt = timestamp;
    const direction = parseWindDirection(rawDirection ?? "");
    if (rawDirection && !rawDirection.trim().startsWith("N/A") && direction === null) return null;
    const speedKmh = parseSpeed(rawSpeed ?? "");
    if (rawSpeed && rawSpeed !== "N/A" && rawSpeed !== "--" && speedKmh === null) return null;
    rows[station] = { direction, speedKmh };
  }

  return Object.keys(rows).length ? { language, observedAt, fetchedAt: now, rows } : null;
}

export function windStationForLocation(
  location: LocationId,
  language: Language
): { station: string; fallback: boolean } {
  const selected = findLocation(location);
  const mapped = selected ? DISTRICT_WIND_STATIONS[selected.id]?.[language] : undefined;
  return mapped
    ? { station: mapped, fallback: false }
    : { station: FALLBACK_WIND_STATION[language], fallback: true };
}

export function selectCurrentWind(
  snapshot: WindSnapshot | null | undefined,
  location: LocationId,
  language: Language
): CurrentWind | null {
  if (!snapshot || snapshot.language !== language) return null;
  const { station, fallback } = windStationForLocation(location, language);
  const reading = snapshot.rows[station];
  if (!reading) return null;
  return {
    locationId: location,
    language,
    station,
    fallback,
    direction: reading.direction,
    directionText: windDirectionText(reading.direction, language),
    speedKmh: reading.speedKmh,
    observedAt: snapshot.observedAt,
    fetchedAt: snapshot.fetchedAt
  };
}
