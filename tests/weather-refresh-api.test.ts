import { beforeEach, describe, expect, test, vi } from "vitest";
import type { WeatherData, WeatherWarning } from "../src/shared/types";

const mockState = vi.hoisted<{
  local: Record<string, unknown>;
  notifications: unknown[];
  sync: Record<string, unknown>;
}>(() => ({
  local: {},
  notifications: [],
  sync: {}
}));

vi.mock("../src/shared/browser-api", () => ({
  browserApi: {
    action: {
      setBadgeBackgroundColor: vi.fn(),
      setBadgeText: vi.fn()
    },
    notifications: {
      create: vi.fn((details: unknown) => {
        mockState.notifications.push(details);
        return Promise.resolve();
      })
    },
    runtime: {
      getUrl: (path: string) => path
    },
    storage: {
      local: {
        get: vi.fn((key: string) => Promise.resolve({ [key]: mockState.local[key] })),
        set: vi.fn((items: Record<string, unknown>) => {
          Object.assign(mockState.local, items);
          return Promise.resolve();
        })
      },
      sync: {
        get: vi.fn((key: string) => Promise.resolve({ [key]: mockState.sync[key] })),
        set: vi.fn((items: Record<string, unknown>) => {
          Object.assign(mockState.sync, items);
          return Promise.resolve();
        })
      }
    }
  }
}));

import { nowcastGridCsv } from "./support/nowcast-grid";
import {
  DEFAULT_SETTINGS,
  refreshCurrentWeather,
  refreshForecast,
  refreshRainNowcast,
  refreshWeather,
  refreshWeatherWarnings
} from "../src/shared/weather-service";

