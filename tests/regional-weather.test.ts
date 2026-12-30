import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  parseAwsLatestReadings,
  parseHourlyRainfall,
  parseRegionalStations
} from "../src/shared/weather-service";
import {
  assembleRegionalRows,
  filterRegionalRows,
  formatRegionalValue,
  getCachedRegionalWeather,
  isRegionalSlotStale,
  REGIONAL_DATASET_TTL_MS,
  REGIONAL_REGIONS,
  REGIONAL_STATIONS,
  refreshRegionalWeather,
  type RegionalDatasetSlot,
  type RegionalHumidityData,
  type RegionalRainfallData,
  type RegionalStationsData,
  type RegionalWeatherSnapshot
} from "../src/shared/regional-weather";
import type { Language } from "../src/shared/types";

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

const NOW = Date.parse("2026-12-30T14:35:00Z"); // 22:35 HKT

function stationsPayload(language: Language) {
  const places: Record<Language, string[]> = {
    tc: ["香港公園", "京士柏", "黃竹坑", "沙田", "未知氣象站"],
    sc: ["香港公园", "京士柏", "黄竹坑", "沙田", "未知气象站"],
    en: ["Hong Kong Park", "King's Park", "Wong Chuk Hang", "Sha Tin", "Unknown Station"]
  };
  return {
    temperature: {
      recordTime: "2026-12-30T22:30:00+08:00",
      data: places[language].map((place, index) => ({ place, value: 18 + index, unit: "C" }))
    },
    rainfall: {
      startTime: "2026-12-30T21:30:00+08:00",
      endTime: "2026-12-30T22:30:00+08:00",
      data: [{ place: "中西區", max: 0, main: "FALSE", unit: "mm" }]
    },
    humidity: {
      recordTime: "2026-12-30T22:30:00+08:00",
      data: [{ place: places[language][0], value: 87, unit: "percent" }]
    }
  };
}

function hourlyRainfallPayload(language: Language) {
  const names: Record<Language, string[]> = {
    tc: ["跑馬地", "筲箕灣", "石崗", "沙田"],
    sc: ["跑马地", "筲箕湾", "石岗", "沙田"],
    en: ["Happy Valley", "Shau Kei Wan", "Shek Kong", "Sha Tin"]
  };
  return {
    obsTime: "2026-12-30T22:30:00+08:00",
    hourlyRainfall: [
      {
        automaticWeatherStation: names[language][0],
        automaticWeatherStationID: "RF027",
        value: "0",
        unit: "mm"
      },
      {
        automaticWeatherStation: names[language][1],
        automaticWeatherStationID: "RF026",
        value: "2",
        unit: "mm"
      },
      {
        automaticWeatherStation: names[language][2],
        automaticWeatherStationID: "RF003",
        value: "M",
        unit: "mm"
      },
      {
        automaticWeatherStation: names[language][3],
        automaticWeatherStationID: "RF020",
        value: "0.5",
        unit: "mm"
      }
    ]
  };
}

const AWS_TEXT = [
  "Latest readings recorded at 22:30 Hong Kong Time 30 December 2026",
  "STN,WINDDIRECTION,WINDSPEED,GUST,TEMP,RH,MAXTEMP,MINTEMP,GRASSTEMP,GRASSMINTEMP,VISIBILITY,PRESSURE,TEMPDIFFERENCE,HEATINDEX,",
  "HKP,,,,18.9,92,20.6,17.4,,,,,1.2,,",
  "SHA,144,1,4,19.6,89,21.5,16.9,,,,,2.6,,",
  "HPV,,,,19.9,,23.9,18.2,,,,,1.5,18.6,",
  "SKW,,,,19.3,0,19.6,17.5,,,,,1.6,,",
  "TKL,,,,,,,16.4,,,,,,"
].join("\n");

function slot<T>(
  data: T | null,
  sourceTime: string | null = "2026-12-30T22:30:00+08:00",
  fetchedAt: string = new Date(NOW).toISOString(),
  error: string | null = null
): RegionalDatasetSlot<T> {
  return { data, sourceTime, fetchedAt, stale: false, error };
}

