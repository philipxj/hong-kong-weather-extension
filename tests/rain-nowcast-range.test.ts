import { describe, expect, test } from "vitest";
import { HONG_KONG_LOCATIONS, HONG_KONG_OBSERVATORY_COORDINATES } from "../src/shared/hk-locations";
import { parseRainNowcastCsv } from "../src/shared/rain-nowcast";
import { fetchRainNowcastNear } from "../src/shared/rain-nowcast-range";
import { nowcastGridCsv, rangeServer } from "./support/nowcast-grid";

const PLACES = [
  ...HONG_KONG_LOCATIONS.map((item) => ({
    label: item.id,
    latitude: item.latitude,
    longitude: item.longitude
  })),
  { label: "default", ...HONG_KONG_OBSERVATORY_COORDINATES }
];

/** Varied rainfall so values print with 4, 5 and 6 characters and line lengths drift. */
function showers(step: number, latitude: number, longitude: number): number {
  const wave = Math.sin(latitude * 40 + step) * Math.cos(longitude * 30 - step);
  return wave > 0.6 ? wave * 30 : wave > 0.3 ? wave * 4 : 0;
}

describe("ranged rain nowcast download", () => {
  test("matches the full-file result for every district while downloading a fraction", async () => {
    const csv = nowcastGridCsv(showers);
    for (const place of PLACES) {
      const server = rangeServer(() => csv);

      const ranged = await fetchRainNowcastNear(place.latitude, place.longitude, server.fetchRange);

      expect(ranged, place.label).toEqual(
        parseRainNowcastCsv(csv, place.latitude, place.longitude)
      );
      expect(ranged?.steps, place.label).toHaveLength(4);
      expect(server.requests.length, place.label).toBeLessThanOrEqual(9);
      expect(server.bytes, place.label).toBeLessThan(150_000);
    }
  });

  test("stays correct in heavy rain, when every line is longer than usual", async () => {
    const csv = nowcastGridCsv(() => 123.45);
    const place = HONG_KONG_LOCATIONS.find((item) => item.id === "tuen-mun")!;
    const server = rangeServer(() => csv);

    const ranged = await fetchRainNowcastNear(place.latitude, place.longitude, server.fetchRange);

    expect(ranged).toEqual(parseRainNowcastCsv(csv, place.latitude, place.longitude));
    expect(server.bytes).toBeLessThan(200_000);
  });

  test("gives up when HKO replaces the file between requests", async () => {
    const before = nowcastGridCsv(showers, "202612031448");
    const after = nowcastGridCsv(showers, "202612031500");
    let calls = 0;
    const server = rangeServer(() => (calls++ < 2 ? before : after));

    await expect(fetchRainNowcastNear(22.383, 114.188, server.fetchRange)).resolves.toBeNull();
  });

  test("gives up when the server ignores the range request", async () => {
    await expect(
      fetchRainNowcastNear(22.383, 114.188, () => Promise.resolve(null))
    ).resolves.toBeNull();
  });

  test("gives up when the grid is not laid out as expected", async () => {
    const csv = nowcastGridCsv(showers).replaceAll("23.487,", "23.999,");
    const server = rangeServer(() => csv);

    await expect(fetchRainNowcastNear(22.383, 114.188, server.fetchRange)).resolves.toBeNull();
  });
});
