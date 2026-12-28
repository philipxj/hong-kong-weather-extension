import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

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

async function openPopup(
  page: Page,
  location: string,
  language = "tc",
  failWeather = false
): Promise<void> {
  await page.clock.install({ time: NOW });
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.route("https://www.hko.gov.hk/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="577" height="400"/>'
    })
  );
  await page.addInitScript(
    ([location, language, failWeather]) => {
      const ends = ["202612121618", "202612121648", "202612121718", "202612121748"];
      const weather = {
        language,
        fetchedAt: new Date().toISOString(),
        stale: false,
        error: null,
        current: {
          temperature: 22,
          temperatures: [{ place: "沙田", value: 21 }],
          humidity: 94,
          uvIndex: 0,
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
        rainNowcast: {
          locationId: location,
          updatedAt: "202612121548",
          fetchedAt: new Date(Date.now() - 60_000).toISOString(),
          steps: [0, 1.2, 4, 12].map((rainfallMm, index) => ({ endTime: ends[index], rainfallMm }))
        }
      };
      localStorage.setItem(
        "hk-weather-alerts:local:weatherCache",
        JSON.stringify(failWeather ? { ...weather, rainNowcast: null } : weather)
      );
      localStorage.setItem(
        "hk-weather-alerts:sync:settings",
        JSON.stringify({ location, language })
      );
      const opened: string[] = [];
      Object.assign(window, { openedUrls: opened });
      window.open = (url?: string | URL) => {
        opened.push(String(url));
        return null;
      };
      Object.defineProperty(globalThis, "chrome", {
        value: {
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            sendMessage: ({ type, force }: { type: string; force: boolean }) => {
              if (failWeather && type === "refreshWeather") return Promise.resolve({ ok: false });
              if (type === "refreshHourlyForecast") {
                if (!failWeather) return Promise.resolve({ ok: true, hourly: null });
                const now = Date.now();
                const hour = 60 * 60_000;
                return Promise.resolve({
                  ok: true,
                  hourly: {
                    stationCode: "KTG",
                    issuedAt: now - 60_000,
                    fetchedAt: now,
                    hours: Array.from({ length: 7 }, (_, index) => ({
                      time: Math.floor(now / hour) * hour + index * hour,
                      temperature: (force ? 22 : 21) + index,
                      humidity: 75,
                      icon: 51
                    }))
                  }
                });
              }
              if (failWeather && type === "refreshRainNowcast" && force) {
                weather.rainNowcast.steps = [{ endTime: "202612121618", rainfallMm: 0.5 }];
              }
              return Promise.resolve({ ok: true, data: weather });
            }
          }
        }
      });
    },
    [location, language, failWeather] as const
  );
  await page.setViewportSize({ width: 790, height: 438 });
  await page.goto(`${origin}/popup/index.html`);
  await expect(page.locator("#content")).toBeVisible();
}

test("asks for a district instead of showing rain for the default location", async ({ page }) => {
  await openPopup(page, "default");

  await expect(page.locator("#rain-district-prompt")).toBeVisible();
  await expect(page.locator("#rain-district-prompt-open")).toHaveText("設定地區以顯示降雨預報 ›");
  await expect(page.locator("#rain-nowcast")).toBeHidden();

  await page.locator("#rain-district-prompt-open").click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { openedUrls: string[] }).openedUrls))
    .toEqual(["/options/index.html#location"]);
});

test("remembers when the district prompt is dismissed", async ({ page }) => {
  await openPopup(page, "default");

  const dismiss = page.locator("#rain-district-prompt-dismiss");
  await expect(dismiss).toHaveAttribute("aria-label", "不再顯示");
  await dismiss.click();
  await expect(page.locator("#rain-district-prompt")).toBeHidden();
  await expect(page.locator("#rain-nowcast")).toBeHidden();

  await page.reload();
  await expect(page.locator("#content")).toBeVisible();
  await expect(page.locator("#rain-district-prompt")).toBeHidden();
});

test("shows the rain forecast and no prompt once a district is chosen", async ({ page }) => {
  await openPopup(page, "sha-tin");

  await expect(page.locator("#rain-nowcast")).toHaveText("約 20 分鐘後有微雨，17:18 起轉大雨");
  await expect(page.locator("#rain-district-prompt")).toBeHidden();
});

test("the options page focuses the district select when opened from the prompt", async ({
  page
}) => {
  await page.goto(`${origin}/options/index.html#location`);
  await expect(page.locator("#location")).toBeFocused();
});

test("fits the English prompt beside its dismiss button, clear of the warning row", async ({
  page
}) => {
  await openPopup(page, "default", "en");

  await expect(page.locator("#rain-district-prompt-open")).toHaveText(
    "Choose a district to see rain forecasts ›"
  );
  const layout = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const open = document.querySelector<HTMLElement>("#rain-district-prompt-open")!;
    return {
      prompt: box("#rain-district-prompt").toJSON() as DOMRect,
      open: box("#rain-district-prompt-open").toJSON() as DOMRect,
      dismiss: box("#rain-district-prompt-dismiss").toJSON() as DOMRect,
      current: box(".legacy-current").toJSON() as DOMRect,
      readings: box(".legacy-readings").toJSON() as DOMRect,
      warning: box(".warning-signal-row").toJSON() as DOMRect,
      textFits: open.scrollWidth <= open.clientWidth + 1
    };
  });
  expect(layout.textFits).toBe(true);
  expect(layout.dismiss.left).toBeGreaterThanOrEqual(layout.open.right);
  expect(layout.dismiss.right).toBeLessThanOrEqual(layout.prompt.right);
  expect(layout.prompt.right).toBeLessThanOrEqual(layout.current.right - 12);
  expect(layout.prompt.top).toBeGreaterThanOrEqual(layout.readings.bottom + 4);
  expect(layout.prompt.bottom).toBeLessThanOrEqual(layout.warning.top - 4);
});

test("loads district rain and hourly forecast when weather fails on open and refresh", async ({
  page
}, testInfo) => {
  await openPopup(page, "kwun-tong", "tc", true);
  const rain = page.locator("#rain-nowcast");
  await expect(rain).toBeVisible();
  await expect(rain).toHaveText("約 20 分鐘後有微雨，17:18 起轉大雨");
  await expect(page.locator(".hourly-column")).toHaveCount(7);
  await expect(page.locator(".hourly-temperature-label").first()).toHaveText("21°C");
  await page.screenshot({
    path: testInfo.outputPath("rain-hourly-cached-fallback.png"),
    fullPage: true
  });
  await page.locator("#refresh").click();
  await expect(rain).toHaveText("30 分鐘內有微雨");
  await expect(page.locator(".hourly-temperature-label").first()).toHaveText("22°C");
});
