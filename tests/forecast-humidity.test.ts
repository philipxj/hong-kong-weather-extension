import { expect, test } from "vitest";
import { hkoForecastSchema } from "../src/shared/hko-schemas";
import { normalizeWeather } from "../src/shared/weather-service";

test("keeps daily humidity ranges and single values without substituting current humidity", () => {
  const forecast = hkoForecastSchema.parse({
    weatherForecast: [
      { forecastMinrh: { value: 90 }, forecastMaxrh: { value: 100 } },
      { forecastMinrh: { value: 60 } },
      { forecastMaxrh: { value: 85 } },
      {},
      { forecastMinrh: { value: "invalid" }, forecastMaxrh: { value: 72 } },
      { forecastMinrh: { value: null }, forecastMaxrh: { value: "invalid" } },
      { forecastMinrh: { value: 0 } }
    ]
  });
  const result = normalizeWeather({
    settings: { language: "tc" },
    fetchedAt: "2026-12-28T01:30:00Z",
    stale: false,
    error: null,
    current: { humidity: { data: [{ value: 42 }] } },
    forecast,
    warnsum: {},
    warningInfo: { details: [] }
  });
  expect(result.current.humidity).toBe(42);
  expect(result.forecast.map((day) => day.humidity)).toEqual([
    "90-100%",
    "60%",
    "85%",
    "",
    "72%",
    "",
    "0%"
  ]);
});
