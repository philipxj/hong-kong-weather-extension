import { DEFAULT_LOCATION_ID, type LocationId } from "../shared/hk-locations";
import { formatRainNowcastSummary, rainNowcastIsCurrent } from "../shared/rain-nowcast";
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

/**
 * Without a chosen district the nowcast samples only around the Observatory headquarters; name
 * the place (Tsim Sha Tsui) rather than "the Observatory", which reads like a district.
 */
const OBSERVATORY_AREA_PREFIX: Record<Language, string> = {
  tc: "尖沙咀一帶：",
  sc: "尖沙咀一带：",
  en: "Near Tsim Sha Tsui: "
};

/** The rain line's text, or null when it would say nothing useful: no current nowcast, or no rain. */
export function rainNowcastView(
  nowcast: RainNowcast | null | undefined,
  locationId: LocationId,
  language: Language,
  now: number
): string | null {
  if (!rainNowcastIsCurrent(nowcast, locationId, now)) return null;
  const summary = formatRainNowcastSummary(nowcast, language, now);
  if (!summary) return null;
  const prefix = locationId === DEFAULT_LOCATION_ID ? OBSERVATORY_AREA_PREFIX[language] : "";
  return `${prefix}${summary}`;
}
