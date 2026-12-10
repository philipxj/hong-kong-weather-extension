import { expect, test } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import type { WeatherData } from "../src/shared/types";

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

for (const scenario of ["none", "two", "four", "long"] as const) {
  test(`fits shared km range labels in compact and expanded views with ${scenario} warnings`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 790, height: 438 });
    await page.goto(`${popupUrl}?warnings=${scenario}`);
    await expect(page.locator("#warning-signal-row button")).toHaveCount(
      scenario === "none" ? 0 : scenario === "four" ? 4 : 2
    );
    await expect(page.locator("#radar-ranges .radar-range")).toHaveText(["256", "128", "64"]);
    await expect(page.locator("#radar-ranges .radar-range-unit")).toHaveText("km");
    await expect(page.locator("#radar-ranges .radar-range-unit")).toHaveCount(1);
    for (const expanded of [false, true]) {
      if (expanded) await page.locator("#imagery-expand").click();
      const bounds = await page.locator(".imagery-toolbar").evaluate((toolbar) => {
        const parent = toolbar.getBoundingClientRect();
        return [...toolbar.querySelectorAll(".radar-range, .radar-range-unit")].map((button) => {
          const box = button.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(button);
          const text = range.getBoundingClientRect();
          return {
            left: box.left,
            right: box.right,
            textLeft: text.left,
            textRight: text.right,
            top: box.top,
            bottom: box.bottom,
            textTop: text.top,
            textBottom: text.bottom,
            textLines: range.getClientRects().length,
            parentLeft: parent.left,
            parentRight: parent.right
          };
        });
      });
      for (const box of bounds) {
        expect(box.left).toBeGreaterThanOrEqual(box.parentLeft);
        expect(box.right).toBeLessThanOrEqual(box.parentRight);
        expect(box.textLeft).toBeGreaterThanOrEqual(box.left);
        expect(box.textRight).toBeLessThanOrEqual(box.right);
        expect(box.textLines).toBe(1);
        expect(box.textTop).toBeGreaterThanOrEqual(box.top);
        expect(box.textBottom).toBeLessThanOrEqual(box.bottom);
      }
      await page.getByRole("button", { name: "128公里", exact: true }).click();
      await expect(page.getByRole("button", { name: "128公里", exact: true })).toHaveAttribute(
        "aria-selected",
        "true"
      );
      await expect(page.locator("#radar-ranges .radar-range-unit")).toHaveCount(1);
    }
  });
}

for (const scenario of ["none", "two", "four", "long"] as const) {
  test(`keeps lightning controls compact and right aligned with ${scenario} warnings`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 790, height: 438 });
    await page.goto(`${popupUrl}?warnings=${scenario}`);
    await page.getByRole("tab", { name: "閃電位置", exact: true }).click();
    await expect(page.locator("#radar-playback")).toBeHidden();
    await expect(page.locator("#radar-ranges .radar-range")).toHaveText(["256", "64"]);
    await expect(page.locator("#radar-ranges .radar-range-unit")).toHaveText("km");
    for (const expanded of [false, true]) {
      if (expanded) await page.locator("#imagery-expand").click();
      const bounds = await page.locator(".imagery-card").evaluate((card) => {
        const rect = (selector: string) => {
          const node = card.querySelector(selector);
          if (!node) throw new Error(`Missing ${selector}`);
          const box = node.getBoundingClientRect();
          return { width: box.width, left: box.left, right: box.right, bottom: box.bottom };
        };
        return {
          toolbar: rect(".imagery-toolbar"),
          preview: rect(".imagery-preview"),
          caption: rect(".imagery-caption"),
          ranges: rect(".radar-ranges")
        };
      });
      expect(bounds.toolbar.width).toBeLessThan(140);
      expect(bounds.preview.right - bounds.toolbar.right).toBeCloseTo(6, 0);
      expect(bounds.caption.left - bounds.toolbar.left).toBeLessThanOrEqual(6);
      expect(bounds.ranges.right).toBeLessThanOrEqual(bounds.toolbar.right);
      expect(bounds.caption.right).toBeLessThan(bounds.ranges.left);
      expect(bounds.toolbar.bottom).toBeLessThanOrEqual(bounds.preview.bottom);
    }
    await page.locator("#imagery-expand").click();
    await page.getByRole("tab", { name: "等雨量線圖", exact: true }).click();
    await expect(page.locator("#radar-playback")).toBeVisible();
    expect(
      await page.locator(".imagery-toolbar").evaluate((node) => node.getBoundingClientRect().width)
    ).toBe(242);
  });
}