describe("weather refresh API usage", () => {
  beforeEach(() => {
    mockState.local = {};
    mockState.sync = {};
    mockState.notifications = [];
    vi.stubGlobal("fetch", vi.fn(fetchHkoFixture));
  });

  test("full refresh calls all four HKO weather datasets and latest UV CSV", async () => {
    const data = await refreshWeather(DEFAULT_SETTINGS);

    expect(fetchDataTypes()).toEqual(["rhrread", "fnd", "warnsum", "warningInfo"]);
    expect(fetchUrls()).toContain(
      "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_15min_uvindex_uc.csv"
    );
    expect(data.current.uvIndex).toBe(8.2);
    expect(data.current.uvDesc).toBe("甚高");
  });

  test("full refresh loads active tropical cyclone data best effort", async () => {
    vi.mocked(fetch).mockImplementation(fetchHkoWithTropicalCycloneFixture);

    const data = await refreshWeather(DEFAULT_SETTINGS);

    expect(fetchUrls()).toContain("https://www.weather.gov.hk/wxinfo/currwx/tc_list.xml");
    expect(fetchUrls()).toContain("https://www.weather.gov.hk/wxinfo/currwx/hko_tctrack_2611.xml");
    expect(fetchUrls().some((url) => url.includes("tc_gis"))).toBe(false);
    expect(fetchUrls().some((url) => url.includes("tc_des"))).toBe(false);
    expect(data.tropicalCyclones).toHaveLength(2);
    expect(data.tropicalCyclones[0]).toMatchObject({
      classification: "熱帶風暴",
      description: "米克拉位於香港以東北偏東約 1860 公里。",
      directionFromHongKong: "ENE",
      distanceKm: 1860,
      id: "2611",
      latitude: 29.7,
      longitude: 130.9,
      maxWindKmh: 65,
      name: "米克拉",
      observedAtHkt: "2026062702",
      trackMapUrl: "https://www.hko.gov.hk/wxinfo/currwx/nwp_2611.png",
      trackUrl: "https://www.hko.gov.hk/tc/wxinfo/currwx/tc_pos.htm?tcid=2611"
    });
    expect(data.tropicalCyclones[1]).toMatchObject({
      id: "2612",
      name: "海高斯"
    });
  });

  test("full refresh avoids duplicating unnamed tropical cyclone classifications", async () => {
    vi.mocked(fetch).mockImplementation(fetchHkoWithUnnamedTropicalCycloneFixture);

    const data = await refreshWeather(DEFAULT_SETTINGS);

    expect(data.tropicalCyclones).toHaveLength(1);
    expect(data.tropicalCyclones[0]).toMatchObject({
      classification: "熱帶低氣壓",
      chineseName: "熱帶低氣壓",
      englishName: "Tropical Depression",
      id: "2613",
      name: ""
    });
    expect(data.tropicalCyclones[0]?.description).toMatch(/^熱帶低氣壓位於香港以/);
  });

  test("full refresh keeps weather data when tropical cyclone fetch fails", async () => {
    vi.mocked(fetch).mockImplementation((input) => {
      const url = inputToUrl(input);
      if (url.endsWith("/wxinfo/currwx/tc_list.xml")) {
        return Promise.resolve({ ok: false, text: () => Promise.resolve("") } as Response);
      }
      return fetchHkoFixture(input);
    });

    const data = await refreshWeather(DEFAULT_SETTINGS);

    expect(data.current.temperature).toBe(30);
    expect(data.tropicalCyclones).toEqual([]);
  });

  test("current weather refresh only calls current readings and latest UV CSV", async () => {
    mockState.local.weatherCache = cachedWeather();

    const data = await refreshCurrentWeather(DEFAULT_SETTINGS);

    expect(fetchDataTypes()).toEqual(["rhrread"]);
    expect(fetchUrls()).toContain(
      "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_15min_uvindex_uc.csv"
    );
    expect(data.current.temperature).toBe(30);
    expect(data.current.uvIndex).toBe(8.2);
    expect(data.current.uvDesc).toBe("甚高");
    expect(data.forecast[0]?.date).toBe("20260618");
    expect(data.warnings.map((warning) => warning.code)).toEqual(["WRAINA"]);
  });

  test("current weather refresh keeps rhrread UV when latest UV CSV fails", async () => {
    mockState.local.weatherCache = cachedWeather();
    vi.mocked(fetch).mockImplementation((input) => {
      const url = inputToUrl(input);
      if (url.includes("latest_15min_uvindex")) {
        return Promise.resolve({ ok: false, text: () => Promise.resolve("") } as Response);
      }
      return fetchHkoFixture(input);
    });

    const data = await refreshCurrentWeather(DEFAULT_SETTINGS);

    expect(data.current.uvIndex).toBe(4);
    expect(data.current.uvDesc).toBe("中等");
  });

  test("forecast refresh only calls the forecast dataset", async () => {
    mockState.local.weatherCache = cachedWeather();

    const data = await refreshForecast(DEFAULT_SETTINGS);

    expect(fetchDataTypes()).toEqual(["fnd"]);
    expect(data.current.temperature).toBe(28);
    expect(data.forecast[0]?.date).toBe("20260619");
    expect(data.warnings.map((warning) => warning.code)).toEqual(["WRAINA"]);
  });

  test("warning refresh only calls warning summary and warning detail datasets", async () => {
    mockState.local.weatherCache = cachedWeather();

    const data = await refreshWeatherWarnings(DEFAULT_SETTINGS);

    expect(fetchDataTypes()).toEqual(["warnsum", "warningInfo"]);
    expect(data.current.temperature).toBe(28);
    expect(data.warnings.map((warning) => warning.code)).toEqual(["WTS"]);
    expect(data.current.warningSummary).toBe("雷暴警告");
  });

  test("unchanged warning summary reuses cached warning detail", async () => {
    mockState.local.weatherCache = {
      ...cachedWeatherWithSliceStates("2026-08-14T05:00:00.000Z"),
      current: {
        ...cachedWeather().current,
        warningSummary: "雷暴警告"
      },
      warningInfo: [
        {
          code: "WTS",
          contents: "已快取的雷暴詳情。",
          expireTime: "2026-06-18T03:30:00+08:00",
          issueTime: "2026-06-18T01:30:00+08:00",
          name: "雷暴警告",
          updateTime: "2026-06-18T02:00:00+08:00"
        }
      ],
      warnings: [thunderstormWarning()]
    };

    const data = await refreshWeatherWarnings(DEFAULT_SETTINGS);

    expect(fetchDataTypes()).toEqual(["warnsum"]);
    expect(data.warningInfo[0]?.contents).toBe("已快取的雷暴詳情。");
    expect(data.warnings[0]?.contents).toBe("已快取的雷暴詳情。");
  });

  test("changed warning detail failure preserves the previous warning slice", async () => {
    mockState.local.weatherCache = cachedWeatherWithSliceStates("2026-08-14T05:00:00.000Z");
    vi.mocked(fetch).mockImplementation((input) => {
      const url = new URL(inputToUrl(input));
      if (url.searchParams.get("dataType") === "warningInfo") {
        return Promise.resolve(responseWithStatus(404));
      }
      return fetchHkoFixture(input);
    });

    const data = await refreshWeatherWarnings(DEFAULT_SETTINGS);

    expect(fetchDataTypes()).toEqual(["warnsum", "warningInfo"]);
    expect(data.warnings.map((warning) => warning.code)).toEqual(["WRAINA"]);
    expect(data.sliceStates?.warnings).toMatchObject({
      stale: true,
      error: { message: "HKO request failed: 404" }
    });
  });

  test("localizes issued and cancelled warning notification titles in traditional Chinese", async () => {
    mockState.local.weatherCache = cachedWeather();

    await refreshWeatherWarnings(DEFAULT_SETTINGS);

    expect(notificationAt(0)).toMatchObject({
      title: "天氣警告發出",
      message: "雷暴警告"
    });
    expect(notificationAt(1)).toMatchObject({
      title: "天氣警告取消",
      message: "暴雨警告信號"
    });
  });

  test("localizes extended warning notification titles in traditional Chinese", async () => {
    mockState.local.weatherCache = {
      ...cachedWeather(),
      warnings: [
        thunderstormWarning({
          expireTime: "2026-06-18T02:30:00+08:00",
          updateTime: "2026-06-18T02:00:00+08:00"
        })
      ]
    };

    await refreshWeatherWarnings({
      ...DEFAULT_SETTINGS,
      notifyCancelled: false,
      notifyIssued: false,
      notifyUpdated: true
    });

    expect(mockState.notifications).toHaveLength(1);
    expect(notificationAt(0)).toMatchObject({
      title: "天氣警告延長",
      message: "雷暴警告"
    });
  });

  test("localizes updated warning notification titles in traditional Chinese", async () => {
    mockState.local.weatherCache = {
      ...cachedWeather(),
      warnings: [
        thunderstormWarning({
          expireTime: "2026-06-18T03:30:00+08:00",
          updateTime: "2026-06-18T01:45:00+08:00"
        })
      ]
    };

    await refreshWeatherWarnings({
      ...DEFAULT_SETTINGS,
      notifyCancelled: false,
      notifyExtended: true,
      notifyIssued: false,
      notifyUpdated: true
    });

    expect(mockState.notifications).toHaveLength(1);
    expect(notificationAt(0)).toMatchObject({
      title: "天氣警告更新",
      message: "雷暴警告"
    });
  });

  test("localizes issued warning notification titles in simplified Chinese", async () => {
    mockState.local.weatherCache = {
      ...cachedWeather(),
      language: "sc",
      warnings: []
    };

    await refreshWeatherWarnings({
      ...DEFAULT_SETTINGS,
      language: "sc",
      notifyCancelled: false
    });

    expect(notificationAt(0)).toMatchObject({
      title: "天气警告发出",
      message: "雷暴警告"
    });
  });

  test("sends warning notifications only for selected categories", async () => {
    mockState.local.weatherCache = {
      ...cachedWeather(),
      warnings: []
    };

    await refreshWeatherWarnings({
      ...DEFAULT_SETTINGS,
      notifyCancelled: false,
      notifyWarningCategories: ["thunderstorm"]
    });

    expect(mockState.notifications).toHaveLength(1);
    expect(notificationAt(0)).toMatchObject({
      title: "天氣警告發出",
      message: "雷暴警告"
    });
  });

  test("suppresses issued warning notifications for unselected categories", async () => {
    mockState.local.weatherCache = {
      ...cachedWeather(),
      warnings: []
    };

    await refreshWeatherWarnings({
      ...DEFAULT_SETTINGS,
      notifyWarningCategories: ["rain-amber"]
    });

    expect(mockState.notifications).toHaveLength(0);
  });

  test("suppresses cancelled extended and updated notifications for unselected categories", async () => {
    mockState.local.weatherCache = {
      ...cachedWeather(),
      warnings: [
        thunderstormWarning({
          expireTime: "2026-06-18T02:30:00+08:00",
          updateTime: "2026-06-18T01:45:00+08:00"
        }),
        {
          ...rainWarning("WRAINR"),
          name: "紅色暴雨警告信號"
        }
      ]
    };

    await refreshWeatherWarnings({
      ...DEFAULT_SETTINGS,
      notifyUpdated: true,
      notifyWarningCategories: ["rain-red"]
    });

    expect(mockState.notifications).toHaveLength(1);
    expect(notificationAt(0)).toMatchObject({
      title: "天氣警告取消",
      message: "紅色暴雨警告信號"
    });
  });

  test("does not request HKO data when every cached slice is fresh", async () => {
    const now = Date.parse("2026-08-14T06:00:00.000Z");
    mockState.local.weatherCache = cachedWeatherWithSliceStates("2026-08-14T05:59:00.000Z");

    const data = await refreshWeather(DEFAULT_SETTINGS, { force: false, now });

    expect(fetch).not.toHaveBeenCalled();
    expect(data.current.temperature).toBe(28);
  });

  test("merges partial refreshes that complete in reverse order", async () => {
    mockState.local.weatherCache = cachedWeatherWithSliceStates("2026-08-14T05:00:00.000Z");
    let resolveCurrent!: (response: Response) => void;
    let resolveForecast!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation((input) => {
      const url = new URL(inputToUrl(input));
      const dataType = url.searchParams.get("dataType");
      if (dataType === "rhrread") {
        return new Promise<Response>((resolve) => {
          resolveCurrent = resolve;
        });
      }
      if (dataType === "fnd") {
        return new Promise<Response>((resolve) => {
          resolveForecast = resolve;
        });
      }
      return fetchHkoFixture(input);
    });

    const currentRefresh = refreshCurrentWeather(DEFAULT_SETTINGS);
    const forecastRefresh = refreshForecast(DEFAULT_SETTINGS);
    await vi.waitFor(() => expect(resolveCurrent).toBeTypeOf("function"));
    await vi.waitFor(() => expect(resolveForecast).toBeTypeOf("function"));

    resolveForecast(jsonResponse(hkoPayload("fnd")));
    await forecastRefresh;
    resolveCurrent(jsonResponse(hkoPayload("rhrread")));
    await currentRefresh;

    const stored = mockState.local.weatherCache as WeatherData;
    expect(stored.current.temperature).toBe(30);
    expect(stored.forecast[0]?.date).toBe("20260619");
  });

  test("does not let an older same-slice refresh overwrite a newer result", async () => {
    mockState.local.weatherCache = cachedWeatherWithSliceStates("2026-08-14T05:00:00.000Z");
    const currentResolvers: Array<(response: Response) => void> = [];
    vi.mocked(fetch).mockImplementation((input) => {
      const url = new URL(inputToUrl(input));
      if (url.searchParams.get("dataType") === "rhrread") {
        return new Promise<Response>((resolve) => {
          currentResolvers.push(resolve);
        });
      }
      return fetchHkoFixture(input);
    });

    const olderRefresh = refreshCurrentWeather(DEFAULT_SETTINGS);
    await vi.waitFor(() => expect(currentResolvers).toHaveLength(1));
    const newerRefresh = refreshCurrentWeather(DEFAULT_SETTINGS);
    await vi.waitFor(() => expect(currentResolvers).toHaveLength(2));

    currentResolvers[1]?.(jsonResponse(currentPayload(31)));
    await newerRefresh;
    currentResolvers[0]?.(jsonResponse(currentPayload(29)));
    await olderRefresh;

    const stored = mockState.local.weatherCache as WeatherData;
    expect(stored.current.temperature).toBe(31);
  });

  test("preserves last successful tropical cyclone data after a transient failure", async () => {
    mockState.local.weatherCache = {
      ...cachedWeatherWithSliceStates("2026-08-14T05:00:00.000Z"),
      tropicalCyclones: [cachedTropicalCyclone()]
    };
    vi.mocked(fetch).mockImplementation((input) => {
      if (inputToUrl(input).endsWith("/wxinfo/currwx/tc_list.xml")) {
        return Promise.resolve(responseWithStatus(503));
      }
      return fetchHkoFixture(input);
    });

    const data = await refreshWeather(DEFAULT_SETTINGS, { force: true });

    expect(data.tropicalCyclones).toEqual([cachedTropicalCyclone()]);
    expect(data.sliceStates?.tropicalCyclones).toMatchObject({
      stale: true,
      error: { message: "HKO request failed: 503" }
    });
  });

  test("preserves last successful tropical cyclone data after a track parse failure", async () => {
    mockState.local.weatherCache = {
      ...cachedWeatherWithSliceStates("2026-08-14T05:00:00.000Z"),
      tropicalCyclones: [cachedTropicalCyclone()]
    };
    vi.mocked(fetch).mockImplementation((input) => {
      const url = inputToUrl(input);
      if (url.endsWith("/wxinfo/currwx/tc_list.xml")) {
        return Promise.resolve(
          textResponse(`
            <TropicalCycloneList>
              <TropicalCyclone>
                <TropicalCycloneID>2611</TropicalCycloneID>
                <TropicalCycloneChineseName>米克拉</TropicalCycloneChineseName>
                <TropicalCycloneEnglishName>MEKKHALA</TropicalCycloneEnglishName>
                <TropicalCycloneURL>https://www.weather.gov.hk/wxinfo/currwx/hko_tctrack_2611.xml</TropicalCycloneURL>
              </TropicalCyclone>
            </TropicalCycloneList>`)
        );
      }
      if (url.endsWith("/wxinfo/currwx/hko_tctrack_2611.xml")) {
        return Promise.resolve(textResponse("not valid track XML"));
      }
      return fetchHkoFixture(input);
    });

    const data = await refreshWeather(DEFAULT_SETTINGS, { force: true });

    expect(data.tropicalCyclones).toEqual([cachedTropicalCyclone()]);
    expect(data.sliceStates?.tropicalCyclones).toMatchObject({
      stale: true,
      error: { message: "Invalid HKO tropical cyclone track data." }
    });
  });

  test("migrates a legacy cache to per-slice freshness metadata", async () => {
    mockState.local.weatherCache = cachedWeather();

    const data = await refreshWeather(DEFAULT_SETTINGS, { force: false });

    expect(data.sliceStates).toBeDefined();
    expect(Object.values(data.sliceStates ?? {})).toHaveLength(4);
  });

  test.each([
    "<TropicalCycloneList>",
    "<TropicalCycloneList><TropicalCyclone><TropicalCycloneID>2611</TropicalCycloneID></TropicalCyclone></TropicalCycloneList>",
    "<TropicalCycloneList><TropicalCyclone></TropicalCycloneList>"
  ])("preserves successful cyclone data after malformed list XML: %s", async (xml) => {
    mockState.local.weatherCache = {
      ...cachedWeatherWithSliceStates("2026-08-14T05:00:00.000Z"),
      tropicalCyclones: [cachedTropicalCyclone()]
    };
    vi.mocked(fetch).mockImplementation((input) =>
      inputToUrl(input).endsWith("/wxinfo/currwx/tc_list.xml")
        ? Promise.resolve(textResponse(xml))
        : fetchHkoFixture(input)
    );
    const data = await refreshWeather(DEFAULT_SETTINGS);
    expect(data.tropicalCyclones).toEqual([cachedTropicalCyclone()]);
    expect(data.sliceStates?.tropicalCyclones).toMatchObject({
      stale: true,
      error: {
        message: "Invalid HKO tropical cyclone list data."
      }
    });
  });

  test.each(["<TropicalCycloneList></TropicalCycloneList>", "<TropicalCycloneList/>"])(
    "accepts a valid empty cyclone list: %s",
    async (xml) => {
      mockState.local.weatherCache = {
        ...cachedWeatherWithSliceStates("2026-08-14T05:00:00.000Z"),
        tropicalCyclones: [cachedTropicalCyclone()]
      };
      vi.mocked(fetch).mockImplementation((input) =>
        inputToUrl(input).endsWith("/wxinfo/currwx/tc_list.xml")
          ? Promise.resolve(textResponse(xml))
          : fetchHkoFixture(input)
      );
      const data = await refreshWeather(DEFAULT_SETTINGS);
      expect(data.tropicalCyclones).toEqual([]);
      expect(data.sliceStates?.tropicalCyclones).toMatchObject({ stale: false, error: null });
    }
  );

  test("does not apply an old full-refresh error to a newer successful current slice", async () => {
    let currentRequests = 0;
    const pending: Array<() => void> = [];
    vi.mocked(fetch).mockImplementation((input) => {
      const url = new URL(inputToUrl(input));
      const dataType = url.searchParams.get("dataType");
      if (dataType === "rhrread") {
        currentRequests += 1;
        return Promise.resolve(
          currentRequests === 1 ? responseWithStatus(404) : jsonResponse(currentPayload(31))
        );
      }
      if (dataType === "fnd" || dataType === "warnsum" || url.pathname.endsWith("tc_list.xml")) {
        return new Promise<Response>((resolve) =>
          pending.push(() =>
            resolve(
              url.pathname.endsWith("tc_list.xml")
                ? textResponse("<TropicalCycloneList></TropicalCycloneList>")
                : jsonResponse(hkoPayload(dataType))
            )
          )
        );
      }
      return fetchHkoFixture(input);
    });
    const older = refreshWeather(DEFAULT_SETTINGS);
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    expect(mockState.local.weatherCache).toBeUndefined();
    await refreshCurrentWeather(DEFAULT_SETTINGS);
    pending.forEach((finish) => finish());
    await older;
    const stored = mockState.local.weatherCache as WeatherData;
    expect(stored.current.temperature).toBe(31);
    expect(stored.sliceStates?.current).toMatchObject({ stale: false, error: null });
  });

  test("filters amber red and black rainstorm warning notifications independently", async () => {
    const cases = [
      { code: "WRAINA", selected: "rain-amber", blocked: "rain-red" },
      { code: "WRAINR", selected: "rain-red", blocked: "rain-black" },
      { code: "WRAINB", selected: "rain-black", blocked: "rain-amber" }
    ] as const;

    for (const { code, selected, blocked } of cases) {
      mockState.local.weatherCache = {
        ...cachedWeather(),
        warnings: []
      };
      mockState.notifications = [];
      vi.mocked(fetch).mockImplementation((input) => {
        const url = new URL(inputToUrl(input));
        if (url.searchParams.get("dataType") === "warnsum") {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                WRAIN: {
                  code,
                  issueTime: "2026-06-18T01:30:00+08:00",
                  name: "暴雨警告信號"
                }
              })
          } as Response);
        }
        return fetchHkoFixture(input);
      });

      await refreshWeatherWarnings({
        ...DEFAULT_SETTINGS,
        notifyWarningCategories: [blocked]
      });

      expect(mockState.notifications).toHaveLength(0);

      mockState.local.weatherCache = {
        ...cachedWeather(),
        warnings: []
      };
      mockState.notifications = [];
      await refreshWeatherWarnings({
        ...DEFAULT_SETTINGS,
        notifyWarningCategories: [selected]
      });

      expect(notificationAt(0)).toMatchObject({
        title: "天氣警告發出",
        message: "暴雨警告信號"
      });
    }
  });

  test("full refresh never downloads the rain nowcast", async () => {
    await refreshWeather(DEFAULT_SETTINGS);

    expect(fetchUrls()).not.toContain(RAIN_NOWCAST_URL);
  });

  test("stores the rain nowcast for the selected district next to the weather slices", async () => {
    mockState.local.weatherCache = cachedWeather();
    mockState.sync.settings = { ...DEFAULT_SETTINGS, location: "sha-tin" };
    vi.mocked(fetch).mockImplementation(fetchWithRainNowcast(nowcastCsv([0, 1.2, 3, 0])));

    const data = await refreshRainNowcast({ ...DEFAULT_SETTINGS, location: "sha-tin" });

    expect(nowcastRequests()).toEqual(["range", "full"]);
    expect(data?.current.temperature).toBe(28);
    expect(data?.rainNowcast).toMatchObject({
      locationId: "sha-tin",
      updatedAt: "202612031448",
      steps: [
        { endTime: "202612031518", rainfallMm: 0 },
        { endTime: "202612031548", rainfallMm: 1.2 },
        { endTime: "202612031618", rainfallMm: 3 },
        { endTime: "202612031648", rainfallMm: 0 }
      ]
    });
  });

  test("downloads only the rows near the selected district when HKO serves byte ranges", async () => {
    const csv = nowcastGridCsv((step, lat, lon) =>
      step === 1 && Math.abs(lat - 22.383) < 0.03 && Math.abs(lon - 114.188) < 0.03 ? 2.5 : 0
    );
    mockState.sync.settings = { ...DEFAULT_SETTINGS, location: "sha-tin" };
    vi.mocked(fetch).mockImplementation(fetchWithRainNowcast(csv));

    const data = await refreshRainNowcast({ ...DEFAULT_SETTINGS, location: "sha-tin" });

    expect(nowcastRequests().every((kind) => kind === "range")).toBe(true);
    expect(data?.rainNowcast?.steps.map((step) => step.rainfallMm)).toEqual([0, 2.5, 0, 0]);
  });

  test("never downloads the whole file when a full download is not allowed", async () => {
    mockState.local.weatherCache = cachedWeather();
    mockState.sync.settings = { ...DEFAULT_SETTINGS, location: "sha-tin" };
    vi.mocked(fetch).mockImplementation(fetchWithRainNowcast(nowcastCsv([2, 2, 2, 2])));

    const data = await refreshRainNowcast(
      { ...DEFAULT_SETTINGS, location: "sha-tin" },
      { allowFullDownload: false }
    );

    expect(nowcastRequests()).toEqual(["range"]);
    expect(data).toEqual(cachedWeather());
  });

  test("reuses a rain nowcast downloaded under ten minutes ago for the same district", async () => {
    const now = Date.parse("2026-08-14T06:00:00.000Z");
    mockState.local.weatherCache = {
      ...cachedWeatherWithSliceStates("2026-08-14T05:59:00.000Z"),
      rainNowcast: storedNowcast("sha-tin", "2026-08-14T05:52:00.000Z")
    };
    mockState.sync.settings = { ...DEFAULT_SETTINGS, location: "tai-po" };

    await refreshRainNowcast({ ...DEFAULT_SETTINGS, location: "sha-tin" }, { now });
    expect(fetch).not.toHaveBeenCalled();

    vi.mocked(fetch).mockImplementation(fetchWithRainNowcast(nowcastCsv([0, 0, 0, 0])));
    await refreshRainNowcast({ ...DEFAULT_SETTINGS, location: "tai-po" }, { now });
    expect(nowcastRequests()).toHaveLength(2);

    await refreshRainNowcast(
      { ...DEFAULT_SETTINGS, location: "tai-po" },
      { force: true, now: now + 60_000 }
    );
    expect(nowcastRequests()).toHaveLength(4);
  });

  test("keeps a newer HKO run when an older download finishes last", async () => {
    const newer = {
      ...storedNowcast("sha-tin", "2026-12-03T07:00:00.000Z"),
      updatedAt: "202612031500"
    };
    mockState.local.weatherCache = { ...cachedWeather(), rainNowcast: newer };
    mockState.sync.settings = { ...DEFAULT_SETTINGS, location: "sha-tin" };
    vi.mocked(fetch).mockImplementation(fetchWithRainNowcast(nowcastCsv([0, 1.2, 3, 0])));

    const data = await refreshRainNowcast(
      { ...DEFAULT_SETTINGS, location: "sha-tin" },
      { force: true }
    );

    expect(data?.rainNowcast).toEqual(newer);
  });

  test("keeps the cache untouched when the rain nowcast fails", async () => {
    mockState.local.weatherCache = cachedWeather();
    vi.mocked(fetch).mockResolvedValue(responseWithStatus(404));

    const data = await refreshRainNowcast(DEFAULT_SETTINGS);

    expect(data).toEqual(cachedWeather());
  });

  test("discards a nowcast that finishes after the language changed", async () => {
    mockState.local.weatherCache = cachedWeather();
    mockState.sync.settings = { ...DEFAULT_SETTINGS, language: "en", notifyRainNowcast: true };
    vi.mocked(fetch).mockImplementation(
      fetchWithRainNowcast(nowcastCsv([2, 2, 2, 2], 22.3027, 114.1772))
    );

    await refreshRainNowcast({ ...DEFAULT_SETTINGS, notifyRainNowcast: true });

    expect(mockState.local.weatherCache).toEqual(cachedWeather());
    expect(mockState.notifications).toHaveLength(0);
  });

  test("does not overwrite weather cached in another language", async () => {
    mockState.local.weatherCache = cachedWeather();
    vi.mocked(fetch).mockImplementation(
      fetchWithRainNowcast(nowcastCsv([2, 2, 2, 2], 22.3027, 114.1772))
    );

    await refreshRainNowcast({ ...DEFAULT_SETTINGS, language: "en" });

    expect(mockState.local.weatherCache).toEqual(cachedWeather());
  });

  test("discards a nowcast that finishes after the district changed", async () => {
    mockState.sync.settings = { ...DEFAULT_SETTINGS, location: "tai-po", notifyRainNowcast: true };
    vi.mocked(fetch).mockImplementation(fetchWithRainNowcast(nowcastCsv([2, 2, 2, 2])));

    await refreshRainNowcast({ ...DEFAULT_SETTINGS, location: "sha-tin", notifyRainNowcast: true });

    expect(mockState.local.weatherCache).toBeUndefined();
    expect(mockState.notifications).toHaveLength(0);
  });

  test("notifies once when rain newly appears for the selected district", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-03T07:00:00.000Z"), toFake: ["Date"] });
    const settings = { ...DEFAULT_SETTINGS, location: "sha-tin" as const, notifyRainNowcast: true };
    mockState.sync.settings = settings;
    vi.mocked(fetch).mockImplementation(fetchWithRainNowcast(nowcastCsv([0, 1.2, 3, 0])));

    try {
      await refreshRainNowcast(settings);
      await refreshRainNowcast(settings, { force: true });
    } finally {
      vi.useRealTimers();
    }

    expect(mockState.notifications).toHaveLength(1);
    expect(notificationAt(0)).toMatchObject({
      title: "降雨提示",
      message: "沙田：約 20 分鐘後有微雨，15:48 起轉中雨"
    });
  });

  test("alerts after rain alerts are turned on even if the wet run was already cached", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-03T07:00:00.000Z"), toFake: ["Date"] });
    const settings = { ...DEFAULT_SETTINGS, location: "sha-tin" as const };
    mockState.sync.settings = settings;
    vi.mocked(fetch).mockImplementation(fetchWithRainNowcast(nowcastCsv([0, 1.2, 3, 0])));

    try {
      await refreshRainNowcast(settings);
      mockState.sync.settings = { ...settings, notifyRainNowcast: true };
      await refreshRainNowcast({ ...settings, notifyRainNowcast: true }, { force: true });
    } finally {
      vi.useRealTimers();
    }

    expect(mockState.notifications).toHaveLength(1);
  });

  test("does not send rain notifications when they are turned off", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-03T07:00:00.000Z"), toFake: ["Date"] });
    vi.mocked(fetch).mockImplementation(fetchWithRainNowcast(nowcastCsv([2, 2, 2, 2])));

    try {
      await refreshRainNowcast({ ...DEFAULT_SETTINGS, location: "sha-tin" });
    } finally {
      vi.useRealTimers();
    }

    expect(mockState.notifications).toHaveLength(0);
  });

  test("names the Tsim Sha Tsui area in rain notifications without a chosen district", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-03T07:00:00.000Z"), toFake: ["Date"] });
    const settings = { ...DEFAULT_SETTINGS, language: "en" as const, notifyRainNowcast: true };
    mockState.sync.settings = settings;
    vi.mocked(fetch).mockImplementation(
      fetchWithRainNowcast(nowcastCsv([2, 0, 0, 0], 22.3027, 114.1772))
    );

    try {
      await refreshRainNowcast(settings);
    } finally {
      vi.useRealTimers();
    }

    expect(notificationAt(0)).toMatchObject({
      title: "Rain alert",
      message: "Near Tsim Sha Tsui: Light rain within 30 min"
    });
  });

  test("warning refresh can seed its slice without unrelated requests", async () => {
    const data = await refreshWeatherWarnings(DEFAULT_SETTINGS);

    expect(fetchDataTypes()).toEqual(["warnsum", "warningInfo"]);
    expect(data.current.temperature).toBeNull();
    expect(data.forecast).toEqual([]);
    expect(data.warnings.map((warning) => warning.code)).toEqual(["WTS"]);
  });
});

