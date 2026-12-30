import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

import { HONG_KONG_LOCATIONS } from "../src/shared/hk-locations";
import { hourlyStationForLocation } from "../src/shared/hourly-forecast";

let server: ViteDevServer;
let origin: string;

test.beforeAll(async () => {
  server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("Missing popup server address");
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await server?.close();
});

/** 16:01 Hong Kong time; the mock nowcast was issued at 15:48 with rain from 16:18. */
const NOW = new Date("2026-12-12T08:01:00Z");

type NowcastMode = "normal" | "dry" | "stale" | "none";

declare global {
  interface Window {
    __mock: {
      calls: Array<{ type: string; location: string; force?: boolean }>;
      badgeUpdates: Array<{ location: string; text: string }>;
      readSettings: () => { location: string; language: string };
      setNowcastMode: (mode: string) => void;
    };
  }
}

interface InitOptions {
  location: string;
  language: "tc" | "sc" | "en";
  nowcastMode?: NowcastMode;
  weatherFails?: boolean;
  warningRain?: boolean;
  /** Delay in ms applied to refreshRainNowcast for a specific district. */
  delayedRainFor?: Record<string, number>;
  /** Delay in ms applied to refreshWeather on every request. */
  weatherDelayMs?: number;
  /** Mark the seeded cached weather as stale. */
  staleCache?: boolean;
  /** Station names omitted from the rhrread temperature array. */
  omitStations?: string[];
  /** Delay in ms applied to refreshHourlyForecast per district. */
  delayedHourlyFor?: Record<string, number>;
  /** Optional current wind reading per district (#85 integration). */
  windByLocation?: Record<string, { station: string; directionText: string; speedKmh: number }>;
  /** Delay in ms applied to refreshCurrentWind for a specific district. */
  delayedWindFor?: Record<string, number>;
}