function snapshot(language: Language = "tc"): RegionalWeatherSnapshot {
  const stations = parseRegionalStations(stationsPayload(language));
  const rainfall = parseHourlyRainfall(hourlyRainfallPayload(language));
  const humidity = parseAwsLatestReadings(AWS_TEXT);
  if (!stations || !rainfall || !humidity) throw new Error("fixture failed to parse");
  return {
    language,
    stations: slot(stations.data, stations.sourceTime),
    rainfall: slot(rainfall.data, rainfall.sourceTime),
    humidity: slot(humidity.data, humidity.sourceTime)
  };
}

describe("official HKO regional dataset parsers", () => {
  test("parses rhrread station temperatures, record time and district rainfall interval", () => {
    const parsed = parseRegionalStations(stationsPayload("tc"));
    expect(parsed).not.toBeNull();
    expect(parsed?.sourceTime).toBe("2026-12-30T22:30:00+08:00");
    expect(parsed?.data.temperatures["香港公園"]).toBe(18);
    expect(parsed?.data.temperatures["未知氣象站"]).toBe(22);
    expect(parsed?.data.rainfallInterval).toEqual({
      start: "2026-12-30T21:30:00+08:00",
      end: "2026-12-30T22:30:00+08:00"
    });
    expect(parsed?.data.rainfallByDistrict["中西區"]).toEqual({ max: 0, main: false });
  });

  test("rejects malformed rhrread payloads and ignores non-numeric station values", () => {
    expect(parseRegionalStations(null)).toBeNull();
    expect(parseRegionalStations({})).toBeNull();
    const withMissing = stationsPayload("en");
    (withMissing.temperature.data[0] as Record<string, unknown>).value = undefined;
    const parsed = parseRegionalStations(withMissing);
    expect(parsed?.data.temperatures["Hong Kong Park"]).toBeUndefined();
  });

  test("distinguishes measured 0 mm from maintenance M and missing stations", () => {
    const parsed = parseHourlyRainfall(hourlyRainfallPayload("en"));
    expect(parsed?.sourceTime).toBe("2026-12-30T22:30:00+08:00");
    expect(parsed?.data.byStation["Happy Valley"]).toBe(0);
    expect(parsed?.data.byStation["Shau Kei Wan"]).toBe(2);
    expect(parsed?.data.byStation["Shek Kong"]).toBeNull();
    expect(parsed?.data.byStation["Sha Tin"]).toBe(0.5);
    expect(parsed?.data.byStation["Stanley"]).toBeUndefined();
    expect(formatRegionalValue(0, "mm")).toBe("0 mm");
    expect(formatRegionalValue(null, "mm")).toBe("--");
  });

  test("parses AWS latest readings timestamp and RH, keeping blanks as null", () => {
    const parsed = parseAwsLatestReadings(AWS_TEXT);
    expect(parsed?.sourceTime).toBe("2026-12-30T22:30:00+08:00");
    expect(parsed?.data.byCode["HKP"]).toBe(92);
    expect(parsed?.data.byCode["SHA"]).toBe(89);
    expect(parsed?.data.byCode["HPV"]).toBeNull();
    expect(parsed?.data.byCode["SKW"]).toBe(0);
    expect(parsed?.data.byCode["TKL"]).toBeNull();
    expect(parsed?.data.byCode["VP1"]).toBeUndefined();
    expect(parseAwsLatestReadings("not an AWS file")).toBeNull();
  });
});

