import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Settings, WeatherData } from "../src/shared/types";

type MessageHandler = (message: { force?: boolean; type?: string }) => unknown;
type AlarmHandler = (alarm: { name: string }) => Promise<void> | void;
type InstalledHandler = (reason?: string) => Promise<void> | void;

const mockBrowserApi = vi.hoisted(() => ({
  alarmHandler: null as AlarmHandler | null,
  clearAlarm: vi.fn(),
  createAlarm: vi.fn(),
  createTab: vi.fn(),
  installedHandler: null as InstalledHandler | null,
  messageHandler: null as MessageHandler | null
}));

const mockWeatherService = vi.hoisted(() => ({
  getCachedWeather: vi.fn(),
  getSettings: vi.fn(),
  refreshRainNowcast: vi.fn(),
  refreshCurrentWeather: vi.fn(),
  refreshForecast: vi.fn(),
  refreshWeather: vi.fn(),
  refreshWeatherWarnings: vi.fn(),
  TOOLBAR_BADGE_ALARM: "toolbar-badge",
  updateBadge: vi.fn()
}));

vi.mock("../src/shared/browser-api", () => ({
  browserApi: {
    alarms: {
      clear: mockBrowserApi.clearAlarm,
      create: mockBrowserApi.createAlarm,
      onAlarm: vi.fn((handler: AlarmHandler) => {
        mockBrowserApi.alarmHandler = handler;
      })
    },
    runtime: {
      getUrl: (path: string) => `chrome-extension://test/${path}`,
      onInstalled: vi.fn((handler: InstalledHandler) => {
        mockBrowserApi.installedHandler = handler;
      }),
      onMessage: vi.fn((handler: MessageHandler) => {
        mockBrowserApi.messageHandler = handler;
      }),
      onStartup: vi.fn()
    },
    storage: {
      onChanged: vi.fn()
    },
    tabs: {
      create: mockBrowserApi.createTab
    }
  }
}));

vi.mock("../src/shared/weather-service", () => mockWeatherService);

