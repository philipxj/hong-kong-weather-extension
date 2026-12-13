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