async function installMock(page: Page, options: InitOptions): Promise<void> {
  const { location, language, nowcastMode = "normal" } = options;
  await page.clock.install({ time: NOW });
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.route("https://www.hko.gov.hk/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="577" height="400"><rect width="577" height="400" fill="#59c7df"/></svg>'
    })
  );
  await page.addInitScript(
    ({
      location,
      language,
      nowcastMode,
      weatherFails,
      warningRain,
      delayedRainFor,
      weatherDelayMs,
      staleCache,
      omitStations,
      delayedHourlyFor,
      windByLocation,
      delayedWindFor,
      locations,
      hourlyStations
    }) => {
      const ends = ["202612121618", "202612121648", "202612121718", "202612121748"];
      const rainByLocation: Record<string, number[]> = {
        default: [0, 0, 0, 0],
        "kwun-tong": [0, 1.2, 4, 12],
        "sha-tin": [0, 0, 0, 4],
        islands: [4, 0, 0, 0]
      };
      const calls: Array<{ type: string; location: string; force?: boolean }> = [];
      const badgeUpdates: Array<{ location: string; text: string }> = [];
      const storageListeners: Array<
        (changes: Record<string, { newValue?: unknown }>, areaName: string) => void
      > = [];
      let activeNowcastMode = nowcastMode;
      let hourlyDelayActive = false;
      const storage = {
        sync: {
          get: (key: string) =>
            Promise.resolve({
              [key]: JSON.parse(
                localStorage.getItem(`hk-weather-alerts:sync:${key}`) || "null"
              ) as unknown
            }),
          set: (items: Record<string, unknown>) => {
            for (const [key, value] of Object.entries(items)) {
              localStorage.setItem(`hk-weather-alerts:sync:${key}`, JSON.stringify(value));
              for (const listener of storageListeners) {
                listener({ [key]: { newValue: value } }, "sync");
              }
            }
            return Promise.resolve();
          }
        },
        local: {
          get: (key: string) =>
            Promise.resolve({
              [key]: JSON.parse(
                localStorage.getItem(`hk-weather-alerts:local:${key}`) || "null"
              ) as unknown
            }),
          set: (items: Record<string, unknown>) => {
            for (const [key, value] of Object.entries(items)) {
              localStorage.setItem(`hk-weather-alerts:local:${key}`, JSON.stringify(value));
            }
            return Promise.resolve();
          }
        },
        onChanged: { addListener: (listener: (changes: Record<string, { newValue?: unknown }>, areaName: string) => void) => storageListeners.push(listener) }
      };
      const readSettings = () =>
        JSON.parse(localStorage.getItem("hk-weather-alerts:sync:settings") || "{}") as {
          location: string;
          language: string;
        };
      const temperatures = locations.flatMap((item, index) =>
        (["tc", "sc", "en"] as const)
          .map((lang) => ({
            place: item.temperatureStation[lang],
            value: 20 + index
          }))
          .filter((reading) => !omitStations?.includes(reading.place))
      );
      const buildWeather = (settings: { location: string; language: string }) => {
        const rain = rainByLocation[settings.location] ?? [0, 0, 0, 0];
        const steps = ends.map((endTime, index) => ({
          endTime,
          rainfallMm: activeNowcastMode === "dry" ? 0 : rain[index] ?? 0
        }));
        const nowcast =
          activeNowcastMode === "none"
            ? null
            : {
                locationId: settings.location,
                updatedAt: activeNowcastMode === "stale" ? "202612121448" : "202612121548",
                fetchedAt: new Date(Date.now() - 60_000).toISOString(),
                steps
              };
        return {
          language: settings.language,
          fetchedAt: new Date().toISOString(),
          stale: false,
          error: null,
          current: {
            temperature: 22,
            temperatures,
            humidity: 85,
            uvIndex: 0.1,
            uvDesc: "低",
            rainfall: null,
            icon: 62,
            tips: ["局部地區有大雨"],
            warningMessages: [],
            forecast: "微雨",
            warningSummary: ""
          },
          forecast: Array.from({ length: 9 }, (_, index) => ({
            date: `2026121${index + 2}`,
            weekday: "Fri",
            icon: 62,
            minTemp: 21,
            maxTemp: 26,
            humidity: "80-95%",
            text: "微雨",
            wind: "東風 3 級"
          })),
          tropicalCyclones: [],
          warnings: warningRain
            ? [
                {
                  code: "WRAIN",
                  type: "rain-amber",
                  name: "黃色暴雨警告信號",
                  badge: "黃",
                  priority: 10,
                  issueTime: "2026-12-12T07:45:00+08:00",
                  updateTime: "2026-12-12T07:45:00+08:00",
                  expireTime: "2026-12-13T07:45:00+08:00",
                  contents: "黃色暴雨警告信號生效"
                }
              ]
            : [],
          warningInfo: [],
          rainNowcast: nowcast
        };
      };
      if (localStorage.getItem("hk-weather-alerts:sync:settings") === null) {
        localStorage.setItem("hk-weather-alerts:sync:settings", JSON.stringify({ location, language }));
      }
      if (localStorage.getItem("hk-weather-alerts:local:weatherCache") === null) {
        const seeded = buildWeather(readSettings());
        if (staleCache) seeded.stale = true;
        localStorage.setItem("hk-weather-alerts:local:weatherCache", JSON.stringify(seeded));
      }

      const buildHourly = (settings: { location: string; language: string }) => {
        const code = hourlyStations[settings.location] ?? "HKO";
        const now = Date.now();
        const hour = 60 * 60_000;
        return {
          stationCode: code,
          issuedAt: now - 60_000,
          fetchedAt: now,
          hours: Array.from({ length: 7 }, (_, index) => ({
            time: Math.floor(now / hour) * hour + index * hour,
            temperature: 21 + index,
            humidity: 75,
            icon: 51
          }))
        };
      };
      const stationValue = (settings: { location: string; language: string }) => {
        const item = locations.find((entry) => entry.id === settings.location);
        return item ? 20 + locations.indexOf(item) : 22;
      };
      Object.assign(window, {
        __mock: {
          calls,
          badgeUpdates,
          readSettings,
          nowcastMode,
          setNowcastMode: (mode: string) => {
            activeNowcastMode = mode as typeof activeNowcastMode;
          }
        }
      });
      // Cross-page sync: localStorage's storage event stands in for chrome.storage.onChanged
      // between the popup and the Options tab in this dev-server harness.
      window.addEventListener("storage", (event) => {
        if (!event.key?.startsWith("hk-weather-alerts:sync:") || !event.newValue) return;
        const key = event.key.slice("hk-weather-alerts:sync:".length);
        const parsed = JSON.parse(event.newValue) as unknown;
        for (const listener of storageListeners) listener({ [key]: { newValue: parsed } }, "sync");
      });
      Object.defineProperty(globalThis, "chrome", {
        value: {
          storage,
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            openOptionsPage: () => Promise.resolve(),
            tabs: { create: () => Promise.resolve({}) },
            sendMessage: (message: { type: string; force?: boolean }) => {
              const settings = readSettings();
              calls.push({ type: message.type, location: settings.location, force: message.force });
              if (message.type === "updateBadge") {
                badgeUpdates.push({
                  location: settings.location,
                  text: `${stationValue(settings)}°`
                });
                return Promise.resolve({ ok: true });
              }
              if (message.type === "refreshWeather") {
                if (message.force) hourlyDelayActive = true;
                if (weatherFails) return Promise.resolve({ ok: false });
                if (!weatherDelayMs) return Promise.resolve({ ok: true, data: buildWeather(settings) });
                return new Promise((resolve) => {
                  setTimeout(
                    () => resolve({ ok: true, data: buildWeather(readSettings()) }),
                    weatherDelayMs
                  );
                });
              }
              if (message.type === "refreshHourlyForecast") {
                const hourly = buildHourly(settings);
                const delay = hourlyDelayActive
                  ? (delayedHourlyFor?.[hourly.stationCode] ?? 0)
                  : 0;
                if (!delay) return Promise.resolve({ ok: true, hourly });
                return new Promise((resolve) => {
                  setTimeout(() => resolve({ ok: true, hourly: buildHourly(readSettings()) }), delay);
                });
              }
              if (message.type === "refreshRainNowcast") {
                const delay = delayedRainFor?.[settings.location] ?? 0;
                if (!delay) return Promise.resolve({ ok: true, data: buildWeather(readSettings()) });
                return new Promise((resolve) => {
                  setTimeout(
                    () => resolve({ ok: true, data: buildWeather(readSettings()) }),
                    delay
                  );
                });
              }
              if (message.type === "refreshCurrentWind") {
                const location = settings.location;
                const reading = windByLocation?.[location];
                const response = {
                  ok: true,
                  wind: reading
                    ? {
                        locationId: location,
                        language: settings.language,
                        station: reading.station,
                        fallback: false,
                        direction: "SE",
                        directionText: reading.directionText,
                        speedKmh: reading.speedKmh,
                        observedAt: "202612121600",
                        fetchedAt: Date.now()
                      }
                    : null
                };
                const delay = delayedWindFor?.[location] ?? 0;
                if (!delay) return Promise.resolve(response);
                return new Promise((resolve) => {
                  setTimeout(() => resolve(response), delay);
                });
              }
              return Promise.resolve({ ok: true });
            }
          }
        }
      });
    },
    { location, language, nowcastMode, weatherFails: options.weatherFails, warningRain: options.warningRain, delayedRainFor: options.delayedRainFor, weatherDelayMs: options.weatherDelayMs, staleCache: options.staleCache, omitStations: options.omitStations, delayedHourlyFor: options.delayedHourlyFor, windByLocation: options.windByLocation, delayedWindFor: options.delayedWindFor, locations: HONG_KONG_LOCATIONS, hourlyStations: Object.fromEntries(HONG_KONG_LOCATIONS.map((item) => [item.id, hourlyStationForLocation(item.id)?.code])) } as const
  );
}

