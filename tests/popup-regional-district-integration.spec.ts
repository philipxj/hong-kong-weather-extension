import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

import { HONG_KONG_LOCATIONS } from "../src/shared/hk-locations";
import { hourlyStationForLocation } from "../src/shared/hourly-forecast";
import {
  REGIONAL_STATIONS,
  type RegionalHumidityData,
  type RegionalRainfallData,
  type RegionalStationsData,
  type RegionalWeatherSnapshot
} from "../src/shared/regional-weather";
import type { Language, WeatherData } from "../src/shared/types";

let server: ViteDevServer;
let popupUrl: string;

test.beforeAll(async () => {
  server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("Missing popup server address");
  popupUrl = `http://127.0.0.1:${address.port}/popup/index.html`;
});

test.afterAll(async () => {
  await server?.close();
});

const NOW = new Date("2026-12-30T14:35:00Z"); // 22:35 HKT
const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="#84d8ff"/></svg>';

interface IntegrationOptions {
  location?: string;
  language?: Language;
  delayedRainFor?: Record<string, number>;
  delayedHourlyFor?: Record<string, number>;
  delayedWindFor?: Record<string, number>;
}

declare global {
  interface Window {
    __integrationMock: {
      calls: Array<{ type: string; location: string }>;
      badgeUpdates: string[];
      readSettings: () => { location: string; language: string };
    };
  }
}

function regionalSnapshot(language: Language): RegionalWeatherSnapshot {
  const temperatures: Record<string, number> = {};
  for (const station of REGIONAL_STATIONS) {
    temperatures[station.place[language]] = station.locationId === "central-western" ? 19 : 24;
  }
  const rainfallByStation: Record<string, number | null> = {};
  for (const station of REGIONAL_STATIONS) {
    rainfallByStation[station.place[language]] = station.locationId === "central-western" ? 3 : 0;
  }
  const stations: RegionalStationsData = {
    temperatures,
    rainfallByDistrict: {},
    rainfallInterval: {
      start: "2026-12-30T21:30:00+08:00",
      end: "2026-12-30T22:30:00+08:00"
    },
    humidityByPlace: {}
  };
  const rainfall: RegionalRainfallData = { byStation: rainfallByStation };
  const humidity: RegionalHumidityData = {
    byCode: Object.fromEntries(REGIONAL_STATIONS.map((station) => [station.awsCode, 82]))
  };
  const fetchedAt = NOW.toISOString();
  const slot = <T>(data: T) => ({
    data,
    sourceTime: "2026-12-30T22:30:00+08:00",
    fetchedAt,
    stale: false,
    error: null
  });
  return {
    language,
    stations: slot(stations),
    rainfall: slot(rainfall),
    humidity: slot(humidity)
  };
}

function weatherFixture(language: Language): WeatherData {
  return {
    language,
    fetchedAt: NOW.toISOString(),
    stale: false,
    error: null,
    current: {
      temperature: 28,
      temperatures: HONG_KONG_LOCATIONS.map((location, index) => ({
        place: location.temperatureStation[language],
        value: location.id === "central-western" ? 19 : 20 + index
      })),
      humidity: 87,
      uvIndex: 0.4,
      uvDesc: "低",
      rainfall: 0,
      icon: 51,
      tips: [],
      warningMessages: [],
      forecast: "",
      warningSummary: ""
    },
    forecast: Array.from({ length: 7 }, (_, index) => ({
      date: String(20261228 + index),
      weekday: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][
        index
      ]!,
      icon: 51,
      minTemp: 25 + index,
      maxTemp: 30 + index,
      humidity: "90-100%",
      text: "",
      wind: ""
    })),
    tropicalCyclones: [],
    warnings: [],
    warningInfo: [],
    rainNowcast: null
  };
}

