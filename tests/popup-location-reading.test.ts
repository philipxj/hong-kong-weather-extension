import { describe, expect, test } from "vitest";
import { currentTemperatureLabel, rainNowcastView } from "../src/popup/location-reading";
import type { RainNowcast } from "../src/shared/types";

const NOW = Date.parse("2026-12-03T07:00:00Z");

function nowcast(mm: number[], overrides: Partial<RainNowcast> = {}): RainNowcast {
  return {
    locationId: "sha-tin",
    updatedAt: "202612031448",
    fetchedAt: new Date(NOW - 5 * 60_000).toISOString(),
    steps: mm.map((rainfallMm, index) => ({
      endTime: ["202612031518", "202612031548", "202612031618", "202612031648"][index] ?? "",
      rainfallMm
    })),
    ...overrides
  };
}

describe("popup location readings", () => {
  test("labels the temperature with the selected district", () => {
    expect(currentTemperatureLabel(null, "tc")).toBe("現時氣溫");
    expect(currentTemperatureLabel("沙田", "tc")).toBe("沙田 氣溫");
    expect(currentTemperatureLabel("沙田", "sc")).toBe("沙田 气温");
    expect(currentTemperatureLabel("Central & Western", "en")).toBe("Central & Western temp");
    expect(currentTemperatureLabel(null, "en")).toBe("Temperature");
  });

  test("builds the rain timeline with one bar per remaining half hour", () => {
    expect(rainNowcastView(nowcast([0, 1.2, 3, 12]), "sha-tin", "tc", NOW)).toEqual({
      levels: [0, 1, 2, 3],
      text: "約 20 分鐘後有雨",
      startLabel: "現在",
      endLabel: "16:48"
    });
    expect(rainNowcastView(nowcast([2, 0, 0, 1]), "sha-tin", "en", NOW + 20 * 60_000)).toEqual({
      levels: [0, 0, 1],
      text: "Rain in about 1 hour",
      startLabel: "Now",
      endLabel: "16:48"
    });
  });

  test("shows nothing when no rain is expected", () => {
    expect(rainNowcastView(nowcast([0, 0, 0, 0]), "sha-tin", "tc", NOW)).toBeNull();
    expect(rainNowcastView(nowcast([2, 0, 0, 0]), "sha-tin", "tc", NOW + 20 * 60_000)).toBeNull();
  });

  test("names the Observatory area when no district is chosen", () => {
    expect(
      rainNowcastView(nowcast([0, 0, 1, 0], { locationId: "default" }), "default", "tc", NOW)
    ).toMatchObject({ text: "天文台一帶：約 50 分鐘後有雨" });
    expect(
      rainNowcastView(nowcast([0, 0, 1, 0], { locationId: "default" }), "default", "sc", NOW)
    ).toMatchObject({ text: "天文台一带：约 50 分钟后有雨", startLabel: "现在" });
  });

  test("hides the rain line when the nowcast is missing, stale or for another district", () => {
    expect(rainNowcastView(null, "sha-tin", "tc", NOW)).toBeNull();
    expect(rainNowcastView(undefined, "sha-tin", "tc", NOW)).toBeNull();
    expect(rainNowcastView(nowcast([1]), "tai-po", "tc", NOW)).toBeNull();
    expect(
      rainNowcastView(nowcast([0, 0, 0, 1], { updatedAt: "202612031400" }), "sha-tin", "tc", NOW)
    ).toBeNull();
  });
});
