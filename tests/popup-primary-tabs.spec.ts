import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

import type {
  Language,
  RainNowcast,
  TropicalCyclone,
  WeatherData,
  WeatherWarning
} from "../src/shared/types";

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

const NOW = new Date("2026-12-28T09:30:00Z"); // 17:30 Hong Kong time
const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="#84d8ff"/></svg>';

const TAB_LABELS: Record<Language, [string, string, string]> = {
  tc: ["概覽", "天氣預報", "分區天氣"],
  sc: ["概览", "天气预报", "分区天气"],
  en: ["Overview", "Forecast", "Regional Weather"]
};

const EMPTY_HINTS: Record<Language, { forecast: string; regional: string }> = {
  tc: { forecast: "詳細天氣預報", regional: "沒有符合的地區天氣資料" },
  sc: { forecast: "详细天气预报", regional: "没有符合条件的地区天气资料" },
  en: { forecast: "Detailed forecast", regional: "No regional weather data available" }
};

interface FixtureOptions {
  language?: Language;
  warnings?: number;
  rainNowcast?: boolean;
  typhoon?: boolean;
  deferWeather?: boolean;
  failWeather?: boolean;
  cachedError?: boolean;
  errorMessage?: string;
  reducedMotion?: "reduce" | "no-preference";
  title?: string;
}

function weatherFixture(options: FixtureOptions = {}): WeatherData {
  const language = options.language ?? "tc";
  const warningCount = options.warnings ?? 0;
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
      temperature: 28,
      humidity: 87,
      uvIndex: 0.4,
      uvDesc: "低",
      rainfall: 0,
      icon: options.title ? null : 51,
      tips: warningCount === 4 ? ["高溫天氣可能影響健康，市民應補充足夠水分"] : [],
      warningMessages: [],
      forecast: options.title ?? "",
      warningSummary: ""
    },
    forecast: Array.from({ length: 7 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 11, 28 + i)).toISOString().slice(0, 10).replaceAll("-", ""),
      weekday: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][i]!,
      icon: [51, 60, 60, 51, 52, 60, 51][i]!,
      minTemp: 25 + i,
      maxTemp: 30 + i,
      humidity: "90-100%",
      text: "",
      wind: ""
    })),
    tropicalCyclones: options.typhoon
      ? ([
          {
            id: "TC1",
            name: "Test Cyclone",
            classification: "Tropical Storm",
            observedAtHkt: "2026-12-28 16:00",
            latitude: 21.5,
            longitude: 114.2,
            maxWindKmh: 105,
            distanceKm: 360,
            directionFromHongKong: "South South East",
            description: "Test cyclone description",
            trackMapUrl: "https://www.hko.gov.hk/wxinfo/currwx/nwp_2611.png",
            trackUrl: "https://www.hko.gov.hk/wxinfo/currwx/tc_pos.htm"
          }
        ] satisfies TropicalCyclone[])
      : [],
    warnings,
    warningInfo: [],
    ...(options.rainNowcast ? { rainNowcast: rainNowcastFixture() } : {})
  } satisfies WeatherData;
}

function rainNowcastFixture(): RainNowcast {
  return {
    locationId: "central-western",
    updatedAt: "202612281700",
    fetchedAt: NOW.toISOString(),
    steps: [
      { endTime: "202612281730", rainfallMm: 0 },
      { endTime: "202612281800", rainfallMm: 0.8 },
      { endTime: "202612281830", rainfallMm: 1.2 },
      { endTime: "202612281900", rainfallMm: 0.2 }
    ]
  };
}

