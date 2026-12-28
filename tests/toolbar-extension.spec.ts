import { execFileSync } from "node:child_process";
import path from "node:path";
import { chromium, expect, test, type Worker } from "@playwright/test";
import type { WeatherData, WeatherWarning } from "../src/shared/types";

const root = path.resolve(import.meta.dirname, "..");
const extensionPath = path.join(root, "dist/chromium");
const ALARM = "toolbar-badge";
const cold: WeatherWarning = {
  code: "WCOLD",
  type: "cold",
  name: "寒冷天氣警告",
  badge: "冷",
  priority: 45,
  issueTime: "",
  updateTime: "",
  expireTime: "",
  contents: ""
};
const cyclone: WeatherWarning = {
  code: "TC8NE",
  type: "typhoon",
  name: "八號東北烈風或暴風信號",
  badge: "T8",
  priority: 90,
  issueTime: "",
  updateTime: "",
  expireTime: "",
  contents: ""
};

test.beforeAll(() => {
  // Layout tests run before the regular build in npm test. Exercise the actual packaged MV3 worker.
  execFileSync("npm", ["run", "build"], { cwd: root, stdio: "pipe" });
});

test("unpacked Chromium extension rotates cached metrics, cancels warnings and saves localized settings", async ({
  browserName
}, testInfo) => {
  expect(browserName).toBe("chromium");
  test.setTimeout(100_000);
  const context = await chromium.launchPersistentContext(testInfo.outputPath("profile"), {
    channel: "chromium",
    headless: true,
    ...(process.env.CHROME_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROME_EXECUTABLE_PATH }
      : {}),
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      "--host-resolver-rules=MAP data.weather.gov.hk ~NOTFOUND, MAP www.weather.gov.hk ~NOTFOUND, MAP www.hko.gov.hk ~NOTFOUND"
    ],
    viewport: { width: 1000, height: 800 }
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const extensionId = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options/index.html`);
    // Chrome exposes action badge/title getters, but no getIcon. Validate
    // that native Chrome accepts each actual packaged icon; exact worker icon
    // selection/cancellation is covered by the action-mock regression tests.
    await worker.evaluate(
      async (paths) => {
        for (const path of paths) {
          const response = await fetch(chrome.runtime.getURL(path));
          if (!response.ok) throw new Error("Missing packaged image: " + path);
          const bitmap = await createImageBitmap(await response.blob());
          bitmap.close();
          await chrome.action.setIcon({ path });
        }
      },
      [
        "assets/generated/toolbar-warning-tc8ne.png",
        "assets/hko/toolbar-warning-icons/cold.png",
        "assets/hko/weather-icons/pic51.png"
      ]
    );
    // Use successful deterministic HKO responses for the initial refresh. An
    // install event may still be running when the test opens its options page;
    // a rejected request could race a synthetic cache and mark it stale.
    // Preserve the native action binding's own local icon fetches.
    await worker.evaluate(
      ({ cold, cyclone }) => {
        const realFetch = globalThis.fetch.bind(globalThis);
        const smoke = globalThis as typeof globalThis & {
          smokeFetches?: number;
          smokeFetchLastAt?: number;
        };
        const payloads: Record<string, unknown> = {
          rhrread: {
            temperature: {
              data: [
                { place: "香港天文台", value: 15 },
                { place: "沙田", value: 13 }
              ]
            },
            humidity: { data: [{ place: "香港天文台", value: 75 }] },
            icon: [51]
          },
          fnd: { weatherForecast: [] },
          warnsum: {
            WCOLD: { code: cold.code, name: cold.name },
            WTCSGNL: { code: cyclone.code, name: cyclone.name }
          },
          warningInfo: { details: [] }
        };
        globalThis.fetch = (input, init) => {
          const url = new URL(
            typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
            globalThis.location.href
          );
          if (!url.hostname.endsWith(".weather.gov.hk") && url.hostname !== "www.hko.gov.hk") {
            return realFetch(input, init);
          }
          smoke.smokeFetches = (smoke.smokeFetches ?? 0) + 1;
          smoke.smokeFetchLastAt = Date.now();
          const dataType = url.searchParams.get("dataType");
          if (dataType && Object.hasOwn(payloads, dataType)) {
            return Promise.resolve(Response.json(payloads[dataType]));
          }
          if (url.pathname.endsWith("tc_list.xml")) {
            return Promise.resolve(new Response("<TropicalCycloneList/>"));
          }
          if (url.pathname.includes("latest_15min_uvindex")) {
            return Promise.resolve(new Response(""));
          }
          return Promise.reject(new Error("Unexpected HKO request in toolbar smoke"));
        };
      },
      { cold, cyclone }
    );
    await worker.evaluate(() =>
      chrome.storage.sync.set({
        settings: {
          language: "tc",
          location: "sha-tin",
          badgeMode: "auto",
          notifyIssued: false,
          notifyCancelled: false
        }
      })
    );
    // Wait for the onInstalled refresh alarms, then explicitly obtain a complete
    // fresh weather cache through the actual worker. If this message initially
    // joins a pre-fixture refresh, repeat only until a successful result exists.
    await expect
      .poll(async () => Boolean(await worker.evaluate(() => chrome.alarms.get("weather-warnings"))))
      .toBe(true);
    await expect
      .poll(
        async () => {
          await page.evaluate(() =>
            chrome.runtime.sendMessage({ type: "refreshWeather", force: true })
          );
          const weather = await worker.evaluate(async () => {
            const stored = await chrome.storage.local.get<{ weatherCache?: WeatherData }>(
              "weatherCache"
            );
            return stored.weatherCache;
          });
          return {
            stale: weather?.stale,
            warningNames: weather?.warnings.map((warning) => warning.name),
            temperature: weather?.current.temperatures?.find((reading) => reading.place === "沙田")
              ?.value,
            humidity: weather?.current.humidity
          };
        },
        { timeout: 15_000 }
      )
      .toMatchObject({
        stale: false,
        temperature: 13,
        humidity: 75,
        warningNames: [cyclone.name, cold.name]
      });
    // The install refresh and any joined refresh must have finished before the
    // 30-second no-network measurement begins. Both produce identical data.
    await expect
      .poll(
        () =>
          worker.evaluate(() => {
            const smoke = globalThis as typeof globalThis & { smokeFetchLastAt?: number };
            return Date.now() - (smoke.smokeFetchLastAt ?? Date.now());
          }),
        { timeout: 10_000, intervals: [100, 250, 500] }
      )
      .toBeGreaterThanOrEqual(500);
    const weather = await worker.evaluate(async () => {
      const stored = await chrome.storage.local.get<{ weatherCache?: WeatherData }>("weatherCache");
      return stored.weatherCache;
    });
    if (!weather || weather.stale) throw new Error("Fresh weather fixture missing");
    await worker.evaluate(() => chrome.storage.local.set({ toolbarBadgeRotation: null }));
    await page.evaluate(() => chrome.runtime.sendMessage({ type: "updateBadge" }));
    await expect
      .poll(() => readAction(worker))
      .toMatchObject({
        text: "13°",
        color: [47, 95, 152, 255],
        textColor: [255, 255, 255, 255]
      });
    const start = Date.now();
    const firstTitle = (await readAction(worker)).title;
    expect(firstTitle).toContain("香港天文台");
    expect(firstTitle).toContain(cold.name);
    expect(firstTitle).toContain(cyclone.name);
    expect(firstTitle).toContain("75%");
    // The named browser alarm, not a simulated click/timer, drives the second phase.
    const alarm = await worker.evaluate((name) => chrome.alarms.get(name), ALARM);
    expect(alarm).toBeTruthy();
    expect(alarm!.scheduledTime - start).toBeGreaterThan(20_000);
    expect(alarm!.scheduledTime - start).toBeLessThanOrEqual(35_000);
    const fetches = await worker.evaluate(
      () => (globalThis as typeof globalThis & { smokeFetches?: number }).smokeFetches ?? 0
    );
    await expect
      .poll(() => readAction(worker), { timeout: 45_000, intervals: [1000] })
      .toMatchObject({
        text: "75%",
        color: [0, 121, 107, 255],
        textColor: [255, 255, 255, 255]
      });
    expect(
      await worker.evaluate(
        () => (globalThis as typeof globalThis & { smokeFetches?: number }).smokeFetches ?? 0
      )
    ).toBe(fetches);

    await worker.evaluate(
      (weather) =>
        chrome.storage.local.set({
          weatherCache: {
            ...weather,
            warnings: weather.warnings.filter((warning) => warning.code === "WCOLD")
          }
        }),
      weather
    );
    await expect.poll(async () => (await readAction(worker)).title).not.toContain(cyclone.name);
    expect((await readAction(worker)).title).toContain(cold.name);
    expect((await readAction(worker)).text).toBe("75%");
    await worker.evaluate(
      (weather) => chrome.storage.local.set({ weatherCache: { ...weather, warnings: [] } }),
      weather
    );
    await expect.poll(async () => (await readAction(worker)).title).not.toContain(cold.name);
    expect((await readAction(worker)).text).toBe("75%");

    // Actual options entry point in the packaged extension.
    await page.reload();
    await expect(page.locator("#badgeMode")).toHaveValue("auto");
    await expect(page.locator('#badgeMode option[value="humidity"]')).toHaveText("濕度");
    await page.locator("#badgeMode").scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("toolbar-options-tc.png"), fullPage: true });
    await page.locator("#badgeMode").selectOption("humidity");
    await page.locator("#options-form").evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect
      .poll(() => readAction(worker))
      .toMatchObject({ text: "75%", color: [0, 121, 107, 255] });
    await expect
      .poll(async () => Boolean(await worker.evaluate((name) => chrome.alarms.get(name), ALARM)))
      .toBe(false);
    await worker.evaluate(
      (weather) =>
        chrome.storage.local.set({
          weatherCache: {
            ...weather,
            language: "en",
            warnings: [],
            current: {
              ...weather.current,
              temperatures: [{ place: "Sha Tin", value: 13 }],
              humidityPlace: "Hong Kong Observatory",
              humidity: 100
            }
          }
        }),
      weather
    );
    await worker.evaluate(() =>
      chrome.storage.sync.set({
        settings: { language: "en", location: "sha-tin", badgeMode: "humidity" }
      })
    );
    await expect
      .poll(() => readAction(worker))
      .toMatchObject({ text: "100%", color: [0, 121, 107, 255] });
    expect((await readAction(worker)).title).toContain("Hong Kong Observatory");
    await page.reload();
    await expect(page.locator('#badgeMode option[value="humidity"]')).toHaveText("Humidity");
    await page.locator("#badgeMode").scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("toolbar-options-en.png"), fullPage: true });
  } finally {
    await context.close();
  }
});

async function readAction(worker: Worker) {
  return worker.evaluate(async () => {
    const [text, color, textColor, title] = await Promise.all([
      chrome.action.getBadgeText({}),
      chrome.action.getBadgeBackgroundColor({}),
      chrome.action.getBadgeTextColor({}),
      chrome.action.getTitle({})
    ]);
    return { text, color, textColor, title };
  });
}