async function openPopup(page: Page, options: InitOptions): Promise<void> {
  await installMock(page, options);
  await page.setViewportSize({ width: 790, height: 438 });
  await page.goto(`${origin}/popup/index.html`);
  await expect(page.locator("#content")).toBeVisible();
}

const toggle = (page: Page) => page.locator("#label-current-temp");
const menu = (page: Page) => page.locator("#district-selector-menu");
const options = (page: Page) => page.locator("#district-selector-options [role='option']");

async function layout(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing element: ${selector}`);
      return element.getBoundingClientRect().toJSON() as DOMRect;
    };
    const label = document.querySelector<HTMLElement>("#label-current-temp .district-selector-label");
    return {
      shell: box(".popup-shell"),
      current: box(".legacy-current"),
      readings: box(".legacy-readings"),
      currentTemp: box(".legacy-reading:first-child"),
      humidity: box(".legacy-reading:nth-child(2)"),
      uv: box(".legacy-reading-uv"),
      rain: box("#rain-nowcast"),
      warning: box(".warning-signal-row"),
      forecast: box(".legacy-forecast"),
      toolbar: box(".legacy-actions"),
      label: box("#label-current-temp"),
      menu: document.querySelector("#district-selector-menu")?.hasAttribute("hidden")
        ? null
        : box("#district-selector-menu"),
      labelTextFits: label ? label.scrollWidth <= label.clientWidth + 1 : false,
      scopeNoteFits: (() => {
        const status = document.querySelector<HTMLElement>(".legacy-meta-status");
        return status ? status.scrollWidth <= status.clientWidth + 1 : false;
      })(),
      statusRight: document.querySelector<HTMLElement>(".legacy-meta-status")!
        .getBoundingClientRect().right,
      timeLeft: document.querySelector<HTMLElement>(".hong-kong-time")!
        .getBoundingClientRect().left,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      contentScrollHeight: document.querySelector<HTMLElement>(".legacy-content")!.scrollHeight,
      contentClientHeight: document.querySelector<HTMLElement>(".legacy-content")!.clientHeight
    };
  });
}

test("label click opens a compact localized list of all supported locations", async ({ page }) => {
  await openPopup(page, { location: "kwun-tong", language: "tc" });
  await expect(toggle(page)).toHaveText("觀塘 氣溫▾");

  await toggle(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
  await expect(options(page)).toHaveCount(HONG_KONG_LOCATIONS.length + 1);
  await expect(options(page).first()).toContainText("全港");
  await expect(options(page).nth(9)).toContainText("觀塘");
  await expect(options(page).nth(9)).toHaveAttribute("aria-selected", "true");

  const boxes = await layout(page);
  expect(boxes.shell.width).toBe(790);
  // 438px baseline Overview plus the pre-existing 160px hourly strip.
  expect(boxes.shell.height).toBe(598);
  expect(boxes.scrollWidth).toBeLessThanOrEqual(boxes.clientWidth);
  expect(boxes.contentScrollHeight).toBeLessThanOrEqual(boxes.contentClientHeight + 1);
  expect(boxes.menu).not.toBeNull();
  expect(boxes.menu!.left).toBeGreaterThanOrEqual(boxes.shell.left);
  expect(boxes.menu!.right).toBeLessThanOrEqual(boxes.shell.right);
  expect(boxes.menu!.top).toBeGreaterThanOrEqual(boxes.shell.top);
  expect(boxes.menu!.bottom).toBeLessThanOrEqual(boxes.shell.bottom);
  expect(boxes.label.width).toBeGreaterThan(0);
  expect(boxes.menu!.top).toBeGreaterThanOrEqual(boxes.label.bottom);
});

test("supports keyboard open, navigation, selection and dismiss", async ({ page }) => {
  await openPopup(page, { location: "default", language: "tc" });

  await toggle(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeVisible();
  await expect(options(page).first()).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  await expect(toggle(page)).toBeFocused();

  await page.keyboard.press("Space");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(options(page).nth(2)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(options(page).first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(options(page).last()).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(menu(page)).toBeHidden();
  await expect(toggle(page)).toBeFocused();
  await expect(toggle(page)).toContainText("離島 氣溫");
  await expect(page.locator("#top-temp")).toHaveText("37°");
});

test("updates district temperature, label, toolbar badge, rain nowcast and reading scope", async ({
  page
}) => {
  await openPopup(page, { location: "kwun-tong", language: "tc" });
  await expect(page.locator("#top-temp")).toHaveText("28°");
  await expect(page.locator("#rain-nowcast")).toHaveText("約 20 分鐘後有微雨，17:18 起轉大雨");

  await toggle(page).click();
  await options(page).filter({ hasText: "沙田" }).click();

  await expect(toggle(page)).toContainText("沙田 氣溫");
  await expect(page.locator("#top-temp")).toHaveText("35°");
  await expect(page.locator("#rain-nowcast")).toHaveText("約 1.5 小時後有中雨");
  await expect(page.locator("#reading-scope-note")).toContainText("所選地區站");
  await expect(page.locator("#reading-scope-note")).toContainText("全港");
  await expect(page.locator(".legacy-reading:nth-child(2)")).toHaveAttribute(
    "title",
    /全港讀數/
  );
  await expect
    .poll(() => page.evaluate(() => window.__mock.badgeUpdates.at(-1)))
    .toEqual({ location: "sha-tin", text: "35°" });
});

test("dismisses on outside click, back to default, and persists across reopen", async ({ page }) => {
  await openPopup(page, { location: "kwun-tong", language: "tc" });

  await toggle(page).click();
  await page.locator("#refresh").click();
  await expect(menu(page)).toBeHidden();
  await expect(toggle(page)).toContainText("觀塘 氣溫");

  await toggle(page).click();
  await options(page).first().click();
  await expect(toggle(page)).toContainText("現時氣溫");
  await expect(page.locator("#rain-district-prompt")).toBeVisible();
  await expect(page.locator("#reading-scope-note")).toHaveText("");

  await page.reload();
  await expect(toggle(page)).toContainText("現時氣溫");
  expect(await page.evaluate(() => window.__mock.readSettings().location)).toBe("default");
});

test("switches repeatedly without stale nowcast and blocks an out-of-order response", async ({
  page
}) => {
  await openPopup(page, {
    location: "kwun-tong",
    language: "tc",
    delayedRainFor: { "kwun-tong": 900 }
  });

  await toggle(page).click();
  await options(page).filter({ hasText: "沙田" }).click();
  await expect(page.locator("#rain-nowcast")).toHaveText("約 1.5 小時後有中雨");

  await toggle(page).click();
  await options(page).filter({ hasText: "離島" }).click();
  await expect(page.locator("#rain-nowcast")).toHaveText("30 分鐘內有中雨");
  await expect(toggle(page)).toContainText("離島 氣溫");

  // The delayed Kwun Tong request resolves now; it must not override Islands.
  await page.clock.runFor(1100);
  await expect(page.locator("#rain-nowcast")).toHaveText("30 分鐘內有中雨");
  await expect(toggle(page)).toContainText("離島 氣溫");

  await toggle(page).click();
  await options(page).filter({ hasText: "中西區" }).click();
  await expect(page.locator("#rain-nowcast")).toBeHidden();
  await expect(toggle(page)).toContainText("中西區 氣溫");
});

test("stays synchronized with the Settings page", async ({ page }) => {
  await openPopup(page, { location: "kwun-tong", language: "tc" });

  await toggle(page).click();
  await options(page).filter({ hasText: "沙田" }).click();

  await page.goto(`${origin}/options/index.html#location`);
  await expect(page.locator("#location")).toHaveValue("sha-tin");
  await page.locator("#location").selectOption("tai-po");
  await page.locator("button[type='submit']").click();

  await page.goto(`${origin}/popup/index.html`);
  await expect(toggle(page)).toContainText("大埔 氣溫");
  await expect(page.locator("#top-temp")).toHaveText("34°");
});