async function openPopup(page: Page, options: FixtureOptions = {}): Promise<void> {
  const language = options.language ?? "tc";
  await page.setViewportSize({ width: 790, height: 438 });
  await page.emulateMedia({ reducedMotion: options.reducedMotion ?? "reduce" });
  await page.clock.setFixedTime(NOW);
  await page.route("https://www.hko.gov.hk/wxinfo/radars/temp_json/nradar_img.json*", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        radar: {
          range0: { image: ['"radar0.png"', '"radar0b.png"'] },
          range1: { image: ['"radar1.png"', '"radar1b.png"'] },
          range2: { image: ['"radar2.png"', '"radar2b.png"'] }
        }
      })
    })
  );
  await page.route("https://www.hko.gov.hk/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: options.typhoon ? TRACK_MAP : IMAGE })
  );
  await page.route("**/assets/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: ICON })
  );
  const weather = weatherFixture(options);
  await page.addInitScript(
    ([data, lang, deferWeather, failWeather, cachedError, errorMessage]) => {
      localStorage.setItem(
        "hk-weather-alerts:sync:settings",
        JSON.stringify({ language: lang, location: "central-western" })
      );
      const urls = ["range0", "range1", "range2"].flatMap((range) =>
        Array.from({ length: 5 }, (_, frame) => `${range}|test-${range}-${frame}.png`)
      );
      localStorage.setItem(
        "hk-weather-alerts:local:imageryUrlCache",
        JSON.stringify({
          radar: { fetchedAt: Date.now(), url: urls.at(-1), urls },
          lightning: { fetchedAt: Date.now(), url: urls.at(-1), urls }
        })
      );
      Object.assign(window, {
        sentMessages: [] as string[],
        createdTabs: [] as string[],
        networkRequests: [] as string[]
      });
      Object.defineProperty(globalThis, "chrome", {
        value: {
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            openOptionsPage: () => {
              (window as unknown as { createdTabs: string[] }).createdTabs.push(
                "chrome-extension://test/options/index.html"
              );
              return Promise.resolve();
            },
            sendMessage: (message: { type: string }) => {
              (window as unknown as { sentMessages: string[] }).sentMessages.push(message.type);
              if (message.type === "refreshHourlyForecast") {
                return Promise.resolve({ ok: true, hourly: null });
              }
              if (message.type === "refreshRegionalWeather") {
                const emptySlot = {
                  data: null,
                  sourceTime: null,
                  fetchedAt: null,
                  stale: true,
                  error: null
                };
                return Promise.resolve({
                  ok: true,
                  regional: {
                    language: lang,
                    stations: emptySlot,
                    rainfall: emptySlot,
                    humidity: emptySlot
                  }
                });
              }
              if (message.type === "refreshRainNowcast") {
                return Promise.resolve({
                  ok: true,
                  data: { language: lang, rainNowcast: data.rainNowcast ?? null }
                });
              }
              if (failWeather) return Promise.resolve({ ok: false, error: errorMessage });
              if (cachedError)
                return Promise.resolve({
                  ok: true,
                  data: { ...data, stale: true, error: { message: errorMessage } }
                });
              if (deferWeather) {
                return new Promise((resolve) => {
                  (window as unknown as { resolveWeather?: () => void }).resolveWeather = () =>
                    resolve({ ok: true, data });
                });
              }
              return Promise.resolve({ ok: true, data });
            }
          },
          tabs: {
            create: (details: { url: string }) => {
              (window as unknown as { createdTabs: string[] }).createdTabs.push(details.url);
              return Promise.resolve({ id: 1 });
            }
          }
        }
      });
    },
    [
      weather,
      language,
      Boolean(options.deferWeather),
      Boolean(options.failWeather),
      Boolean(options.cachedError),
      options.errorMessage ?? "HKO unavailable"
    ] as const
  );
  page.on("request", (request) => {
    if (!request.url().startsWith(popupUrl)) {
      void page.evaluate((url) => {
        (window as unknown as { networkRequests: string[] }).networkRequests.push(url);
      }, request.url());
    }
  });
  await page.goto(popupUrl);
  if (options.deferWeather) {
    await expect(page.locator("#primary-tabs")).toBeVisible();
    return;
  }
  if (options.failWeather) {
    await expect(page.locator("#error")).toBeVisible();
    return;
  }
  await expect(page.locator("#content")).toBeVisible();
}

const IMAGE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="577" height="400"><rect width="577" height="400" fill="#59c7df"/></svg>';
const TRACK_MAP =
  '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="912"><rect width="720" height="912" fill="#097daf"/></svg>';

function tabs(page: Page) {
  return page.locator("#primary-tabs [role='tab']");
}

