import { rainNowcastView } from "../src/popup/location-reading";
import { describe, expect, test } from "vitest";
import {
  continuesAlertedSpell,
  formatRainNowcastSummary,
  hkoTimestampToEpoch,
  msUntilRain,
  parseRainNowcastCsv,
  rainNowcastDownloadIsFresh,
  rainNowcastIsCurrent,
  rainNowcastLevel,
  shouldNotifyRainNowcast,
  rainIsPlausible,
  upcomingRainNowcastSteps
} from "../src/shared/rain-nowcast";
import { createEmptyWeatherData } from "../src/shared/weather-cache";
import type { RainNowcast, WeatherData, WeatherWarning } from "../src/shared/types";

const HEADER =
  "Updated Date and Time (in Hong Kong Time),Ending Date and Time (in Hong Kong Time),Latitude (degree),Longitude (degree),Half-hourly Nowcast Accumulated Rainfall (mm)";
/** 15:00 Hong Kong time; the fixture run was issued at 14:48 with steps ending 15:18-16:48. */
const NOW = Date.parse("2026-12-03T07:00:00Z");
const MINUTE = 60_000;
const ENDS = ["202612031518", "202612031548", "202612031618", "202612031648"];

function csv(rows: Array<[string, number, number, number]>): string {
  return [HEADER, ...rows.map(([end, lat, lon, mm]) => `202612031448,${end},${lat},${lon},${mm}`)]
    .join("\r\n")
    .concat("\r\n");
}

function nowcast(mm: number[], overrides: Partial<RainNowcast> = {}): RainNowcast {
  return {
    locationId: "sha-tin",
    updatedAt: "202612031448",
    fetchedAt: new Date(NOW - 5 * MINUTE).toISOString(),
    steps: mm.map((rainfallMm, index) => ({ endTime: ENDS[index] ?? "", rainfallMm })),
    ...overrides
  };
}

describe("rain nowcast parsing", () => {
  test("keeps the widget hidden when only distant cells reach the rain threshold", () => {
    const parsed = parseRainNowcastCsv(
      csv([
        ["202612031518", 22.31, 114.22, 0.49],
        ["202612031518", 22.38, 114.18, 12]
      ]),
      22.31,
      114.22
    );
    expect(parsed?.steps[0]?.rainfallMm).toBe(0.49);
    const local = nowcast([], { ...parsed, locationId: "kwun-tong" });
    expect(rainNowcastView(local, "kwun-tong", "tc", NOW)).toBeNull();
  });

  test("takes the wettest grid point within 2.5 km for each half hour", () => {
    const parsed = parseRainNowcastCsv(
      csv([
        ["202612031548", 22.383, 114.188, 0.2],
        ["202612031548", 22.39, 114.195, 1.4],
        ["202612031518", 22.383, 114.188, 0],
        ["202612031518", 22.6, 114.188, 30],
        ["202612031518", 22.383, 114.4, 30]
      ]),
      22.383,
      114.188
    );

    expect(parsed).toEqual({
      updatedAt: "202612031448",
      steps: [
        { endTime: "202612031518", rainfallMm: 0 },
        { endTime: "202612031548", rainfallMm: 1.4 }
      ]
    });
  });

  test("returns null when no grid point is near the location", () => {
    expect(parseRainNowcastCsv(csv([["202612031518", 21.4, 113, 3]]), 22.383, 114.188)).toBeNull();
    expect(parseRainNowcastCsv(HEADER, 22.383, 114.188)).toBeNull();
  });

  test("skips malformed rows", () => {
    const parsed = parseRainNowcastCsv(
      `${HEADER}\nnot,a,row\n202612031448,202612031518,22.383,114.188,abc\n202612031448,202612031518,22.383,114.188,0.6\n`,
      22.383,
      114.188
    );
    expect(parsed?.steps).toEqual([{ endTime: "202612031518", rainfallMm: 0.6 }]);
  });

  test("reads HKO time stamps as Hong Kong time", () => {
    expect(hkoTimestampToEpoch("202612031500")).toBe(NOW);
    expect(hkoTimestampToEpoch("2026-12-03")).toBeNaN();
  });
});

