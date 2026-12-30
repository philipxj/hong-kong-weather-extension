import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { hkoForecastSchema } from "../src/shared/hko-schemas";
import { normalizeWeather } from "../src/shared/weather-service";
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

const NOW = new Date("2026-12-28T03:32:00Z");
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const RADAR_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="577" height="400"><rect width="577" height="400" fill="#e0edf5"/></svg>';

const GENERAL_SITUATION: Record<Language, string> = {
  tc: "一股冬季季候風正為華南沿岸帶來較涼及乾燥的天氣。",
  sc: "一股冬季季候风正为华南沿岸带来较凉及干燥的天气。",
  en: "A winter monsoon is bringing cooler and drier weather to the southern China coast."
};

function fixtureWeather(
  language: Language,
  options: { count?: number; stale?: boolean; error?: string | null; empty?: boolean } = {}
) {
  const count = options.count ?? 9;
  const descriptions: Record<Language, string[]> = {
    tc: [
      "大致天晴",
      "多雲",
      "有雨",
      "陰，有幾陣雨",
      "大致多雲",
      "短暫時段有陽光",
      "多雲",
      "有陣雨及雷暴",
      "大致天晴"
    ],
    sc: [
      "大致天晴",
      "多云",
      "有雨",
      "阴，有几阵雨",
      "大致多云",
      "短暂时段有阳光",
      "多云",
      "有阵雨及雷暴",
      "大致天晴"
    ],
    en: [
      "Mainly fine",
      "Cloudy",
      "Rainy",
      "Overcast with showers",
      "Mainly cloudy",
      "Brief sunny periods",
      "Cloudy",
      "Showers and thunderstorms",
      "Mainly fine"
    ]
  };
  const winds: Record<Language, string[]> = {
    tc: [
      "東北風 4 至 5 級",
      "東風 3 至 4 級",
      "東南風 4 級",
      "南風 3 級",
      "北風 5 級",
      "東北風 4 級",
      "東風 3 級",
      "東南風 4 至 5 級",
      "東北風 3 級"
    ],
    sc: [
      "东北风 4 至 5 级",
      "东风 3 至 4 级",
      "东南风 4 级",
      "南风 3 级",
      "北风 5 级",
      "东北风 4 级",
      "东风 3 级",
      "东南风 4 至 5 级",
      "东北风 3 级"
    ],
    en: [
      "NE force 4 to 5",
      "E force 3 to 4",
      "SE force 4",
      "S force 3",
      "N force 5",
      "NE force 4",
      "E force 3",
      "SE force 4 to 5",
      "NE force 3"
    ]
  };
  const weather = normalizeWeather({
    settings: { language },
    fetchedAt: "2026-12-28T03:30:00Z",
    stale: Boolean(options.stale),
    error: options.error ? { message: options.error } : null,
    current: {
      temperature: { data: [{ value: 18 }] },
      humidity: { data: [{ value: 62 }] },
      icon: [50],
      forecastDesc: language === "en" ? "Cool and dry" : "涼爽乾燥"
    },
    forecast: hkoForecastSchema.parse({
      updateTime: "2026-12-28T11:30:00+08:00",
      generalSituation: options.empty ? undefined : GENERAL_SITUATION[language],
      weatherForecast: Array.from({ length: count }, (_, index) => ({
        forecastDate: new Date(Date.UTC(2026, 11, 28 + index))
          .toISOString()
          .slice(0, 10)
          .replaceAll("-", ""),
        week: WEEKDAYS[index % WEEKDAYS.length],
        ForecastIcon: [50, 51, 60, 62, 70, 71, 80, 92, 50][index],
        forecastMintemp: index === 3 ? undefined : { value: 12 + index },
        forecastMaxtemp: index === 3 ? undefined : { value: 18 + index },
        ...(index === 3 ? {} : { forecastMinrh: { value: 45 + index * 3 } }),
        ...(index === 3 ? {} : { forecastMaxrh: { value: 70 + index * 2 } }),
        forecastWeather: descriptions[language][index],
        forecastWind: winds[language][index]
      }))
    }),
    warnsum: {},
    warningInfo: { details: [] }
  });
  if (options.stale || options.error) {
    weather.sliceStates = {
      current: { fetchedAt: "2026-12-28T03:30:00Z", stale: false, error: null },
      forecast: {
        fetchedAt: "2026-12-28T03:30:00Z",
        stale: Boolean(options.stale),
        error: options.error ? { message: options.error } : null
      },
      warnings: { fetchedAt: "2026-12-28T03:30:00Z", stale: false, error: null },
      tropicalCyclones: { fetchedAt: "2026-12-28T03:30:00Z", stale: false, error: null }
    };
  }
  return weather;
}

interface OpenOptions {
  language?: Language;
  weather?: ReturnType<typeof fixtureWeather>;
  requests?: string[];
}