for (const language of ["sc", "en"] as const) {
  test(`localizes the selector and long district names in ${language} without clipping`, async ({
    page
  }) => {
    await openPopup(page, { location: "default", language });
    await toggle(page).click();
    await expect(options(page)).toHaveCount(HONG_KONG_LOCATIONS.length + 1);
    if (language === "sc") {
      await expect(options(page).first()).toContainText("全港");
      await options(page).filter({ hasText: "观塘" }).click();
      await expect(toggle(page)).toContainText("观塘 气温");
      await expect(page.locator("#reading-scope-note")).toContainText("所选地区站");
    } else {
      await expect(options(page).first()).toContainText("Hong Kong-wide");
      await options(page).filter({ hasText: "Central & Western" }).click();
      await expect(toggle(page)).toContainText("Central & Western temp");
      await expect(page.locator("#reading-scope-note")).toContainText("HK-wide");
    }
    const boxes = await layout(page);
    expect(boxes.labelTextFits).toBe(true);
    expect(boxes.scopeNoteFits).toBe(true);
    expect(boxes.statusRight).toBeLessThanOrEqual(boxes.timeLeft);
    expect(boxes.scrollWidth).toBeLessThanOrEqual(boxes.clientWidth);
    expect(boxes.contentScrollHeight).toBeLessThanOrEqual(boxes.contentClientHeight + 1);
    const optionFits = await options(page).evaluateAll((nodes) =>
      nodes.every((node) => node.scrollWidth <= node.clientWidth + 1)
    );
    expect(optionFits).toBe(true);
  });
}

