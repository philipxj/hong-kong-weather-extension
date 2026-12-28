import { findLocation, type LocationId } from "./hk-locations";
import type { Language } from "./types";

export const HOUR_MS = 3_600_000;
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

export function hourlyForecastIssueIsCurrent(issuedAt: number, now: number): boolean {
  return (
    Number.isFinite(issuedAt) &&
    issuedAt <= now + MAX_CLOCK_SKEW_MS &&
    now - issuedAt <= MAX_ISSUE_AGE_MS
  );
}

export function getHourlyForecastWindow(
  forecast: HourlyForecast,
  now = Date.now()
): HourlyForecastHour[] {
  if (!hourlyForecastIssueIsCurrent(forecast.issuedAt, now)) return [];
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
    hourlyForecastIssueIsCurrent(forecast.issuedAt, now) &&
    Number.isFinite(forecast.fetchedAt) &&
    forecast.fetchedAt <= now &&
    now - forecast.fetchedAt <= HOURLY_REFRESH_MS &&
    Array.isArray(forecast.hours) &&
    getHourlyForecastWindow(forecast, now).some(
      (row) => row.temperature !== null || row.humidity !== null || row.icon !== null
    )
  );
}
