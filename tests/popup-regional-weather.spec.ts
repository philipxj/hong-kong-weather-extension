import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

import type { Language, WeatherData } from "../src/shared/types";
import {
  REGIONAL_STATIONS,
  type RegionalHumidityData,
  type RegionalRainfallData,
  type RegionalStationsData,
  type RegionalWeatherSnapshot
} from "../src/shared/regional-weather";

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

const COPY: Record<
  Language,
  {
    title: string;
    filters: [string, string, string, string];
    headers: [string, string, string, string];
    loading: string;
    empty: string;
    stale: string;
    partial: string;
    unavailable: string;
    source: string;
    selectedDistrict: string;
  }
> = {
  tc: {
    title: "分區天氣",
    filters: ["全部", "香港島", "九龍", "新界"],
    headers: ["氣象站", "氣溫 (°C)", "相對濕度 (%)", "過去1小時雨量 (mm)"],
    loading: "載入分區天氣資料中…",
    empty: "沒有符合的地區天氣資料",
    stale: "部分資料可能已過時",
    partial: "部分資料未能載入，未提供的數值以 -- 顯示（並非 0）",
    unavailable: "未能載入分區天氣資料",
    source: "來源：香港天文台",
    selectedDistrict: "中西區"
  },
  sc: {
    title: "分区天气",
    filters: ["全部", "香港岛", "九龙", "新界"],
    headers: ["气象站", "气温 (°C)", "相对湿度 (%)", "过去1小时雨量 (mm)"],
    loading: "加载分区天气资料中…",
    empty: "没有符合条件的地区天气资料",
    stale: "部分资料可能已过时",
    partial: "部分资料未能载入，未提供的数值以 -- 显示（并非 0）",
    unavailable: "未能载入分区天气资料",
    source: "来源：香港天文台",
    selectedDistrict: "中西区"
  },
  en: {
    title: "Regional Weather",
    filters: ["All", "Hong Kong Island", "Kowloon", "New Territories"],
    headers: ["Station", "Temp (°C)", "Humidity (%)", "Past-hour rain (mm)"],
    loading: "Loading regional weather…",
    empty: "No regional weather data available",
    stale: "Some data may be stale",
    partial: "Some datasets unavailable; -- means missing, not zero",
    unavailable: "Unable to load regional weather",
    source: "Source: HKO",
    selectedDistrict: "Central & Western"
  }
};

interface FixtureOptions {
  language?: Language;
  regional?: RegionalWeatherSnapshot | "loading" | "error" | "empty";
  deferRegional?: boolean;
  selectedLocation?: string;
  failWeather?: boolean;
}

function snapshot(language: Language): RegionalWeatherSnapshot {
  const temperatures: Record<string, number> = {};
  for (const [index, station] of REGIONAL_STATIONS.entries()) {
    temperatures[station.place[language]] = station.awsCode === "HKP" ? 19 : 18 + (index % 4);
  }
  const stations: RegionalStationsData = {
    temperatures,
    rainfallByDistrict: { 中西區: { max: 0, main: false } },
    rainfallInterval: {
      start: "2026-12-30T21:30:00+08:00",
      end: "2026-12-30T22:30:00+08:00"
    },
    humidityByPlace: { 香港天文台: 87 }
  };
  const rainfallByStation: Record<string, number | null> = {};
  for (const station of REGIONAL_STATIONS) {
    const place = station.place[language];
    if (station.awsCode === "HPV") rainfallByStation[place] = 0;
    if (station.awsCode === "SKW") rainfallByStation[place] = 2;
    if (station.awsCode === "SEK") rainfallByStation[place] = null;
    if (station.awsCode === "SHA") rainfallByStation[place] = 0.5;
  }
  const rainfall: RegionalRainfallData = { byStation: rainfallByStation };
  const humidity: RegionalHumidityData = {
    byCode: Object.fromEntries(
      REGIONAL_STATIONS.map((station, index) => [
        station.awsCode,
        station.awsCode === "HKP"
          ? 92
          : station.awsCode === "HPV"
            ? null
            : station.awsCode === "SKW"
              ? 0
              : 88 + (index % 8)
      ])
    )
  };
  const fetchedAt = NOW.toISOString();
  return {
    language,
    stations: {
      data: stations,
      sourceTime: "2026-12-30T22:30:00+08:00",
      fetchedAt,
      stale: false,
      error: null
    },
    rainfall: {
      data: rainfall,
      sourceTime: "2026-12-30T22:30:00+08:00",
      fetchedAt,
      stale: false,
      error: null
    },
    humidity: {
      data: humidity,
      sourceTime: "2026-12-30T22:30:00+08:00",
      fetchedAt,
      stale: false,
      error: null
    }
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
      temperatures: [{ place: "香港公園", value: 19 }],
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
    forecast: Array.from({ length: 7 }, (_, i) => ({
      date: String(20261228 + i),
      weekday: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][i]!,
      icon: 51,
      minTemp: 25 + i,
      maxTemp: 30 + i,
      humidity: "90-100%",
      text: "",
      wind: ""
    })),
    tropicalCyclones: [],
    warnings: [],
    warningInfo: []
  };
}

