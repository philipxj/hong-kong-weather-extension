import { describe, expect, test } from "vitest";
import {
  HONG_KONG_LOCATIONS,
  isLocationId,
  locationCoordinates,
  selectLocationTemperature
} from "../src/shared/hk-locations";

// HKO rhrread temperature station names (2026-12), per API language, in API order.
const HKO_STATIONS = {
  en: [
    "King's Park",
    "Hong Kong Observatory",
    "Wong Chuk Hang",
    "Ta Kwu Ling",
    "Lau Fau Shan",
    "Tai Po",
    "Sha Tin",
    "Tuen Mun",
    "Tseung Kwan O",
    "Sai Kung",
    "Cheung Chau",
    "Chek Lap Kok",
    "Tsing Yi",
    "Shek Kong",
    "Tsuen Wan Ho Koon",
    "Tsuen Wan Shing Mun Valley",
    "Hong Kong Park",
    "Shau Kei Wan",
    "Kowloon City",
    "Happy Valley",
    "Wong Tai Sin",
    "Stanley",
    "Kwun Tong",
    "Sham Shui Po",
    "Kai Tak Runway Park",
    "Yuen Long Park",
    "Tai Mei Tuk"
  ],
  tc: [
    "京士柏",
    "香港天文台",
    "黃竹坑",
    "打鼓嶺",
    "流浮山",
    "大埔",
    "沙田",
    "屯門",
    "將軍澳",
    "西貢",
    "長洲",
    "赤鱲角",
    "青衣",
    "石崗",
    "荃灣可觀",
    "荃灣城門谷",
    "香港公園",
    "筲箕灣",
    "九龍城",
    "跑馬地",
    "黃大仙",
    "赤柱",
    "觀塘",
    "深水埗",
    "啟德跑道公園",
    "元朗公園",
    "大美督"
  ],
  sc: [
    "京士柏",
    "香港天文台",
    "黄竹坑",
    "打鼓岭",
    "流浮山",
    "大埔",
    "沙田",
    "屯门",
    "将军澳",
    "西贡",
    "长洲",
    "赤鱲角",
    "青衣",
    "石岗",
    "荃湾可观",
    "荃湾城门谷",
    "香港公园",
    "筲箕湾",
    "九龙城",
    "跑马地",
    "黄大仙",
    "赤柱",
    "观塘",
    "深水埗",
    "启德跑道公园",
    "元朗公园",
    "大美督"
  ]
} as const;

describe("Hong Kong locations", () => {
  test("covers the 18 districts once each", () => {
    expect(HONG_KONG_LOCATIONS).toHaveLength(18);
    expect(new Set(HONG_KONG_LOCATIONS.map((item) => item.id)).size).toBe(18);
  });

  test("maps every district to a real HKO temperature station in all languages", () => {
    for (const item of HONG_KONG_LOCATIONS) {
      for (const language of ["tc", "sc", "en"] as const) {
        expect(HKO_STATIONS[language]).toContain(item.temperatureStation[language]);
      }
      const index = HKO_STATIONS.en.indexOf(
        item.temperatureStation.en as (typeof HKO_STATIONS.en)[number]
      );
      expect(item.temperatureStation.tc).toBe(HKO_STATIONS.tc[index]);
      expect(item.temperatureStation.sc).toBe(HKO_STATIONS.sc[index]);
    }
  });

  test("keeps district coordinates inside Hong Kong", () => {
    for (const item of HONG_KONG_LOCATIONS) {
      expect(item.latitude).toBeGreaterThan(22.15);
      expect(item.latitude).toBeLessThan(22.57);
      expect(item.longitude).toBeGreaterThan(113.83);
      expect(item.longitude).toBeLessThan(114.45);
    }
  });

  test("validates stored location ids", () => {
    expect(isLocationId("default")).toBe(true);
    expect(isLocationId("sha-tin")).toBe(true);
    expect(isLocationId("mars")).toBe(false);
    expect(isLocationId(undefined)).toBe(false);
  });

  test("uses the Observatory for the default location's coordinates", () => {
    expect(locationCoordinates("default")).toEqual({ latitude: 22.3027, longitude: 114.1772 });
    expect(locationCoordinates("sha-tin")).toEqual({ latitude: 22.383, longitude: 114.188 });
  });

  test("picks the selected district's station temperature", () => {
    const current = {
      temperature: 27,
      temperatures: [
        { place: "京士柏", value: 27 },
        { place: "沙田", value: 29 }
      ]
    };
    expect(selectLocationTemperature(current, "sha-tin", "tc")).toEqual({
      value: 29,
      locationName: "沙田"
    });
    expect(selectLocationTemperature(current, "default", "tc")).toEqual({
      value: 27,
      locationName: null
    });
  });

  test("falls back to the default reading when the station is missing or the cache is old", () => {
    expect(
      selectLocationTemperature(
        { temperature: 27, temperatures: [{ place: "京士柏", value: 27 }] },
        "sha-tin",
        "tc"
      )
    ).toEqual({ value: 27, locationName: null });
    expect(selectLocationTemperature({ temperature: 26 }, "sha-tin", "en")).toEqual({
      value: 26,
      locationName: null
    });
  });
});
