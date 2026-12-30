import {
  DEFAULT_LOCATION_ID,
  findLocation,
  type LocationId
} from "../shared/hk-locations";
import {
  formatRainNowcastSummary,
  rainNowcastIsCurrent
} from "../shared/rain-nowcast";
import type { Language, RainNowcast, WeatherData } from "../shared/types";

const TEMPERATURE_LABELS: Record<Language, { current: string; district: string }> = {
  tc: { current: "現時氣溫", district: "氣溫" },
  sc: { current: "现时气温", district: "气温" },
  en: { current: "Temperature", district: "temp" }
};

const SCOPE_COPY: Record<
  Language,
  {
    note: (station: string) => string;
    fallbackNote: (station: string) => string;
    temperatureTitle: (district: string, station: string) => string;
    fallbackTemperatureTitle: (district: string, station: string) => string;
    defaultTemperatureTitle: string;
    humidityTitle: (station: string) => string;
    uvTitle: (station: string) => string;
    territoryTitle: string;
  }
> = {
  tc: {
    note: (station) => `${station}站氣溫 · 濕度／紫外線為全港讀數`,
    fallbackNote: () => `氣溫為天文台總部後備讀數 · 濕度／紫外線為全港讀數`,
    temperatureTitle: (district, station) => `${district} 氣溫（${station} 氣象站讀數）`,
    fallbackTemperatureTitle: (district, station) =>
      `${district} 氣溫（${station} 氣象站暫無讀數，顯示香港天文台總部氣溫）`,
    defaultTemperatureTitle: "香港天文台總部氣溫",
    humidityTitle: (station) => `相對濕度為全港讀數，並非${station}站讀數`,
    uvTitle: (station) => `紫外線指數為全港讀數，並非${station}站讀數`,
    territoryTitle: "全港讀數"
  },
  sc: {
    note: (station) => `${station}站气温 · 湿度／紫外线为全港读数`,
    fallbackNote: () => `气温为天文台总部后备读数 · 湿度／紫外线为全港读数`,
    temperatureTitle: (district, station) => `${district} 气温（${station} 气象站读数）`,
    fallbackTemperatureTitle: (district, station) =>
      `${district} 气温（${station} 气象站暂无读数，显示香港天文台总部气温）`,
    defaultTemperatureTitle: "香港天文台总部气温",
    humidityTitle: (station) => `相对湿度为全港读数，并非${station}站读数`,
    uvTitle: (station) => `紫外线指数为全港读数，并非${station}站读数`,
    territoryTitle: "全港读数"
  },
  en: {
    note: (station) => `Temp: ${station} station · Humidity/UV: territory-wide`,
    fallbackNote: () => `Temp: HKO HQ fallback · Humidity/UV: territory-wide`,
    temperatureTitle: (district, station) =>
      `${district} temperature (${station} station reading)`,
    fallbackTemperatureTitle: (district, station) =>
      `${district} temperature (${station} station unavailable, showing HKO HQ temperature)`,
    defaultTemperatureTitle: "Hong Kong Observatory temperature",
    humidityTitle: (station) =>
      `Relative humidity is territory-wide, not from ${station} station`,
    uvTitle: (station) => `UV index is territory-wide, not from ${station} station`,
    territoryTitle: "Territory-wide reading"
  }
};

export interface ReadingScope {
  /** Compact footer note, or null when no district is selected. */
  note: string | null;
  temperatureTitle: string;
  humidityTitle: string;
  uvTitle: string;
}

/**
 * Makes clear which station supplied the temperature and which readings stay territory-wide.
 * `hasStationReading` false describes the HKO HQ fallback used when a station has no reading.
 */
export function readingScope(
  locationId: LocationId,
  language: Language,
  hasStationReading = true
): ReadingScope {
  const copy = SCOPE_COPY[language];
  const location = locationId === DEFAULT_LOCATION_ID ? null : findLocation(locationId);
  if (!location) {
    return {
      note: null,
      temperatureTitle: copy.defaultTemperatureTitle,
      humidityTitle: copy.territoryTitle,
      uvTitle: copy.territoryTitle
    };
  }
  const district = location.name[language];
  const station = location.temperatureStation[language];
  return {
    note: hasStationReading ? copy.note(station) : copy.fallbackNote(station),
    temperatureTitle: hasStationReading
      ? copy.temperatureTitle(district, station)
      : copy.fallbackTemperatureTitle(district, station),
    humidityTitle: copy.humidityTitle(station),
    uvTitle: copy.uvTitle(station)
  };
}

export function currentTemperatureLabel(locationName: string | null, language: Language): string {
  const labels = TEMPERATURE_LABELS[language];
  return locationName ? `${locationName} ${labels.district}` : labels.current;
}

/**
 * The rain line's text, or null when it would say nothing useful: no district chosen (the
 * default only samples around the Observatory), no current nowcast, or no rain.
 */
export function rainNowcastView(
  nowcast: RainNowcast | null | undefined,
  locationId: LocationId,
  language: Language,
  now: number
): string | null {
  if (locationId === DEFAULT_LOCATION_ID) return null;
  if (!rainNowcastIsCurrent(nowcast, locationId, now)) return null;
  return formatRainNowcastSummary(nowcast, language, now);
}

export interface RainNowcastResponseData {
  language: Language;
  rainNowcast?: RainNowcast | null;
}

export type RainNowcastResponse =
  | { ok: true; data: RainNowcastResponseData | null }
  | { ok: false }
  | null
  | undefined;

/**
 * Accepts a background nowcast response only if it belongs to the current selection generation,
 * district and language and is not stale. Prevents a slow response for a previous district from
 * overwriting the current district's rain line, and preserves dry/stale/error states.
 */
export function acceptRainNowcastResponse(
  current: WeatherData,
  response: RainNowcastResponse,
  locationId: LocationId,
  generation: number,
  currentGeneration: number,
  now: number
): WeatherData | null {
  if (generation !== currentGeneration || !response?.ok || !response.data) return null;
  const nowcast = response.data.rainNowcast;
  if (response.data.language !== current.language || !nowcast) return null;
  if (!rainNowcastIsCurrent(nowcast, locationId, now)) return null;
  return { ...current, rainNowcast: nowcast };
}
