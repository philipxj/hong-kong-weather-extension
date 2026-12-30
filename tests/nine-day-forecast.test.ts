import { expect, test } from "vitest";
import { hkoForecastSchema } from "../src/shared/hko-schemas";
import {
  formatForecastDate,
  formatForecastHumidity,
  formatForecastTemperature,
  formatForecastWind,
  FORECAST_OPEN_EVENT,
  FORECAST_PANEL_ID
} from "../src/popup/forecast-panel";
import { normalizeWeather } from "../src/shared/weather-service";

const NINE_DAY_FIXTURE = {
  updateTime: "2026-12-28T11:45:00+08:00",
  generalSituation:
    "一股冬季季候風正為華南沿岸帶來較涼及乾燥的天氣。預料本港今日下午及明日大致天晴。",
  weatherForecast: [
    {
      forecastDate: "20261228",
      week: "Monday",
      ForecastIcon: 50,
      forecastMintemp: { value: 13 },
      forecastMaxtemp: { value: 18 },
      forecastMinrh: { value: 45 },
      forecastMaxrh: { value: 70 },
      forecastWind: "東北風 4 至 5 級",
      forecastWeather: "大致天晴，乾燥"
    },
    {
      forecastDate: "20261229",
      week: "Tuesday",
      ForecastIcon: 51,
      forecastMintemp: { value: 14 },
      forecastMaxtemp: { value: 19 },
      forecastMinrh: { value: 50 },
      forecastMaxrh: { value: 75 },
      forecastWind: "東風 3 至 4 級",
      forecastWeather: "多雲，偶有陣雨"
    },
    {
      forecastDate: "20261230",
      week: "Wednesday",
      ForecastIcon: 60,
      forecastMintemp: { value: 15 },
      forecastMaxtemp: { value: 20 },
      forecastMinrh: { value: 65 },
      forecastMaxrh: { value: 90 },
      forecastWind: "東南風 4 級",
      forecastWeather: "多雲，有雨"
    },
    {
      forecastDate: "20261231",
      week: "Thursday",
      ForecastIcon: 62,
      forecastMintemp: { value: 16 },
      forecastMaxtemp: { value: 21 },
      forecastMinrh: { value: 70 },
      forecastMaxrh: { value: 95 },
      forecastWind: "南風 3 級",
      forecastWeather: "陰，有幾陣雨"
    },
    {
      forecastDate: "20270101",
      week: "Friday",
      ForecastIcon: 70,
      forecastMintemp: { value: 12 },
      forecastMaxtemp: { value: 17 },
      forecastMinrh: { value: 40 },
      forecastMaxrh: { value: 65 },
      forecastWind: "北風 5 級",
      forecastWeather: "大致多雲"
    },
    {
      forecastDate: "20270102",
      week: "Saturday",
      ForecastIcon: 71,
      forecastMintemp: { value: 11 },
      forecastMaxtemp: { value: 16 },
      forecastMinrh: { value: 35 },
      forecastMaxrh: { value: 60 },
      forecastWind: "東北風 4 級",
      forecastWeather: "短暫時段有陽光"
    },
    {
      forecastDate: "20270103",
      week: "Sunday",
      ForecastIcon: 80,
      forecastMintemp: { value: 12 },
      forecastMaxtemp: { value: 18 },
      forecastMinrh: { value: 50 },
      forecastMaxrh: { value: 80 },
      forecastWind: "東風 3 級",
      forecastWeather: "多雲"
    },
    {
      forecastDate: "20270104",
      week: "Monday",
      ForecastIcon: 92,
      forecastMintemp: { value: 14 },
      forecastMaxtemp: { value: 19 },
      forecastMinrh: { value: 60 },
      forecastMaxrh: { value: 88 },
      forecastWind: "東南風 4 至 5 級",
      forecastWeather: "有陣雨及雷暴"
    },
    {
      forecastDate: "20270105",
      week: "Tuesday",
      ForecastIcon: 50,
      forecastMintemp: { value: 13 },
      forecastMaxtemp: { value: 20 },
      forecastMinrh: { value: 45 },
      forecastMaxrh: { value: 75 },
      forecastWind: "東北風 3 級",
      forecastWeather: "大致天晴"
    }
  ]
};

