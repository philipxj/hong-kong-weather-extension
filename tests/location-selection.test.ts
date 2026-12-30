import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_LOCATION_ID,
  HONG_KONG_LOCATIONS,
  findLocation,
  isLocationId
} from "../src/shared/hk-locations";
import { selectWeatherLocation, normalizeLocationId } from "../src/shared/location-selection";
import {
  acceptRainNowcastResponse,
  currentTemperatureLabel,
  readingScope
} from "../src/popup/location-reading";
import { DEFAULT_SETTINGS, getSettings, saveSettings } from "../src/shared/weather-service";
import { shouldNotifyRainNowcast } from "../src/shared/rain-nowcast";
import type { Language, RainNowcast, Settings, WeatherData } from "../src/shared/types";

const storage = new Map<string, unknown>();
const sentMessages: unknown[] = [];

function setStoredSettings(settings: Partial<Settings>): void {
  storage.set("hk-weather-alerts:sync:settings", settings);
}

vi.mock("../src/shared/browser-api", () => ({
  browserApi: {
    storage: {
      sync: {
        get: <T>(key: string) => ({
          [key]: storage.get(`hk-weather-alerts:sync:${key}`) as T | undefined
        }),
        set: (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) {
            storage.set(`hk-weather-alerts:sync:${key}`, value);
          }
          return Promise.resolve();
        }
      },
      local: {
        get: <T>(key: string) => ({
          [key]: storage.get(`hk-weather-alerts:local:${key}`) as T | undefined
        }),
        set: (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) {
            storage.set(`hk-weather-alerts:local:${key}`, value);
          }
          return Promise.resolve();
        }
      }
    },
    runtime: {
      sendMessage: (message: unknown) => {
        sentMessages.push(message);
        return Promise.resolve({ ok: true });
      }
    }
  }
}));

beforeEach(() => {
  storage.clear();
  sentMessages.length = 0;
  setStoredSettings(DEFAULT_SETTINGS);
});

function nowcast(
  locationId: RainNowcast["locationId"],
  rainMm: number[],
  extra: Partial<RainNowcast> = {}
): RainNowcast {
  return {
    locationId,
    updatedAt: "202612121548",
    fetchedAt: "2026-12-12T07:49:00.000Z",
    steps: rainMm.map((rainfallMm, index) => ({
      endTime: `20261212${String(16 + index).padStart(2, "0")}18`,
      rainfallMm
    })),
    ...extra
  };
}

function weather(language: Language = "tc", rainNowcast: RainNowcast | null = null): WeatherData {
  return {
    language,
    fetchedAt: "2026-12-12T08:00:00.000Z",
    stale: false,
    error: null,
    current: {
      temperature: 22,
      temperatures: [{ place: "觀塘", value: 21 }],
      humidity: 85,
      uvIndex: 0.1,
      uvDesc: "低",
      rainfall: null,
      icon: 62,
      tips: [],
      warningMessages: [],
      forecast: "",
      warningSummary: ""
    },
    forecast: [],
    tropicalCyclones: [],
    warnings: [],
    warningInfo: [],
    rainNowcast
  };
}

describe("location mapping", () => {
  it("maps every supported location and language to the district label", () => {
    expect(HONG_KONG_LOCATIONS).toHaveLength(18);
    const suffix: Record<Language, string> = { tc: "氣溫", sc: "气温", en: "temp" };
    for (const location of HONG_KONG_LOCATIONS) {
      expect(isLocationId(location.id)).toBe(true);
      expect(findLocation(location.id)).toBe(location);
      for (const language of ["tc", "sc", "en"] as const) {
        expect(currentTemperatureLabel(location.name[language], language)).toBe(
          `${location.name[language]} ${suffix[language]}`
        );
      }
    }
    expect(currentTemperatureLabel(null, "tc")).toBe("現時氣溫");
    expect(currentTemperatureLabel(null, "sc")).toBe("现时气温");
    expect(currentTemperatureLabel(null, "en")).toBe("Temperature");
  });

  it("normalizes invalid and default location ids", () => {
    expect(normalizeLocationId(DEFAULT_LOCATION_ID)).toBe(DEFAULT_LOCATION_ID);
    expect(normalizeLocationId("kwun-tong")).toBe("kwun-tong");
    expect(normalizeLocationId("unknown-station")).toBe(DEFAULT_LOCATION_ID);
    expect(normalizeLocationId(null)).toBe(DEFAULT_LOCATION_ID);
    expect(normalizeLocationId(42)).toBe(DEFAULT_LOCATION_ID);
  });
});