describe("rain nowcast timing", () => {
  test("maps rainfall to bar levels", () => {
    expect([0, 0.49, 0.5, 2.4, 2.5, 9.9, 10, 40].map(rainNowcastLevel)).toEqual([
      0, 0, 1, 1, 2, 2, 3, 3
    ]);
  });

  test("drops half hours that have already ended", () => {
    const at1520 = NOW + 20 * MINUTE;
    expect(upcomingRainNowcastSteps(nowcast([1, 0, 0, 0]), at1520).map((s) => s.endTime)).toEqual(
      ENDS.slice(1)
    );
    expect(msUntilRain(nowcast([1, 0, 0, 0]), at1520)).toBeNull();
  });

  test("measures the wait until the first wet half hour starts", () => {
    expect(msUntilRain(nowcast([1, 0, 0, 0]), NOW)).toBe(0);
    expect(msUntilRain(nowcast([0, 1, 0, 0]), NOW)).toBe(18 * MINUTE);
    expect(msUntilRain(nowcast([0.2, 0.4, 0, 0]), NOW)).toBeNull();
  });

  test("describes when rain arrives and how heavy in each language", () => {
    expect(formatRainNowcastSummary(nowcast([1, 0, 0, 0]), "tc", NOW)).toBe("30 分鐘內有微雨");
    expect(formatRainNowcastSummary(nowcast([0, 1, 0, 0]), "tc", NOW)).toBe("約 20 分鐘後有微雨");
    expect(formatRainNowcastSummary(nowcast([0, 0, 3, 0]), "sc", NOW)).toBe("约 50 分钟后有中雨");
    expect(formatRainNowcastSummary(nowcast([12, 0, 0, 0]), "en", NOW)).toBe(
      "Heavy rain within 30 min"
    );
    expect(formatRainNowcastSummary(nowcast([0, 0, 0, 12]), "en", NOW)).toBe(
      "Heavy rain in ~1.5 hours"
    );
    expect(formatRainNowcastSummary(nowcast([0, 0, 3, 0]), "en", NOW + 15 * MINUTE)).toBe(
      "Moderate rain in ~30 min"
    );
  });

  test("says when the rain turns heavier", () => {
    expect(formatRainNowcastSummary(nowcast([0, 1, 3, 12]), "tc", NOW)).toBe(
      "約 20 分鐘後有微雨，16:18 起轉大雨"
    );
    expect(formatRainNowcastSummary(nowcast([1, 3, 1, 3]), "sc", NOW)).toBe(
      "30 分钟内有微雨，15:18 起转中雨"
    );
    expect(formatRainNowcastSummary(nowcast([0, 1, 3, 12]), "en", NOW)).toBe(
      "Light rain in ~20 min, heavy from 16:18"
    );
    expect(formatRainNowcastSummary(nowcast([12, 3, 1, 0]), "tc", NOW)).toBe("30 分鐘內有大雨");
  });

  test("has nothing to say when no rain is expected", () => {
    expect(formatRainNowcastSummary(nowcast([0, 0, 0, 0]), "tc", NOW)).toBeNull();
    expect(formatRainNowcastSummary(nowcast([1, 0, 0, 0]), "en", NOW + 30 * MINUTE)).toBeNull();
  });

  test("trusts a run for 45 minutes after HKO issues it, for its own location only", () => {
    expect(rainNowcastIsCurrent(nowcast([0]), "sha-tin", NOW)).toBe(true);
    expect(rainNowcastIsCurrent(nowcast([0]), "tai-po", NOW)).toBe(false);
    expect(rainNowcastIsCurrent(nowcast([0]), "sha-tin", NOW + 33 * MINUTE)).toBe(true);
    expect(rainNowcastIsCurrent(nowcast([0]), "sha-tin", NOW + 34 * MINUTE)).toBe(false);
    expect(rainNowcastIsCurrent(null, "sha-tin", NOW)).toBe(false);
  });

  test("retries a recently downloaded but expired forecast", () => {
    const expired = nowcast([1], { updatedAt: "202612031400" });
    expect(rainNowcastDownloadIsFresh(expired, "sha-tin", NOW, 10 * MINUTE)).toBe(false);
  });

  test("judges download freshness by when it was fetched", () => {
    expect(rainNowcastDownloadIsFresh(nowcast([0]), "sha-tin", NOW, 10 * MINUTE)).toBe(true);
    expect(rainNowcastDownloadIsFresh(nowcast([0]), "sha-tin", NOW + 6 * MINUTE, 10 * MINUTE)).toBe(
      false
    );
    expect(rainNowcastDownloadIsFresh(nowcast([0]), "tai-po", NOW, 10 * MINUTE)).toBe(false);
  });
});

