import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import type { WeatherData } from "../src/shared/types";

let server: ViteDevServer;
let popupUrl: string;

const IMAGE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="740" height="740"><rect width="740" height="740" fill="#5b7fa8"/></svg>';

const OFFICIAL_SCRIPT = `var mosaic_HK_VIS = [
["202612301420+301420_HK_VIS_NOAA21.png", " 2026-12-30 14:20 HKT", 0, new Date(1798611600000)],
["202612301337+301337_HK_VIS_NOAA20.png", " 2026-12-30 13:37 HKT", 0, new Date(1798609020000)],
["202612301239+301239_HK_VIS_NOAA21.png", " 2026-12-30 12:39 HKT", 0, new Date(1798605540000)]
]`;

const TEST_TIME = new Date("2026-12-30T06:30:00Z"); // 14:30 HKT, frames are fresh
const STALE_TIME = new Date("2026-12-30T14:00:00Z"); // 22:00 HKT, latest frame is 7h40m old

interface SetupOptions {
  language?: "tc" | "sc" | "en";
  cyclone?: boolean;
  time?: Date;
  satelliteCached?: boolean;
  metadataMode?: "ok" | "error" | "slow" | "single";
  metadataDelayMs?: number;
}

interface SetupResult {
  requests: string[];
  setMetadataMode: (mode: "ok" | "error") => void;
}

test.describe.configure({ timeout: 12_000 });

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

async function setup(page: Page, options: SetupOptions = {}): Promise<SetupResult> {
  const {
    language = "tc",
    cyclone = false,
    time = TEST_TIME,
    satelliteCached = false,
    metadataMode: initialMode = "ok",
    metadataDelayMs = 1200
  } = options;
  let metadataMode = initialMode;
  const requests: string[] = [];

  await page.setViewportSize({ width: 790, height: 438 });
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await page.route("https://www.hko.gov.hk/**", async (route) => {
    const url = route.request().url();
    requests.push(url);
    if (url.includes("mosaic_HK_VIS.js")) {
      if (metadataMode === "slow")
        await new Promise((resolve) => setTimeout(resolve, metadataDelayMs));
      if (metadataMode === "error") {
        return route.fulfill({ status: 404, contentType: "text/plain", body: "unavailable" });
      }
      if (metadataMode === "single") {
        return route.fulfill({
          contentType: "application/javascript",
          body: `var mosaic_HK_VIS = [
["202612301420+301420_HK_VIS_NOAA21.png", " 2026-12-30 14:20 HKT", 0, new Date(1798611600000)]
]`
        });
      }
      return route.fulfill({ contentType: "application/javascript", body: OFFICIAL_SCRIPT });
    }
    return route.fulfill({ contentType: "image/svg+xml", body: IMAGE });
  });

  await page.addInitScript(
    ({ language, cyclone, time, satelliteCached }) => {
      const now = new Date(time).getTime();
      const weather: WeatherData = {
        language,
        fetchedAt: new Date(now).toISOString(),
        stale: false,
        error: null,
        current: {
          temperature: 28,
          humidity: 80,
          uvIndex: 1,
          uvDesc: "低",
          rainfall: null,
          icon: 52,
          tips: [],
          warningMessages: [],
          forecast: "",
          warningSummary: ""
        },
        forecast: [],
        tropicalCyclones: cyclone
          ? [
              {
                id: "test-cyclone",
                name: "米克拉",
                classification: "強烈熱帶風暴",
                observedAtHkt: "202612301400",
                latitude: 20,
                longitude: 125,
                maxWindKmh: 105,
                distanceKm: 1150,
                directionFromHongKong: "E",
                description: "米克拉會在今明兩日橫過琉球群島一帶。",
                trackMapUrl: "",
                trackUrl: ""
              }
            ]
          : [],
        warnings: [],
        warningInfo: []
      };
      const radarUrls = ["range0", "range1", "range2"].flatMap((range) =>
        Array.from({ length: 5 }, (_, frame) => `${range}|test-${range}-${frame}.png`)
      );
      const imageryUrlCache: Record<string, unknown> = {
        radar: { fetchedAt: now, url: radarUrls.at(-1), urls: radarUrls },
        lightning: {
          fetchedAt: now,
          url: "range2|lightning.png",
          urls: ["range0|lightning.png", "range2|lightning.png"]
        }
      };
      if (satelliteCached) {
        const satelliteRoot = "https://www.hko.gov.hk/wxinfo/intersat/satellite/image/t_colour";
        const satelliteUrls = [
          `${satelliteRoot}/202612301239+301239_HK_VIS_NOAA21.png`,
          `${satelliteRoot}/202612301337+301337_HK_VIS_NOAA20.png`,
          `${satelliteRoot}/202612301420+301420_HK_VIS_NOAA21.png`
        ];
        imageryUrlCache.satellite = {
          fetchedAt: now,
          url: satelliteUrls.at(-1),
          urls: satelliteUrls
        };
      }
      localStorage.setItem("hk-weather-alerts:local:weatherCache", JSON.stringify(weather));
      localStorage.setItem(
        "hk-weather-alerts:local:imageryUrlCache",
        JSON.stringify(imageryUrlCache)
      );
      Object.defineProperty(globalThis, "chrome", {
        value: {
          runtime: {
            getURL: (asset: string) => `/${asset}`,
            getManifest: () => ({ version: "test" }),
            sendMessage: (message: { type?: string }) =>
              message?.type === "refreshWeather"
                ? Promise.resolve({ ok: true, data: weather })
                : Promise.reject(new Error("unavailable"))
          }
        }
      });
    },
    { language, cyclone, time: time.toISOString(), satelliteCached }
  );

  return {
    requests,
    setMetadataMode: (mode) => {
      metadataMode = mode;
    }
  };
}