describe("location preference persistence", () => {
  it("persists a selected district without resetting other settings and updates the badge", async () => {
    setStoredSettings({
      ...DEFAULT_SETTINGS,
      language: "en",
      notifyRainNowcast: true,
      badgeMode: "humidity",
      currentRefreshMinutes: 45
    });

    const next = await selectWeatherLocation("kwun-tong");

    expect(next.location).toBe("kwun-tong");
    expect(await getSettings()).toMatchObject({
      location: "kwun-tong",
      language: "en",
      notifyRainNowcast: true,
      badgeMode: "humidity",
      currentRefreshMinutes: 45
    });
    expect(sentMessages).toContainEqual({ type: "updateBadge" });
  });

  it("ignores invalid ids so unsupported stations cannot silently reset the district", async () => {
    setStoredSettings({ ...DEFAULT_SETTINGS, location: "sha-tin" });

    const unchanged = await selectWeatherLocation("unsupported-station");

    expect(unchanged.location).toBe("sha-tin");
    expect((await getSettings()).location).toBe("sha-tin");
    expect(sentMessages).toEqual([]);
  });

  it("allows returning explicitly to the default HKO location", async () => {
    setStoredSettings({ ...DEFAULT_SETTINGS, location: "kwun-tong" });

    const next = await selectWeatherLocation(DEFAULT_LOCATION_ID);

    expect(next.location).toBe(DEFAULT_LOCATION_ID);
    expect((await getSettings()).location).toBe(DEFAULT_LOCATION_ID);
    expect(sentMessages).toContainEqual({ type: "updateBadge" });
  });

  it("supports partial settings writes without erasing existing preferences", async () => {
    setStoredSettings({ ...DEFAULT_SETTINGS, language: "sc", notifyRainNowcast: true });

    await saveSettings({ location: "tai-po" });

    expect(await getSettings()).toMatchObject({
      location: "tai-po",
      language: "sc",
      notifyRainNowcast: true
    });
  });
});

describe("station vs territory-wide reading scope", () => {
  it("has no extra scope note for the default HKO location", () => {
    for (const language of ["tc", "sc", "en"] as const) {
      expect(readingScope(DEFAULT_LOCATION_ID, language).note).toBeNull();
    }
  });

  it("distinguishes station temperature from territory-wide humidity and UV", () => {
    expect(readingScope("kwun-tong", "tc")).toMatchObject({
      note: "觀塘站氣溫 · 濕度／紫外線為全港讀數",
      temperatureTitle: "觀塘 氣溫（觀塘 氣象站讀數）"
    });
    expect(readingScope("kwun-tong", "sc").note).toBe("观塘站气温 · 湿度／紫外线为全港读数");
    expect(readingScope("central-western", "tc")).toMatchObject({
      note: "香港公園站氣溫 · 濕度／紫外線為全港讀數"
    });
    expect(readingScope("central-western", "en")).toMatchObject({
      note: "Temp: Hong Kong Park station · Humidity/UV: territory-wide",
      temperatureTitle: "Central & Western temperature (Hong Kong Park station reading)"
    });
    expect(readingScope("kwun-tong", "en").humidityTitle).toContain("territory-wide");
    expect(readingScope("kwun-tong", "en").uvTitle).toContain("territory-wide");
  });

  it("states that the HKO HQ fallback is shown when the station has no reading", () => {
    expect(readingScope("central-western", "tc", false).note).toContain("天文台總部後備讀數");
    expect(readingScope("central-western", "tc", false).temperatureTitle).toContain(
      "天文台總部"
    );
    expect(readingScope("central-western", "en", false).note).toContain("HKO HQ fallback");
    expect(readingScope("central-western", "en", false).temperatureTitle).toContain(
      "Hong Kong Park station unavailable"
    );
  });
});

describe("concurrent district change, cache isolation and rain notification deduplication", () => {
  const NOW = Date.parse("2026-12-12T08:01:00.000Z");

  it("rejects stale generation and mismatched location or language nowcast responses", () => {
    const current = weather("tc", nowcast("sha-tin", [1.2]));
    expect(
      acceptRainNowcastResponse(
        current,
        { ok: true, data: weather("tc", nowcast("kwun-tong", [0])) },
        "sha-tin",
        1,
        2,
        NOW
      )
    ).toBeNull();
    expect(
      acceptRainNowcastResponse(
        current,
        { ok: true, data: weather("tc", nowcast("kwun-tong", [0])) },
        "sha-tin",
        1,
        1,
        NOW
      )
    ).toBeNull();
    expect(
      acceptRainNowcastResponse(
        current,
        { ok: true, data: weather("en", nowcast("sha-tin", [0])) },
        "sha-tin",
        1,
        1,
        NOW
      )
    ).toBeNull();
    expect(
      acceptRainNowcastResponse(
        current,
        { ok: true, data: weather("tc", nowcast("sha-tin", [4], { updatedAt: "202612120848" })) },
        "sha-tin",
        1,
        1,
        NOW
      )
    ).toBeNull();
  });

  it("accepts a matching current nowcast and keeps dry responses isolated by district", () => {
    const current = weather("tc", nowcast("sha-tin", [1.2]));
    const updated = acceptRainNowcastResponse(
      current,
      { ok: true, data: weather("tc", nowcast("sha-tin", [0])) },
      "sha-tin",
      2,
      2,
      NOW
    );
    expect(updated?.rainNowcast?.locationId).toBe("sha-tin");
    expect(updated?.rainNowcast?.steps.every((step) => step.rainfallMm === 0)).toBe(true);
    expect(current.rainNowcast?.steps[0]?.rainfallMm).toBe(1.2);
  });

  it("does not suppress a new district's rain alert because the previous district alerted", () => {
    const previous = nowcast("kwun-tong", [1.2], { alerted: true });
    const next = nowcast("sha-tin", [1.2]);
    expect(shouldNotifyRainNowcast(previous, next, NOW)).toBe(true);
    expect(shouldNotifyRainNowcast(previous, nowcast("kwun-tong", [1.2]), NOW)).toBe(false);
  });
});