const RAIN_NOWCAST_URL =
  "https://data.weather.gov.hk/weatherAPI/hko_data/F3/Gridded_rainfall_nowcast.csv";

function nowcastCsv(mm: number[], latitude = 22.383, longitude = 114.188): string {
  const ends = ["202612031518", "202612031548", "202612031618", "202612031648"];
  return [
    "Updated Date and Time (in Hong Kong Time),Ending Date and Time (in Hong Kong Time),Latitude (degree),Longitude (degree),Half-hourly Nowcast Accumulated Rainfall (mm)",
    ...mm.map((value, index) => `202612031448,${ends[index]},${latitude},${longitude},${value}`)
  ].join("\n");
}

/** Serves the nowcast like HKO does: byte ranges as 206, otherwise the whole file. */
function fetchWithRainNowcast(csv: string) {
  return (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    if (inputToUrl(input) !== RAIN_NOWCAST_URL) return fetchHkoFixture(input);
    const range = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader(init) ?? "");
    if (!range) return Promise.resolve(textResponse(csv));
    const slice = csv.slice(Number(range[1]), Number(range[2]) + 1);
    return Promise.resolve({
      ...textResponse(slice),
      status: 206,
      body: { cancel: () => Promise.resolve() }
    } as unknown as Response);
  };
}