test.beforeEach(async ({ page }) => {
  const time = new Date("2026-10-03T01:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await page.route("https://www.hko.gov.hk/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="577" height="400"><rect width="577" height="400" fill="skyblue"/></svg>'
    })
  );
  await page.addInitScript(() => {
    const weather: WeatherData = {
      language: "tc",
      fetchedAt: new Date().toISOString(),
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
      tropicalCyclones: [],
      warnings: [],
      warningInfo: []
    };
    const scenario = new URL(location.href).searchParams.get("warnings") ?? "none";
    const count = scenario === "none" ? 0 : scenario === "four" ? 4 : 2;
    weather.warnings = (["thunderstorm", "rain-amber", "heat", "cold"] as const)
      .slice(0, count)
      .map((type, index) => ({
        code: ["WTS", "WRAIN", "WHOT", "WCOLD"][index] ?? type,
        type,
        name: scenario === "long" ? "雷暴警告及持續大雨，市民應留意最新天氣消息" : type,
        badge: type === "rain-amber" ? "黃雨" : "",
        priority: 1,
        issueTime: "",
        updateTime: "",
        expireTime: "",
        contents: ""
      }));
    const urls = ["range0", "range1", "range2"].flatMap((range) =>
      Array.from({ length: 5 }, (_, frame) => `${range}|test-${range}-${frame}.png`)
    );
    for (const [key, value] of Object.entries({
      weatherCache: weather,
      imageryUrlCache: {
        radar: {
          fetchedAt: Date.now() - (new URL(location.href).searchParams.has("staleRadar") ? 20 * 60 * 1000 : 0),
          url: urls.at(-1),
          urls
        },
        lightning: {
          fetchedAt: Date.now(),
          url: urls.at(-1),
          urls: urls.filter((url) => !url.startsWith("range1|"))
        }
      }
    })) {
      localStorage.setItem(`hk-weather-alerts:local:${key}`, JSON.stringify(value));
    }
    Object.defineProperty(globalThis, "chrome", {
      value: {
        runtime: {
          getURL: (asset: string) => `/${asset}`,
          getManifest: () => ({ version: "test" }),
          sendMessage: () => Promise.resolve({ ok: true, data: weather })
        }
      }
    });
  });
});

test("loads the first radar image on a slow cold start without changing km", async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("load", (event) => {
      const image = event.target;
      if (image instanceof HTMLImageElement && image.id === "imagery-image" &&
          image.src.includes("new-") && image.naturalWidth > 0) {
        document.documentElement.dataset.radarLoaded = image.src;
      }
    }, true);
  });
  await page.route("https://www.hko.gov.hk/**", async (route) => {
    if (route.request().url().includes("nradar_img.json")) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const radar = Object.fromEntries(
        ["range0", "range1", "range2"].map((range) => [
          range,
          {
            image: Array.from(
              { length: 5 },
              (_, frame) => `picture[0][${frame}]="new-${range}-${frame}.jpg";`
            )
          }
        ])
      );
      await route.fulfill({ json: { radar } });
      return;
    }
    if (route.request().url().includes("new-")) {
      await new Promise((resolve) => setTimeout(resolve, 1400));
    }
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="577" height="400"><rect width="577" height="400" fill="skyblue"/></svg>'
    });
  });
  await page.clock.resume();
  await page.goto(`${popupUrl}?warnings=none&staleRadar=1`);
  await expect(page.locator("#radar-playback")).toBeVisible();
  await expect(page.locator("#imagery-image")).toHaveAttribute("src", /new-/);
  await expect(page.locator("html")).toHaveAttribute("data-radar-loaded", /new-/);
  const loadedPosition = await page.locator("#radar-playback-position").textContent();
  await expect(page.locator("#radar-playback-position")).not.toHaveText(loadedPosition ?? "");
});

test("opens radar on 64 km by default", async ({ page }) => {
  await page.goto(popupUrl);
  await expect(page.getByRole("button", { name: "64公里", exact: true })).toHaveAttribute(
    "aria-selected",
    "true"
  );
});

