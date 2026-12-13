import {
  hkoTimestampToEpoch,
  parseRainNowcastCsv,
  rainNowcastSearchWindow,
  type ParsedRainNowcast
} from "./rain-nowcast";

/**
 * Reads bytes `start`..`end` (inclusive) of the nowcast CSV. Resolves null unless the server
 * answered with that byte range (HTTP 206).
 */
export type RangeFetcher = (start: number, end: number) => Promise<string | null>;

/**
 * HKO's nowcast grid as served in 2026: 121 x 121 points, rows sorted by half hour, then
 * latitude north to south, then longitude west to east, about 46 bytes a row. These values only
 * aim the byte ranges; every window is checked against the rows it actually contains, so a
 * changed layout makes this give up (and the caller fall back to the full file), never guess.
 */
const GRID_SIZE = 121;
const HALF_HOURS = 4;
const LATITUDE_MAX = 23.487;
const LATITUDE_MIN = 21.328;
const LONGITUDE_MIN = 112.956;
const LONGITUDE_MAX = 115.291;
const LATITUDE_STEP = (LATITUDE_MAX - LATITUDE_MIN) / (GRID_SIZE - 1);
const LONGITUDE_STEP = (LONGITUDE_MAX - LONGITUDE_MIN) / (GRID_SIZE - 1);
const ROWS_PER_HALF_HOUR = GRID_SIZE * GRID_SIZE;
const HALF_HOUR_MS = 30 * 60_000;

const HEAD_BYTES = 1024;
const MARGIN_BYTES = 2048;
const ATTEMPTS_PER_HALF_HOUR = 3;

interface Row {
  runTime: string;
  halfHour: number;
  latitude: number;
  longitude: number;
  line: string;
  offset: number;
}

/**
 * Downloads only the rows near one location (about 60 KB instead of the 2.7 MB file) and
 * returns what `parseRainNowcastCsv` would return for the whole file, or null if the ranged
 * download cannot be trusted.
 */
