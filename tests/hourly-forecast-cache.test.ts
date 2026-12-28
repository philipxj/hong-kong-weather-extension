import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { refreshHourlyForecast } from "../src/shared/weather-service";
import { HOUR_MS } from "../src/shared/hourly-forecast";

const state = vi.hoisted<{ store: Record<string, unknown> }>(() => ({ store: {} }));
vi.mock("../src/shared/browser-api", () => ({
  browserApi: {
    storage: {
      local: {
        get: (key: string) => Promise.resolve({ [key]: state.store[key] }),
        set: (values: Record<string, unknown>) => {
          Object.assign(state.store, values);
          return Promise.resolve();
        }
      }
    }
  }
}));

const NOW = Date.parse("2026-12-28T01:35:00Z");
function payload(station: string) {
  return {
    StationCode: station,
    LastModified: 20261228093000,
    HourlyWeatherForecast: [
      { ForecastHour: "2026122809", ForecastTemperature: 12, ForecastRelativeHumidity: 50 },
      { ForecastHour: "2026122810", ForecastTemperature: 13, ForecastRelativeHumidity: 55 },
      {
        ForecastHour: "2026122811",
        ForecastTemperature: 14,
        ForecastRelativeHumidity: 56,
        ForecastWeather: 52
      }
    ]
  };
}

describe("OCF cache and request ownership", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    state.store = {};
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(JSON.stringify(payload(url.split("/").at(-1)!.replace(".xml", ""))), {
            headers: { "Content-Type": "text/xml" }
          })
        )
      )
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("coalesces concurrent refreshes and reuses station cache without another fetch", async () => {
    const current = { location: "default" } as const;
    const [one, two] = await Promise.all([
      refreshHourlyForecast(current),
      refreshHourlyForecast(current, { force: true })
    ]);
    expect(one).toEqual(two);
    expect(one?.stationCode).toBe("HKO");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await refreshHourlyForecast(current)).toEqual(one);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("changing stations uses a separate cache and never returns the old station", async () => {
    await refreshHourlyForecast({ location: "default" });
    const sha = await refreshHourlyForecast({ location: "sha-tin" });
    expect(sha?.stationCode).toBe("SHA");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(Object.keys(state.store).sort()).toEqual(["hourlyForecast:HKO", "hourlyForecast:SHA"]);
    expect((await refreshHourlyForecast({ location: "default" }))?.stationCode).toBe("HKO");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("expired fetch checks data again, rejects issue expiry or invalid response without changing daily cache", async () => {
    state.store.weatherCache = { forecast: [{ date: "20261228" }] };
    await refreshHourlyForecast({ location: "default" });
    vi.setSystemTime(NOW + HOUR_MS + 1);
    expect(await refreshHourlyForecast({ location: "default" })).not.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.mocked(fetch).mockResolvedValue(new Response("<html>maintenance</html>"));
    expect(await refreshHourlyForecast({ location: "default" }, { force: true })).toBeNull();
    expect(state.store.weatherCache).toEqual({ forecast: [{ date: "20261228" }] });
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify(payload("HKO"))));
    vi.setSystemTime(NOW + 19 * HOUR_MS);
    expect(await refreshHourlyForecast({ location: "default" })).toBeNull();
  });

  test("rejects a valid-looking response for a different station", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify(payload("SHA"))));
    expect(await refreshHourlyForecast({ location: "default" })).toBeNull();
    expect(state.store).toEqual({});
  });
});
