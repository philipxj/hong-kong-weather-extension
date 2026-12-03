import { DEFAULT_LOCATION_ID, type LocationId } from "../shared/hk-locations";
import {
  formatRainNowcastSummary,
  rainNowcastIsCurrent,
  rainNowcastLevel,
  upcomingRainNowcastSteps
} from "../shared/rain-nowcast";
import type { Language, RainNowcast } from "../shared/types";

const TEMPERATURE_LABELS: Record<Language, { current: string; district: string }> = {
  tc: { current: "現時氣溫", district: "氣溫" },
  sc: { current: "现时气温", district: "气温" },
  en: { current: "Temperature", district: "temp" }
};

export function currentTemperatureLabel(locationName: string | null, language: Language): string {
  const labels = TEMPERATURE_LABELS[language];
  return locationName ? `${locationName} ${labels.district}` : labels.current;
}

/** Without a chosen district the nowcast samples only the Observatory area; say so. */
const OBSERVATORY_AREA_PREFIX: Record<Language, string> = {
  tc: "天文台一帶：",
  sc: "天文台一带：",
  en: "Near HKO: "
};

export interface RainNowcastView {
  levels: number[];
  text: string;
}

export function rainNowcastView(
  nowcast: RainNowcast | null | undefined,
  locationId: LocationId,
  language: Language,
  now: number
): RainNowcastView | null {
  if (!rainNowcastIsCurrent(nowcast, locationId, now)) return null;
  const prefix = locationId === DEFAULT_LOCATION_ID ? OBSERVATORY_AREA_PREFIX[language] : "";
  return {
    levels: upcomingRainNowcastSteps(nowcast, now).map((step) => rainNowcastLevel(step.rainfallMm)),
    text: `${prefix}${formatRainNowcastSummary(nowcast, language, now)}`
  };
}
