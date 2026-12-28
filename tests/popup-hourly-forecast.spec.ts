import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { HOUR_MS } from "../src/shared/hourly-forecast";
import { parseHourlyForecast } from "../src/shared/weather-service";
import type { Language, WeatherData, WeatherWarning } from "../src/shared/types";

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

const NOW = new Date("2026-12-28T09:30:00Z"); // 17:30 Hong Kong time; 17:00 starts strip.
const START = Date.parse("2026-12-28T09:00:00Z");
const HKT = 8 * HOUR_MS;
const RADAR =
  '<svg xmlns="http://www.w3.org/2000/svg" width="577" height="400"><rect width="577" height="400" fill="#dfeef4"/><path d="M0 130l100 40 120-36 110 70 110-45 137 34M0 280l100-20 120 37 110-71 110 50 137-30" stroke="#92b0c1" fill="none" stroke-width="3"/><text x="288" y="210" text-anchor="middle" fill="#587088" font-size="22">Radar test fixture</text></svg>';

function weatherFixture(language: Language, warningCount: number): WeatherData {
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
          issueTime: NOW.toISOString(),
          updateTime: "",
          expireTime: "",
          contents: "",
          badge: code,
          priority: 1
        }) as WeatherWarning
    );
  return {
    language,
    fetchedAt: NOW.toISOString(),
    stale: false,
    error: null,
    current: {
      temperature: 14,
      humidity: 51,
      uvIndex: 0,
      uvDesc: "",
      rainfall: 0,
      icon: 51,
      tips:
        warningCount === 4
          ? ["高溫天氣可能影響健康，市民應補充足夠水分，避免長時間在戶外曝曬"]
          : [],
      warningMessages: [],
      forecast: "",
      warningSummary: ""
    },
    forecast: Array.from({ length: 7 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 11, 28 + i)).toISOString().slice(0, 10).replaceAll("-", ""),
      weekday: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][i]!,
      icon: [51, 60, 60, 51, 52, 60, 51][i]!,
      minTemp: 12 + i,
      maxTemp: 17 + i,
      humidity: i === 1 ? "90-100%" : "45-65%",
      text: "",
      wind: ""
    })),
    tropicalCyclones: [],
    warnings,
    warningInfo: []
  };
}

function hourlyFixture() {
  const raw = {
    StationCode: "HKO",
    LastModified: 20261228120000,
    HourlyWeatherForecast: Array.from({ length: 27 }, (_, i) => {
      const local = new Date(START + HKT + i * HOUR_MS);
      return {
        ForecastHour: local.toISOString().slice(0, 13).replace(/[-T]/g, ""),
        ForecastTemperature: i === 9 ? "M" : 14 + (i % 6),
        ForecastRelativeHumidity: i === 1 ? 100 : i === 8 ? "M" : 48 + (i % 6),
        ...(local.getUTCHours() % 3 === 2 && i !== 8 ? { ForecastWeather: i > 5 ? 742 : 52 } : {})
      };
    })
  };
  return parseHourlyForecast(raw, "HKO", NOW.getTime())!;
}