test("preserves baseline Overview geometry when the selector is closed", async ({ page }) => {
  await openPopup(page, { location: "kwun-tong", language: "tc", warningRain: true });
  const before = await layout(page);
  await expect(page.locator(".warning-signal")).toHaveCount(1);
  await expect(page.locator(".legacy-forecast-day")).toHaveCount(7);

  await toggle(page).click();
  await options(page).filter({ hasText: "沙田" }).click();

  const after = await layout(page);
  expect(after.shell).toEqual(before.shell);
  expect(after.current).toEqual(before.current);
  expect(after.readings).toEqual(before.readings);
  expect(after.currentTemp).toEqual(before.currentTemp);
  expect(after.humidity).toEqual(before.humidity);
  expect(after.uv).toEqual(before.uv);
  expect(after.warning).toEqual(before.warning);
  expect(after.forecast).toEqual(before.forecast);
  expect(after.toolbar).toEqual(before.toolbar);
  expect(after.labelTextFits).toBe(true);
  expect(after.scopeNoteFits).toBe(true);
  expect(after.statusRight).toBeLessThanOrEqual(after.timeLeft);
  expect(after.scrollWidth).toBeLessThanOrEqual(after.clientWidth);
  expect(after.contentScrollHeight).toBeLessThanOrEqual(after.contentClientHeight + 1);
});