function rangeHeader(init: RequestInit | undefined): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.Range;
}

/** Nowcast requests as "range" (partial) or "full" (whole 2.7 MB file). */
function nowcastRequests(): Array<"range" | "full"> {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([input]) => inputToUrl(input) === RAIN_NOWCAST_URL)
    .map(([, init]) => (rangeHeader(init) ? "range" : "full"));
}

function storedNowcast(
  locationId: "sha-tin" | "tai-po",
  fetchedAt: string
): NonNullable<WeatherData["rainNowcast"]> {
  return {
    locationId,
    updatedAt: "202608141348",
    fetchedAt,
    steps: [{ endTime: "202608141418", rainfallMm: 0 }]
  };
}

function fetchHkoFixture(input: string | URL | Request): Promise<Response> {
  const url = new URL(inputToUrl(input));
  if (url.pathname.endsWith("latest_15min_uvindex_uc.csv")) {
    return Promise.resolve({
      ok: true,
      text: () => Promise.resolve("\uFEFF日期 時間,過去十五分鐘平均紫外線指數 202606201800,8.2")
    } as Response);
  }

  const dataType = url.searchParams.get("dataType");

  return Promise.resolve({
    ok: true,
    json: () => Promise.resolve(hkoPayload(dataType))
  } as Response);
}