async function openPopup(page: Page, options: IntegrationOptions = {}): Promise<void> {
  const language = options.language ?? "tc";
  const location = options.location ?? "default";
  await page.setViewportSize({ width: 790, height: 438 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(NOW);
  await page.route("https://www.hko.gov.hk/wxinfo/radars/temp_json/nradar_img.json*", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        radar: {
          range0: { image: ['"radar0.png"'] },
          range1: { image: ['"radar1.png"'] },
          range2: { image: ['"radar2.png"'] }
        }
      })
    })
  );
  await page.route("https://www.hko.gov.hk/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: ICON })
  );
  await page.route("**/assets/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: ICON })
  );
  await page.addInitScript(
    ({
      language,
      location,
      weather,
      regional,
      delayedRainFor,
      delayedHourlyFor,
      delayedWindFor,
      nowIso,
      hourlyStations
    }) => {
      localStorage.setItem(
        "hk-weather-alerts:sync:settings",
        JSON.stringify({ language, location })
      );
      const calls: Array<{ type: string; location: string }> = [];
      const badgeUpdates: string[] = [];
      const readSettings = () =>
        JSON.parse(localStorage.getItem("hk-weather-alerts:sync:settings") ?? "{}") as {
          location: string;
          language: string;
        };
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
            }
            return Promise.resolve();
          }
        },
        local: {
          get: () => Promise.resolve({}),
          set: () => Promise.resolve()
        }
      };
      const delay = (ms: number | undefined, resolve: () => void) => {
        if (!ms) resolve();
        else setTimeout(resolve, ms);
      };
      Object.assign(window, { __integrationMock: { calls, badgeUpdates, readSettings } });
      Object.defineProperty(globalThis, "chrome", {
        value: {
          storage,
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            openOptionsPage: () => Promise.resolve(),
            tabs: { create: () => Promise.resolve({ id: 1 }) },
            sendMessage: (message: { type: string }) => {
              const settings = readSettings();
              calls.push({ type: message.type, location: settings.location });
              if (message.type === "updateBadge") {
                badgeUpdates.push(settings.location);
                return Promise.resolve({ ok: true });
              }
              if (message.type === "refreshWeather") {
                return Promise.resolve({ ok: true, data: weather });
              }
              if (message.type === "refreshRegionalWeather") {
                return Promise.resolve({ ok: true, regional });
              }
              if (message.type === "refreshCurrentWind") {
                const reading = {
                  locationId: settings.location,
                  language: settings.language,
                  station: `${settings.location} station`,
                  fallback: false,
                  direction: "SE",
                  directionText: "東南",
                  speedKmh: 12,
                  observedAt: "202612302230",
                  fetchedAt: Date.now()
                };
                return new Promise((resolve) =>
                  delay(delayedWindFor?.[settings.location], () =>
                    resolve({ ok: true, wind: reading })
                  )
                );
              }
              if (message.type === "refreshHourlyForecast") {
                const code = hourlyStations[settings.location] ?? "HKO";
                const now = Date.now();
                const hour = 60 * 60_000;
                return new Promise((resolve) =>
                  delay(delayedHourlyFor?.[code], () =>
                    resolve({
                      ok: true,
                      hourly: {
                        stationCode: code,
                        issuedAt: now - 60_000,
                        fetchedAt: now,
                        hours: Array.from({ length: 7 }, (_, index) => ({
                          time: Math.floor(now / hour) * hour + index * hour,
                          temperature: 21 + index,
                          humidity: 75,
                          icon: 51
                        }))
                      }
                    })
                  )
                );
              }
              if (message.type === "refreshRainNowcast") {
                const nowcast = {
                  locationId: settings.location,
                  updatedAt: "202612302230",
                  fetchedAt: nowIso,
                  steps: ["202612302348", "202612302358", "202612310008", "202612310018"].map(
                    (endTime, index) => ({
                      endTime,
                      rainfallMm:
                        settings.location === "central-western" ? [0, 4, 8, 12][index]! : 0
                    })
                  )
                };
                return new Promise((resolve) =>
                  delay(delayedRainFor?.[settings.location], () =>
                    resolve({ ok: true, data: { language: settings.language, rainNowcast: nowcast } })
                  )
                );
              }
              return Promise.resolve({ ok: true });
            }
          }
        }
      });
    },
    {
      language,
      location,
      weather: weatherFixture(language),
      regional: regionalSnapshot(language),
      delayedRainFor: options.delayedRainFor,
      delayedHourlyFor: options.delayedHourlyFor,
      delayedWindFor: options.delayedWindFor,
      nowIso: NOW.toISOString(),
      hourlyStations: Object.fromEntries(
        HONG_KONG_LOCATIONS.map((item) => [item.id, hourlyStationForLocation(item.id)?.code])
      )
    } as const
  );
  await page.goto(popupUrl);
  await expect(page.locator("#content")).toBeVisible();
}

