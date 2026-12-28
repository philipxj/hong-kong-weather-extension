import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { normalizeWeather } from "../src/shared/weather-service";
import { hkoForecastSchema } from "../src/shared/hko-schemas";
import type { Language } from "../src/shared/types";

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

const NOW = new Date("2026-12-28T01:32:00Z");
const humidityRanges = [
  [45, 65],
  [90, 100],
  [80, null],
  [null, null],
  [50, 75],
  [45, 70],
  [55, 80],
  [null, 90],
  [0, 100]
] as const;
const expectedHumidity = ["45–65%", "90–100%", "80%", "—", "50–75%", "45–70%", "55–80%"];

function fixtureWeather(language: Language) {
  const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  return normalizeWeather({
    settings: { language },
    fetchedAt: "2026-12-28T01:30:00Z",
    stale: false,
    error: null,
    current: {
      temperature: { data: [{ value: 14 }] },
      humidity: { data: [{ value: 51 }] },
      icon: [51]
    },
    forecast: hkoForecastSchema.parse({
      weatherForecast: humidityRanges.map(([min, max], index) => ({
        forecastDate: new Date(Date.UTC(2026, 11, 28 + index))
          .toISOString()
          .slice(0, 10)
          .replaceAll("-", ""),
        week: weekdays[index % weekdays.length],
        ForecastIcon: [51, 60, 60, 51, 92, 92, 51, 50, 60][index],
        forecastMintemp: { value: [12, 16, 19, 20, 16, 14, 13, 15, 17][index] },
        forecastMaxtemp: { value: [17, 20, 22, 24, 22, 19, 18, 19, 22][index] },
        ...(min == null ? {} : { forecastMinrh: { value: min } }),
        ...(max == null ? {} : { forecastMaxrh: { value: max } })
      }))
    }),
    warnsum: {},
    warningInfo: { details: [] }
  });
}

async function openPopup(page: Page, language: Language): Promise<void> {
  const weather = fixtureWeather(language);
  await page.clock.install({ time: NOW });
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.route("https://www.hko.gov.hk/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="577" height="400"><rect width="577" height="400" fill="#e0edf5"/><path d="M0 128l136 25 89-44 101 25 90-67 161 47M0 240l116-11 93 33 127-64 114 36 127-31" fill="none" stroke="#8eaac0" stroke-width="3"/><text x="288" y="210" text-anchor="middle" font-family="sans-serif" font-size="23" fill="#587088">Radar test fixture</text></svg>'
    })
  );
  await page.addInitScript(
    ([weather, language]) => {
      localStorage.setItem("hk-weather-alerts:local:weatherCache", JSON.stringify(weather));
      localStorage.setItem("hk-weather-alerts:sync:settings", JSON.stringify({ language }));
      Object.defineProperty(globalThis, "chrome", {
        value: {
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            sendMessage: () => Promise.resolve({ ok: true, data: weather })
          }
        }
      });
    },
    [weather, language] as const
  );
  await page.setViewportSize({ width: 790, height: 484 });
  await page.goto(`${origin}/popup/index.html`);
  await expect(page.locator("#hourly-unavailable")).toBeVisible();
  await expect(page.locator("#content")).toBeVisible();
  await expect(page.locator(".legacy-forecast-day")).toHaveCount(7);
  await expect(page.locator(".legacy-forecast-icon").first()).toHaveJSProperty("complete", true);
  await page.evaluate(() => document.fonts.ready);
}

for (const language of ["tc", "en", "sc"] as const) {
  test(`renders seven days of forecast humidity without clipping in ${language}`, async ({
    page
  }, testInfo) => {
    await openPopup(page, language);

    // Capture the complete rendered popup, not a mockup. Weather and radar use
    // deterministic test data, so the screenshots are not live weather forecasts.
    await page.screenshot({
      path: testInfo.outputPath(`forecast-humidity-${language}.png`),
      animations: "disabled"
    });

    const cards = page.locator(".legacy-forecast-day");
    await expect(cards.locator(".legacy-forecast-humidity-value")).toHaveText(expectedHumidity);
    const label = { tc: "相對濕度", en: "Relative humidity", sc: "相对湿度" }[language];
    const unavailable = { tc: "未有資料", en: "Unavailable", sc: "未有资料" }[language];
    const first = cards.first();
    await expect(first.locator(".legacy-forecast-humidity")).toContainText(`${label}: 45–65%`);
    await expect(cards.nth(3).locator(".legacy-forecast-humidity")).toContainText(
      `${label}: ${unavailable}`
    );
    expect(await first.ariaSnapshot()).toContain(`${label}: 45–65%`);
    expect(await cards.nth(3).ariaSnapshot()).toContain(`${label}: ${unavailable}`);

    const layout = await page.evaluate(() => {
      const box = (node: Element) => node.getBoundingClientRect();
      const forecast = document.querySelector(".legacy-forecast")!;
      const footer = document.querySelector(".legacy-meta")!;
      const panel = document.querySelector(".legacy-side-panel")!;
      const warning = document.querySelector(".warning-signal-row")!;
      const days = [...document.querySelectorAll(".legacy-forecast-day")];
      return {
        forecastTop: box(forecast).top,
        forecastBottom: box(forecast).bottom,
        footerTop: box(footer).top,
        footerBottom: box(footer).bottom,
        panelBottom: box(panel).bottom,
        warningBottom: box(warning).bottom,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        cardTop: days.map((card) => box(card).top),
        cardHeights: days.map((card) => box(card).height),
        readingsFit: days.every((card) => {
          const cardBox = box(card);
          const readings = [
            card.querySelector(".legacy-forecast-date")!,
            card.querySelector(".legacy-forecast-icon")!,
            card.querySelector(".legacy-forecast-temp")!,
            card.querySelector(".legacy-forecast-humidity")!
          ];
          return readings.every((reading, index) => {
            const rect = box(reading);
            return (
              rect.left >= cardBox.left &&
              rect.right <= cardBox.right &&
              rect.top >= cardBox.top &&
              rect.bottom <= cardBox.bottom &&
              reading.scrollWidth <= reading.clientWidth &&
              reading.scrollHeight <= reading.clientHeight &&
              (index === 0 || box(readings[index - 1]!).bottom <= rect.top)
            );
          });
        })
      };
    });
    expect(new Set(layout.cardTop).size).toBe(1);
    expect(new Set(layout.cardHeights)).toEqual(new Set([82]));
    expect(layout.readingsFit, JSON.stringify(layout)).toBe(true);
    expect(layout.forecastTop).toBeGreaterThanOrEqual(layout.panelBottom + 8);
    expect(layout.forecastTop).toBeGreaterThanOrEqual(layout.warningBottom + 8);
    expect(layout.footerTop).toBeGreaterThanOrEqual(layout.forecastBottom);
    expect(layout.footerBottom).toBeLessThanOrEqual(484);
    expect(layout.scrollWidth).toBeLessThanOrEqual(790);
    expect(layout.scrollHeight).toBeLessThanOrEqual(484);
    await expect(page.locator("#hong-kong-time")).toBeVisible();
    await expect(page.locator("#last-updated")).toBeVisible();
  });
}
