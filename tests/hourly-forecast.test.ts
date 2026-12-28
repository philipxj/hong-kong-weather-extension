import { describe, expect, test } from "vitest";
import {
  getHourlyForecastWindow,
  hourlyForecastIsFresh,
  hourlyStationForLocation,
  HOUR_MS
} from "../src/shared/hourly-forecast";
import { parseHourlyForecast } from "../src/shared/weather-service";

const NOW = Date.parse("2027-01-01T15:15:00Z"); // 23:15 HKT
const payload = {
  StationCode: "HKO",
  LastModified: 20270101120000,
  HourlyWeatherForecast: [
    { ForecastHour: "2027010122", ForecastTemperature: 17, ForecastRelativeHumidity: 82 },
    {
      ForecastHour: "2027010123",
      ForecastTemperature: 16,
      ForecastRelativeHumidity: 100,
      ForecastWeather: 60
    },
    { ForecastHour: "2027010200", ForecastTemperature: 15, ForecastRelativeHumidity: "M" },
    { ForecastHour: "2027010201", ForecastTemperature: "M" },
    {
      ForecastHour: "2027010202",
      ForecastTemperature: 14,
      ForecastRelativeHumidity: 87,
      ForecastWeather: 742
    },
    { ForecastHour: "2027010204", ForecastTemperature: 12, ForecastRelativeHumidity: -1 }
  ]
};

describe("OCF station hourly forecasts", () => {
  test("maps only verified matching stations, no silent fallback", () => {
    expect(hourlyStationForLocation("default")?.code).toBe("HKO");
    expect(hourlyStationForLocation("sha-tin")?.code).toBe("SHA");
    expect(hourlyStationForLocation("north")?.code).toBe("TKL");
    expect(hourlyStationForLocation("kwun-tong")?.code).toBe("KTG");
  });

  test("parses HKT timestamps, including midnight, source issue and 100% humidity", () => {
    const forecast = parseHourlyForecast(payload, "HKO", NOW)!;
    expect(forecast.issuedAt).toBe(Date.parse("2027-01-01T04:00:00Z"));
    const hours = getHourlyForecastWindow(forecast, NOW);
    expect(hours.map((hour) => hour.time)).toEqual([
      Date.parse("2027-01-01T15:00:00Z"),
      Date.parse("2027-01-01T16:00:00Z"),
      Date.parse("2027-01-01T17:00:00Z"),
      Date.parse("2027-01-01T18:00:00Z"),
      Date.parse("2027-01-01T20:00:00Z")
    ]);
    expect(hours[0]?.humidity).toBe(100);
    expect(hours[1]?.humidity).toBeNull();
    expect(hours[2]?.temperature).toBeNull();
    expect(hours[4]?.humidity).toBeNull();
  });

  test("weather code covers the three-hour interval ending at its explicit 02/05/... timestamp only", () => {
    const hours = parseHourlyForecast(payload, "HKO", NOW)!.hours;
    expect(hours.map((hour) => hour.icon)).toEqual([60, 60, 742, 742, 742, null]);
    const missingIcon = structuredClone(payload);
    delete missingIcon.HourlyWeatherForecast[4]!.ForecastWeather;
    expect(
      parseHourlyForecast(missingIcon, "HKO", NOW)!
        .hours.slice(2)
        .map((h) => h.icon)
    ).toEqual([null, null, null, null]);
  });

  test("rejects station changes, malformed and expired responses, future source timestamps", () => {
    expect(parseHourlyForecast(payload, "SHA", NOW)).toBeNull();
    expect(
      parseHourlyForecast({ ...payload, LastModified: 20270230010000 }, "HKO", NOW)
    ).toBeNull();
    expect(parseHourlyForecast(payload, "HKO", NOW + 20 * HOUR_MS)).toBeNull();
    expect(
      parseHourlyForecast({ ...payload, LastModified: 20270102000000 }, "HKO", NOW)
    ).toBeNull();
    expect(parseHourlyForecast("maintenance", "HKO", NOW)).toBeNull();
    expect(parseHourlyForecast({ ...payload, HourlyWeatherForecast: [] }, "HKO", NOW)).toBeNull();
  });

  test("cache freshness checks observation issue time, station and fetch age", () => {
    const forecast = parseHourlyForecast(payload, "HKO", NOW)!;
    expect(hourlyForecastIsFresh(forecast, "HKO", NOW)).toBe(true);
    expect(hourlyForecastIsFresh(forecast, "SHA", NOW)).toBe(false);
    expect(hourlyForecastIsFresh(forecast, "HKO", NOW + HOUR_MS + 1)).toBe(false);
    expect(hourlyForecastIsFresh({ ...forecast, fetchedAt: NOW + 1 }, "HKO", NOW)).toBe(false);
  });

  test("window caps at next 24 hours and does not manufacture absent slots", () => {
    const start = Date.parse("2027-01-01T15:00:00Z");
    const forecast = parseHourlyForecast(payload, "HKO", NOW)!;
    forecast.hours = Array.from({ length: 30 }, (_, i) => ({
      time: start + i * HOUR_MS,
      temperature: 12,
      humidity: 40,
      icon: null
    }));
    expect(getHourlyForecastWindow(forecast, NOW)).toHaveLength(24);
    forecast.hours.splice(6, 1);
    expect(getHourlyForecastWindow(forecast, NOW)).toHaveLength(23);
  });
});