describe("rain plausibility for the full-file fallback", () => {
  function weather(overrides: Partial<WeatherData> = {}): WeatherData {
    const base = createEmptyWeatherData("tc");
    return { ...base, ...overrides, current: { ...base.current, ...overrides.current } };
  }

  test("skips polling in dry weather", () => {
    expect(rainIsPlausible(null, "sha-tin", NOW)).toBe(false);
    expect(
      rainIsPlausible(
        weather({ current: { ...weather().current, icon: 50, rainfall: 0 } }),
        "sha-tin",
        NOW
      )
    ).toBe(false);
  });

  test("polls during rain or thunderstorm warnings", () => {
    for (const type of ["rain-amber", "rain-red", "rain-black", "thunderstorm"] as const) {
      expect(
        rainIsPlausible(weather({ warnings: [{ type } as WeatherWarning] }), "sha-tin", NOW)
      ).toBe(true);
    }
    expect(
      rainIsPlausible(weather({ warnings: [{ type: "heat" } as WeatherWarning] }), "sha-tin", NOW)
    ).toBe(false);
  });

  test("polls when the weather icon shows showers or rain", () => {
    for (const icon of [53, 54, 62, 63, 64, 65, "63"]) {
      expect(
        rainIsPlausible(weather({ current: { ...weather().current, icon } }), "sha-tin", NOW)
      ).toBe(true);
    }
  });

  test("polls when rain fell somewhere in the past hour", () => {
    expect(
      rainIsPlausible(weather({ current: { ...weather().current, rainfall: 2 } }), "sha-tin", NOW)
    ).toBe(true);
  });

  test("keeps polling while a recent nowcast for the same location still expects rain", () => {
    expect(rainIsPlausible(weather({ rainNowcast: nowcast([0, 1]) }), "sha-tin", NOW)).toBe(true);
    expect(rainIsPlausible(weather({ rainNowcast: nowcast([0, 1]) }), "tai-po", NOW)).toBe(false);
    expect(rainIsPlausible(weather({ rainNowcast: nowcast([0, 0]) }), "sha-tin", NOW)).toBe(false);
    expect(
      rainIsPlausible(weather({ rainNowcast: nowcast([1, 0]) }), "sha-tin", NOW + 20 * MINUTE)
    ).toBe(false);
  });
});

