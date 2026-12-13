import type { CurrentWeather, Language } from "./types";

export const HONG_KONG_LOCATION_IDS = [
  "central-western",
  "wan-chai",
  "eastern",
  "southern",
  "yau-tsim-mong",
  "sham-shui-po",
  "kowloon-city",
  "wong-tai-sin",
  "kwun-tong",
  "kwai-tsing",
  "tsuen-wan",
  "tuen-mun",
  "yuen-long",
  "north",
  "tai-po",
  "sha-tin",
  "sai-kung",
  "islands"
] as const;

export type HongKongLocationId = (typeof HONG_KONG_LOCATION_IDS)[number];
export type LocationId = "default" | HongKongLocationId;

export const DEFAULT_LOCATION_ID: LocationId = "default";

export interface HongKongLocation {
  id: HongKongLocationId;
  name: Record<Language, string>;
  /** HKO rhrread temperature station name, per API language. */
  temperatureStation: Record<Language, string>;
  latitude: number;
  longitude: number;
}

export const HONG_KONG_OBSERVATORY_COORDINATES = { latitude: 22.3027, longitude: 114.1772 };

export const HONG_KONG_LOCATIONS: readonly HongKongLocation[] = [
  location(
    "central-western",
    ["中西區", "中西区", "Central & Western"],
    ["香港公園", "香港公园", "Hong Kong Park"],
    22.283,
    114.15
  ),
  location(
    "wan-chai",
    ["灣仔", "湾仔", "Wan Chai"],
    ["跑馬地", "跑马地", "Happy Valley"],
    22.277,
    114.18
  ),
  location(
    "eastern",
    ["東區", "东区", "Eastern"],
    ["筲箕灣", "筲箕湾", "Shau Kei Wan"],
    22.279,
    114.225
  ),
  location(
    "southern",
    ["南區", "南区", "Southern"],
    ["黃竹坑", "黄竹坑", "Wong Chuk Hang"],
    22.248,
    114.168
  ),
  location(
    "yau-tsim-mong",
    ["油尖旺", "油尖旺", "Yau Tsim Mong"],
    ["京士柏", "京士柏", "King's Park"],
    22.312,
    114.17
  ),
  location(
    "sham-shui-po",
    ["深水埗", "深水埗", "Sham Shui Po"],
    ["深水埗", "深水埗", "Sham Shui Po"],
    22.33,
    114.16
  ),
  location(
    "kowloon-city",
    ["九龍城", "九龙城", "Kowloon City"],
    ["九龍城", "九龙城", "Kowloon City"],
    22.328,
    114.19
  ),
  location(
    "wong-tai-sin",
    ["黃大仙", "黄大仙", "Wong Tai Sin"],
    ["黃大仙", "黄大仙", "Wong Tai Sin"],
    22.342,
    114.195
  ),
  location(
    "kwun-tong",
    ["觀塘", "观塘", "Kwun Tong"],
    ["觀塘", "观塘", "Kwun Tong"],
    22.313,
    114.225
  ),
  location(
    "kwai-tsing",
    ["葵青", "葵青", "Kwai Tsing"],
    ["青衣", "青衣", "Tsing Yi"],
    22.357,
    114.121
  ),
  location(
    "tsuen-wan",
    ["荃灣", "荃湾", "Tsuen Wan"],
    ["荃灣城門谷", "荃湾城门谷", "Tsuen Wan Shing Mun Valley"],
    22.372,
    114.115
  ),
  location("tuen-mun", ["屯門", "屯门", "Tuen Mun"], ["屯門", "屯门", "Tuen Mun"], 22.391, 113.977),
  location(
    "yuen-long",
    ["元朗", "元朗", "Yuen Long"],
    ["元朗公園", "元朗公园", "Yuen Long Park"],
    22.445,
    114.022
  ),
  location(
    "north",
    ["北區", "北区", "North"],
    ["打鼓嶺", "打鼓岭", "Ta Kwu Ling"],
    22.496,
    114.128
  ),
  location("tai-po", ["大埔", "大埔", "Tai Po"], ["大埔", "大埔", "Tai Po"], 22.451, 114.164),
  location("sha-tin", ["沙田", "沙田", "Sha Tin"], ["沙田", "沙田", "Sha Tin"], 22.383, 114.188),
  location(
    "sai-kung",
    ["西貢", "西贡", "Sai Kung"],
    ["將軍澳", "将军澳", "Tseung Kwan O"],
    22.315,
    114.26
  ),
  location(
    "islands",
    ["離島", "离岛", "Islands"],
    ["赤鱲角", "赤鱲角", "Chek Lap Kok"],
    22.289,
    113.941
  )
];

export function isLocationId(value: unknown): value is LocationId {
  return (
    value === DEFAULT_LOCATION_ID || HONG_KONG_LOCATION_IDS.includes(value as HongKongLocationId)
  );
}

export function findLocation(id: LocationId): HongKongLocation | null {
  return HONG_KONG_LOCATIONS.find((item) => item.id === id) ?? null;
}

export function locationCoordinates(id: LocationId): { latitude: number; longitude: number } {
  const selected = findLocation(id);
  return selected
    ? { latitude: selected.latitude, longitude: selected.longitude }
    : HONG_KONG_OBSERVATORY_COORDINATES;
}

export interface LocationTemperature {
  value: number | null;
  /** Name of the selected district, or null when showing the territory-wide default. */
  locationName: string | null;
}

export function selectLocationTemperature(
  current: Pick<CurrentWeather, "temperature" | "temperatures">,
  locationId: LocationId,
  language: Language
): LocationTemperature {
  const selected = findLocation(locationId);
  const station = selected?.temperatureStation[language];
  const reading = station
    ? (current.temperatures ?? []).find((item) => item.place === station)
    : undefined;
  if (selected && reading) {
    return { value: reading.value, locationName: selected.name[language] };
  }
  return { value: current.temperature, locationName: null };
}

function location(
  id: HongKongLocationId,
  [nameTc, nameSc, nameEn]: [string, string, string],
  [stationTc, stationSc, stationEn]: [string, string, string],
  latitude: number,
  longitude: number
): HongKongLocation {
  return {
    id,
    name: { tc: nameTc, sc: nameSc, en: nameEn },
    temperatureStation: { tc: stationTc, sc: stationSc, en: stationEn },
    latitude,
    longitude
  };
}