test("adds the satellite sub-tab beside radar and lightning with radar as default", async ({
  page
}) => {
  await setup(page);
  await page.goto(popupUrl);

  await expect(page.locator("#imagery-card")).toHaveAttribute("data-panel", "radar");
  await expect(page.locator(".imagery-tab[data-panel='radar']")).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(page.locator(".imagery-tab[data-panel='satellite']")).toHaveAttribute(
    "aria-selected",
    "false"
  );
  await expect(page.locator(".imagery-tab[data-panel='satellite']")).toHaveText("衛星");
  await expect(page.locator(".imagery-tab[data-panel='satellite']")).toHaveAttribute(
    "title",
    "衛星影像"
  );
  await expect(page.locator(".imagery-tab[data-panel='typhoon']")).toBeHidden();
  await expect(page.locator(".popup-shell")).toHaveCSS("width", "790px");
  const baseline = await page.locator(".popup-shell").boundingBox();
  await page.getByRole("tab", { name: "衛星影像", exact: true }).click();
  const afterSatellite = await page.locator(".popup-shell").boundingBox();
  expect(afterSatellite?.width).toBe(baseline?.width);
  expect(afterSatellite?.height).toBe(baseline?.height);
});

test("does not request satellite metadata or images until the satellite tab is selected", async ({
  page
}) => {
  const { requests } = await setup(page);
  await page.goto(popupUrl);
  await expect(page.locator("#radar-playback")).toBeVisible();
  await page.waitForTimeout(200);

  expect(requests.some((url) => url.includes("mosaic_HK_VIS.js"))).toBe(false);
  expect(requests.some((url) => url.includes("/t_colour/"))).toBe(false);

  await page.getByRole("tab", { name: "衛星影像", exact: true }).click();
  await expect(page.locator("#imagery-image")).toHaveAttribute(
    "src",
    /202612301420\+301420_HK_VIS_NOAA21\.png/
  );
  await expect
    .poll(() => requests.filter((url) => url.includes("mosaic_HK_VIS.js")).length)
    .toBe(1);
  await expect.poll(() => requests.filter((url) => url.includes("/t_colour/")).length).toBe(1);
});