test.describe("regional dashboard + quick district switching integration", () => {
  test("regional station click-through uses the shared district flow and blocks stale Overview responses", async ({
    page
  }) => {
    await openPopup(page, {
      delayedRainFor: { default: 600 },
      delayedHourlyFor: { HKO: 600 },
      delayedWindFor: { default: 600 }
    });
    await expect(page.locator("#reading-scope-note")).toHaveText("");
    await page.locator("#primary-tab-regional").click();
    await expect(page.locator("#regional-rows tr")).toHaveCount(27);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __integrationMock: { calls: Array<{ type: string }> } })
              .__integrationMock.calls.filter((call) => call.type === "refreshRegionalWeather")
              .length
        )
      )
      .toBe(1);

    await page
      .locator('#regional-rows [data-location-id="central-western"]')
      .click();

    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __integrationMock: { badgeUpdates: string[] } }).__integrationMock.badgeUpdates
        )
      )
      .toEqual(["central-western"]);
    await expect
      .poll(() =>
        page
          .locator("#regional-rows tr.is-selected [data-location-id]")
          .getAttribute("data-location-id")
      )
      .toBe("central-western");
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __integrationMock: { calls: Array<{ type: string; location: string }> } }).__integrationMock.calls
        )
      )
      .toContainEqual({ type: "refreshCurrentWind", location: "central-western" });
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __integrationMock: { calls: Array<{ type: string; location: string }> } }).__integrationMock.calls
        )
      )
      .toContainEqual({ type: "refreshHourlyForecast", location: "central-western" });
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __integrationMock: { calls: Array<{ type: string; location: string }> } }).__integrationMock.calls
        )
      )
      .toContainEqual({ type: "refreshRainNowcast", location: "central-western" });

    await expect(page.locator("#rain-nowcast")).not.toBeEmpty();
    const rainText = await page.locator("#rain-nowcast").textContent();
    // Wait past the delayed default-location response to prove it cannot overwrite the new district.
    await page.waitForTimeout(700);
    await expect(page.locator("#rain-nowcast")).toHaveText(rainText ?? "");

    await page.locator("#primary-tab-overview").click();
    await expect(page.locator("#label-current-temp")).toContainText("中西區");
    await expect(page.locator("#reading-scope-note")).toContainText("所選地區站");
    await expect(page.locator("#wind-reading")).toBeVisible();
    await expect(page.locator("#top-wind-direction")).toHaveText("東南");
    await expect(page.locator("#top-temp")).toHaveText("19°");
    const geometry = await page.evaluate(() => {
      const box = (selector: string) =>
        document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
      return {
        width: box(".popup-shell").width,
        forecastCards: document.querySelectorAll(".legacy-forecast-day").length,
        toolbarButtons: document.querySelectorAll(".legacy-actions .legacy-icon-button").length,
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        rain: box("#rain-nowcast"),
        wind: box("#wind-reading")
      };
    });
    expect(geometry.width).toBe(790);
    expect(geometry.forecastCards).toBe(7);
    expect(geometry.toolbarButtons).toBe(3);
    expect(geometry.overflowX).toBe(false);
    expect(geometry.wind.top).toBeGreaterThanOrEqual(geometry.rain.bottom + 4);
  });

  test("Overview district switch highlights the matching regional station without extra regional requests", async ({
    page
  }) => {
    await openPopup(page, { location: "default", language: "tc" });
    await page.locator("#label-current-temp").click();
    await page.locator('#district-selector-options [data-location-id="sha-tin"]').click();
    await expect(page.locator("#label-current-temp")).toContainText("沙田");
    await expect(page.locator("#reading-scope-note")).toContainText("所選地區站");

    await page.locator("#primary-tab-regional").click();
    await expect(page.locator("#regional-rows tr")).toHaveCount(27);
    await expect
      .poll(() =>
        page
          .locator("#regional-rows tr.is-selected [data-location-id]")
          .getAttribute("data-location-id")
      )
      .toBe("sha-tin");
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __integrationMock: { calls: Array<{ type: string }> } })
            .__integrationMock.calls.filter((call) => call.type === "refreshRegionalWeather")
            .length
      )
    ).toBe(1);
  });
});