async function openPopup(
  page: Page,
  language: Language,
  available = true,
  warningCount = 0
): Promise<void> {
  await page.setViewportSize({ width: 790, height: available ? 598 : 484 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(NOW);
  await page.route("https://www.hko.gov.hk/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: RADAR })
  );
  const data = weatherFixture(language, warningCount);
  const hourly = available ? hourlyFixture() : null;
  await page.addInitScript(
    ([weather, forecast, language]) => {
      localStorage.setItem("hk-weather-alerts:local:weatherCache", JSON.stringify(weather));
      localStorage.setItem("hk-weather-alerts:sync:settings", JSON.stringify({ language }));
      Object.assign(window, { hourlyRequestCount: 0 });
      Object.defineProperty(globalThis, "chrome", {
        value: {
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            sendMessage: (message: { type: string }) => {
              if (message.type === "refreshHourlyForecast") {
                const counts = window as unknown as { hourlyRequestCount: number };
                counts.hourlyRequestCount++;
                return Promise.resolve({ ok: true, hourly: forecast });
              }
              return Promise.resolve({ ok: true, data: weather });
            }
          }
        }
      });
    },
    [data, hourly, language] as const
  );
  await page.goto(`${origin}/popup/index.html`);
  await expect(page.locator("#content")).toBeVisible();
  await expect(page.locator("#hourly-forecast")).toBeVisible();
  await expect(page.locator(".legacy-forecast-day")).toHaveCount(7);
  await page.evaluate(() => document.fonts.ready);
  await page
    .locator(".legacy-forecast-icon")
    .first()
    .evaluate((image: HTMLImageElement) => image.decode());
}

async function index(page: Page): Promise<number> {
  return page
    .locator("#hourly-viewport")
    .evaluate((node) => Math.round(node.scrollLeft / (node.clientWidth / 7)));
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string) =>
      document.querySelector(selector)!.getBoundingClientRect().toJSON() as DOMRect;
    const viewport = rect("#hourly-viewport");
    const cells = [...document.querySelectorAll(".hourly-column")].map((node) =>
      node.getBoundingClientRect()
    );
    const visible = cells.filter(
      (box) => box.left >= viewport.left - 1 && box.right <= viewport.right + 1
    ).length;
    const chart = rect(".hourly-chart");
    const chartAligned = cells.every(
      (cell, i) =>
        Math.abs(
          cell.left + cell.width / 2 - (chart.left + (chart.width * (i + 0.5)) / cells.length)
        ) < 2
    );
    return {
      daily: rect(".legacy-forecast"),
      hourly: rect("#hourly-forecast"),
      footer: rect(".legacy-meta"),
      warning: rect(".warning-signal-row"),
      side: rect(".legacy-side-panel"),
      header: rect(".hourly-header"),
      source: rect(".hourly-source"),
      viewport,
      current: rect(".legacy-current"),
      visible,
      chartAligned,
      documentWidth: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight
    };
  });
}

for (const [language, count] of [
  ["tc", 0],
  ["en", 4],
  ["sc", 2]
] as const) {
  test(`hourly and seven-day cards fit together with ${count} warnings in ${language}`, async ({
    page
  }, testInfo) => {
    await openPopup(page, language, true, count);
    const sourceCredit = {
      tc: "香港天文台 · 來源：香港天文台自動分區天氣預報 · © 香港特區政府",
      en: "Hong Kong Observatory · Source: HKO Automatic Regional Weather Forecast · © HKSAR Government",
      sc: "香港天文台 · 来源：香港天文台自动分区天气预报 · © 香港特区政府"
    }[language];
    const source = page.locator("#hourly-source");
    await expect(source).toBeVisible();
    await expect(source).toHaveText(sourceCredit);
    await expect(source).toHaveAttribute("href", "https://maps.weather.gov.hk/ocf/help_e.html");
    await expect(source).toHaveAttribute("target", "_blank");
    await expect(source).toHaveAttribute("rel", "noopener noreferrer");
    await expect(page.locator(".hourly-column")).toHaveCount(24);
    await expect(page.locator(".hourly-column.is-current-hour .hourly-time")).toHaveText("17:00");
    await expect(page.locator(".hourly-column").nth(1).locator(".hourly-humidity")).toHaveText(
      "100%"
    );
    await expect(page.locator(".hourly-temperature-line").first()).toBeVisible();
    await expect(page.locator(".hourly-temperature-dot")).toHaveCount(23);
    await expect(page.locator(".hourly-column.is-new-day .hourly-time")).toHaveText("00:00");
    await expect(page.locator("#hourly-previous")).toBeDisabled();
    const boxes = await measure(page);
    expect(boxes.visible).toBe(7);
    expect(boxes.chartAligned).toBe(true);
    expect(boxes.warning.bottom).toBeLessThan(boxes.daily.top);
    expect(boxes.side.bottom).toBeLessThan(boxes.daily.top);
    expect(boxes.daily.bottom).toBeLessThan(boxes.hourly.top);
    expect(boxes.hourly.bottom).toBeLessThan(boxes.footer.top);
    expect(boxes.source.bottom).toBeLessThanOrEqual(boxes.hourly.bottom);
    expect(boxes.viewport.bottom).toBeLessThanOrEqual(boxes.source.top);
    expect(boxes.documentHeight).toBeLessThanOrEqual(598);
    expect(boxes.documentWidth).toBeLessThanOrEqual(790);
    await page.screenshot({
      path: testInfo.outputPath(`hourly-full-${language}.png`),
      animations: "disabled"
    });
  });
}

