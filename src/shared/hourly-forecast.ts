import { findLocation, type LocationId } from "./hk-locations";
import type { Language } from "./types";

export const HOUR_MS = 3_600_000;
const HK_OFFSET_MS = 8 * HOUR_MS;
const MAX_ISSUE_AGE_MS = 18 * HOUR_MS;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
export const HOURLY_REFRESH_MS = HOUR_MS;

export interface HourlyStation {
  code: string;
  label: Record<Language, string>;
}

// Verified against HKO's station register, text-only OCF selector, and live
// station responses. Some station files contain only temperature or humidity;
// do not silently substitute another station or its weather icons.
const STATION_CODES: Record<LocationId, string> = {
  default: "HKO",
  "central-western": "HKP",
  "wan-chai": "HPV",
  eastern: "SKW",
  southern: "HKS",
  "yau-tsim-mong": "KP",
  "sham-shui-po": "SSP",
  "kowloon-city": "KLT",
  "wong-tai-sin": "WTS",
  "kwun-tong": "KTG",
  "kwai-tsing": "TY1",
  "tsuen-wan": "TW",
  "tuen-mun": "TUN",
  "yuen-long": "YLP",
  north: "TKL",
  "tai-po": "TPO",
  "sha-tin": "SHA",
  "sai-kung": "JKB",
  islands: "HKA"
};

export function hourlyStationForLocation(location: LocationId): HourlyStation | null {
  const code = STATION_CODES[location];
  const selected = findLocation(location);
  const label =
    selected?.temperatureStation ??
    (location === "default"
      ? { tc: "香港天文台", sc: "香港天文台", en: "Hong Kong Observatory" }
      : null);
  return code && label ? { code, label } : null;
}

export interface HourlyForecastHour {
  time: number;
  temperature: number | null;
  humidity: number | null;
  icon: number | null;
}

export interface HourlyForecast {
  stationCode: string;
  issuedAt: number;
  fetchedAt: number;
  hours: HourlyForecastHour[];
}

// OCF (an internal website feed) returns JSON despite its .xml suffix.
// LastModified and ForecastHour are Hong Kong calendar times.
function parseHkt(value: unknown, digits: 10 | 14): number | null {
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
  return local - HK_OFFSET_MS;
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function numberInRange(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : null;
}

const ICONS = new Set([
  50, 51, 52, 53, 54, 60, 62, 63, 70, 71, 72, 73, 74, 75, 76, 77, 701, 711, 721, 741, 751, 702, 712,
  722, 742, 752
]);

function isCurrentIssue(issuedAt: number, now: number): boolean {
  return (
    Number.isFinite(issuedAt) &&
    issuedAt <= now + MAX_CLOCK_SKEW_MS &&
    now - issuedAt <= MAX_ISSUE_AGE_MS
  );
}

export function parseHourlyForecast(
  raw: unknown,
  stationCode: string,
  now = Date.now()
): HourlyForecast | null {
  const source = object(raw);
  if (
    !source ||
    source.StationCode !== stationCode ||
    !Array.isArray(source.HourlyWeatherForecast)
  ) {
    return null;
  }
  const issuedAt = parseHkt(source.LastModified, 14);
  if (issuedAt === null || !isCurrentIssue(issuedAt, now)) return null;
  const rows = new Map<number, HourlyForecastHour>();
  const icons = new Map<number, number>();
  for (const value of source.HourlyWeatherForecast) {
    const row = object(value);
    if (!row) continue;
    const time = parseHkt(row.ForecastHour, 10);
    if (time === null || rows.has(time)) continue;
    const temperature = numberInRange(row.ForecastTemperature, -50, 60);
    const humidity = numberInRange(row.ForecastRelativeHumidity, 0, 100);
    const icon = row.ForecastWeather;
    // Observed OCF codes appear only at 02, 05, 08, ... 23 HKT, closing
    // each 00–02, 03–05, ... period. Do not carry a code into the next period.
    if (
      typeof icon === "number" &&
      ICONS.has(icon) &&
      new Date(time + HK_OFFSET_MS).getUTCHours() % 3 === 2
    ) {
      icons.set(time, icon);
    }
    rows.set(time, { time, temperature, humidity, icon: null });
  }
  const hours = [...rows.values()]
    .sort((a, b) => a.time - b.time)
    .map((row) => {
      const localHour = new Date(row.time + HK_OFFSET_MS).getUTCHours();
      return { ...row, icon: icons.get(row.time + (2 - (localHour % 3)) * HOUR_MS) ?? null };
    });
  const forecast = { stationCode, issuedAt, fetchedAt: now, hours };
  return getHourlyForecastWindow(forecast, now).some(
    (row) => row.temperature !== null || row.humidity !== null || row.icon !== null
  )
    ? forecast
    : null;
}

export function getHourlyForecastWindow(
  forecast: HourlyForecast,
  now = Date.now()
): HourlyForecastHour[] {
  if (!isCurrentIssue(forecast.issuedAt, now)) return [];
  const current = Math.floor(now / HOUR_MS) * HOUR_MS;
  return forecast.hours.filter((row) => row.time >= current && row.time < current + 24 * HOUR_MS);
}

export function hourlyForecastIsFresh(
  forecast: HourlyForecast | null | undefined,
  stationCode: string,
  now = Date.now()
): boolean {
  return (
    !!forecast &&
    forecast.stationCode === stationCode &&
    isCurrentIssue(forecast.issuedAt, now) &&
    Number.isFinite(forecast.fetchedAt) &&
    forecast.fetchedAt <= now &&
    now - forecast.fetchedAt <= HOURLY_REFRESH_MS &&
    Array.isArray(forecast.hours) &&
    getHourlyForecastWindow(forecast, now).some(
      (row) => row.temperature !== null || row.humidity !== null || row.icon !== null
    )
  );
}