function fetchDataTypes(): string[] {
  return vi
    .mocked(fetch)
    .mock.calls.map(([input]) => new URL(inputToUrl(input)).searchParams.get("dataType"))
    .filter((dataType): dataType is string => Boolean(dataType));
}

function fetchUrls(): string[] {
  return vi.mocked(fetch).mock.calls.map(([input]) => inputToUrl(input));
}

function inputToUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function hkoPayload(dataType: string | null): unknown {
  if (dataType === "rhrread") {
    return currentPayload(30);
  }

  if (dataType === "fnd") {
    return {
      weatherForecast: [
        {
          ForecastIcon: 52,
          forecastDate: "20260619",
          forecastMaxtemp: { value: 32 },
          forecastMintemp: { value: 27 },
          week: "五"
        }
      ]
    };
  }

  if (dataType === "warnsum") {
    return {
      WTS: {
        code: "WTS",
        expireTime: "2026-06-18T03:30:00+08:00",
        issueTime: "2026-06-18T01:30:00+08:00",
        name: "雷暴警告",
        updateTime: "2026-06-18T02:00:00+08:00"
      }
    };
  }

  if (dataType === "warningInfo") {
    return {
      details: [
        {
          contents: ["雷暴警告現正生效。"],
          expireTime: "2026-06-18T03:30:00+08:00",
          issueTime: "2026-06-18T01:30:00+08:00",
          subtype: "雷暴警告",
          updateTime: "2026-06-18T02:00:00+08:00",
          warningStatementCode: "WTS"
        }
      ]
    };
  }

  throw new Error(`Unexpected dataType: ${dataType}`);
}

