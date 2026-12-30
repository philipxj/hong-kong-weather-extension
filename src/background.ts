import { browserApi } from "./shared/browser-api";
import { DEFAULT_LOCATION_ID } from "./shared/hk-locations";
import { createInFlightTaskRunner } from "./shared/in-flight-task";
import { rainIsPlausible } from "./shared/rain-nowcast";
import {
  getCachedWeather,
  getSettings,
  type NotificationTestResult,
  refreshCurrentWeather,
  refreshCurrentWind,
  refreshForecast,
  refreshHourlyForecast,
  refreshRainNowcast,
  refreshWeather,
  refreshWeatherWarnings,
  sendTestNotification,
  TOOLBAR_BADGE_ALARM,
  updateBadge
} from "./shared/weather-service";
import type { HourlyForecast } from "./shared/hourly-forecast";
import { refreshRegionalWeather, type RegionalWeatherSnapshot } from "./shared/regional-weather";
import type { CurrentWind } from "./shared/wind";
import type { Language, WeatherData } from "./shared/types";

const FORECAST_REFRESH_MINUTES = 120;
const RAIN_NOWCAST_CHECK_MINUTES = 15;
const runRefreshTask = createInFlightTaskRunner<WeatherData>();
const runRainNowcastTask = createInFlightTaskRunner<WeatherData | null>();

browserApi.runtime.onInstalled(async (reason) => {
  if (reason === "install") await askForDistrict();
  await scheduleRefreshes();
  await updateBadge();
  await refreshAndBadge(true);
});

/** The rain forecast needs a district, so a fresh install opens that setting unless sync has one. */
async function askForDistrict(): Promise<void> {
  const settings = await getSettings();
  if (settings.location !== DEFAULT_LOCATION_ID) return;
  await browserApi.tabs.create({ url: browserApi.runtime.getUrl("options/index.html#location") });
}

browserApi.runtime.onStartup(async () => {
  await scheduleRefreshes();
  await updateBadge();
  await refreshAndBadge(true);
});

browserApi.storage.onChanged(async (changes, areaName) => {
  if (areaName === "sync" && changes.settings) {
    await scheduleRefreshes();
    await updateBadge();
  } else if (areaName === "local" && changes.weatherCache) {
    await updateBadge();
  }
});

browserApi.alarms.onAlarm(async (alarm) => {
  if (alarm.name === TOOLBAR_BADGE_ALARM) {
    await updateBadge();
  } else if (alarm.name === "current-weather") {
    await refreshCurrentAndBadge();
  } else if (alarm.name === "weather-forecast") {
    await refreshForecastAndBadge();
  } else if (alarm.name === "weather-warnings") {
    await refreshWarningsAndBadge();
  } else if (alarm.name === "rain-nowcast") {
    await pollRainNowcast();
  }
});

interface RefreshWeatherMessage {
  force?: boolean;
  language?: Language;
  type?: string;
}

type RuntimeMessageResponse =
  | { ok: true; data: WeatherData | null }
  | { ok: true; hourly: HourlyForecast | null }
  | { ok: true; regional: RegionalWeatherSnapshot }
  | { ok: true; wind: CurrentWind | null }
  | { ok: true; notification: NotificationTestResult }
  | { ok: true }
  | { ok: false; error: string };

browserApi.runtime.onMessage<RefreshWeatherMessage, RuntimeMessageResponse>(async (message) => {
  if (message?.type === "updateBadge") {
    await updateBadge();
    return { ok: true };
  }
  if (message?.type === "refreshWeather") {
    try {
      return { ok: true, data: await refreshAndBadge(message.force === true) };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Refresh failed"
      };
    }
  }
  if (message?.type === "refreshHourlyForecast") {
    return {
      ok: true,
      hourly: await refreshHourlyForecast(await getSettings(), { force: message.force === true })
    };
  }
  if (message?.type === "refreshCurrentWind") {
    return {
      ok: true,
      wind: await refreshCurrentWind(await getSettings(), { force: message.force === true })
    };
  }
  if (message?.type === "refreshRainNowcast") {
    const settings = await getSettings();
    const key = `${message.force === true ? "force" : "fresh"}:${settings.language}:${settings.location}`;
    return {
      ok: true,
      data: await runRainNowcastTask(key, () =>
        refreshRainNowcast(settings, { force: message.force === true })
      )
    };
  }
  if (message?.type === "refreshRegionalWeather") {
    const language = isLanguage(message.language)
      ? message.language
      : (await getSettings()).language;
    return {
      ok: true,
      regional: await refreshRegionalWeather(language, { force: message.force === true })
    };
  }
  if (message?.type === "testNotification") {
    try {
      const language = isLanguage(message.language)
        ? message.language
        : (await getSettings()).language;
      return { ok: true, notification: await sendTestNotification(language) };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Notification test failed"
      };
    }
  }
  return undefined;
});

function isLanguage(value: unknown): value is Language {
  return value === "tc" || value === "sc" || value === "en";
}

async function scheduleRefreshes(): Promise<void> {
  const settings = await getSettings();
  await browserApi.alarms.create("current-weather", {
    periodInMinutes: Math.max(10, Number(settings.currentRefreshMinutes) || 15)
  });
  await browserApi.alarms.create("weather-forecast", {
    periodInMinutes: FORECAST_REFRESH_MINUTES
  });
  await browserApi.alarms.create("weather-warnings", {
    periodInMinutes: Math.max(5, Number(settings.warningCheckMinutes) || 5)
  });
  if (settings.notifyRainNowcast) {
    await browserApi.alarms.create("rain-nowcast", {
      periodInMinutes: RAIN_NOWCAST_CHECK_MINUTES
    });
  } else {
    await browserApi.alarms.clear("rain-nowcast");
  }
}

async function refreshAndBadge(force: boolean): Promise<WeatherData> {
  const settings = await getSettings();
  const key = `${force ? "full-force" : "full-freshness"}:${settings.language}`;
  return runRefreshTask(key, async () => {
    const data = await refreshWeather(settings, { force });
    const latestSettings = await getSettings();
    if (data.language === latestSettings.language) await updateBadge();
    return data;
  });
}

async function refreshCurrentAndBadge(): Promise<WeatherData> {
  return runRefreshTask("current", async () => {
    const settings = await getSettings();
    const data = await refreshCurrentWeather(settings);
    await updateBadge();
    return data;
  });
}

async function refreshForecastAndBadge(): Promise<WeatherData> {
  return runRefreshTask("forecast", async () => {
    const settings = await getSettings();
    const data = await refreshForecast(settings);
    await updateBadge();
    return data;
  });
}

async function refreshWarningsAndBadge(): Promise<WeatherData> {
  return runRefreshTask("warnings", async () => {
    const settings = await getSettings();
    const data = await refreshWeatherWarnings(settings);
    await updateBadge();
    return data;
  });
}

async function pollRainNowcast(): Promise<void> {
  const settings = await getSettings();
  if (!settings.notifyRainNowcast) return;
  // The ranged download is ~100 KB, so check every time; only fall back to the 2.7 MB file
  // while rain is plausible.
  const allowFullDownload = rainIsPlausible(
    await getCachedWeather(),
    settings.location,
    Date.now()
  );
  // Popup requests always allow the full file, so they never share a range-only check.
  const policy = allowFullDownload ? "full-ok" : "range-only";
  await runRainNowcastTask(`fresh:${settings.language}:${settings.location}:${policy}`, () =>
    refreshRainNowcast(settings, { allowFullDownload })
  );
}