test.describe("navigation demo", () => {
  test("arrow, keyboard, drag, trackpad and Shift wheel stay synchronized; no requests on scroll", async ({
    page
  }, testInfo) => {
    await openPopup(page, "tc");
    const before = await measure(page);
    const initialDate = await page.locator("#hourly-date").textContent();
    await page.locator("#hourly-next").click();
    await expect.poll(() => index(page)).toBe(3);
    await expect(page.locator("#hourly-date")).not.toHaveText(initialDate!);
    await page.screenshot({
      path: testInfo.outputPath("hourly-scrolled-midnight-tc.png"),
      animations: "disabled"
    });
    await page.locator("#hourly-viewport").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => index(page)).toBe(4);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => index(page)).toBe(3);
    const box = await page.locator("#hourly-viewport").boundingBox();
    if (!box) throw new Error("Missing viewport");
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.33, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => index(page)).toBe(6);
    await page.keyboard.down("Shift");
    await page.mouse.wheel(0, 110);
    await page.keyboard.up("Shift");
    await expect.poll(() => index(page)).toBe(7);
    await page.mouse.wheel(box.width / 7, 0);
    await expect.poll(() => index(page)).toBe(8);
    for (let i = 0; i < 3; i++) {
      await page.locator("#hourly-next").click();
      const target = Math.min(17, 8 + (i + 1) * 3);
      await expect.poll(() => index(page)).toBe(target);
    }
    await expect(page.locator("#hourly-next")).toBeDisabled();
    await expect(page.locator("#hourly-previous")).toBeEnabled();
    const after = await measure(page);
    expect(after.daily).toEqual(before.daily);
    expect(after.header).toEqual(before.header);
    expect(after.visible).toBe(7);
    expect(after.chartAligned).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("hourly-scrolled-end-tc.png"),
      animations: "disabled"
    });
    expect(
      await page.evaluate(
        () => (window as unknown as { hourlyRequestCount: number }).hourlyRequestCount
      )
    ).toBe(1);
    for (let i = 0; i < 6; i++) {
      await page.locator("#hourly-previous").click();
      await expect.poll(() => index(page)).toBe(Math.max(0, 17 - (i + 1) * 3));
    }
    await expect(page.locator("#hourly-previous")).toBeDisabled();
  });
});

test("missing hourly data keeps the seven-day cards and footer reachable", async ({
  page
}, testInfo) => {
  await openPopup(page, "en", false);
  await expect(page.locator("#hourly-unavailable")).toHaveText(
    "Hourly forecast unavailable for this station"
  );
  await expect(page.locator("#hourly-viewport")).toBeHidden();
  await expect(page.locator("#forecast-list .legacy-forecast-day")).toHaveCount(7);
  await expect(page.locator("#last-updated")).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("hourly-unavailable-en.png"),
    animations: "disabled"
  });
});

test("a constrained popup still scrolls vertically to the hourly strip and footer", async ({
  page
}) => {
  await openPopup(page, "tc");
  await page.setViewportSize({ width: 790, height: 438 });
  await page.mouse.move(10, 300);
  await page.mouse.wheel(0, 450);
  await expect(page.locator("#last-updated")).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(page.locator("#hourly-viewport")).toBeInViewport();
});