function currentPayload(temperature: number): unknown {
  return {
    forecastDesc: "短暫時間有陽光",
    humidity: { data: [{ place: "香港天文台", value: 82 }] },
    icon: [52],
    specialWxTips: ["局部地區有大雨"],
    temperature: { data: [{ place: "香港天文台", value: temperature }] },
    uvindex: { data: [{ value: 4, desc: "中等" }] }
  };
}

function fetchHkoWithTropicalCycloneFixture(input: string | URL | Request): Promise<Response> {
  const url = inputToUrl(input);
  if (url === "https://www.weather.gov.hk/wxinfo/currwx/tc_list.xml") {
    return Promise.resolve({
      ok: true,
      text: () =>
        Promise.resolve(`<?xml version="1.0" encoding="UTF-8"?>
          <TropicalCycloneList>
            <TropicalCyclone>
              <TropicalCycloneID>2611</TropicalCycloneID>
              <TropicalCycloneChineseName>米克拉</TropicalCycloneChineseName>
              <TropicalCycloneEnglishName>MEKKHALA</TropicalCycloneEnglishName>
              <TropicalCycloneURL>http://www.weather.gov.hk/wxinfo/currwx/hko_tctrack_2611.xml</TropicalCycloneURL>
            </TropicalCyclone>
            <TropicalCyclone>
              <TropicalCycloneID>2612</TropicalCycloneID>
              <TropicalCycloneChineseName>海高斯</TropicalCycloneChineseName>
              <TropicalCycloneEnglishName>HIGOS</TropicalCycloneEnglishName>
              <TropicalCycloneURL>https://www.weather.gov.hk/wxinfo/currwx/hko_tctrack_2612.xml</TropicalCycloneURL>
            </TropicalCyclone>
          </TropicalCycloneList>`)
    } as Response);
  }

  if (url === "https://www.weather.gov.hk/wxinfo/currwx/hko_tctrack_2611.xml") {
    return Promise.resolve({
      ok: true,
      text: () =>
        Promise.resolve(
          tropicalCycloneTrackXml("2611", "MEKKHALA", "Tropical Storm", 65, 29.7, 130.9)
        )
    } as Response);
  }

  if (url === "https://www.weather.gov.hk/wxinfo/currwx/hko_tctrack_2612.xml") {
    return Promise.resolve({
      ok: true,
      text: () =>
        Promise.resolve(tropicalCycloneTrackXml("2612", "HIGOS", "Tropical Storm", 75, 17.5, 137.1))
    } as Response);
  }

  return fetchHkoFixture(input);
}

