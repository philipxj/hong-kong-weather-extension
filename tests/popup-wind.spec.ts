import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

import type { Language, WeatherData, WeatherWarning } from "../src/shared/types";
import type { CurrentWind } from "../src/shared/wind";

test.use({ video: "on" });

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

const NOW = Date.parse("2026-12-30T07:40:00Z"); // 15:40 HKT
const RADAR =
  '<svg xmlns="http://www.w3.org/2000/svg" width="577" height="400"><rect width="577" height="400" fill="#dfeef4"/></svg>';

function weatherFixture(
  language: Language,
  warningCount: number,
  rainNowcast = false
): WeatherData {
  const warnings = [
    ["WTS", "thunderstorm", "雷暴警告"],
    ["WRAINA", "rain-amber", "黃色暴雨警告"],
    ["WL", "landslip", "山泥傾瀉警告"],
    ["WHOT", "heat", "酷熱天氣警告"]
  ]
    .slice(0, warningCount)
    .map(
      ([code, type, name]) =>
        ({
          code,
          type,
          name,
          issueTime: new Date(NOW).toISOString(),
          updateTime: "",
          expireTime: "",
          contents: "",
          badge: code,
          priority: 1
        }) as WeatherWarning
    );
  return {
    language,
    fetchedAt: new Date(NOW).toISOString(),
    stale: false,
    error: null,
    current: {
      temperature: 18,
      humidity: 87,
      uvIndex: 0.4,
      uvDesc: language === "en" ? "Low" : "低",
      rainfall: 0,
      icon: 60,
      tips: warningCount === 4 ? ["離岸及高地間中吹強風"] : [],
      warningMessages: [],
      forecast: "",
      warningSummary: ""
    },
    forecast: Array.from({ length: 7 }, (_, i) => ({
      date: `2026123${i}`,
      weekday: "Fri",
      icon: 60,
      minTemp: 12 + i,
      maxTemp: 17 + i,
      humidity: "45-65%",
      text: "",
      wind: ""
    })),
    tropicalCyclones: [],
    warnings,
    warningInfo: [],
    rainNowcast: rainNowcast
      ? {
          locationId: "sha-tin",
          updatedAt: "202612301530",
          fetchedAt: new Date(NOW).toISOString(),
          steps: [{ endTime: "202612301600", rainfallMm: 0.2 }]
        }
      : null
  };
}

function windFixture(overrides: Partial<CurrentWind> = {}): CurrentWind {
  return {
    locationId: "sha-tin",
    language: "tc",
    station: "沙田",
    fallback: false,
    direction: "SE",
    directionText: "東南",
    speedKmh: 9,
    observedAt: "202612301530",
    fetchedAt: NOW,
    ...overrides
  };
}

interface OpenOptions {
  language?: Language;
  warningCount?: number;
  rainNowcast?: boolean;
  wind?: CurrentWind | null;
  windRequests?: number;
}

async function openPopup(page: Page, options: OpenOptions = {}): Promise<void> {
  const language = options.language ?? "tc";
  const warningCount = options.warningCount ?? 0;
  const rainNowcast = options.rainNowcast ?? false;
  const wind = options.wind === undefined ? windFixture({ language }) : options.wind;
  const weather = weatherFixture(language, warningCount, rainNowcast);
  await page.setViewportSize({ width: 790, height: 438 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(NOW);
  await page.route("https://www.hko.gov.hk/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: RADAR })
  );
  await page.addInitScript(
    ([cached, settings, reading]) => {
      localStorage.setItem("hk-weather-alerts:local:weatherCache", JSON.stringify(cached));
      localStorage.setItem("hk-weather-alerts:sync:settings", JSON.stringify(settings));
      Object.assign(window, { windRequestCount: 0 });
      Object.defineProperty(globalThis, "chrome", {
        configurable: true,
        value: {
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            sendMessage: (message: { type: string }) => {
              if (message.type === "refreshCurrentWind") {
                (window as unknown as { windRequestCount: number }).windRequestCount++;
                return Promise.resolve({ ok: true, wind: reading });
              }
              return Promise.resolve({ ok: true, data: cached });
            }
          }
        }
      });
    },
    [weather, { language, location: "sha-tin" }, wind] as const
  );
  await page.goto(`${origin}/popup/index.html`);
  await expect(page.locator("#content")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string) =>
      document.querySelector(selector)!.getBoundingClientRect().toJSON() as DOMRect;
    const overlaps = (a: DOMRect, b: DOMRect) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const wind = document.querySelector<HTMLElement>("#wind-reading");
    const windStrong = document.querySelector<HTMLElement>("#wind-reading strong");
    const windLabel = document.querySelector<HTMLElement>("#label-wind");
    return {
      temp: rect("#top-temp"),
      humidity: rect("#top-humidity"),
      uvValue: rect("#top-uv-value"),
      humidityCard: rect(".legacy-reading:nth-child(2)"),
      uvCard: rect(".legacy-reading:nth-child(3)"),
      wind: wind ? rect("#wind-reading") : null,
      warning: rect("#warning-signal-row"),
      rainNowcast: document.querySelector<HTMLElement>("#rain-nowcast")!.hidden
        ? null
        : rect("#rain-nowcast"),
      current: rect(".legacy-current"),
      windTextFits: windStrong ? windStrong.scrollWidth <= windStrong.clientWidth + 1 : true,
      windLabelFits: windLabel ? windLabel.scrollWidth <= windLabel.clientWidth + 1 : true,
      windOverlapsWarning: wind
        ? overlaps(rect("#wind-reading"), rect("#warning-signal-row"))
        : false,
      windOverlapsNowcast: wind
        ? document.querySelector<HTMLElement>("#rain-nowcast")!.hidden
          ? false
          : overlaps(rect("#wind-reading"), rect("#rain-nowcast"))
        : false
    };
  });
}