test.describe("minimal three-tab popup navigation", () => {
  for (const language of ["tc", "sc", "en"] as const) {
    test(`shows exactly three localized tabs with Overview active by default in ${language}`, async ({
      page
    }) => {
      await openPopup(page, { language });
      const labels = TAB_LABELS[language];
      await expect(tabs(page)).toHaveCount(3);
      await expect(tabs(page)).toHaveText(labels);
      await expect(page.locator("#primary-tab-overview")).toHaveAttribute("aria-selected", "true");
      await expect(page.locator("#primary-tab-forecast")).toHaveAttribute("aria-selected", "false");
      await expect(page.locator("#primary-tab-regional")).toHaveAttribute("aria-selected", "false");
      await expect(page.locator("#primary-tab-overview")).toHaveAttribute("tabindex", "0");
      await expect(page.locator("#primary-tab-forecast")).toHaveAttribute("tabindex", "-1");
      await expect(page.locator("#primary-tab-regional")).toHaveAttribute("tabindex", "-1");
      await expect(page.locator("#content")).toBeVisible();
      await expect(page.locator("#panel-forecast")).toBeHidden();
      await expect(page.locator("#panel-regional")).toBeHidden();

      const geometry = await page.evaluate(() => {
        const rect = (selector: string) => {
          const box = document.querySelector(selector)!.getBoundingClientRect();
          return {
            bottom: box.bottom,
            height: box.height,
            left: box.left,
            right: box.right,
            top: box.top,
            width: box.width
          };
        };
        const shell = document.querySelector<HTMLElement>(".popup-shell")!;
        return {
          shellWidth: shell.getBoundingClientRect().width,
          shellHeight: shell.getBoundingClientRect().height,
          docScrollWidth: document.documentElement.scrollWidth,
          docClientWidth: document.documentElement.clientWidth,
          docScrollHeight: document.documentElement.scrollHeight,
          docClientHeight: document.documentElement.clientHeight,
          shellScrollHeight: shell.scrollHeight,
          shellClientHeight: shell.clientHeight,
          tablist: rect("#primary-tabs"),
          current: rect(".legacy-current"),
          side: rect(".legacy-side-panel"),
          forecast: rect(".legacy-forecast"),
          toolbar: rect(".legacy-actions"),
          forecastCards: document.querySelectorAll(".legacy-forecast-day").length,
          tabTextsFit: [
            ...document.querySelectorAll<HTMLElement>("#primary-tabs [role='tab']")
          ].map((tab) => tab.scrollWidth <= tab.clientWidth + 1)
        };
      });
      expect(geometry.shellWidth).toBe(790);
      // Main baseline keeps 438px, expanding to 484px when the hourly strip is unavailable.
      expect([438, 484]).toContain(geometry.shellHeight);
      expect(geometry.docScrollWidth).toBeLessThanOrEqual(geometry.docClientWidth);
      expect(geometry.shellScrollHeight).toBeLessThanOrEqual(geometry.shellClientHeight);
      expect(geometry.tabTextsFit).toEqual([true, true, true]);
      expect(geometry.tablist.bottom).toBeLessThanOrEqual(geometry.current.top);
      expect(geometry.tablist.bottom).toBeLessThanOrEqual(geometry.side.top);
      expect(geometry.tablist.right).toBeLessThanOrEqual(geometry.toolbar.left);
      expect(geometry.forecastCards).toBe(7);
      expect(geometry.forecast.bottom).toBeLessThanOrEqual(geometry.shellHeight - 12);
    });
  }

  test("defaults to Overview on every fresh popup reopen", async ({ page }) => {
    await openPopup(page, { language: "tc" });
    await page.locator("#primary-tab-regional").click();
    await expect(page.locator("#panel-regional")).toBeVisible();
    await page.reload();
    await expect(page.locator("#content")).toBeVisible();
    await expect(page.locator("#primary-tab-overview")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#content")).toBeVisible();
    await expect(page.locator("#panel-regional")).toBeHidden();
  });

  test("click and keyboard navigation update aria-selected, focus and panel visibility", async ({
    page
  }) => {
    await openPopup(page, { language: "en" });
    const overview = page.locator("#primary-tab-overview");
    const forecast = page.locator("#primary-tab-forecast");
    const regional = page.locator("#primary-tab-regional");

    await forecast.click();
    await expect(forecast).toHaveAttribute("aria-selected", "true");
    await expect(forecast).toBeFocused();
    await expect(page.locator("#panel-forecast")).toBeVisible();
    await expect(page.locator("#content")).toBeHidden();
    await expect(forecast).toHaveAttribute("tabindex", "0");
    await expect(overview).toHaveAttribute("tabindex", "-1");
    await expect(page.locator("#panel-forecast")).toContainText(EMPTY_HINTS.en.forecast);

    await regional.click();
    await expect(regional).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#panel-regional")).toBeVisible();
    await expect(page.locator("#panel-forecast")).toBeHidden();
    await expect(page.locator("#regional-detail-title")).toHaveText("Regional Weather");
    await expect(page.locator("#regional-detail-empty")).toHaveText(EMPTY_HINTS.en.regional);

    await regional.focus();
    await page.keyboard.press("ArrowRight");
    await expect(overview).toHaveAttribute("aria-selected", "true");
    await expect(overview).toBeFocused();
    await expect(page.locator("#content")).toBeVisible();

    await page.keyboard.press("ArrowLeft");
    await expect(regional).toHaveAttribute("aria-selected", "true");
    await expect(regional).toBeFocused();
    await expect(page.locator("#panel-regional")).toBeVisible();

    await page.keyboard.press("Home");
    await expect(overview).toHaveAttribute("aria-selected", "true");
    await expect(overview).toBeFocused();
    await page.keyboard.press("End");
    await expect(regional).toHaveAttribute("aria-selected", "true");
    await expect(regional).toBeFocused();

    await overview.click();
    await expect(overview).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#content")).toBeVisible();
  });

  test("provides stable panel hooks and localized empty states for detail issues", async ({
    page
  }) => {
    await openPopup(page, { language: "sc" });
    await expect(page.locator("#content")).toHaveAttribute("data-primary-panel", "overview");
    await expect(page.locator("#panel-forecast")).toHaveAttribute("data-primary-panel", "forecast");
    await expect(page.locator("#panel-forecast")).toHaveAttribute(
      "data-detail-hook",
      "detailed-forecast"
    );
    await expect(page.locator("#panel-regional")).toHaveAttribute("data-primary-panel", "regional");
    await expect(page.locator("#panel-regional")).toHaveAttribute(
      "data-detail-hook",
      "regional-weather"
    );
    await expect(page.locator("#forecast-detail-content")).toHaveCount(1);
    await expect(page.locator("#regional-detail-content")).toHaveCount(1);
    await page.locator("#primary-tab-forecast").click();
    await expect(page.locator("#forecast-detail-empty")).toContainText(EMPTY_HINTS.sc.forecast);
    await page.locator("#primary-tab-regional").click();
    await expect(page.locator("#regional-detail-empty")).toContainText(EMPTY_HINTS.sc.regional);

    const detailScroll = await page.locator("#panel-regional").evaluate((panel) => {
      const box = panel.getBoundingClientRect();
      const toolbar = document
        .querySelector<HTMLElement>(".legacy-actions")!
        .getBoundingClientRect();
      const scroller = document.querySelector<HTMLElement>("#regional-scroll")!;
      return {
        overflowY: getComputedStyle(scroller).overflowY,
        scrollHeight: panel.scrollHeight,
        clientHeight: panel.clientHeight,
        right: box.right,
        toolbarLeft: toolbar.left
      };
    });
    expect(detailScroll.overflowY).toBe("auto");
    expect(detailScroll.scrollHeight).toBeLessThanOrEqual(detailScroll.clientHeight + 1);
    expect(detailScroll.right).toBeLessThanOrEqual(detailScroll.toolbarLeft);
  });

  test("does not fetch regional datasets on Overview open, only on demand", async ({ page }) => {
    await openPopup(page, { language: "tc" });
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { sentMessages: string[] }).sentMessages)
      )
      .toContain("refreshWeather");
    const initialMessages = await page.evaluate(
      () => (window as unknown as { sentMessages: string[] }).sentMessages
    );
    expect(new Set(initialMessages)).not.toContain("refreshDetailedForecast");
    expect(new Set(initialMessages)).not.toContain("refreshRegionalWeather");

    await page.locator("#primary-tab-forecast").click();
    const afterForecast = await page.evaluate(
      () => (window as unknown as { sentMessages: string[] }).sentMessages
    );
    expect(afterForecast).toEqual(initialMessages);

    await page.locator("#primary-tab-regional").click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { sentMessages: string[] }).sentMessages)
      )
      .toContain("refreshRegionalWeather");
    const afterRegional = await page.evaluate(
      () => (window as unknown as { sentMessages: string[] }).sentMessages
    );
    expect(afterRegional.filter((type) => type === "refreshRegionalWeather")).toHaveLength(1);
    await page.locator("#primary-tab-overview").click();
    expect(
      await page.evaluate(() => (window as unknown as { sentMessages: string[] }).sentMessages)
    ).toEqual(afterRegional);

    const requests = await page.evaluate(
      () => (window as unknown as { networkRequests: string[] }).networkRequests
    );
    expect(
      requests.filter((url) => /ocf|detailed|hourlyRainfall|latestReadings_AWS1/i.test(url))
    ).toEqual([]);
  });

  test("keeps warnings, rain nowcast, typhoon panel, radar controls and toolbar actions intact", async ({
    page
  }) => {
    await openPopup(page, {
      language: "tc",
      warnings: 4,
      rainNowcast: true,
      typhoon: true
    });
    await expect(page.locator(".warning-signal")).toHaveCount(4);
    await expect(page.locator("#rain-nowcast")).toBeVisible();
    await expect(page.locator("#tropical-cyclone-tab")).toBeVisible();
    await expect(page.locator("#radar-playback")).toBeVisible();
    await expect(page.locator("#radar-playback-slider")).toBeVisible();
    await expect(page.locator("#radar-ranges .radar-range")).toHaveCount(3);

    await page.locator("#radar-play-toggle").click();
    await expect(page.locator("#radar-playback")).toHaveAttribute("data-playing", "true");
    await page.getByRole("button", { name: "64公里", exact: true }).click();
    await expect(page.getByRole("button", { name: "64公里", exact: true })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    await page.locator("#primary-tab-forecast").click();
    await expect(page.locator("#panel-forecast")).toBeVisible();
    await page.locator("#primary-tab-overview").click();

    await page.locator("#settings").click();
    await page.locator("#hko-page").click();
    await page.locator("#refresh").click();
    const createdTabs = await page.evaluate(
      () => (window as unknown as { createdTabs: string[] }).createdTabs
    );
    expect(createdTabs.some((url) => url.includes("options"))).toBe(true);
    expect(createdTabs.some((url) => url.includes("hko.gov.hk"))).toBe(true);
    const messages = await page.evaluate(
      () => (window as unknown as { sentMessages: string[] }).sentMessages
    );
    expect(messages.filter((type) => type === "refreshWeather").length).toBeGreaterThanOrEqual(2);
  });

  test("recalculates Overview weather title after rendering while another tab is active", async ({
    page
  }) => {
    const title = "Rain and Thunderstorms";
    await openPopup(page, { language: "en", deferWeather: true, title });
    await page.locator("#primary-tab-forecast").click();
    await expect(page.locator("#content")).toBeHidden();
    await page.evaluate(() =>
      (window as unknown as { resolveWeather: () => void }).resolveWeather()
    );
    await expect.poll(() => page.locator("#top-summary").textContent()).toBe(title);
    await page.locator("#primary-tab-overview").click();
    await expect(page.locator("#content")).toBeVisible();

    const fit = await page.locator("#top-summary").evaluate((node) => ({
      maxWidth: parseFloat(node.style.maxWidth),
      fontSize: parseFloat(node.style.fontSize),
      titleRight: node.getBoundingClientRect().right,
      cardRight: node.closest(".legacy-current")!.getBoundingClientRect().right
    }));
    expect(fit.maxWidth).toBeGreaterThan(110);
    expect(fit.fontSize).toBeGreaterThanOrEqual(24);
    expect(fit.fontSize).toBeLessThanOrEqual(40);
    expect(fit.titleRight).toBeLessThanOrEqual(fit.cardRight);
  });

  for (const errorMode of ["fatal", "cached"] as const) {
    test(`keeps the ${errorMode} error banner clear of tabs and weather controls`, async ({
      page
    }) => {
      await openPopup(page, {
        language: "en",
        ...(errorMode === "fatal" ? { failWeather: true } : { cachedError: true })
      });
      await expect(page.locator("#error")).toBeVisible();
      const bounds = await page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const tabs = box("#primary-tabs");
        const error = box("#error");
        const imageryTabs = box(".imagery-tabs");
        const current = box(".legacy-current");
        return {
          tabsRight: tabs.right,
          tabsBottom: tabs.bottom,
          errorLeft: error.left,
          errorTop: error.top,
          errorBottom: error.bottom,
          imageryTabsTop: imageryTabs.top,
          currentTop: current.top
        };
      });
      await expect(page.locator("#error")).toHaveAttribute("title", /HKO unavailable/);
      if (errorMode === "cached") {
        expect(bounds.errorLeft).toBeGreaterThanOrEqual(bounds.tabsRight + 4);
        expect(bounds.errorBottom).toBeLessThanOrEqual(bounds.imageryTabsTop);
        expect(bounds.errorBottom).toBeLessThanOrEqual(bounds.currentTop);
      } else {
        expect(bounds.errorTop).toBeGreaterThanOrEqual(bounds.tabsBottom);
      }
      if (errorMode === "cached") {
        await page.getByRole("tab", { name: "Lightning", exact: true }).click();
        await expect(page.locator("#imagery-card")).toHaveAttribute("data-panel", "lightning");
      }
      await page.locator("#primary-tab-regional").click();
      await expect(page.locator("#panel-regional")).toBeVisible();
      await expect(page.locator("#error")).toBeHidden();
      await page.locator("#primary-tab-overview").click();
      await expect(page.locator("#error")).toBeVisible();
    });
  }

  test("keeps expanded imagery controls above the primary tab strip", async ({ page }) => {
    await openPopup(page, { language: "en" });
    await page.locator("#imagery-expand").click();
    await expect(page.locator("#imagery-card")).toHaveClass(/is-expanded/);
    const topmost = await page.locator(".imagery-tab[data-panel='radar']").evaluate((tab) => {
      const box = tab.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return {
        insideImagery: Boolean(hit?.closest(".imagery-card")),
        insidePrimaryTabs: Boolean(hit?.closest("#primary-tabs"))
      };
    });
    expect(topmost.insideImagery).toBe(true);
    expect(topmost.insidePrimaryTabs).toBe(false);
  });

  test("wraps long fatal error messages without clipping them", async ({ page }) => {
    const message = "Unable to reach the Hong Kong Observatory weather service after retrying";
    await openPopup(page, { language: "en", failWeather: true, errorMessage: message });
    const errorWrap = await page.locator("#error").evaluate((node) => ({
      whiteSpace: getComputedStyle(node).whiteSpace,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
      top: node.getBoundingClientRect().top,
      tabsBottom: document.querySelector("#primary-tabs")!.getBoundingClientRect().bottom
    }));
    expect(errorWrap.whiteSpace).toBe("normal");
    expect(errorWrap.scrollWidth).toBeLessThanOrEqual(errorWrap.clientWidth + 1);
    expect(errorWrap.scrollHeight).toBeLessThanOrEqual(errorWrap.clientHeight + 1);
    expect(errorWrap.top).toBeGreaterThanOrEqual(errorWrap.tabsBottom);
  });

  test("shows an ellipsis and full tooltip for long cached error messages", async ({ page }) => {
    const message = "Unable to reach the Hong Kong Observatory weather service after retrying";
    await openPopup(page, { language: "en", cachedError: true, errorMessage: message });
    const errorStyle = await page.locator("#error").evaluate((element) => {
      const node = element as HTMLElement;
      return {
        textOverflow: getComputedStyle(node).textOverflow,
        whiteSpace: getComputedStyle(node).whiteSpace,
        title: node.title,
        text: node.textContent ?? ""
      };
    });
    expect(errorStyle.textOverflow).toBe("ellipsis");
    expect(errorStyle.whiteSpace).toBe("nowrap");
    expect(errorStyle.title).toBe(errorStyle.text);
    expect(errorStyle.text).toContain(message);
  });

  test("pauses radar autoplay while a detail tab is active and resumes on Overview", async ({
    page
  }) => {
    await openPopup(page, { language: "tc", reducedMotion: "no-preference" });
    await expect(page.locator("#radar-playback")).toHaveAttribute("data-playing", "true");
    await page.locator("#primary-tab-forecast").click();
    await expect(page.locator("#radar-playback")).toBeHidden();
    const pausedPosition = await page.locator("#imagery-position").textContent();
    await page.waitForTimeout(1200);
    expect(await page.locator("#imagery-position").textContent()).toBe(pausedPosition);

    await page.locator("#primary-tab-overview").click();
    await expect(page.locator("#radar-playback")).toHaveAttribute("data-playing", "true");
    await expect
      .poll(() => page.locator("#imagery-position").textContent(), { timeout: 3000 })
      .not.toBe(pausedPosition);
  });
});