test("uses official observation time and ordered frames with keyboard stepping", async ({
  page
}) => {
  const { requests } = await setup(page);
  await page.goto(popupUrl);
  await page.getByRole("tab", { name: "衛星影像", exact: true }).click();

  await expect(page.locator("#imagery-time")).toHaveText("14:20");
  await expect(page.locator("#imagery-position")).toHaveText("3 / 3");
  await expect(page.locator("#imagery-caption")).toHaveAttribute("title", /2026年12月30日 14:20/);
  await expect(page.locator("#imagery-stale")).toBeHidden();

  await page.locator("#imagery-open").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#imagery-position")).toHaveText("2 / 3");
  await expect(page.locator("#imagery-time")).toHaveText("13:37");
  await expect(page.locator("#imagery-image")).toHaveAttribute(
    "src",
    /202612301337\+301337_HK_VIS_NOAA20\.png/
  );
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#imagery-position")).toHaveText("3 / 3");
  await expect(page.locator("#imagery-time")).toHaveText("14:20");

  // Switching away and back reuses the cached metadata without another request.
  await page.getByRole("tab", { name: "等雨量線圖", exact: true }).click();
  await page.getByRole("tab", { name: "衛星影像", exact: true }).click();
  expect(requests.filter((url) => url.includes("mosaic_HK_VIS.js"))).toHaveLength(1);
});