test("handles no-rain, rain without warnings (#79) and stale nowcast data", async ({ page }) => {
  await openPopup(page, { location: "kwun-tong", language: "tc" });
  await expect(page.locator("#rain-nowcast")).toBeVisible();
  await expect(page.locator(".warning-signal-empty")).toBeVisible();

  await toggle(page).click();
  await options(page).filter({ hasText: "中西區" }).click();
  await expect(page.locator("#rain-nowcast")).toBeHidden();

  await toggle(page).click();
  await options(page).filter({ hasText: "觀塘" }).click();
  await expect(page.locator("#rain-nowcast")).toHaveText("約 20 分鐘後有微雨，17:18 起轉大雨");

  await page.evaluate(() => window.__mock.setNowcastMode("stale"));
  await page.locator("#refresh").click();
  await expect(page.locator("#rain-nowcast")).toBeHidden();

  await page.evaluate(() => window.__mock.setNowcastMode("none"));
  await page.locator("#refresh").click();
  await expect(page.locator("#rain-nowcast")).toBeHidden();
});

test("keeps cached weather and rain when the authoritative weather refresh fails", async ({
  page
}) => {
  await openPopup(page, { location: "kwun-tong", language: "tc", weatherFails: true });
  await expect(page.locator("#top-temp")).toHaveText("28°");
  await expect(page.locator("#rain-nowcast")).toHaveText("約 20 分鐘後有微雨，17:18 起轉大雨");

  await toggle(page).click();
  await options(page).filter({ hasText: "沙田" }).click();
  await expect(page.locator("#top-temp")).toHaveText("35°");
  await expect(page.locator("#rain-nowcast")).toHaveText("約 1.5 小時後有中雨");
});