async function openPopup(page: Page, options: OpenOptions = {}): Promise<void> {
  const language = options.language ?? "tc";
  const weather = options.weather ?? fixtureWeather(language);
  const requests = options.requests ?? [];
  await page.clock.install({ time: NOW });
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.route("https://www.hko.gov.hk/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: RADAR_SVG })
  );
  await page.route("https://data.weather.gov.hk/**", (route) => {
    requests.push(route.request().url());
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({})
    });
  });
  await page.addInitScript(
    ([weatherData, activeLanguage]) => {
      localStorage.setItem("hk-weather-alerts:local:weatherCache", JSON.stringify(weatherData));
      localStorage.setItem(
        "hk-weather-alerts:sync:settings",
        JSON.stringify({ language: activeLanguage })
      );
      Object.defineProperty(globalThis, "chrome", {
        value: {
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            sendMessage: (message: { type: string }) => {
              if (message.type === "refreshWeather") {
                return Promise.resolve({ ok: true, data: weatherData });
              }
              return Promise.resolve({ ok: true });
            }
          }
        }
      });
    },
    [weather, language] as const
  );
  await page.setViewportSize({ width: 790, height: 484 });
  await page.goto(`${origin}/popup/index.html`);
  await expect(page.locator("#content")).toBeVisible();
  await expect(page.locator(".legacy-forecast-day")).toHaveCount(
    Math.min(7, weather.forecast.length)
  );
  await page.evaluate(() => document.fonts.ready);
}

function forecastLayout(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const node = document.querySelector<HTMLElement>(selector);
      if (!node) throw new Error(`Missing element: ${selector}`);
      const rect = node.getBoundingClientRect();
      return {
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        left: rect.left,
        width: rect.width,
        height: rect.height
      };
    };
    const rows = [...document.querySelectorAll<HTMLElement>(".forecast-detail-day")];
    const panel = box("#forecast-panel");
    const list = box(".forecast-detail-list");
    return {
      shell: box(".popup-shell"),
      panel,
      list,
      footer: box(".forecast-panel-footer"),
      toolbar: box(".legacy-actions"),
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      clientWidth: document.documentElement.clientWidth,
      clientHeight: document.documentElement.clientHeight,
      rowCount: rows.length,
      rowsFit: rows.every((row) => {
        const rect = row.getBoundingClientRect();
        return (
          rect.left >= panel.left &&
          rect.right <= panel.right &&
          row.scrollWidth <= row.clientWidth + 1
        );
      }),
      listScrollsOnlyInternally:
        list.height < panel.height &&
        document.documentElement.scrollHeight <= document.documentElement.clientHeight,
      panelClearsToolbar: panel.right <= box(".legacy-actions").left,
      panelClearsFooter: panel.bottom >= box(".forecast-panel-footer").bottom - 1
    };
  });
}

for (const language of ["tc", "sc", "en"] as const) {
  test(`shows all nine forecast days with official overview and no clipping in ${language}`, async ({
    page
  }, testInfo) => {
    const requests: string[] = [];
    await openPopup(page, { language, requests });

    // Before: Overview remains the exact seven-day UI.
    await page.screenshot({
      path: testInfo.outputPath(`overview-before-${language}.png`),
      animations: "disabled"
    });

    await page.locator(".legacy-forecast-day").first().click();
    await expect(page.locator("#forecast-panel")).toBeVisible();
    await expect(page.locator("#content")).toBeHidden();

    const rows = page.locator(".forecast-detail-day");
    await expect(rows).toHaveCount(9);
    expect(
      await rows.evaluateAll((nodes) =>
        nodes.every((node) => /^\d{8}$/.test(node.getAttribute("data-forecast-date") ?? ""))
      )
    ).toBe(true);
    const situation = await page.locator(".forecast-general-situation").textContent();
    expect(situation?.trim()).toBe(GENERAL_SITUATION[language]);
    await expect(page.locator(".forecast-overview-label")).not.toContainText("現時氣溫");
    await expect(page.locator(".forecast-panel-source")).toContainText(
      language === "en" ? "Hong Kong Observatory" : "香港天文台"
    );
    await expect(page.locator(".forecast-panel-update")).toContainText(
      language === "en" ? "Updated" : "更新"
    );
    await expect(rows.nth(0).locator(".forecast-detail-text")).toHaveText(
      fixtureWeather(language).forecast[0]?.text ?? ""
    );
    await expect(rows.nth(0).locator(".forecast-detail-wind")).toHaveText(
      fixtureWeather(language).forecast[0]?.wind ?? ""
    );
    await expect(rows.nth(0).locator(".forecast-detail-humidity")).toHaveText("45–70%");
    await expect(rows.nth(0).locator(".forecast-detail-temp")).toHaveText("12–18°C");
    await expect(rows.nth(3).locator(".forecast-detail-temp")).toHaveText("—");
    await expect(rows.nth(3).locator(".forecast-detail-humidity")).toHaveText("—");
    await expect(rows.nth(0).locator(".forecast-detail-icon")).toHaveJSProperty("complete", true);
    await expect(rows.nth(0)).toHaveClass(/is-focused/);

    const layout = await forecastLayout(page);
    expect(layout.rowCount).toBe(9);
    expect(layout.rowsFit, JSON.stringify(layout)).toBe(true);
    expect(layout.listScrollsOnlyInternally, JSON.stringify(layout)).toBe(true);
    expect(layout.panelClearsToolbar, JSON.stringify(layout)).toBe(true);
    expect(layout.panelClearsFooter, JSON.stringify(layout)).toBe(true);
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
    expect(layout.scrollHeight).toBeLessThanOrEqual(layout.clientHeight);
    expect(layout.shell.width).toBe(790);
    expect(layout.shell.height).toBe(484);

    await page.screenshot({
      path: testInfo.outputPath(`forecast-nine-day-${language}.png`),
      animations: "disabled"
    });

    // Switching tabs/rows reuses cache with no duplicate fetch.
    const beforeReturn = requests.length;
    await page.locator(".forecast-detail-back").click();
    await expect(page.locator("#content")).toBeVisible();
    await expect(page.locator("#forecast-panel")).toBeHidden();
    await expect(page.locator(".legacy-forecast-day")).toHaveCount(7);
    expect(requests.length).toBe(beforeReturn);
    await page.screenshot({
      path: testInfo.outputPath(`overview-after-${language}.png`),
      animations: "disabled"
    });
  });
}