describe("background refresh coalescing", () => {
  beforeEach(() => {
    vi.resetModules();
    mockBrowserApi.messageHandler = null;
    mockBrowserApi.alarmHandler = null;
    mockBrowserApi.installedHandler = null;
    mockBrowserApi.clearAlarm.mockReset().mockResolvedValue(true);
    mockBrowserApi.createAlarm.mockReset().mockResolvedValue(undefined);
    mockBrowserApi.createTab.mockReset().mockResolvedValue({});
    mockWeatherService.getCachedWeather.mockReset().mockResolvedValue(null);
    mockWeatherService.getSettings.mockResolvedValue(settings());
    mockWeatherService.refreshRainNowcast.mockReset().mockResolvedValue(weatherData());
    mockWeatherService.refreshCurrentWeather.mockReset();
    mockWeatherService.refreshForecast.mockReset();
    mockWeatherService.refreshWeather.mockReset();
    mockWeatherService.refreshWeatherWarnings.mockReset();
    mockWeatherService.updateBadge.mockReset().mockResolvedValue(undefined);
  });

  test("shares simultaneous full refresh messages", async () => {
    const data = weatherData();
    let finishRefresh!: (data: WeatherData) => void;
    mockWeatherService.refreshWeather.mockReturnValue(
      new Promise<WeatherData>((resolve) => {
        finishRefresh = resolve;
      })
    );

    await import("../src/background");
    const handler = mockBrowserApi.messageHandler;
    if (!handler) throw new Error("Missing runtime message handler");

    const first = Promise.resolve(handler({ type: "refreshWeather" }));
    const second = Promise.resolve(handler({ type: "refreshWeather" }));

    await vi.waitFor(() => expect(mockWeatherService.refreshWeather).toHaveBeenCalledOnce());
    finishRefresh(data);

    await expect(first).resolves.toEqual({ ok: true, data });
    await expect(second).resolves.toEqual({ ok: true, data });
    expect(mockWeatherService.updateBadge).toHaveBeenCalledOnce();
  });

  test("distinguishes popup freshness checks from forced manual refreshes", async () => {
    const data = weatherData();
    mockWeatherService.refreshWeather.mockResolvedValue(data);

    await import("../src/background");
    const handler = mockBrowserApi.messageHandler;
    if (!handler) throw new Error("Missing runtime message handler");

    await handler({ force: false, type: "refreshWeather" });
    await handler({ force: true, type: "refreshWeather" });

    expect(mockWeatherService.refreshWeather).toHaveBeenNthCalledWith(1, settings(), {
      force: false
    });
    expect(mockWeatherService.refreshWeather).toHaveBeenNthCalledWith(2, settings(), {
      force: true
    });
  });

  test("answers the popup's rain nowcast request separately from the weather refresh", async () => {
    const data = { ...weatherData(), rainNowcast: null };
    mockWeatherService.refreshRainNowcast.mockResolvedValue(data);

    await import("../src/background");
    const handler = mockBrowserApi.messageHandler;
    if (!handler) throw new Error("Missing runtime message handler");

    await expect(handler({ force: true, type: "refreshRainNowcast" })).resolves.toEqual({
      ok: true,
      data
    });
    expect(mockWeatherService.refreshRainNowcast).toHaveBeenCalledWith(settings(), {
      force: true
    });
    expect(mockWeatherService.refreshWeather).not.toHaveBeenCalled();
    expect(mockWeatherService.updateBadge).not.toHaveBeenCalled();
  });

  test("opens the district setting on a fresh install without a synced district", async () => {
    mockWeatherService.refreshWeather.mockResolvedValue(weatherData());
    await import("../src/background");
    const installed = mockBrowserApi.installedHandler;
    if (!installed) throw new Error("Missing install handler");

    await installed("update");
    expect(mockBrowserApi.createTab).not.toHaveBeenCalled();

    mockWeatherService.getSettings.mockResolvedValue({ ...settings(), location: "sha-tin" });
    await installed("install");
    expect(mockBrowserApi.createTab).not.toHaveBeenCalled();

    mockWeatherService.getSettings.mockResolvedValue({ ...settings(), location: "default" });
    await installed("install");
    expect(mockBrowserApi.createTab).toHaveBeenCalledTimes(1);
    expect(mockBrowserApi.createTab).toHaveBeenCalledWith({
      url: "chrome-extension://test/options/index.html#location"
    });
  });

  test("schedules rain nowcast polling only while rain alerts are on", async () => {
    mockWeatherService.refreshWeather.mockResolvedValue(weatherData());
    await import("../src/background");
    const installed = mockBrowserApi.installedHandler;
    if (!installed) throw new Error("Missing install handler");

    await installed();
    expect(mockBrowserApi.clearAlarm).toHaveBeenCalledWith("rain-nowcast");
    expect(mockBrowserApi.createAlarm).not.toHaveBeenCalledWith("rain-nowcast", expect.anything());

    mockWeatherService.getSettings.mockResolvedValue({ ...settings(), notifyRainNowcast: true });
    await installed();
    expect(mockBrowserApi.createAlarm).toHaveBeenCalledWith("rain-nowcast", {
      periodInMinutes: 15
    });
  });

  test("checks the rain nowcast on every alarm, allowing the full file only when rain is plausible", async () => {
    const enabled = { ...settings(), notifyRainNowcast: true };
    mockWeatherService.getSettings.mockResolvedValue(enabled);
    await import("../src/background");
    const alarm = mockBrowserApi.alarmHandler;
    if (!alarm) throw new Error("Missing alarm handler");

    mockWeatherService.getCachedWeather.mockResolvedValue({
      ...weatherData(),
      current: { ...weatherData().current, icon: 50, rainfall: 0 }
    });
    await alarm({ name: "rain-nowcast" });
    expect(mockWeatherService.refreshRainNowcast).toHaveBeenLastCalledWith(enabled, {
      allowFullDownload: false
    });

    mockWeatherService.getCachedWeather.mockResolvedValue({
      ...weatherData(),
      current: { ...weatherData().current, icon: 63 }
    });
    await alarm({ name: "rain-nowcast" });
    expect(mockWeatherService.refreshRainNowcast).toHaveBeenLastCalledWith(enabled, {
      allowFullDownload: true
    });
  });

  test("does not let the popup share a range-only background check", async () => {
    const enabled = { ...settings(), notifyRainNowcast: true };
    mockWeatherService.getSettings.mockResolvedValue(enabled);
    mockWeatherService.getCachedWeather.mockResolvedValue({
      ...weatherData(),
      current: { ...weatherData().current, icon: 50, rainfall: 0 }
    });
    let finishAlarm!: (data: WeatherData) => void;
    mockWeatherService.refreshRainNowcast.mockImplementationOnce(
      () =>
        new Promise<WeatherData>((resolve) => {
          finishAlarm = resolve;
        })
    );
    await import("../src/background");
    const alarm = mockBrowserApi.alarmHandler;
    const handler = mockBrowserApi.messageHandler;
    if (!alarm || !handler) throw new Error("Missing background handlers");

    const background = Promise.resolve(alarm({ name: "rain-nowcast" }));
    await vi.waitFor(() => expect(mockWeatherService.refreshRainNowcast).toHaveBeenCalledOnce());
    await handler({ force: false, type: "refreshRainNowcast" });

    expect(mockWeatherService.refreshRainNowcast).toHaveBeenCalledTimes(2);
    expect(mockWeatherService.refreshRainNowcast).toHaveBeenLastCalledWith(enabled, {
      force: false
    });
    finishAlarm(weatherData());
    await background;
  });

  test("badges alarm refreshes with the settings saved while they were fetching", async () => {
    const data = weatherData();
    for (const [alarmName, refresh] of [
      ["current-weather", mockWeatherService.refreshCurrentWeather],
      ["weather-forecast", mockWeatherService.refreshForecast],
      ["weather-warnings", mockWeatherService.refreshWeatherWarnings]
    ] as const) {
      mockWeatherService.getSettings.mockResolvedValue(settings());
      mockWeatherService.updateBadge.mockClear();
      refresh.mockImplementation(() => {
        mockWeatherService.getSettings.mockResolvedValue({ ...settings(), location: "sha-tin" });
        return Promise.resolve(data);
      });
      vi.resetModules();
      await import("../src/background");
      const alarm = mockBrowserApi.alarmHandler;
      if (!alarm) throw new Error("Missing alarm handler");

      await alarm({ name: alarmName });

      expect(mockWeatherService.updateBadge).toHaveBeenCalledWith();
      expect(await mockWeatherService.getSettings()).toMatchObject({ location: "sha-tin" });
    }
  });

  test("uses the cache-only badge path for rotation alarms", async () => {
    await import("../src/background");
    const alarm = mockBrowserApi.alarmHandler;
    if (!alarm) throw new Error("Missing alarm handler");
    await alarm({ name: "toolbar-badge" });
    expect(mockWeatherService.updateBadge).toHaveBeenCalledOnce();
    expect(mockWeatherService.refreshWeather).not.toHaveBeenCalled();
    expect(mockWeatherService.refreshCurrentWeather).not.toHaveBeenCalled();
    expect(mockWeatherService.refreshWeatherWarnings).not.toHaveBeenCalled();
    expect(mockWeatherService.refreshForecast).not.toHaveBeenCalled();
  });

  test("ignores a leftover rain nowcast alarm after rain alerts are turned off", async () => {
    await import("../src/background");
    const alarm = mockBrowserApi.alarmHandler;
    if (!alarm) throw new Error("Missing alarm handler");
    mockWeatherService.getCachedWeather.mockResolvedValue(weatherData());

    await alarm({ name: "rain-nowcast" });

    expect(mockWeatherService.refreshRainNowcast).not.toHaveBeenCalled();
  });

  test("does not share an in-flight forced refresh after changing the language", async () => {
    let finishFirst!: (data: WeatherData) => void;
    const firstRefresh = new Promise<WeatherData>((resolve) => {
      finishFirst = resolve;
    });
    const englishData = { ...weatherData(), language: "en" as const };
    mockWeatherService.refreshWeather.mockImplementation((activeSettings: Settings) =>
      activeSettings.language === "tc" ? firstRefresh : Promise.resolve(englishData)
    );
    await import("../src/background");
    const handler = mockBrowserApi.messageHandler;
    if (!handler) throw new Error("Missing runtime message handler");
    const first = Promise.resolve(handler({ force: true, type: "refreshWeather" }));
    await vi.waitFor(() => expect(mockWeatherService.refreshWeather).toHaveBeenCalledOnce());
    mockWeatherService.getSettings.mockResolvedValue({ ...settings(), language: "en" });
    const second = Promise.resolve(handler({ force: true, type: "refreshWeather" }));
    try {
      await vi.waitFor(() => expect(mockWeatherService.refreshWeather).toHaveBeenCalledTimes(2));
      await expect(second).resolves.toEqual({ ok: true, data: englishData });
    } finally {
      finishFirst(weatherData());
      await first;
      await second;
    }
    expect(mockWeatherService.updateBadge).toHaveBeenCalledOnce();
    expect(mockWeatherService.updateBadge).toHaveBeenLastCalledWith();
  });
});