test("labels the HKO HQ fallback when the chosen station has no reading", async ({ page }) => {
  await openPopup(page, {
    location: "kwun-tong",
    language: "tc",
    omitStations: ["香港公園"]
  });

  await toggle(page).click();
  await options(page).filter({ hasText: "中西區" }).click();

  await expect(toggle(page)).toContainText("中西區 氣溫");
  await expect(page.locator("#top-temp")).toHaveText("22°");
  await expect(page.locator("#reading-scope-note")).toContainText("天文台總部後備");
  await expect(page.locator("#reading-scope-note")).not.toContainText("香港公園站氣溫");
  await expect(page.locator(".legacy-reading:first-child")).toHaveAttribute(
    "title",
    /天文台總部/
  );
  const boxes = await layout(page);
  expect(boxes.scopeNoteFits).toBe(true);
  expect(boxes.statusRight).toBeLessThanOrEqual(boxes.timeLeft);
});

test("clears updating state when switching district during a weather refresh", async ({ page }) => {
  await openPopup(page, {
    location: "kwun-tong",
    language: "tc",
    weatherDelayMs: 900
  });

  await page.locator("#refresh").click();
  await expect(page.locator("#updating")).toBeVisible();

  await toggle(page).click();
  await options(page).filter({ hasText: "沙田" }).click();

  await page.clock.runFor(1000);
  await expect(page.locator("#updating")).toBeHidden();
  await expect(page.locator("#error")).toBeHidden();
  await expect(toggle(page)).toContainText("沙田 氣溫");
  await expect(page.locator("#top-temp")).toHaveText("35°");
  await expect(page.locator("#rain-nowcast")).toHaveText("約 1.5 小時後有中雨");
});

test("clears the previous district hourly forecast on switch and ignores a stale response", async ({
  page
}) => {
  await openPopup(page, {
    location: "kwun-tong",
    language: "tc",
    delayedHourlyFor: { KTG: 900, SHA: 600 }
  });
  await expect(page.locator(".hourly-column")).toHaveCount(7);
  await expect(page.locator("#hourly-forecast")).toHaveAttribute("data-station", "KTG");

  // Trigger a slow hourly fetch for KTG, then switch to Sha Tin while it is in flight.
  await page.locator("#refresh").click();
  await toggle(page).click();
  await options(page).filter({ hasText: "沙田" }).click();

  await expect(page.locator("#hourly-forecast")).toHaveAttribute("data-station", "SHA");
  await expect(page.locator(".hourly-column")).toHaveCount(0);
  await expect(page.locator("#hourly-unavailable")).toBeVisible();

  await page.clock.runFor(700);
  await expect(page.locator(".hourly-column")).toHaveCount(7);
  await expect(page.locator("#hourly-unavailable")).toBeHidden();

  // The delayed KTG response must not bring back the previous district's hourly readings.
  await page.clock.runFor(400);
  await expect(page.locator("#hourly-forecast")).toHaveAttribute("data-station", "SHA");
  await expect(page.locator(".hourly-column")).toHaveCount(7);
});

test("switches the current wind card to the new district without showing stale wind", async ({
  page
}) => {
  await openPopup(page, {
    location: "kwun-tong",
    language: "tc",
    windByLocation: {
      "kwun-tong": { station: "觀塘", directionText: "東南", speedKmh: 9 },
      "sha-tin": { station: "沙田", directionText: "西北", speedKmh: 14 }
    },
    delayedWindFor: { "sha-tin": 800 }
  });
  await expect(page.locator("#wind-reading")).toBeVisible();
  await expect(page.locator("#wind-reading")).toHaveAttribute("title", /觀塘/);
  await expect(page.locator("#top-wind-speed")).toHaveText("9");

  await toggle(page).click();
  await options(page).filter({ hasText: "沙田" }).click();

  await expect(page.locator("#wind-reading")).toBeHidden();
  await page.clock.runFor(900);
  await expect(page.locator("#wind-reading")).toBeVisible();
  await expect(page.locator("#wind-reading")).toHaveAttribute("title", /沙田/);
  await expect(page.locator("#top-wind-direction")).toHaveText("西北");
  await expect(page.locator("#top-wind-speed")).toHaveText("14");
});