function normalizeFixture(
  weatherForecast: unknown,
  extra: Record<string, unknown> = {},
  language: "tc" | "sc" | "en" = "tc"
) {
  return normalizeWeather({
    settings: { language },
    fetchedAt: "2026-12-28T03:45:00Z",
    stale: false,
    error: null,
    current: {
      temperature: { data: [{ value: 18 }] },
      humidity: { data: [{ value: 62 }] },
      icon: [50]
    },
    forecast: hkoForecastSchema.parse({ weatherForecast, ...extra }),
    warnsum: {},
    warningInfo: { details: [] }
  });
}

test("normalizes all nine HKO forecast days with temperature, humidity, wind, icon and localized text", () => {
  const result = normalizeFixture(NINE_DAY_FIXTURE.weatherForecast, {
    generalSituation: NINE_DAY_FIXTURE.generalSituation,
    updateTime: NINE_DAY_FIXTURE.updateTime
  });

  expect(result.forecast).toHaveLength(9);
  expect(result.forecast[0]).toEqual({
    date: "20261228",
    weekday: "Monday",
    icon: 50,
    minTemp: 13,
    maxTemp: 18,
    humidity: "45-70%",
    text: "大致天晴，乾燥",
    wind: "東北風 4 至 5 級"
  });
  expect(result.forecast.at(-1)?.date).toBe("20270105");
  expect(result.forecast.at(-1)?.wind).toBe("東北風 3 級");
  expect(result.forecast.at(-1)?.text).toBe("大致天晴");
  expect(result.forecastOverview).toEqual({
    generalSituation: NINE_DAY_FIXTURE.generalSituation,
    updateTime: NINE_DAY_FIXTURE.updateTime
  });
  // General situation is an official forecast overview, not current observations.
  expect(result.current.forecast).not.toBe(NINE_DAY_FIXTURE.generalSituation);
});

test("preserves partial and missing forecast values without inventing data", () => {
  const result = normalizeFixture([
    {},
    {
      forecastDate: "20261229",
      week: "Tuesday",
      forecastMinrh: { value: 80 },
      forecastMintemp: { value: 16 }
    },
    {
      forecastDate: "20261230",
      week: "Wednesday",
      forecastMaxrh: { value: 95 },
      forecastMaxtemp: { value: 22 },
      forecastWeather: "多雲",
      forecastWind: "南風 3 級",
      ForecastIcon: 60
    }
  ]);

  expect(result.forecast).toEqual([
    {
      date: "",
      weekday: "",
      icon: null,
      minTemp: null,
      maxTemp: null,
      humidity: "",
      text: "",
      wind: ""
    },
    {
      date: "20261229",
      weekday: "Tuesday",
      icon: null,
      minTemp: 16,
      maxTemp: null,
      humidity: "80%",
      text: "",
      wind: ""
    },
    {
      date: "20261230",
      weekday: "Wednesday",
      icon: 60,
      minTemp: null,
      maxTemp: 22,
      humidity: "95%",
      text: "多雲",
      wind: "南風 3 級"
    }
  ]);
  expect(result.forecastOverview).toBeNull();
});

test("formats localized forecast dates from YYYYMMDD without timezone drift", () => {
  expect(formatForecastDate("20261228", "Monday", "tc")).toContain("12月28日");
  expect(formatForecastDate("20261228", "Monday", "sc")).toContain("12月28日");
  expect(formatForecastDate("20261228", "Monday", "en")).toMatch(/Dec 28|28 Dec/);
  expect(formatForecastDate("", "Wednesday", "tc")).toContain("三");
  expect(formatForecastDate("", "Wednesday", "en")).toContain("Wed");
  expect(formatForecastDate("20261228", "", "en")).toMatch(/Dec 28|28 Dec/);
});

test("formats forecast temperature, humidity and wind with graceful missing values", () => {
  expect(formatForecastTemperature(13, 18)).toBe("13–18°C");
  expect(formatForecastTemperature(null, 18)).toBe("—–18°C");
  expect(formatForecastTemperature(null, null)).toBe("—");
  expect(formatForecastHumidity("45-70%")).toBe("45–70%");
  expect(formatForecastHumidity("")).toBe("—");
  expect(formatForecastWind("東北風 4 至 5 級")).toBe("東北風 4 至 5 級");
  expect(formatForecastWind("")).toBe("—");
});

test("exposes stable forecast panel hooks for #81 tab navigation", () => {
  expect(FORECAST_PANEL_ID).toBe("forecast-panel");
  expect(FORECAST_OPEN_EVENT).toBe("hk-weather:open-forecast");
});
