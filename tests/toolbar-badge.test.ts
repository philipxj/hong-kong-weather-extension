import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Settings, WeatherData, WeatherWarning, WarningType } from "../src/shared/types";

const NOW = Date.parse("2026-12-28T02:00:00Z");
const ALARM = "toolbar-badge";
const mockFetch = vi.fn();
const action = {
  setBadgeText: vi.fn(),
  setBadgeBackgroundColor: vi.fn(),
  setBadgeTextColor: vi.fn(),
  setIcon: vi.fn<(details: Parameters<typeof chrome.action.setIcon>[0]) => void>(),
  setTitle: vi.fn<(details: { title: string }) => void>()
};
let local: Record<string, unknown>;
let settings: Partial<Settings>;
let alarms: Record<string, { name: string; scheduledTime: number }>;
const createAlarm = vi.fn((name: string, info: { when: number }) => {
  alarms[name] = { name, scheduledTime: info.when };
  return Promise.resolve();
});
const clearAlarm = vi.fn((name: string) => Promise.resolve(delete alarms[name]));

function warning(
  code: string,
  type: WarningType,
  name: string,
  priority: number,
  badge: string,
  expireTime = ""
): WeatherWarning {
  return {
    code,
    type,
    name,
    priority,
    badge,
    issueTime: "",
    updateTime: "",
    contents: "",
    expireTime
  };
}
const cold = warning("WCOLD", "cold", "寒冷天氣警告", 45, "冷");
const hot = warning("WHOT", "heat", "酷熱天氣警告", 50, "熱");
const cyclone = warning("TC8NE", "typhoon", "八號東北烈風或暴風信號", 90, "T8");
const thunder = warning("WTS", "thunderstorm", "雷暴警告", 60, "雷");
function data(overrides: Partial<WeatherData> = {}): WeatherData {
  return {
    language: "tc",
    fetchedAt: new Date(NOW).toISOString(),
    stale: false,
    error: null,
    current: {
      temperature: 13,
      humidity: 75,
      humidityPlace: "香港天文台",
      icon: 51,
      temperatures: [{ place: "沙田", value: 12.7 }],
      rainfall: null,
      uvIndex: null,
      uvDesc: "",
      tips: [],
      warningMessages: [],
      forecast: "",
      warningSummary: ""
    },
    forecast: [],
    tropicalCyclones: [],
    warnings: [],
    warningInfo: [],
    ...overrides
  };
}
function putWeather(weather: WeatherData) {
  local.weatherCache = weather;
}
async function update() {
  await (await import("../src/shared/weather-service")).updateBadge();
}
function assertBadge(value: string, color: string, icon: string) {
  expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: value });
  expect(action.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color });
  expect(action.setBadgeTextColor).toHaveBeenLastCalledWith({ color: "#ffffff" });
  expect(action.setIcon).toHaveBeenLastCalledWith({ path: icon });
}

