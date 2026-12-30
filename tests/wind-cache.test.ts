import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { DEFAULT_SETTINGS, refreshCurrentWind } from "../src/shared/weather-service";
import { WIND_URLS } from "../src/shared/wind";
import type { Settings } from "../src/shared/types";

const state = vi.hoisted<{ store: Record<string, unknown> }>(() => ({ store: {} }));
vi.mock("../src/shared/browser-api", () => ({
  browserApi: {
    storage: {
      local: {
        get: (key: string) => Promise.resolve({ [key]: state.store[key] }),
        set: (values: Record<string, unknown>) => {
          Object.assign(state.store, values);
          return Promise.resolve();
        }
      }
    }
  }
}));

const NOW = Date.parse("2026-12-30T07:40:00Z"); // 15:40 HKT
const settings = (overrides: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  ...overrides
});

function windCsv(language: "tc" | "sc" | "en", station: string, direction: string, speed: string) {
  const header = {
    tc: "日期時間,自動氣象站,十分鐘平均風向（方位點）,十分鐘平均風速（公里/小時）,十分鐘最高陣風風速（公里/小時）",
    sc: "日期时间,自动气象站,十分钟平均风向（方位点）,十分钟平均风速（公里/小时）,十分钟最高阵风风速（公里/小时）",
    en: "Date time,Automatic Weather Station,10-Minute Mean Wind Direction(Compass points),10-Minute Mean Speed(km/hour),10-Minute Maximum Gust(km/hour)"
  }[language];
  return `${header}\n202612301530,${station},${direction},${speed},12\n`;
}

describe("current wind cache and failure isolation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    state.store = {
      weatherCache: {
        language: "tc",
        stale: false,
        error: null,
        fetchedAt: new Date(NOW).toISOString()
      }
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        const language = (Object.entries(WIND_URLS).find(([, value]) => value === url)?.[0] ??
          "tc") as "tc" | "sc" | "en";
        const station = {
          tc: "中環碼頭",
          sc: "中环码头",
          en: "Central Pier"
        }[language];
        return Promise.resolve(new Response(windCsv(language, station, "東", "9")));
      })
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("reuses a fresh snapshot across district switches and coalesces concurrent refreshes", async () => {
    const [first, second] = await Promise.all([
      refreshCurrentWind(settings({ location: "default" })),
      refreshCurrentWind(settings({ location: "default" }), { force: true })
    ]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      station: "中環碼頭",
      fallback: true,
      direction: "E",
      speedKmh: 9
    });
    expect(fetch).toHaveBeenCalledTimes(1);

    const district = await refreshCurrentWind(settings({ location: "central-western" }));
    expect(district).toMatchObject({ station: "中環碼頭", fallback: false, speedKmh: 9 });
    expect(fetch).toHaveBeenCalledTimes(1);

    const southern = await refreshCurrentWind(settings({ location: "southern" }));
    expect(southern).toBeNull(); // Station absent from the fixture: never substitute silently.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("forced refresh replaces the snapshot and a failed fetch keeps the last reading without touching weather cache", async () => {
    const initial = await refreshCurrentWind(settings());
    expect(initial?.speedKmh).toBe(9);
    const weatherCacheBefore = state.store.weatherCache;

    vi.mocked(fetch).mockResolvedValueOnce(new Response("maintenance", { status: 404 }));
    expect(await refreshCurrentWind(settings(), { force: true })).toEqual(initial);
    expect(state.store.weatherCache).toEqual(weatherCacheBefore);

    vi.mocked(fetch).mockResolvedValueOnce(new Response(windCsv("tc", "中環碼頭", "西北", "18")));
    expect(await refreshCurrentWind(settings(), { force: true })).toMatchObject({
      direction: "NW",
      speedKmh: 18
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test("expired caches re-fetch, and an unparseable response keeps the last valid snapshot", async () => {
    await refreshCurrentWind(settings());
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + 10 * 60_000 + 1);
    vi.mocked(fetch).mockResolvedValueOnce(new Response("<html>error</html>"));
    expect(await refreshCurrentWind(settings())).toMatchObject({ speedKmh: 9 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("hides the reading when cached observations expire after a long outage", async () => {
    expect(await refreshCurrentWind(settings())).toMatchObject({ speedKmh: 9 });
    vi.setSystemTime(NOW + 31 * 60_000);
    vi.mocked(fetch).mockResolvedValueOnce(new Response("maintenance", { status: 404 }));
    expect(await refreshCurrentWind(settings())).toBeNull();
  });

  test("concurrent district switches each receive their own mapped station reading", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(
        windCsv("tc", "中環碼頭", "東", "9") +
          "202612301530,沙田,西北,18,24\n" +
          "202612301530,黃竹坑,無風, ,0\n"
      )
    );
    const [central, shaTin, southern] = await Promise.all([
      refreshCurrentWind(settings({ location: "central-western" })),
      refreshCurrentWind(settings({ location: "sha-tin" })),
      refreshCurrentWind(settings({ location: "southern" }))
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(central).toMatchObject({
      station: "中環碼頭",
      fallback: false,
      direction: "E",
      speedKmh: 9
    });
    expect(shaTin).toMatchObject({
      station: "沙田",
      fallback: false,
      direction: "NW",
      speedKmh: 18
    });
    expect(southern).toMatchObject({
      station: "黃竹坑",
      fallback: false,
      direction: "calm",
      speedKmh: null
    });
  });

  test("language change fetches the localized CSV without breaking the weather cache", async () => {
    await refreshCurrentWind(settings());
    expect(fetch).toHaveBeenCalledWith(WIND_URLS.tc, expect.anything());
    const en = await refreshCurrentWind(settings({ language: "en" }));
    expect(fetch).toHaveBeenCalledWith(WIND_URLS.en, expect.anything());
    expect(en).toMatchObject({ station: "Central Pier", fallback: true, direction: "E" });
    expect(state.store.weatherCache).toMatchObject({ language: "tc" });
  });
});