for (const language of ["tc", "sc", "en"] as const) {
  for (const [warningCount, rainNowcast] of [
    [0, false],
    [2, true],
    [4, true]
  ] as const) {
    test(`wind card fits without resizing other cards with ${warningCount} warnings and nowcast in ${language}`, async ({
      page
    }, testInfo) => {
      const directionText = { tc: "東南", sc: "东南", en: "SE" }[language];
      await openPopup(page, {
        language,
        warningCount,
        rainNowcast,
        wind: windFixture({ language, directionText })
      });
      await expect(page.locator("#wind-reading")).toBeVisible();
      await expect(page.locator("#top-wind-direction")).toHaveText(directionText);
      await expect(page.locator("#top-wind-speed")).toHaveText("9");
      await expect(page.locator("#top-temp")).toHaveText("18°");
      await expect(page.locator("#top-humidity")).toHaveText("87%");
      await expect(page.locator("#top-uv-value")).toHaveText("0.4");
      const layout = await measure(page);
      expect(Math.round(layout.humidityCard.height)).toBe(46);
      expect(Math.round(layout.uvCard.height)).toBe(46);
      expect(Math.round(layout.temp.height)).toBe(70);
      expect(layout.windTextFits).toBe(true);
      expect(layout.windLabelFits).toBe(true);
      expect(layout.windOverlapsWarning).toBe(false);
      expect(layout.windOverlapsNowcast).toBe(false);
      if (layout.wind && layout.rainNowcast) {
        expect(layout.wind.top).toBeGreaterThanOrEqual(layout.rainNowcast.bottom + 4);
      }
      await page.screenshot({
        path: testInfo.outputPath(`wind-${language}-${warningCount}-${rainNowcast}.png`)
      });
    });
  }
}

test("shows localized calm, variable, missing and fallback-station readings", async ({ page }) => {
  await openPopup(page, {
    wind: windFixture({
      direction: "calm",
      directionText: "無風",
      speedKmh: null,
      fallback: true,
      station: "中環碼頭"
    })
  });
  await expect(page.locator("#top-wind-direction")).toHaveText("無風");
  await expect(page.locator("#top-wind-speed")).toHaveText("--");
  await expect(page.locator("#label-wind")).toContainText("中環碼頭");
  expect((await measure(page)).windTextFits).toBe(true);

  await openPopup(page, {
    language: "en",
    wind: windFixture({
      language: "en",
      direction: "variable",
      directionText: "Variable",
      speedKmh: 1,
      fallback: true,
      station: "Central Pier"
    })
  });
  await expect(page.locator("#top-wind-direction")).toHaveText("Variable");
  await expect(page.locator("#top-wind-speed")).toHaveText("1");
  await expect(page.locator("#label-wind")).toContainText("Central Pier");

  await openPopup(page, {
    wind: windFixture({ direction: null, directionText: "--", speedKmh: null })
  });
  await expect(page.locator("#top-wind-direction")).toHaveText("--");
  await expect(page.locator("#top-wind-speed")).toHaveText("--");
});

test("hides the wind card when the wind request fails without blocking the overview", async ({
  page
}) => {
  await openPopup(page, { wind: null });
  await expect(page.locator("#wind-reading")).toBeHidden();
  await expect(page.locator("#top-temp")).toHaveText("18°");
  await expect(page.locator(".legacy-forecast-day")).toHaveCount(7);
  await expect(page.locator("#warning-signal-row")).toBeVisible();
});

test("requests wind once per popup load and forces a single refresh on demand", async ({
  page
}) => {
  await openPopup(page);
  await expect(page.locator("#wind-reading")).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { windRequestCount: number }).windRequestCount)
  ).toBe(1);
  await page.locator("#refresh").click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { windRequestCount: number }).windRequestCount)
    )
    .toBe(2);
});