describe("regional station catalog and assembly", () => {
  test("maps every documented rhrread station with exact AWS code, region and supported location", () => {
    expect(REGIONAL_STATIONS).toHaveLength(27);
    const hkPark = REGIONAL_STATIONS.find((item) => item.awsCode === "HKP");
    expect(hkPark?.place).toEqual({ tc: "香港公園", sc: "香港公园", en: "Hong Kong Park" });
    expect(hkPark?.region).toBe("hk-island");
    expect(hkPark?.locationId).toBe("central-western");
    const hko = REGIONAL_STATIONS.find((item) => item.awsCode === "HKO");
    expect(hko?.locationId).toBeNull();
    expect(hko?.region).toBe("kowloon");
    expect(new Set(REGIONAL_REGIONS)).toEqual(
      new Set(["all", "hk-island", "kowloon", "new-territories"])
    );
  });

  test("matches readings only to the same station and never borrows district aggregates", () => {
    const rows = assembleRegionalRows(snapshot("tc"), "tc", "all");
    const hkPark = rows.find((row) => row.place === "香港公園");
    // 香港公園 is an exact match in rhrread (18 C); AWS HKP has no rainfall feed by name.
    expect(hkPark?.temperature).toBe(18);
    expect(hkPark?.humidity).toBe(92);
    expect(hkPark?.rainfall).toBeUndefined();

    const happyValley = rows.find((row) => row.place === "跑馬地");
    expect(happyValley?.temperature).toBeUndefined();
    expect(happyValley?.humidity).toBeNull();
    expect(happyValley?.rainfall).toBe(0);

    const shauKeiWan = rows.find((row) => row.place === "筲箕灣");
    expect(shauKeiWan?.rainfall).toBe(2);
    expect(shauKeiWan?.humidity).toBe(0);

    const wongChukHang = rows.find((row) => row.place === "黃竹坑");
    expect(wongChukHang?.temperature).toBe(20);
    expect(wongChukHang?.humidity).toBeUndefined();
    expect(wongChukHang?.rainfall).toBeUndefined();
    expect(wongChukHang?.districtName).toBe("南區");
    expect(wongChukHang?.locationId).toBe("southern");

    // rhrread district rainfall max 0 for 中西區 must not be attributed to 香港公園.
    expect(hkPark?.rainfall).not.toBe(0);
  });

  test("filters rows by region without changing underlying readings", () => {
    const all = assembleRegionalRows(snapshot("en"), "en", "all");
    expect(all).toHaveLength(27);
    const island = filterRegionalRows(all, "hk-island");
    expect(island.map((row) => row.place)).toEqual([
      "Hong Kong Park",
      "Happy Valley",
      "Shau Kei Wan",
      "Wong Chuk Hang",
      "Stanley"
    ]);
    expect(filterRegionalRows(all, "kowloon").every((row) => row.region === "kowloon")).toBe(true);
    expect(
      filterRegionalRows(all, "new-territories").every((row) => row.region === "new-territories")
    ).toBe(true);
    expect(filterRegionalRows(all, "all")).toEqual(all);
  });

  test("exposes empty rows only when every dataset is unavailable", () => {
    const empty: RegionalWeatherSnapshot = {
      language: "tc",
      stations: slot<RegionalStationsData>(null, null, "", "timeout"),
      rainfall: slot<RegionalRainfallData>(null, null, "", "timeout"),
      humidity: slot<RegionalHumidityData>(null, null, "", "timeout")
    };
    expect(assembleRegionalRows(empty, "tc", "all")).toEqual([]);
  });

  test("keeps station rows with -- temperature when only rhrread fails", () => {
    const base = snapshot("tc");
    const partial: RegionalWeatherSnapshot = {
      ...base,
      stations: slot<RegionalStationsData>(null, null, "", "rhrread 502")
    };
    const rows = assembleRegionalRows(partial, "tc", "all");
    expect(rows).toHaveLength(27);
    expect(rows.find((row) => row.place === "跑馬地")?.temperature).toBeUndefined();
    expect(rows.find((row) => row.place === "跑馬地")?.humidity).toBeNull();
    expect(rows.find((row) => row.place === "跑馬地")?.rainfall).toBe(0);
    expect(formatRegionalValue(rows[0]?.temperature, "°C")).toBe("--");
  });
});

