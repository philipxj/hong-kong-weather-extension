/**
 * Builds a full-size HKO gridded rainfall nowcast CSV (121 x 121 points x 4 half hours, sorted
 * by half hour, then latitude north to south, then longitude west to east, as HKO serves it).
 */
export const NOWCAST_HEADER =
  "Updated Date and Time (in Hong Kong Time),Ending Date and Time (in Hong Kong Time),Latitude (degree),Longitude (degree),Half-hourly Nowcast Accumulated Rainfall (mm)";
export const NOWCAST_ENDS = ["202612031518", "202612031548", "202612031618", "202612031648"];

const SIZE = 121;
/** Slightly uneven spacing, like HKO's real grid, so byte estimates can land a row short. */
const latitudes = Array.from({ length: SIZE }, (_, i) =>
  (23.487 - i * 0.017991 - 0.004 * Math.sin(i / 7)).toFixed(3)
);
const longitudes = Array.from({ length: SIZE }, (_, j) => (112.956 + j * 0.0194583).toFixed(3));

export function nowcastGridCsv(
  rainfall: (step: number, latitude: number, longitude: number) => number,
  runTime = "202612031448"
): string {
  const lines = [NOWCAST_HEADER];
  NOWCAST_ENDS.forEach((end, step) => {
    for (const lat of latitudes) {
      for (const lon of longitudes) {
        lines.push(
          `${runTime},${end},${lat},${lon},${rainfall(step, Number(lat), Number(lon)).toFixed(2)}`
        );
      }
    }
  });
  return `${lines.join("\n")}\n`;
}

/** Serves `Range: bytes=a-b` requests from in-memory files, recording each request. */
export function rangeServer(files: () => string) {
  const requests: Array<{ start: number; end: number }> = [];
  let bytes = 0;
  const fetchRange = (start: number, end: number): Promise<string | null> => {
    const body = files();
    requests.push({ start, end });
    if (start >= body.length) return Promise.resolve(null);
    const slice = body.slice(start, Math.min(end, body.length - 1) + 1);
    bytes += slice.length;
    return Promise.resolve(slice);
  };
  return {
    fetchRange,
    requests,
    get bytes() {
      return bytes;
    }
  };
}