async function openPopup(page: Page, options: FixtureOptions = {}): Promise<void> {
  const language = options.language ?? "tc";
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
  const regional =
    options.regional === undefined
      ? snapshot(language)
      : options.regional === "loading" ||
          options.regional === "error" ||
          options.regional === "empty"
        ? options.regional
        : options.regional;
  await page.addInitScript(
    ([data, lang, regionalData, deferRegional, selectedLocation, failWeather]) => {
      localStorage.setItem(
        "hk-weather-alerts:sync:settings",
        JSON.stringify({ language: lang, location: selectedLocation ?? "default" })
      );
      Object.assign(window, {
        sentMessages: [] as string[],
        networkRequests: [] as string[]
      });
      Object.defineProperty(globalThis, "chrome", {
        value: {
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            openOptionsPage: () => Promise.resolve(),
            sendMessage: (message: { type: string; force?: boolean }) => {
              (window as unknown as { sentMessages: string[] }).sentMessages.push(message.type);
              if (message.type === "refreshRegionalWeather") {
                if (regionalData === "loading") return new Promise(() => undefined);
                if (regionalData === "error")
                  return Promise.resolve({ ok: false, error: "HKO down" });
                if (regionalData === "empty") {
                  return Promise.resolve({
                    ok: true,
                    regional: {
                      language: lang,
                      stations: {
                        data: null,
                        sourceTime: null,
                        fetchedAt: null,
                        stale: true,
                        error: null
                      },
                      rainfall: {
                        data: null,
                        sourceTime: null,
                        fetchedAt: null,
                        stale: true,
                        error: null
                      },
                      humidity: {
                        data: null,
                        sourceTime: null,
                        fetchedAt: null,
                        stale: true,
                        error: null
                      }
                    }
                  });
                }
                return Promise.resolve({ ok: true, regional: regionalData });
              }
              if (message.type === "refreshHourlyForecast") {
                return Promise.resolve({ ok: true, hourly: null });
              }
              if (message.type === "refreshRainNowcast") {
                return Promise.resolve({ ok: true, data: { language: lang, rainNowcast: null } });
              }
              if (message.type === "refreshWeather") {
                if (failWeather) return Promise.resolve({ ok: false, error: "HKO unavailable" });
                return Promise.resolve({ ok: true, data });
              }
              if (message.type === "updateBadge") return Promise.resolve({ ok: true });
              return Promise.resolve({ ok: true });
            }
          },
          tabs: { create: () => Promise.resolve({ id: 1 }) }
        }
      });
      void deferRegional;
    },
    [
      weatherFixture(language),
      language,
      regional,
      Boolean(options.deferRegional),
      options.selectedLocation,
      Boolean(options.failWeather)
    ] as const
  );
  page.on("request", (request) => {
    if (!request.url().startsWith(popupUrl)) {
      void page
        .evaluate((url) => {
          (window as unknown as { networkRequests: string[] }).networkRequests.push(url);
        }, request.url())
        .catch(() => undefined);
    }
  });
  await page.goto(popupUrl);
  if (options.failWeather) {
    await expect(page.locator("#error")).toBeVisible();
    return;
  }
  await expect(page.locator("#content")).toBeVisible();
}

function rows(page: Page) {
  return page.locator("#regional-rows tr");
}