for (const km of [256, 128] as const) {
  test(`opens radar on the ${km} km default range from settings`, async ({ page }) => {
    await page.addInitScript((defaultRadarRangeKm) => {
      localStorage.setItem(
        "hk-weather-alerts:sync:settings",
        JSON.stringify({ language: "tc", defaultRadarRangeKm })
      );
    }, km);
    await page.goto(popupUrl);
    await expect(page.getByRole("button", { name: `${km}公里`, exact: true })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(page.locator("#imagery-image")).toHaveAttribute(
      "src",
      new RegExp(`test-range${km === 256 ? 0 : 1}-`)
    );
  });
}

for (const interaction of ["pointer", "Enter", "Space"] as const) {
  test(`restarts a selected radar range immediately with ${interaction}`, async ({ page }) => {
    await page.goto(popupUrl);
    await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
    const range = page.getByRole("button", { name: "128公里", exact: true });
    if (interaction === "pointer") await range.click();
    else {
      await range.focus();
      await page.keyboard.press(interaction);
    }
    await page.clock.runFor(1);
    await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
    await page.clock.runFor(800);
    await expect(page.locator("#imagery-position")).toHaveText("2 / 5");
  });
}

test("keeps explicit pause after selecting a radar range", async ({ page }) => {
  await page.goto(popupUrl);
  await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
  await page.getByRole("button", { name: "暫停雷達動畫", exact: true }).click();
  await page.getByRole("button", { name: "128公里", exact: true }).click();
  await page.clock.runFor(1);
  await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
  await page.clock.runFor(5000);
  await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
});

test("keeps reduced-motion playback stopped after selecting a radar range", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(popupUrl);
  await page.getByRole("button", { name: "128公里", exact: true }).click();
  await page.clock.runFor(1);
  await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
  await page.clock.runFor(5000);
  await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
});

test("waits until a slider drag finishes before starting the manual resume delay", async ({
  page
}) => {
  await page.goto(popupUrl);
  await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
  const slider = await page.locator("#radar-playback-slider").boundingBox();
  if (!slider) throw new Error("Missing radar slider");
  await page.mouse.move(slider.x + 3, slider.y + slider.height / 2);
  await page.mouse.down();
  await page.mouse.move(slider.x + slider.width / 2, slider.y + slider.height / 2);
  await expect(page.locator("#imagery-position")).toHaveText("3 / 5");
  await page.clock.runFor(5000);
  await expect(page.locator("#imagery-position")).toHaveText("3 / 5");
  await page.mouse.up();
  await page.clock.runFor(3000);
  await expect(page.locator("#imagery-position")).toHaveText("3 / 5");
  await page.clock.runFor(800);
  await expect(page.locator("#imagery-position")).toHaveText("4 / 5");
});

for (const interaction of ["pointer", "ArrowLeft"] as const) {
  test(`dismisses both first-use arrows on the first left interaction at the first frame with ${interaction}`, async ({
    page
  }) => {
    await page.goto(popupUrl);
    await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
    await expect(page.locator("#imagery-step-hint")).toBeVisible();

    if (interaction === "pointer") {
      const arrow = await page.locator(".imagery-step-hint-left").boundingBox();
      if (!arrow) throw new Error("Missing left imagery arrow");
      await page.mouse.click(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
      await page.clock.runFor(220);
    } else {
      await page.locator("#imagery-open").press(interaction);
    }

    await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
    await expect(page.locator(".imagery-step-hint-left")).toBeHidden();
    await expect(page.locator(".imagery-step-hint-right")).toBeHidden();
  });
}

test("keeps first-use arrows through autoplay then remembers the first manual left interaction", async ({
  page
}) => {
  await page.goto(popupUrl);
  await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
  await page.clock.runFor(800);
  await expect(page.locator("#imagery-position")).toHaveText("2 / 5");
  await expect(page.locator("#imagery-step-hint")).toBeVisible();

  const arrow = await page.locator(".imagery-step-hint-left").boundingBox();
  if (!arrow) throw new Error("Missing left imagery arrow");
  await page.mouse.click(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
  await page.clock.runFor(220);
  await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
  await expect(page.locator("#imagery-step-hint")).toBeHidden();

  await page.clock.runFor(7000);
  await expect(page.locator("#imagery-step-hint")).toBeHidden();
  await page.getByRole("button", { name: "128公里", exact: true }).click();
  await page.clock.runFor(1);
  await expect(page.locator("#imagery-step-hint")).toBeHidden();
  await page.reload();
  await expect(page.locator("#imagery-position")).toHaveText("1 / 5");
  await expect(page.locator("#imagery-step-hint")).toBeHidden();
});