export async function fetchRainNowcastNear(
  latitude: number,
  longitude: number,
  fetchRange: RangeFetcher
): Promise<ParsedRainNowcast | null> {
  const head = await fetchRange(0, HEAD_BYTES - 1);
  const headerEnd = head?.indexOf("\n") ?? -1;
  if (!head || headerEnd < 0) return null;
  const dataStart = headerEnd + 1;
  const firstLineEnd = head.indexOf("\n", dataStart);
  const firstFields = head.slice(dataStart, firstLineEnd).split(",");
  const runTime = firstFields[0] ?? "";
  const firstEnd = hkoTimestampToEpoch(firstFields[1] ?? "");
  if (
    firstLineEnd < 0 ||
    !/^\d{12}$/.test(runTime) ||
    !Number.isFinite(firstEnd) ||
    Math.abs(Number(firstFields[2]) - LATITUDE_MAX) > 0.001 ||
    Math.abs(Number(firstFields[3]) - LONGITUDE_MIN) > 0.001
  ) {
    return null;
  }

  const { latitudeWindow, longitudeWindow } = rainNowcastSearchWindow(latitude);
  const north = latitude + latitudeWindow;
  const south = latitude - latitudeWindow;
  const firstRow =
    clampIndex(Math.floor((LATITUDE_MAX - north) / LATITUDE_STEP)) * GRID_SIZE +
    clampIndex(Math.floor((longitude - longitudeWindow - LONGITUDE_MIN) / LONGITUDE_STEP));
  const lastRow =
    clampIndex(Math.ceil((LATITUDE_MAX - south) / LATITUDE_STEP)) * GRID_SIZE +
    clampIndex(Math.ceil((longitude + longitudeWindow - LONGITUDE_MIN) / LONGITUDE_STEP));

  let bytesPerRow = firstLineEnd + 1 - dataStart;
  // Grid latitudes are not perfectly even, so a window can stop one row short; widen that side.
  let northPadRows = 0;
  let southPadRows = 0;
  const kept: string[] = [];
  for (let halfHour = 0; halfHour < HALF_HOURS; halfHour += 1) {
    let covered = false;
    for (let attempt = 0; attempt < ATTEMPTS_PER_HALF_HOUR && !covered; attempt += 1) {
      const startRow = Math.max(0, halfHour * ROWS_PER_HALF_HOUR + firstRow - northPadRows);
      const endRow = halfHour * ROWS_PER_HALF_HOUR + lastRow + 1 + southPadRows;
      const from = Math.max(
        dataStart,
        dataStart + Math.floor(startRow * bytesPerRow) - MARGIN_BYTES
      );
      const to = dataStart + Math.ceil(endRow * bytesPerRow) + MARGIN_BYTES;
      const text = await fetchRange(from, to);
      if (text == null) return null;

      const rows = completeRows(text, from, firstEnd);
      const firstInWindow = rows[0];
      const lastInWindow = rows[rows.length - 1];
      if (!firstInWindow || !lastInWindow) return null;
      // A different run means HKO replaced the file mid-download; the halves would not match.
      if (rows.some((row) => row.runTime !== runTime)) return null;

      // Learn the real average row length from where the last row actually sits.
      const lastIndex = gridRowIndex(lastInWindow);
      if (lastIndex == null) return null;
      if (lastIndex > 0) bytesPerRow = (lastInWindow.offset - dataStart) / lastIndex;

      // The file is sorted, so a window that starts north of the search box and ends south of
      // it, in this half hour, holds every grid point of the box.
      const startsNorthOfBox =
        firstInWindow.halfHour < halfHour ||
        (firstInWindow.halfHour === halfHour && firstInWindow.latitude > north);
      const endsSouthOfBox =
        lastInWindow.halfHour > halfHour ||
        (lastInWindow.halfHour === halfHour && lastInWindow.latitude < south);
      if (!startsNorthOfBox) northPadRows += GRID_SIZE;
      if (!endsSouthOfBox) southPadRows += GRID_SIZE;
      covered = startsNorthOfBox && endsSouthOfBox;
      if (covered) {
        kept.push(...rows.filter((row) => row.halfHour === halfHour).map((row) => row.line));
      }
    }
    if (!covered) return null;
  }

  const parsed = parseRainNowcastCsv(kept.join("\n"), latitude, longitude);
  return parsed?.steps.length === HALF_HOURS ? parsed : null;
}

function completeRows(text: string, from: number, firstEnd: number): Row[] {
  const rows: Row[] = [];
  let lineStart = text.indexOf("\n") + 1;
  while (lineStart > 0) {
    const lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd < 0) break;
    const line = text.slice(lineStart, lineEnd);
    const [runTime = "", endTime = "", latText, lonText] = line.split(",");
    const halfHour = (hkoTimestampToEpoch(endTime) - firstEnd) / HALF_HOUR_MS;
    rows.push({
      runTime,
      halfHour,
      latitude: Number(latText),
      longitude: Number(lonText),
      line,
      offset: from + lineStart
    });
    lineStart = lineEnd + 1;
  }
  return rows;
}

function gridRowIndex(row: Row): number | null {
  const latitudeIndex = Math.round((LATITUDE_MAX - row.latitude) / LATITUDE_STEP);
  const longitudeIndex = Math.round((row.longitude - LONGITUDE_MIN) / LONGITUDE_STEP);
  if (
    !Number.isInteger(row.halfHour) ||
    row.halfHour < 0 ||
    row.halfHour >= HALF_HOURS ||
    !isGridIndex(latitudeIndex) ||
    !isGridIndex(longitudeIndex)
  ) {
    return null;
  }
  return row.halfHour * ROWS_PER_HALF_HOUR + latitudeIndex * GRID_SIZE + longitudeIndex;
}

function clampIndex(index: number): number {
  return Math.min(GRID_SIZE - 1, Math.max(0, index));
}

function isGridIndex(index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < GRID_SIZE;
}
