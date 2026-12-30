import type { Language } from "./types";

export const SATELLITE_METADATA_URL =
  "https://www.hko.gov.hk/wxinfo/intersat/satellite/image/data/mosaic_HK_VIS.js";
export const SATELLITE_IMAGE_ROOT =
  "https://www.hko.gov.hk/wxinfo/intersat/satellite/image/t_colour";

/** HKO visible satellite passes are roughly 3-hourly; allow one extra hour of delay. */
export const SATELLITE_STALE_MS = 4 * 60 * 60 * 1000;
export const SATELLITE_FUTURE_SKEW_MS = 5 * 60 * 1000;

const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;
const SATELLITE_FILENAME_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})[+_][A-Za-z0-9_.-]+\.png$/;
const METADATA_ENTRY_RE =
  /\[\s*"(\d{12}[^"/]+?\.png)"\s*,\s*"[^"]*"\s*,\s*\d+\s*,\s*new\s+Date\(\d+\)\s*\]/g;

export interface SatelliteFrame {
  filename: string;
  url: string;
  observedAtHkt: string;
  observedAtMs: number;
}

/**
 * Parse HKO's `mosaic_HK_VIS.js` text without executing it. The filename's
 * YYYYMMDDHHmm is Hong Kong time (UTC+8); HKO's `new Date(...)` epoch in this
 * script is offset by 8 hours from that label, so it is not used as the
 * observation time. Source entries are newest first.
 */
export function parseSatelliteMetadata(script: string): SatelliteFrame[] {
  const frames: SatelliteFrame[] = [];
  const seen = new Set<string>();
  for (const match of script.matchAll(METADATA_ENTRY_RE)) {
    const filename = match[1];
    if (!filename || seen.has(filename)) continue;
    const observation = parseSatelliteObservation(filename);
    if (!observation) continue;
    seen.add(filename);
    frames.push({
      filename,
      url: `${SATELLITE_IMAGE_ROOT}/${filename}`,
      ...observation
    });
  }
  return frames.sort((a, b) => b.observedAtMs - a.observedAtMs);
}

/** Returns observation time derived from the HKT filename stamp, or null if invalid. */
export function parseSatelliteObservation(
  filename: string
): { observedAtHkt: string; observedAtMs: number } | null {
  const match = SATELLITE_FILENAME_RE.exec(satelliteFilename(filename));
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const y = Number(year);
  const mo = Number(month);
  const d = Number(day);
  const h = Number(hour);
  const min = Number(minute);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || min > 59) return null;
  const observedAtMs = Date.UTC(y, mo - 1, d, h, min) - HKT_OFFSET_MS;
  const hkt = new Date(observedAtMs + HKT_OFFSET_MS);
  if (
    hkt.getUTCFullYear() !== y ||
    hkt.getUTCMonth() + 1 !== mo ||
    hkt.getUTCDate() !== d ||
    hkt.getUTCHours() !== h ||
    hkt.getUTCMinutes() !== min
  )
    return null;
  return { observedAtHkt: `${year}${month}${day}${hour}${minute}`, observedAtMs };
}

export function satelliteFilename(url: string): string {
  return url.slice(url.lastIndexOf("/") + 1);
}

/** Oldest-first order so the latest official frame is at the end, matching the imagery panel. */
export function satelliteFrameUrls(frames: SatelliteFrame[]): string[] {
  return [...frames].sort((a, b) => a.observedAtMs - b.observedAtMs).map((frame) => frame.url);
}

export function isSatelliteStale(filename: string, nowMs: number): boolean {
  const observation = parseSatelliteObservation(filename);
  if (!observation) return true;
  const age = nowMs - observation.observedAtMs;
  return age > SATELLITE_STALE_MS || age < -SATELLITE_FUTURE_SKEW_MS;
}

/** Formats the source observation time with the HKT zone, never the fetch time. */
export function formatSatelliteObservedAt(filename: string, language: Language): string {
  const observation = parseSatelliteObservation(filename);
  if (!observation) return "";
  const stamp = observation.observedAtHkt;
  const year = stamp.slice(0, 4);
  const month = Number(stamp.slice(4, 6));
  const day = Number(stamp.slice(6, 8));
  const time = `${stamp.slice(8, 10)}:${stamp.slice(10, 12)}`;
  if (language === "en") {
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec"
    ];
    return `${day} ${months[month - 1] ?? ""} ${year} ${time} HKT`;
  }
  return `${language === "sc" ? "香港时间" : "香港時間"} ${year}年${month}月${day}日 ${time}`;
}