test.describe("compact regional weather dashboard", () => {
  for (const language of ["tc", "sc", "en"] as const) {
    test(`renders localized dashboard without resizing the popup or changing Overview in ${language}`, async ({
      page
    }) => {
      await openPopup(page, { language });
      const copy = COPY[language];
      const before = await page.evaluate(() => {
        const shell = document.querySelector<HTMLElement>(".popup-shell")!;
        return {
          width: shell.getBoundingClientRect().width,
          height: shell.getBoundingClientRect().height,
          forecastCards: document.querySelectorAll(".legacy-forecast-day").length,
          topTemp: document.querySelector<HTMLElement>("#top-temp")!.textContent,
          toolbarButtons: document.querySelectorAll(".legacy-actions .legacy-icon-button").length
        };
      });

      await page.locator("#primary-tab-regional").click();
      await expect(page.locator("#panel-regional")).toBeVisible();
      await expect(page.locator("#content")).toBeHidden();
      await expect(page.locator("#regional-detail-title")).toHaveText(copy.title);
      await expect(page.locator(".regional-filter")).toHaveText(copy.filters);
      await expect(page.locator(".regional-table thead th")).toHaveText(copy.headers);
      await expect(page.locator("#regional-source")).toContainText(copy.source);
      await expect(page.locator("#regional-timestamps")).toContainText("22:30");
      await expect(rows(page)).toHaveCount(27);

      const after = await page.evaluate(() => {
        const shell = document.querySelector<HTMLElement>(".popup-shell")!;
        const panel = document.querySelector<HTMLElement>("#panel-regional")!;
        const scroll = document.querySelector<HTMLElement>("#regional-scroll")!;
        return {
          width: shell.getBoundingClientRect().width,
          height: shell.getBoundingClientRect().height,
          docScrollWidth: document.documentElement.scrollWidth,
          docClientWidth: document.documentElement.clientWidth,
          docScrollHeight: document.documentElement.scrollHeight,
          docClientHeight: document.documentElement.clientHeight,
          panelRight: panel.getBoundingClientRect().right,
          toolbarLeft: document
            .querySelector<HTMLElement>(".legacy-actions")!
            .getBoundingClientRect().left,
          scrollOverflowY: getComputedStyle(scroll).overflowY,
          scrollHeight: scroll.scrollHeight,
          clientHeight: scroll.clientHeight
        };
      });
      expect(after.width).toBe(790);
      expect([438, 484]).toContain(after.height);
      expect(after.height).toBe(before.height);
      expect(after.docScrollWidth).toBeLessThanOrEqual(after.docClientWidth);
      expect(after.panelRight).toBeLessThanOrEqual(after.toolbarLeft);
      expect(after.scrollOverflowY).toBe("auto");
      expect(after.scrollHeight).toBeGreaterThan(after.clientHeight);
      expect(before.forecastCards).toBe(7);
      expect(before.toolbarButtons).toBe(3);

      await page.locator("#primary-tab-overview").click();
      const overview = await page.evaluate(() => {
        const shell = document.querySelector<HTMLElement>(".popup-shell")!;
        return {
          width: shell.getBoundingClientRect().width,
          height: shell.getBoundingClientRect().height,
          forecastCards: document.querySelectorAll(".legacy-forecast-day").length,
          topTemp: document.querySelector<HTMLElement>("#top-temp")!.textContent,
          toolbarButtons: document.querySelectorAll(".legacy-actions .legacy-icon-button").length
        };
      });
      expect(overview).toEqual(before);
    });
  }

  test("filters by region, scrolls internally with sticky headings and supports keyboard navigation", async ({
    page
  }) => {
    await openPopup(page, { language: "en" });
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { sentMessages: string[] }).sentMessages)
      )
      .not.toContain("refreshRegionalWeather");
    await page.locator("#primary-tab-overview").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#primary-tab-regional")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#primary-tab-regional")).toBeFocused();
    await expect(rows(page)).toHaveCount(27);

    for (const [name, expected] of [
      ["Hong Kong Island", 5],
      ["Kowloon", 7],
      ["New Territories", 15],
      ["All", 27]
    ] as const) {
      const button = page.locator(".regional-filter", { hasText: name });
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect(rows(page)).toHaveCount(expected);
    }

    const filterGroup = page.locator("#regional-filters");
    await filterGroup.locator(".regional-filter").first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator('.regional-filter[data-region="hk-island"]')).toBeFocused();
    await expect(page.locator('.regional-filter[data-region="hk-island"]')).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    await page.locator('.regional-filter[data-region="all"]').click();
    await expect(rows(page)).toHaveCount(27);
    const scroll = page.locator("#regional-scroll");
    await scroll.evaluate((element) => {
      element.scrollTop = 160;
    });
    const sticky = await page.evaluate(() => {
      const scroller = document.querySelector<HTMLElement>("#regional-scroll")!;
      const head = document.querySelector<HTMLElement>(".regional-table thead th")!;
      return {
        scrollTop: scroller.scrollTop,
        headTop: head.getBoundingClientRect().top,
        scrollerTop: scroller.getBoundingClientRect().top
      };
    });
    expect(sticky.scrollTop).toBeGreaterThan(0);
    expect(sticky.headTop).toBeGreaterThanOrEqual(sticky.scrollerTop - 1);
    expect(sticky.headTop).toBeLessThanOrEqual(sticky.scrollerTop + 2);
  });

  test("selects a supported district through the existing settings flow and ignores unsupported stations", async ({
    page
  }) => {
    await openPopup(page, { language: "tc" });
    await page.locator("#primary-tab-regional").click();
    const beforeMessages = await page.evaluate(
      () => (window as unknown as { sentMessages: string[] }).sentMessages.length
    );

    // HKO headquarters is display-only: no district selection silently applied.
    const hko = rows(page).filter({ hasText: "香港天文台" });
    await expect(hko.locator(".regional-station-plain")).toHaveCount(1);
    await hko.locator(".regional-station-plain").click();
    expect(
      await page.evaluate(
        () => (window as unknown as { sentMessages: string[] }).sentMessages.length
      )
    ).toBe(beforeMessages);

    const park = rows(page).filter({ hasText: "香港公園" });
    await park.locator(".regional-station-select").focus();
    await page.keyboard.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { sentMessages: string[] }).sentMessages)
      )
      .toContain("updateBadge");
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { sentMessages: string[] }).sentMessages.filter(
            (type) => type === "refreshHourlyForecast"
          ).length
      )
    ).toBeGreaterThanOrEqual(2);
    const stored = await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("hk-weather-alerts:sync:settings") ?? "{}") as {
          location?: string;
        }
    );
    expect(stored.location).toBe("central-western");
    await page.locator("#primary-tab-overview").click();
    await expect(page.locator("#label-current-temp")).toContainText(COPY.tc.selectedDistrict);
    await expect(page.locator("#top-temp")).toHaveText("19°");
  });

  test("shows zero, missing, partial, stale and error states without inventing values", async ({
    page
  }) => {
    const partial = snapshot("tc");
    partial.stations.stale = true;
    partial.rainfall.data = null;
    partial.rainfall.error = "502";
    partial.rainfall.stale = true;
    await openPopup(page, { language: "tc", regional: partial });
    await page.locator("#primary-tab-regional").click();
    await expect(page.locator("#regional-status")).toContainText(COPY.tc.partial);
    await expect(page.locator("#regional-status")).toContainText(COPY.tc.stale);
    const park = rows(page).filter({ hasText: "香港公園" });
    await expect(park.locator("td").nth(1)).toHaveText("19 °C");
    await expect(park.locator("td").nth(2)).toHaveText("92 %");
    await expect(park.locator("td").nth(3)).toHaveText("--");

    const shekKong = rows(page).filter({ hasText: "石崗" });
    await expect(shekKong.locator("td").nth(3)).toHaveText("--");

    await page.locator("#primary-tab-overview").click();
    await page.locator("#primary-tab-regional").click();
    await expect(rows(page)).toHaveCount(27);
  });

  test("shows localized loading, empty and failed dataset states", async ({ page }) => {
    await openPopup(page, { language: "sc", regional: "loading" });
    await page.locator("#primary-tab-regional").click();
    await expect(page.locator("#regional-status")).toHaveText(COPY.sc.loading);
    await expect(rows(page)).toHaveCount(0);
  });

  test("shows localized empty state when HKO has no station data", async ({ page }) => {
    await openPopup(page, { language: "en", regional: "empty" });
    await page.locator("#primary-tab-regional").click();
    await expect(page.locator("#regional-detail-empty")).toHaveText(COPY.en.empty);
    await expect(rows(page)).toHaveCount(0);
  });

  test("shows localized error state when the regional request fails", async ({ page }) => {
    await openPopup(page, { language: "tc", regional: "error" });
    await page.locator("#primary-tab-regional").click();
    await expect(page.locator("#regional-status")).toContainText(COPY.tc.unavailable);
    await expect(rows(page)).toHaveCount(0);
  });

  test("keeps regional refresh working when Overview has a fatal error", async ({ page }) => {
    await openPopup(page, { language: "tc", failWeather: true });
    await page.locator("#primary-tab-regional").click();
    await expect(rows(page)).toHaveCount(27);
    const before = await page.evaluate(
      () =>
        (window as unknown as { sentMessages: string[] }).sentMessages.filter(
          (type) => type === "refreshRegionalWeather"
        ).length
    );
    await page.locator("#refresh").click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { sentMessages: string[] }).sentMessages.filter(
              (type) => type === "refreshRegionalWeather"
            ).length
        )
      )
      .toBe(before + 1);
    await expect(page.locator("#panel-regional")).toBeVisible();
    await expect(rows(page)).toHaveCount(27);
  });
});