test("keeps the open selector through a background weather refresh", async ({ page }) => {
  await openPopup(page, { location: "kwun-tong", language: "tc", weatherDelayMs: 900 });

  await page.locator("#refresh").click();
  await toggle(page).click();
  await options(page).nth(4).focus();
  await page.clock.runFor(1000);

  await expect(menu(page)).toBeVisible();
  await expect(options(page).nth(4)).toBeFocused();
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
});

test("keeps the selected district readable in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openPopup(page, { location: "kwun-tong", language: "tc" });
  await toggle(page).click();

  const contrast = await page.evaluate(() => {
    const option = document.querySelector<HTMLElement>(
      "#district-selector-options [aria-selected='true']"
    )!;
    const menu = document.querySelector<HTMLElement>("#district-selector-menu")!;
    const parse = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const luminance = (rgb: number[]) => {
      const [r = 0, g = 0, b = 0] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const fg = luminance(parse(getComputedStyle(option).color));
    const bg = luminance(parse(getComputedStyle(menu).backgroundColor));
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});

test("does not let an open Settings tab overwrite a quick district switch", async ({ page }) => {
  await openPopup(page, { location: "kwun-tong", language: "tc" });
  const settingsPage = await page.context().newPage();
  await installMock(settingsPage, { location: "kwun-tong", language: "tc" });
  await settingsPage.goto(`${origin}/options/index.html`);
  await expect(settingsPage.locator("#location")).toHaveValue("kwun-tong");

  await toggle(page).click();
  await options(page).filter({ hasText: "沙田" }).click();
  await expect(settingsPage.locator("#location")).toHaveValue("sha-tin");

  // Saving an unrelated preference in the already-open Settings tab must keep Sha Tin.
  await settingsPage.locator("#notifyIssued").uncheck();
  await settingsPage.locator("button[type='submit']").click();

  await page.goto(`${origin}/popup/index.html`);
  await expect(toggle(page)).toContainText("沙田 氣溫");
  expect(await page.evaluate(() => window.__mock.readSettings().location)).toBe("sha-tin");
  await settingsPage.close();
});

test("fits the English scope note for the longest station with cached and updating states", async ({
  page
}) => {
  await openPopup(page, {
    location: "tsuen-wan",
    language: "en",
    weatherDelayMs: 900,
    staleCache: true
  });
  await page.locator("#refresh").click();
  await toggle(page).click();
  await options(page).filter({ hasText: "Tsuen Wan" }).click();

  await expect(page.locator("#updating")).toBeVisible();
  await expect(page.locator("#cache-note")).toHaveText("Cached data");

  const metrics = await page.evaluate(() => {
    const note = document.querySelector<HTMLElement>("#reading-scope-note")!;
    const status = document.querySelector<HTMLElement>(".legacy-meta-status")!;
    const time = document.querySelector<HTMLElement>(".hong-kong-time")!;
    return {
      noteText: note.textContent ?? "",
      noteTruncated: note.scrollWidth > note.clientWidth + 1,
      statusTruncated: status.scrollWidth > status.clientWidth + 1,
      statusRight: status.getBoundingClientRect().right,
      timeLeft: time.getBoundingClientRect().left
    };
  });
  expect(metrics.noteText).not.toBe("");
  expect(metrics.noteTruncated).toBe(false);
  expect(metrics.statusTruncated).toBe(false);
  expect(metrics.statusRight).toBeLessThanOrEqual(metrics.timeLeft);
});