function fetchHkoWithUnnamedTropicalCycloneFixture(
  input: string | URL | Request
): Promise<Response> {
  const url = inputToUrl(input);
  if (url === "https://www.weather.gov.hk/wxinfo/currwx/tc_list.xml") {
    return Promise.resolve({
      ok: true,
      text: () =>
        Promise.resolve(`<?xml version="1.0" encoding="UTF-8"?>
          <TropicalCycloneList>
            <TropicalCyclone>
              <TropicalCycloneID>2613</TropicalCycloneID>
              <TropicalCycloneChineseName>熱帶低氣壓</TropicalCycloneChineseName>
              <TropicalCycloneEnglishName>Tropical Depression</TropicalCycloneEnglishName>
              <TropicalCycloneURL>http://www.weather.gov.hk/wxinfo/currwx/hko_tctrack_2613.xml</TropicalCycloneURL>
            </TropicalCyclone>
          </TropicalCycloneList>`)
    } as Response);
  }

  if (url === "https://www.weather.gov.hk/wxinfo/currwx/hko_tctrack_2613.xml") {
    return Promise.resolve({
      ok: true,
      text: () =>
        Promise.resolve(
          tropicalCycloneTrackXml(
            "2613",
            "Tropical Depression",
            "Tropical Depression",
            45,
            14.9,
            116.9
          )
        )
    } as Response);
  }

  return fetchHkoFixture(input);
}

