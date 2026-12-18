import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { locationCoordinates } from "../src/shared/hk-locations";
import {
  hkoTimestampToEpoch,
  parseRainNowcastCsv,
  RAIN_NOWCAST_MAX_AGE_MS,
  RAIN_NOWCAST_URL,
  RAIN_THRESHOLD_MM,
  upcomingRainNowcastSteps
} from "../src/shared/rain-nowcast";
import type { WeatherData } from "../src/shared/types";

test("packaged popup uses the live HKO rain forecast for Kwun Tong", async () => {
  test.setTimeout(75_000);
  const district = "kwun-tong";
  const { version, action } = JSON.parse(await readFile("dist/chromium/manifest.json", "utf8")) as {
    version: string;
    action: { default_popup: string };
  };
  const archive = resolve("release", `hong-kong-weather-extension-${version}-chromium.zip`);
  const extension = test.info().outputPath("extension");
  await mkdir(extension, { recursive: true });
  execFileSync("unzip", ["-q", archive, "-d", extension]);

  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 790, height: 438 }
  });

  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await worker.evaluate(async (location) => {
      await chrome.storage.sync.set({ settings: { location, language: "tc" } });
    }, district);

    const popup = await context.newPage();
    const statuses: number[] = [];
    context.on("response", (response) => {
      if (response.url() === RAIN_NOWCAST_URL && response.request().serviceWorker() === worker) {
        statuses.push(response.status());
      }
    });
    await popup.goto(new URL(action.default_popup, worker.url()).href);
    await expect(popup.getByText("觀塘 氣溫", { exact: true })).toBeVisible();

    const { latitude, longitude } = locationCoordinates(district);
    const response = await context.request.get(RAIN_NOWCAST_URL, { timeout: 20_000 });
    expect(response.ok(), `HKO full CSV returned HTTP ${response.status()}`).toBe(true);
    const reference = parseRainNowcastCsv(await response.text(), latitude, longitude);
    expect(reference?.steps).toHaveLength(4);
    if (!reference) throw new Error("HKO CSV contained no Kwun Tong forecast");

    const issuedAt = hkoTimestampToEpoch(reference.updatedAt);
    const now = Date.now();
    expect(now - issuedAt, `Age of HKO issue ${reference.updatedAt} (HKT)`).toBeLessThanOrEqual(
      RAIN_NOWCAST_MAX_AGE_MS
    );
    expect(issuedAt).toBeLessThanOrEqual(now);

    await expect
      .poll(
        async () => {
          const nowcast = await popup.evaluate(async () => {
            const { weatherCache } = await chrome.storage.local.get<{ weatherCache?: WeatherData }>(
              "weatherCache"
            );
            return weatherCache?.rainNowcast ?? null;
          });
          return nowcast;
        },
        { timeout: 30_000, message: "The popup should fetch and cache the same live HKO run" }
      )
      .toMatchObject({ locationId: district, ...reference });
    expect(
      statuses.some((status) => status === 200 || status === 206),
      "Live HKO worker response"
    ).toBe(true);

    const upcoming = upcomingRainNowcastSteps(reference, Date.now());
    expect(upcoming.length).toBeGreaterThan(0);
    const rain = popup.locator("#rain-nowcast");
    const firstWet = upcoming.find((step) => step.rainfallMm >= RAIN_THRESHOLD_MM);
    if (firstWet) {
      const level = firstWet.rainfallMm < 2.5 ? "微雨" : firstWet.rainfallMm < 10 ? "中雨" : "大雨";
      await expect(rain).toBeVisible();
      await expect(rain).toContainText(`有${level}`);
    } else {
      await expect(rain).toBeHidden();
    }

    console.log(
      `HKO issue ${reference.updatedAt} HKT | HTTP ${statuses.join("/")} | ` +
        `Kwun Tong: ${upcoming.map(({ endTime, rainfallMm }) => `${endTime.slice(-4)}=${rainfallMm} mm`).join(", ")} | ` +
        `popup: ${firstWet ? await rain.innerText() : "rain prompt hidden"}`
    );
  } finally {
    await context.close();
  }
});