describe("rain nowcast notifications", () => {
  test("notifies when rain newly appears", () => {
    expect(shouldNotifyRainNowcast(null, nowcast([0, 1]), NOW)).toBe(true);
    expect(shouldNotifyRainNowcast(nowcast([0, 0]), nowcast([0, 1]), NOW)).toBe(true);
  });

  test("does not notify when no rain is expected", () => {
    expect(shouldNotifyRainNowcast(null, nowcast([0, 0]), NOW)).toBe(false);
  });

  test("does not repeat while the alerted wet spell continues", () => {
    expect(shouldNotifyRainNowcast(nowcast([1, 0], { alerted: true }), nowcast([0, 1]), NOW)).toBe(
      false
    );
    expect(continuesAlertedSpell(nowcast([1, 0], { alerted: true }), nowcast([0, 1]), NOW)).toBe(
      true
    );
    expect(continuesAlertedSpell(nowcast([1, 0], { alerted: true }), nowcast([0, 0]), NOW)).toBe(
      false
    );
  });

  test("treats a shower after a dry hour as a new spell", () => {
    const alertedEarly = nowcast([1, 0, 0, 0], { alerted: true });
    expect(shouldNotifyRainNowcast(alertedEarly, nowcast([1, 0, 0, 1]), NOW)).toBe(false);
    expect(shouldNotifyRainNowcast(alertedEarly, nowcast([0, 0, 1, 0]), NOW)).toBe(false);
    expect(shouldNotifyRainNowcast(alertedEarly, nowcast([0, 0, 0, 1]), NOW)).toBe(true);
  });

  test("only the alerted first spell suppresses, not a later shower in the same run", () => {
    // The earlier run alerted for the 15:00 shower; its 16:18 shower was a separate spell.
    const alertedTwoShowers = nowcast([1, 0, 0, 1], { alerted: true });
    expect(shouldNotifyRainNowcast(alertedTwoShowers, nowcast([0, 0, 0, 1]), NOW)).toBe(true);
    expect(continuesAlertedSpell(alertedTwoShowers, nowcast([0, 0, 0, 1]), NOW)).toBe(false);
    // One dry half hour inside a spell still belongs to it.
    const alertedWithBreak = nowcast([1, 0, 1, 0], { alerted: true });
    expect(shouldNotifyRainNowcast(alertedWithBreak, nowcast([0, 0, 1, 0]), NOW)).toBe(false);
  });

  test("ignores wet half hours the earlier run already had behind it", () => {
    // Fetched at 15:20, the 14:48-15:18 shower was over; the alert was for the 16:18 one.
    const fetchedLate = nowcast([1, 0, 0, 1], {
      alerted: true,
      fetchedAt: new Date(NOW + 20 * MINUTE).toISOString()
    });
    expect(shouldNotifyRainNowcast(fetchedLate, nowcast([0, 0, 0, 1]), NOW + 25 * MINUTE)).toBe(
      false
    );
  });

  test("alerts for a wet spell that was cached before any alert was sent", () => {
    expect(shouldNotifyRainNowcast(nowcast([1, 0], { alerted: false }), nowcast([0, 1]), NOW)).toBe(
      true
    );
  });

  test("does not notify for a re-downloaded run whose wet half hour is over", () => {
    const at1520 = NOW + 20 * MINUTE;
    expect(
      shouldNotifyRainNowcast(
        nowcast([0, 0]),
        nowcast([1, 0], { fetchedAt: new Date(at1520).toISOString() }),
        at1520
      )
    ).toBe(false);
  });

  test("does not notify from a run HKO issued over 45 minutes ago", () => {
    expect(
      shouldNotifyRainNowcast(null, nowcast([0, 0, 0, 3], { updatedAt: "202612031400" }), NOW)
    ).toBe(false);
  });

  test("notifies again once the earlier wet run is over an hour old or for another location", () => {
    const old = nowcast([0, 0, 0, 1], {
      alerted: true,
      updatedAt: "202612031350",
      fetchedAt: new Date(NOW - 65 * MINUTE).toISOString()
    });
    expect(shouldNotifyRainNowcast(old, nowcast([1]), NOW)).toBe(true);
    expect(
      shouldNotifyRainNowcast(
        nowcast([1], { alerted: true, locationId: "tai-po" }),
        nowcast([1]),
        NOW
      )
    ).toBe(true);
  });
});