test("shows only satellite-appropriate controls and preserves radar ranges and playback", async ({
  page
}) => {
  await setup(page);
  await page.goto(popupUrl);

  await expect(page.locator("#radar-playback")).toBeVisible();
  await expect(page.locator("#radar-ranges .radar-range")).toHaveText(["256", "128", "64"]);
  await expect(page.locator("#radar-playback-position")).toHaveText("1/5");
  await page.getByRole("button", { name: "128公里", exact: true }).click();
  await expect(page.getByRole("button", { name: "128公里", exact: true })).toHaveAttribute(
    "aria-selected",
    "true"
  );

  await page.getByRole("tab", { name: "衛星影像", exact: true }).click();
  await expect(page.locator("#radar-playback")).toBeHidden();
  await expect(page.locator(".radar-playback-divider")).toBeHidden();
  await expect(page.locator("#radar-ranges")).toBeHidden();
  await expect(page.locator(".radar-ranges-divider")).toBeHidden();
  await expect(page.locator(".imagery-caption")).toBeVisible();
  await expect(page.locator("#radar-ranges")).toBeHidden();

  await page.getByRole("tab", { name: "閃電位置", exact: true }).click();
  await expect(page.locator("#radar-playback")).toBeHidden();
  await expect(page.locator("#radar-ranges .radar-range")).toHaveText(["256", "64"]);

  await page.getByRole("tab", { name: "等雨量線圖", exact: true }).click();
  await expect(page.locator("#radar-playback")).toBeVisible();
  await expect(page.locator("#radar-ranges .radar-range")).toHaveText(["256", "128", "64"]);
  await expect(page.getByRole("button", { name: "128公里", exact: true })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await page.clock.runFor(1);
  await page.clock.runFor(800);
  await expect(page.locator("#radar-playback-position")).toHaveText("2/5");
});

test("expands satellite via keyboard without resizing the popup", async ({ page }) => {
  await setup(page);
  await page.goto(popupUrl);

  const baseline = await page.locator(".popup-shell").boundingBox();
  await page.getByRole("tab", { name: "衛星影像", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#imagery-card")).toHaveAttribute("data-panel", "satellite");

  await page.locator("#imagery-open").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#imagery-card")).toHaveClass(/is-expanded/);
  await expect(page.locator("#imagery-expand")).toHaveText("縮小");
  await expect(page.locator("#imagery-caption")).toBeVisible();

  const bounds = await page.evaluate(() => {
    const rect = (selector: string) => {
      const box = document.querySelector(selector)!.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
    };
    return { card: rect("#imagery-card"), shell: rect(".popup-shell") };
  });
  expect(bounds.card.left).toBeGreaterThanOrEqual(bounds.shell.left);
  expect(bounds.card.right).toBeLessThanOrEqual(bounds.shell.right - 12);
  expect(bounds.card.top).toBeGreaterThanOrEqual(bounds.shell.top);
  expect(bounds.card.bottom).toBeLessThanOrEqual(bounds.shell.bottom);
  const afterExpand = await page.locator(".popup-shell").boundingBox();
  expect(afterExpand?.width).toBe(790);
  expect(afterExpand?.height).toBe(baseline?.height);

  await page.keyboard.press("Enter");
  await expect(page.locator("#imagery-card")).not.toHaveClass(/is-expanded/);
});

for (const [language, staleLabel, tabTitle] of [
  ["tc", "過舊", "衛星影像"],
  ["sc", "过期", "卫星影像"],
  ["en", "Stale", "Satellite"]
] as const) {
  test(`shows a localized stale indicator in ${language}`, async ({ page }) => {
    await setup(page, { language, time: STALE_TIME, satelliteCached: true });
    await page.goto(popupUrl);
    await expect(page.locator("#imagery-stale")).toBeHidden();
    await page.getByRole("tab", { name: tabTitle, exact: true }).click();
    await expect(page.locator("#imagery-stale")).toHaveText(staleLabel);
    await expect(page.locator("#imagery-time")).toHaveText("14:20");
    await expect(page.locator("#imagery-caption")).toHaveAttribute("title", /stale|過舊|过期/i);
  });
}

for (const [language, failedLabel, retryLabel] of [
  ["tc", "未能載入", "重試"],
  ["sc", "未能载入", "重试"],
  ["en", "Unable to load", "Retry"]
] as const) {
  test(`localizes failure and retry copy in ${language}`, async ({ page }) => {
    await setup(page, { language, metadataMode: "error" });
    await page.goto(popupUrl);
    await page.locator(".imagery-tab[data-panel='satellite']").click();
    await expect(page.locator("#imagery-fallback-message")).toHaveText(failedLabel);
    await expect(page.locator("#imagery-retry")).toHaveText(retryLabel);
  });
}

test("recovers from failed satellite metadata with retry without interrupting radar", async ({
  page
}) => {
  const { setMetadataMode } = await setup(page, { metadataMode: "error" });
  await page.goto(popupUrl);
  await expect(page.locator("#radar-playback")).toBeVisible();
  await page.clock.runFor(1);
  await page.clock.runFor(800);
  await expect(page.locator("#radar-playback-position")).toHaveText("2/5");

  await page.getByRole("tab", { name: "衛星影像", exact: true }).click();
  await expect(page.locator("#imagery-fallback")).toBeVisible();
  await expect(page.locator("#imagery-fallback-message")).toHaveText("未能載入");
  await expect(page.locator("#imagery-retry")).toBeVisible();
  await expect(page.locator("#imagery-card")).not.toHaveClass(/is-expanded/);

  setMetadataMode("ok");
  await page.locator("#imagery-retry").click();
  await expect(page.locator("#imagery-fallback")).toBeHidden();
  await expect(page.locator("#imagery-image")).toHaveAttribute(
    "src",
    /202612301420\+301420_HK_VIS_NOAA21\.png/
  );
  await expect(page.locator("#imagery-card")).not.toHaveClass(/is-expanded/);

  await page.getByRole("tab", { name: "等雨量線圖", exact: true }).click();
  await expect(page.locator("#radar-playback")).toBeVisible();
  await expect(page.locator("#radar-playback")).toHaveAttribute("data-playing", "true");
});

test("keeps radar responsive during a slow satellite load", async ({ page }) => {
  await setup(page, { metadataMode: "slow", metadataDelayMs: 1200 });
  await page.goto(popupUrl);
  await expect(page.locator("#radar-playback")).toBeVisible();

  await page.getByRole("tab", { name: "衛星影像", exact: true }).click();
  await expect(page.locator("#imagery-fallback-message")).toHaveText("載入衛星雲圖中...");
  await expect(page.locator("#imagery-card")).not.toHaveClass(/is-expanded/);
  const baseline = await page.locator(".popup-shell").boundingBox();
  await expect(page.locator(".popup-shell")).toHaveCSS("width", "790px");

  await page.waitForTimeout(1400);
  const afterLoad = await page.locator(".popup-shell").boundingBox();
  expect(afterLoad?.height).toBe(baseline?.height);
  await expect(page.locator("#imagery-fallback")).toBeHidden();
  await expect(page.locator("#imagery-time")).toHaveText("14:20");
});

test("fits four sub-tabs with an active tropical cyclone without overlap", async ({ page }) => {
  for (const language of ["tc", "sc", "en"] as const) {
    await setup(page, { language, cyclone: true });
    await page.goto(popupUrl);
    await expect(page.locator(".imagery-tab:visible")).toHaveCount(4);
    const baseline = await page.locator(".popup-shell").boundingBox();

    const layout = await page.evaluate(() => {
      const rect = (selector: string) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      };
      const tabs = rect(".imagery-tabs");
      return {
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        clientHeight: document.documentElement.clientHeight,
        scrollHeight: document.documentElement.scrollHeight,
        tabs,
        expand: rect("#imagery-expand"),
        stepper: rect("#imagery-stepper"),
        tabTextFits: [...document.querySelectorAll<HTMLElement>(".imagery-tab")].every(
          (tab) => tab.scrollWidth <= tab.clientWidth + 1
        )
      };
    });

    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
    expect(baseline?.width).toBe(790);
    expect(layout.tabTextFits).toBe(true);
    expect(layout.tabs.right).toBeLessThanOrEqual(layout.expand.left);
    const overlapsStepper =
      layout.tabs.left < layout.stepper.right &&
      layout.tabs.right > layout.stepper.left &&
      layout.tabs.top < layout.stepper.bottom &&
      layout.tabs.bottom > layout.stepper.top;
    expect(overlapsStepper).toBe(false);

    await page.getByRole("tab", { name: "衛星影像", exact: true }).click();
    const afterSatellite = await page.locator(".popup-shell").boundingBox();
    expect(afterSatellite?.width).toBe(baseline?.width);
    expect(afterSatellite?.height).toBe(baseline?.height);
  }
});

test("shows only the latest official frame with no fake animation when one frame exists", async ({
  page
}) => {
  await setup(page, { metadataMode: "single" });
  await page.goto(popupUrl);
  await page.getByRole("tab", { name: "衛星影像", exact: true }).click();

  await expect(page.locator("#imagery-position")).toHaveText("1 / 1");
  await expect(page.locator("#imagery-time")).toHaveText("14:20");
  await expect(page.locator("#imagery-step-hint")).toBeHidden();
  await expect(page.locator("#radar-playback")).toBeHidden();
  await page.locator("#imagery-open").focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#imagery-time")).toHaveText("14:20");
  await expect(page.locator("#imagery-position")).toHaveText("1 / 1");
});

test("keeps the three English sub-tabs clear of the expand control without a cyclone", async ({
  page
}) => {
  await setup(page, { language: "en" });
  await page.goto(popupUrl);
  await expect(page.locator(".imagery-tab:visible")).toHaveCount(3);
  await expect(page.locator(".imagery-tab:visible")).toHaveText([
    "Radar",
    "Satellite",
    "Lightning"
  ]);
  const layout = await page.evaluate(() => {
    const rect = (selector: string) => {
      const box = document.querySelector(selector)!.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
    };
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      tabs: rect(".imagery-tabs"),
      expand: rect("#imagery-expand"),
      tabTextFits: [...document.querySelectorAll<HTMLElement>(".imagery-tab")].every(
        (tab) => tab.scrollWidth <= tab.clientWidth + 1
      )
    };
  });
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
  expect(layout.tabTextFits).toBe(true);
  expect(layout.tabs.right).toBeLessThanOrEqual(layout.expand.left);
});