describe("cached toolbar badge", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    local = {};
    settings = { location: "sha-tin" };
    alarms = {};
    vi.stubGlobal("fetch", mockFetch);
    vi.stubGlobal("chrome", {
      action,
      storage: {
        sync: { get: () => Promise.resolve({ settings }) },
        local: {
          get: (key: string) => Promise.resolve({ [key]: local[key] }),
          set: (items: Record<string, unknown>) => Promise.resolve(Object.assign(local, items))
        }
      },
      alarms: {
        get: (name: string) => Promise.resolve(alarms[name]),
        create: createAlarm,
        clear: clearAlarm
      }
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  test("starts on district temperature then rotates through humidity; preserves phase on concurrent refresh and restart", async () => {
    putWeather(data({ warnings: [cold, cyclone, thunder] }));
    await update();
    assertBadge("13°", "#2f5f98", "assets/generated/toolbar-warning-tc8ne.png");
    expect(action.setTitle.mock.lastCall?.[0].title).toContain("香港天文台");
    expect(action.setTitle.mock.lastCall?.[0].title).toContain(cold.name);
    expect(action.setTitle.mock.lastCall?.[0].title).toContain(thunder.name);
    expect(alarms[ALARM]?.scheduledTime).toBe(NOW + 30_000);
    vi.setSystemTime(NOW + 10_000);
    await Promise.all([update(), update()]);
    expect(createAlarm).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + 30_000);
    delete alarms[ALARM];
    await update();
    assertBadge("75%", "#00796b", "assets/generated/toolbar-warning-tc8ne.png");
    vi.resetModules();
    await update();
    assertBadge("75%", "#00796b", "assets/generated/toolbar-warning-tc8ne.png");
    expect(createAlarm).toHaveBeenCalledTimes(2);
    vi.setSystemTime(NOW + 120_000);
    delete alarms[ALARM];
    await update();
    assertBadge("13°", "#2f5f98", "assets/generated/toolbar-warning-tc8ne.png");
    expect(alarms[ALARM]?.scheduledTime).toBe(NOW + 150_000);
    expect(mockFetch).not.toHaveBeenCalled();
  });
  test("restores the next eligible warning and weather icon on cancellation or filter change", async () => {
    putWeather(data({ warnings: [hot, cold, thunder] }));
    await update();
    assertBadge("13°", "#2f5f98", "assets/hko/toolbar-warning-icons/ts.png");
    settings.badgeWarningCategories = ["heat", "cold"];
    await update();
    assertBadge("13°", "#2f5f98", "assets/hko/toolbar-warning-icons/vhot.png");
    putWeather(data({ warnings: [cold] }));
    await update();
    assertBadge("13°", "#2f5f98", "assets/hko/toolbar-warning-icons/cold.png");
    putWeather(data());
    await update();
    assertBadge("13°", "#2f5f98", "assets/hko/weather-icons/pic51.png");
  });
  test("shows 100% and sole available metric continuously, never leaves a stale single-mode badge", async () => {
    putWeather(
      data({ current: { ...data().current, temperature: null, temperatures: [], humidity: 100 } })
    );
    await update();
    assertBadge("100%", "#00796b", "assets/hko/weather-icons/pic51.png");
    expect(alarms[ALARM]).toBeUndefined();
    settings.badgeMode = "temperature";
    await update();
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: "" });
    settings.badgeMode = "humidity";
    await update();
    assertBadge("100%", "#00796b", "assets/hko/weather-icons/pic51.png");
    putWeather(data({ current: { ...data().current, humidity: 101 } }));
    await update();
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: "" });
    settings.badgeMode = "auto";
    await update();
    assertBadge("13°", "#2f5f98", "assets/hko/weather-icons/pic51.png");
    delete local.weatherCache;
    await update();
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: "" });
    expect(action.setIcon.mock.lastCall?.[0].path).toMatchObject({
      16: "assets/generated/weather-mark-16.png"
    });
  });
  test("preserves explicit choices/legacy warning-only and independent notification settings", async () => {
    const service = await import("../src/shared/weather-service");
    settings = {
      badgeMode: "warning",
      badgeWarningCategories: ["cold"],
      notifyWarningCategories: []
    };
    expect(await service.getSettings()).toMatchObject(settings);
    putWeather(data({ warnings: [cold, thunder] }));
    await update();
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: "冷" });
    expect(action.setIcon).toHaveBeenLastCalledWith({
      path: "assets/hko/toolbar-warning-icons/cold.png"
    });
    expect(alarms[ALARM]?.scheduledTime).toBe(NOW + 10 * 60_000);
    settings.badgeMode = "off";
    await update();
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: "" });
    expect(action.setTitle.mock.lastCall?.[0].title).toContain(thunder.name);
  });
  test("filters expired and stale signals and safely falls back after icon failure", async () => {
    putWeather(
      data({ warnings: [{ ...cyclone, expireTime: new Date(NOW - 1).toISOString() }, cold] })
    );
    action.setIcon.mockRejectedValueOnce(new Error("missing icon"));
    await update();
    expect(action.setIcon).toHaveBeenNthCalledWith(1, {
      path: "assets/hko/toolbar-warning-icons/cold.png"
    });
    expect(action.setIcon).toHaveBeenLastCalledWith({
      path: "assets/generated/toolbar-warning.png"
    });
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: "13°" });
    expect(action.setTitle.mock.lastCall?.[0].title).not.toContain(cyclone.name);
    putWeather(data({ stale: true, warnings: [cold] }));
    await update();
    expect(action.setIcon).toHaveBeenLastCalledWith({ path: "assets/hko/weather-icons/pic51.png" });
    expect(action.setTitle.mock.lastCall?.[0].title).toContain("過時");
  });
  test("clears stale warning caches after the allowed check interval even without an expiry", async () => {
    settings.badgeMode = "temperature";
    putWeather(data({ warnings: [cyclone] }));
    await update();
    expect(alarms[ALARM]?.scheduledTime).toBe(NOW + 10 * 60_000);
    vi.setSystemTime(NOW + 10 * 60_000);
    delete alarms[ALARM];
    await update();
    assertBadge("13°", "#2f5f98", "assets/hko/weather-icons/pic51.png");
    expect(alarms[ALARM]).toBeUndefined();
    expect(action.setTitle.mock.lastCall?.[0].title).toContain("過時");
  });
  test("sets a wake only for an upcoming expiry when rotation is disabled", async () => {
    settings.badgeMode = "temperature";
    putWeather(
      data({ warnings: [{ ...cyclone, expireTime: new Date(NOW + 60_000).toISOString() }] })
    );
    await update();
    expect(alarms[ALARM]?.scheduledTime).toBe(NOW + 60_000);
    vi.setSystemTime(NOW + 60_000);
    delete alarms[ALARM];
    await update();
    assertBadge("13°", "#2f5f98", "assets/hko/weather-icons/pic51.png");
    expect(alarms[ALARM]).toBeUndefined();
  });
});