test("clicking every Overview day focuses and scrolls to its matching Forecast row", async ({
  page
}) => {
  await openPopup(page, { language: "tc" });
  const overviewDates = await page
    .locator(".legacy-forecast-day")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-forecast-date")));
  expect(overviewDates).toEqual([
    "20261228",
    "20261229",
    "20261230",
    "20261231",
    "20270101",
    "20270102",
    "20270103"
  ]);

  for (const date of overviewDates) {
    await page.locator(`.legacy-forecast-day[data-forecast-date="${date}"]`).click();
    await expect(page.locator("#forecast-panel")).toBeVisible();
    const row = page.locator(`.forecast-detail-day[data-forecast-date="${date}"]`);
    await expect(row).toBeVisible();
    await expect(row).toHaveClass(/is-focused/);
    await expect(row).toBeFocused();
    const inViewport = await row.evaluate((node) => {
      const list = node.closest(".forecast-detail-list")!;
      const rowBox = node.getBoundingClientRect();
      const listBox = list.getBoundingClientRect();
      return rowBox.top >= listBox.top - 1 && rowBox.bottom <= listBox.bottom + 1;
    });
    expect(inViewport, `date ${date} should be scrolled into view`).toBe(true);
    await page.locator(".forecast-detail-back").click();
    await expect(page.locator("#content")).toBeVisible();
  }

  // Last two days are still reachable via the public open event contract for #81.
  await page.evaluate(() => {
    document.dispatchEvent(
      new CustomEvent("hk-weather:open-forecast", {
        bubbles: true,
        cancelable: true,
        detail: { date: "20270105" }
      })
    );
  });
  await expect(page.locator("#forecast-panel")).toBeVisible();
  await expect(page.locator('.forecast-detail-day[data-forecast-date="20270105"]')).toHaveClass(
    /is-focused/
  );
});

test("lets a #81 tab controller take over the open-forecast event", async ({ page }) => {
  await openPopup(page, { language: "en" });
  await page.evaluate(() => {
    const strip = document.createElement("div");
    strip.id = "tab-forecast";
    document.querySelector(".popup-shell")!.prepend(strip);
    document.addEventListener("hk-weather:open-forecast", (event) => {
      const custom = event as CustomEvent<{ date?: string }>;
      custom.preventDefault();
      strip.textContent = `tab-controller:${custom.detail.date}`;
    });
  });
  await page.locator('.legacy-forecast-day[data-forecast-date="20261229"]').click();
  await expect(page.locator("#tab-forecast")).toHaveText("tab-controller:20261229");
  await expect(page.locator("#content")).toBeVisible();
  await expect(page.locator("#forecast-panel")).toBeHidden();
});

test("shows localized loading, stale, empty and failure states with accurate source", async ({
  page
}) => {
  const staleWeather = fixtureWeather("tc", { stale: true, error: "HKO 暫時無法更新" });
  await openPopup(page, { language: "tc", weather: staleWeather });
  await expect(page.locator("#error")).toBeVisible();
  await expect(page.locator("#cache-note")).toHaveText("快取資料");
  await page.locator(".legacy-forecast-day").first().click();
  await expect(page.locator(".forecast-panel-stale")).toContainText("快取資料");
  await expect(page.locator(".forecast-panel-error")).toContainText("HKO 暫時無法更新");
  await expect(page.locator(".forecast-detail-day")).toHaveCount(9);

  const partialPage = await page.context().newPage();
  const partialWeather = fixtureWeather("en", { count: 2, empty: true });
  await openPopup(partialPage, { language: "en", weather: partialWeather });
  await partialPage.locator(".legacy-forecast-day").first().click();
  await expect(partialPage.locator(".forecast-detail-day")).toHaveCount(2);
  await expect(partialPage.locator(".forecast-general-situation")).toHaveCount(0);
  await expect(partialPage.locator(".forecast-overview-missing")).toBeVisible();
});
