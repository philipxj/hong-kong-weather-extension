import { describe, expect, test } from "vitest";

import {
  parseWindCsv,
  parseWindDirection,
  parseWindHkt,
  selectCurrentWind,
  windDirectionText,
  windObservationIsCurrent,
  windSnapshotIsFresh,
  windStationForLocation,
  WIND_URLS,
  type WindSnapshot
} from "../src/shared/wind";

const NOW = Date.parse("2026-12-30T07:40:00Z"); // 15:40 HKT

const HEADERS = {
  tc: "日期時間,自動氣象站,十分鐘平均風向（方位點）,十分鐘平均風速（公里/小時）,十分鐘最高陣風風速（公里/小時）",
  sc: "日期时间,自动气象站,十分钟平均风向（方位点）,十分钟平均风速（公里/小时）,十分钟最高阵风风速（公里/小时）",
  en: "Date time,Automatic Weather Station,10-Minute Mean Wind Direction(Compass points),10-Minute Mean Speed(km/hour),10-Minute Maximum Gust(km/hour)"
} as const;

function csv(language: keyof typeof HEADERS, rows: string[]): string {
  return `\uFEFF${HEADERS[language]}\r\n${rows.join("\r\n")}\r\n`;
}

describe("HKO 10-minute regional wind parsing", () => {
  test("uses the official localized HKO Open Data CSV endpoints", () => {
    expect(WIND_URLS.tc).toBe(
      "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind_uc.csv"
    );
    expect(WIND_URLS.sc).toBe(
      "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind_sc.csv"
    );
    expect(WIND_URLS.en).toBe(
      "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind.csv"
    );
  });

  test("normalizes English, Traditional and Simplified Chinese direction text to compass codes", () => {
    expect(parseWindDirection("North")).toBe("N");
    expect(parseWindDirection("NNE")).toBe("NNE");
    expect(parseWindDirection("east-southeast")).toBe("ESE");
    expect(parseWindDirection("Southwest")).toBe("SW");
    expect(parseWindDirection("東北偏東")).toBe("ENE");
    expect(parseWindDirection("西南偏南")).toBe("SSW");
    expect(parseWindDirection("东北偏东")).toBe("ENE");
    expect(parseWindDirection("西北偏北")).toBe("NNW");
    expect(parseWindDirection("Calm")).toBe("calm");
    expect(parseWindDirection("無風")).toBe("calm");
    expect(parseWindDirection("无风")).toBe("calm");
    expect(parseWindDirection("Variable")).toBe("variable");
    expect(parseWindDirection("風向不定")).toBe("variable");
    expect(parseWindDirection("风向不定")).toBe("variable");
    expect(parseWindDirection("N/A")).toBeNull();
    expect(parseWindDirection("")).toBeNull();
    expect(parseWindDirection("??")).toBeNull();
  });

  test("localizes direction text and uses -- for missing values", () => {
    expect(windDirectionText("ESE", "tc")).toBe("東南偏東");
    expect(windDirectionText("ESE", "sc")).toBe("东南偏东");
    expect(windDirectionText("ESE", "en")).toBe("ESE");
    expect(windDirectionText("calm", "tc")).toBe("無風");
    expect(windDirectionText("calm", "sc")).toBe("无风");
    expect(windDirectionText("calm", "en")).toBe("Calm");
    expect(windDirectionText("variable", "tc")).toBe("風向不定");
    expect(windDirectionText("variable", "sc")).toBe("风向不定");
    expect(windDirectionText("variable", "en")).toBe("Variable");
    expect(windDirectionText(null, "tc")).toBe("--");
  });

  test("parses HKT timestamps and enforces independent freshness", () => {
    expect(parseWindHkt("202612301530")).toBe(Date.parse("2026-12-30T07:30:00Z"));
    expect(parseWindHkt("202613301530")).toBeNull();
    expect(parseWindHkt("202612302400")).toBeNull();
    expect(windObservationIsCurrent("202612301530", NOW)).toBe(true);
    expect(windObservationIsCurrent("202612301510", NOW)).toBe(true);
    expect(windObservationIsCurrent("202612301400", NOW)).toBe(false);
    expect(windObservationIsCurrent("202612301546", NOW)).toBe(false);
  });

  test("parses live-shape English, tc and sc CSVs with calm, variable and N/A speeds", () => {
    const en = parseWindCsv(
      csv("en", [
        "202612301530,Central Pier,East,9,12",
        "202612301530,Wetland Park,Calm, ,0",
        "202612301530,Wong Chuk Hang,Variable,1,6",
        "202612301530,Sha Tin,N/A,N/A,N/A"
      ]),
      "en",
      NOW
    );
    expect(en?.observedAt).toBe("202612301530");
    expect(en?.rows["Central Pier"]).toEqual({ direction: "E", speedKmh: 9 });
    expect(en?.rows["Wetland Park"]).toEqual({ direction: "calm", speedKmh: null });
    expect(en?.rows["Wong Chuk Hang"]).toEqual({ direction: "variable", speedKmh: 1 });
    expect(en?.rows["Sha Tin"]).toEqual({ direction: null, speedKmh: null });

    const tc = parseWindCsv(
      csv("tc", ["202612301530,中環碼頭,東,9,12", "202612301530,濕地公園,無風, ,0"]),
      "tc",
      NOW
    );
    expect(tc?.rows["中環碼頭"]).toEqual({ direction: "E", speedKmh: 9 });
    expect(tc?.rows["濕地公園"]).toEqual({ direction: "calm", speedKmh: null });

    const sc = parseWindCsv(
      csv("sc", ["202612301530,中环码头,东,9,12", "202612301530,黄竹坑,风向不定,1,5"]),
      "sc",
      NOW
    );
    expect(sc?.rows["中环码头"]).toEqual({ direction: "E", speedKmh: 9 });
    expect(sc?.rows["黄竹坑"]).toEqual({ direction: "variable", speedKmh: 1 });
  });

  test("rejects malformed headers, timestamps, directions, speeds and stale runs", () => {
    expect(parseWindCsv("<html>maintenance</html>", "en", NOW)).toBeNull();
    expect(parseWindCsv(csv("en", []), "en", NOW)).toBeNull();
    expect(parseWindCsv("Date time,Station,Other,Speed\n202612301530,A,E,9", "en", NOW)).toBeNull();
    expect(parseWindCsv(csv("en", ["202612301530,A,Unknown,9,12"]), "en", NOW)).toBeNull();
    expect(parseWindCsv(csv("en", ["202612301530,A,E,-1,12"]), "en", NOW)).toBeNull();
    expect(parseWindCsv(csv("en", ["202612301530,A,E,999,12"]), "en", NOW)).toBeNull();
    expect(parseWindCsv(csv("en", ["202612301530,A,E,nine,12"]), "en", NOW)).toBeNull();
    expect(parseWindCsv(csv("en", ["202612301400,A,E,9,12"]), "en", NOW)).toBeNull();
    expect(
      parseWindCsv(csv("en", ["202612301530,A,E,9,12", "202612301520,B,E,10,14"]), "en", NOW)
    ).toBeNull();
  });

  test("cache freshness is independent of weather slices and expires with the 10-minute source", () => {
    const snapshot: WindSnapshot = {
      language: "tc",
      observedAt: "202612301530",
      fetchedAt: NOW,
      rows: { 中環碼頭: { direction: "E", speedKmh: 9 } }
    };
    expect(windSnapshotIsFresh(snapshot, NOW)).toBe(true);
    expect(windSnapshotIsFresh(snapshot, NOW + 10 * 60_000)).toBe(true);
    expect(windSnapshotIsFresh(snapshot, NOW + 10 * 60_000 + 1)).toBe(false);
    expect(windSnapshotIsFresh({ ...snapshot, observedAt: "202612301400" }, NOW)).toBe(false);
  });

  test("maps supported districts to verified local wind stations and marks fallbacks explicitly", () => {
    expect(windStationForLocation("southern", "tc")).toEqual({
      station: "黃竹坑",
      fallback: false
    });
    expect(windStationForLocation("southern", "en")).toEqual({
      station: "Wong Chuk Hang",
      fallback: false
    });
    expect(windStationForLocation("sha-tin", "sc")).toEqual({
      station: "沙田",
      fallback: false
    });
    expect(windStationForLocation("central-western", "en")).toEqual({
      station: "Central Pier",
      fallback: false
    });
    expect(windStationForLocation("tai-po", "en")).toEqual({
      station: "Tai Po Kau",
      fallback: false
    });
    expect(windStationForLocation("yuen-long", "en")).toEqual({
      station: "Wetland Park",
      fallback: false
    });
    expect(windStationForLocation("kowloon-city", "sc")).toEqual({
      station: "启德",
      fallback: false
    });
    expect(windStationForLocation("default", "tc").fallback).toBe(true);
    expect(windStationForLocation("tsuen-wan", "tc").fallback).toBe(true);
    expect(windStationForLocation("tsuen-wan", "en").station).toBe("Central Pier");
  });

  test("selects the mapped station, falls back with identification, and never invents missing values", () => {
    const snapshot: WindSnapshot = {
      language: "tc",
      observedAt: "202612301530",
      fetchedAt: NOW,
      rows: {
        中環碼頭: { direction: "E", speedKmh: 9 },
        黃竹坑: { direction: "calm", speedKmh: null },
        將軍澳: { direction: null, speedKmh: null }
      }
    };
    expect(selectCurrentWind(snapshot, "central-western", "tc")).toMatchObject({
      station: "中環碼頭",
      fallback: false,
      direction: "E",
      directionText: "東",
      speedKmh: 9
    });
    expect(selectCurrentWind(snapshot, "southern", "tc")).toMatchObject({
      station: "黃竹坑",
      direction: "calm",
      directionText: "無風",
      speedKmh: null
    });
    expect(selectCurrentWind(snapshot, "sai-kung", "tc")).toMatchObject({
      station: "將軍澳",
      direction: null,
      directionText: "--",
      speedKmh: null
    });
    expect(selectCurrentWind(snapshot, "default", "tc")).toMatchObject({
      station: "中環碼頭",
      fallback: true,
      direction: "E",
      speedKmh: 9
    });
    expect(selectCurrentWind({ ...snapshot, rows: {} }, "default", "tc")).toBeNull();
  });
});
