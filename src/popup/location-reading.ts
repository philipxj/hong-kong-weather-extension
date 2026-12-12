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

const NOW_LABEL: Record<Language, string> = { tc: "現在", sc: "现在", en: "Now" };

export interface RainNowcastView {
  levels: number[];
  text: string;
  startLabel: string;
  /** Hong Kong clock time the last bar ends, e.g. "16:48". */
  endLabel: string;
}

/** The rain timeline, or null when it would say nothing useful: no current nowcast, or no rain. */
export function rainNowcastView(
  nowcast: RainNowcast | null | undefined,
  locationId: LocationId,
  language: Language,
  now: number
): RainNowcastView | null {
  if (!rainNowcastIsCurrent(nowcast, locationId, now)) return null;
  const summary = formatRainNowcastSummary(nowcast, language, now);
  if (!summary) return null;
  const steps = upcomingRainNowcastSteps(nowcast, now);
  const lastEnd = steps.at(-1)?.endTime ?? "";
  const prefix = locationId === DEFAULT_LOCATION_ID ? OBSERVATORY_AREA_PREFIX[language] : "";
  return {
    levels: steps.map((step) => rainNowcastLevel(step.rainfallMm)),
    text: `${prefix}${summary}`,
    startLabel: NOW_LABEL[language],
    endLabel: `${lastEnd.slice(8, 10)}:${lastEnd.slice(10, 12)}`
  };
}