function settings(): Settings {
  return {
    badgeMode: "auto",
    currentRefreshMinutes: 15,
    location: "default",
    notifyRainNowcast: false,
    defaultRadarRangeKm: 64,
    language: "tc",
    notifyCancelled: true,
    notifyExtended: true,
    notifyIssued: true,
    notifyUpdated: false,
    notifyWarningCategories: [
      "rain-amber",
      "rain-red",
      "rain-black",
      "typhoon",
      "thunderstorm",
      "heat",
      "cold",
      "landslip",
      "flooding",
      "monsoon",
      "frost",
      "fire",
      "tsunami",
      "other"
    ],
    badgeWarningCategories: ["rain-amber", "rain-red", "rain-black", "typhoon", "thunderstorm"],
    warningCheckMinutes: 5
  };
}

function weatherData(): WeatherData {
  return {
    current: {
      forecast: "",
      humidity: 87,
      icon: 64,
      rainfall: null,
      temperature: 28,
      tips: [],
      uvDesc: "低",
      uvIndex: 0.4,
      warningMessages: [],
      warningSummary: ""
    },
    error: null,
    fetchedAt: "2026-06-18T04:00:00.000Z",
    forecast: [],
    language: "tc",
    stale: false,
    tropicalCyclones: [],
    warningInfo: [],
    warnings: []
  };
}