describe("regional freshness, caching and deduplication", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    state.store = {};
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("treats expired cache and old source time as stale", () => {
    const fresh = slot({ temperatures: {} }, "2026-12-30T22:30:00+08:00");
    expect(isRegionalSlotStale(fresh, REGIONAL_DATASET_TTL_MS.stations, NOW)).toBe(false);
    expect(isRegionalSlotStale(fresh, REGIONAL_DATASET_TTL_MS.stations, NOW + 11 * 60_000)).toBe(
      true
    );
    const oldSource = slot(
      { temperatures: {} },
      "2026-12-30T18:00:00+08:00",
      new Date(NOW).toISOString()
    );
    expect(isRegionalSlotStale(oldSource, REGIONAL_DATASET_TTL_MS.stations, NOW)).toBe(true);
    const failed = slot<RegionalStationsData>(null, null, "", "network error");
    expect(isRegionalSlotStale(failed, REGIONAL_DATASET_TTL_MS.stations, NOW)).toBe(true);
  });

  test("loads three official datasets on demand, independently cached and deduplicated", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("weather.php?dataType=rhrread")) {
        return Promise.resolve(
          new Response(JSON.stringify(stationsPayload("tc")), { status: 200 })
        );
      }
      if (url.includes("hourlyRainfall.php")) {
        return Promise.resolve(
          new Response(JSON.stringify(hourlyRainfallPayload("tc")), { status: 200 })
        );
      }
      if (url.includes("latestReadings_AWS1_v2.txt")) {
        return Promise.resolve(new Response(AWS_TEXT, { status: 200 }));
      }
      return Promise.reject(new Error(`unexpected URL ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const [first, second] = await Promise.all([
      refreshRegionalWeather("tc", { force: false }),
      refreshRegionalWeather("tc", { force: false })
    ]);
    expect(first).toEqual(second);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(new Set(fetchMock.mock.calls.map(([url]) => String(url)))).toEqual(
      new Set([
        "https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc",
        "https://data.weather.gov.hk/weatherAPI/opendata/hourlyRainfall.php?lang=tc",
        "https://www.hko.gov.hk/wxinfo/awsgis/latestReadings_AWS1_v2.txt"
      ])
    );
    expect(await getCachedRegionalWeather("tc")).toEqual(first);
    expect(await refreshRegionalWeather("tc", { force: false })).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test("keeps successful datasets when one fails and marks it stale without inventing zero", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("weather.php?dataType=rhrread")) {
        return Promise.resolve(
          new Response(JSON.stringify(stationsPayload("en")), { status: 200 })
        );
      }
      if (url.includes("hourlyRainfall.php")) {
        return Promise.resolve(new Response("Bad Gateway", { status: 502 }));
      }
      if (url.includes("latestReadings_AWS1_v2.txt")) {
        return Promise.resolve(new Response(AWS_TEXT, { status: 200 }));
      }
      return Promise.reject(new Error(`unexpected URL ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);
    const first = await refreshRegionalWeather("en", { force: false });
    expect(first.stations.data?.temperatures["Sha Tin"]).toBe(21);
    expect(first.humidity.data?.byCode["HKP"]).toBe(92);
    expect(first.rainfall.data).toBeNull();
    expect(first.rainfall.error).toBeTruthy();
    expect(first.rainfall.stale).toBe(true);

    const rows = assembleRegionalRows(first, "en", "all");
    expect(rows.find((row) => row.place === "Sha Tin")?.rainfall).toBeUndefined();

    // A later failure in another dataset preserves the previously cached rainfall.
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("latestReadings_AWS1_v2.txt")) {
        return Promise.resolve(new Response("Service Unavailable", { status: 503 }));
      }
      if (url.includes("hourlyRainfall.php")) {
        return Promise.resolve(
          new Response(JSON.stringify(hourlyRainfallPayload("en")), { status: 200 })
        );
      }
      return Promise.resolve(new Response(JSON.stringify(stationsPayload("en")), { status: 200 }));
    });
    const second = await refreshRegionalWeather("en", { force: true });
    expect(second.humidity.error).toBeTruthy();
    expect(second.humidity.stale).toBe(true);
    expect(second.humidity.data?.byCode["HKP"]).toBe(92);
    expect(second.rainfall.data?.byStation["Sha Tin"]).toBe(0.5);
  });
});