function tropicalCycloneTrackXml(
  id: string,
  name: string,
  intensity: string,
  windKmh: number,
  latitude: number,
  longitude: number
): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
    <TropicalCycloneTrack tcid="${id}">
      <BulletinHeader>
        <BulletinTime>2026-06-27T04:00:18+08:00</BulletinTime>
      </BulletinHeader>
      <WeatherReport>
        <TropicalCycloneName>${name}</TropicalCycloneName>
        <AnalysisInformation>
          <Intensity>${intensity}</Intensity>
          <MaximumWind>${windKmh}km/h</MaximumWind>
          <Time>2026-06-26T18:00:00+00:00</Time>
          <Latitude>${latitude.toFixed(2)}N</Latitude>
          <Longitude>${longitude.toFixed(2)}E</Longitude>
        </AnalysisInformation>
      </WeatherReport>
    </TropicalCycloneTrack>`;
}

function cachedWeather(): WeatherData {
  return {
    current: {
      forecast: "多雲",
      humidity: 87,
      icon: 64,
      rainfall: null,
      temperature: 28,
      tips: [],
      uvDesc: "低",
      uvIndex: 0.4,
      warningMessages: [],
      warningSummary: "暴雨警告信號"
    },
    error: null,
    fetchedAt: "2026-06-18T04:00:00.000Z",
    forecast: [
      {
        date: "20260618",
        humidity: "70-90%",
        icon: 64,
        maxTemp: 31,
        minTemp: 27,
        text: "多雲",
        weekday: "四",
        wind: "東至東南風"
      }
    ],
    language: "tc",
    stale: false,
    tropicalCyclones: [],
    warningInfo: [],
    warnings: [
      {
        badge: "黃",
        code: "WRAINA",
        contents: "",
        expireTime: "",
        issueTime: "2026-06-18T01:00:00+08:00",
        name: "暴雨警告信號",
        priority: 20,
        type: "rain-amber",
        updateTime: ""
      }
    ]
  };
}

function cachedWeatherWithSliceStates(fetchedAt: string): WeatherData {
  const state = { error: null, fetchedAt, stale: false };
  return {
    ...cachedWeather(),
    fetchedAt,
    sliceStates: {
      current: { ...state },
      forecast: { ...state },
      tropicalCyclones: { ...state },
      warnings: { ...state }
    }
  };
}

function cachedTropicalCyclone(): WeatherData["tropicalCyclones"][number] {
  return {
    classification: "熱帶風暴",
    description: "測試氣旋位於香港以東。",
    directionFromHongKong: "E",
    distanceKm: 900,
    id: "2601",
    latitude: 22,
    longitude: 124,
    maxWindKmh: 65,
    name: "測試氣旋",
    observedAtHkt: "202608141200",
    trackMapUrl: "https://www.hko.gov.hk/wxinfo/currwx/nwp_2601.png",
    trackUrl: "https://www.hko.gov.hk/tc/wxinfo/currwx/tc_pos.htm?tcid=2601"
  };
}

function jsonResponse(payload: unknown): Response {
  return {
    json: () => Promise.resolve(payload),
    ok: true,
    status: 200
  } as Response;
}

function responseWithStatus(status: number): Response {
  return { ok: false, status } as Response;
}

function textResponse(text: string): Response {
  return {
    ok: true,
    status: 200,
    text: () => Promise.resolve(text)
  } as Response;
}

function notificationAt(index: number): { message?: string; title?: string } {
  return mockState.notifications[index] as { message?: string; title?: string };
}

function thunderstormWarning(overrides: Partial<WeatherWarning> = {}): WeatherWarning {
  return {
    badge: "雷",
    code: "WTS",
    contents: "",
    expireTime: "2026-06-18T03:30:00+08:00",
    issueTime: "2026-06-18T01:30:00+08:00",
    name: "雷暴警告",
    priority: 30,
    type: "thunderstorm",
    updateTime: "2026-06-18T02:00:00+08:00",
    ...overrides
  };
}

function rainWarning(code: "WRAINA" | "WRAINR" | "WRAINB"): WeatherWarning {
  const badge = code === "WRAINB" ? "黑" : code === "WRAINR" ? "紅" : "黃";
  return {
    badge,
    code,
    contents: "",
    expireTime: "",
    issueTime: "2026-06-18T01:00:00+08:00",
    name: "暴雨警告信號",
    priority: 20,
    type: code === "WRAINB" ? "rain-black" : code === "WRAINR" ? "rain-red" : "rain-amber",
    updateTime: ""
  };
}
