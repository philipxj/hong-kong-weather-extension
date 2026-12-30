import type { LocationId } from "./hk-locations";

export type Language = "tc" | "en" | "sc";
export type BadgeMode = "auto" | "temperature" | "humidity" | "warning" | "off";
export type RadarRangeKm = 256 | 128 | 64;
export type NotificationWarningCategory =
  | "rain-amber"
  | "rain-red"
  | "rain-black"
  | "typhoon"
  | "thunderstorm"
  | "heat"
  | "cold"
  | "landslip"
  | "flooding"
  | "monsoon"
  | "frost"
  | "fire"
  | "tsunami"
  | "other";

export type BadgeWarningCategory = Exclude<NotificationWarningCategory, "other">;

export interface Settings {
  language: Language;
  notifyIssued: boolean;
  notifyCancelled: boolean;
  notifyExtended: boolean;
  notifyUpdated: boolean;
  notifyWarningCategories: NotificationWarningCategory[];
  badgeWarningCategories: BadgeWarningCategory[];
  badgeMode: BadgeMode;
  location: LocationId;
  notifyRainNowcast: boolean;
  defaultRadarRangeKm: RadarRangeKm;
  currentRefreshMinutes: number;
  warningCheckMinutes: number;
}

export interface WeatherError {
  message: string;
  at?: string;
}

export type WeatherSliceName = "current" | "forecast" | "warnings" | "tropicalCyclones";

export interface WeatherSliceState {
  fetchedAt: string | null;
  stale: boolean;
  error: WeatherError | null;
}

export type WeatherSliceStates = Record<WeatherSliceName, WeatherSliceState>;

export interface StationReading {
  place: string;
  value: number;
}

export interface CurrentWeather {
  temperature: number | null;
  /** Every station temperature from rhrread; absent in caches written before 0.1.13. */
  temperatures?: StationReading[];
  humidity: number | null;
  /** Station name for the territory-wide humidity reading, when supplied. */
  humidityPlace?: string;
  humidities?: StationReading[];
  uvIndex: number | string | null;
  uvDesc: string;
  rainfall: number | null;
  icon: number | string | null;
  tips: string[];
  warningMessages: string[];
  forecast: string;
  warningSummary: string;
}

export interface ForecastDay {
  date: string;
  weekday: string;
  icon: number | string | null;
  minTemp: number | null;
  maxTemp: number | null;
  humidity: string;
  text: string;
  wind: string;
}

export type WarningType =
  | "rain-amber"
  | "rain-red"
  | "rain-black"
  | "typhoon"
  | "thunderstorm"
  | "landslip"
  | "flooding"
  | "monsoon"
  | "frost"
  | "fire-yellow"
  | "fire-red"
  | "heat"
  | "cold"
  | "tsunami"
  | "other";

export interface WeatherWarning {
  code: string;
  type: WarningType;
  name: string;
  badge: string;
  priority: number;
  issueTime: string;
  updateTime: string;
  expireTime: string;
  contents: string;
}

export interface WarningInfo {
  code: string;
  name: string;
  contents: string;
  issueTime: string;
  updateTime: string;
  expireTime: string;
}

export interface TropicalCyclone {
  id: string;
  name: string;
  englishName?: string;
  chineseName?: string;
  classification: string | null;
  observedAtHkt: string | null;
  latitude: number | null;
  longitude: number | null;
  maxWindKmh: number | null;
  distanceKm: number | null;
  directionFromHongKong: string | null;
  description: string;
  trackMapUrl: string;
  trackUrl: string;
}

/** Official general situation supplied by HKO's nine-day forecast (fnd), not current observations. */
export interface ForecastOverview {
  generalSituation: string;
  updateTime: string;
}

export interface WeatherData {
  language: Language;
  fetchedAt: string;
  stale: boolean;
  error: WeatherError | null;
  current: CurrentWeather;
  forecast: ForecastDay[];
  forecastOverview?: ForecastOverview | null;
  tropicalCyclones: TropicalCyclone[];
  warnings: WeatherWarning[];
  warningInfo: WarningInfo[];
  rainNowcast?: RainNowcast | null;
  sliceStates?: WeatherSliceStates;
}

export interface RainNowcastStep {
  /** HKO time stamp (YYYYMMDDHHmm, Hong Kong time) at the end of the half hour. */
  endTime: string;
  rainfallMm: number;
}

export interface RainNowcast {
  locationId: LocationId;
  /** HKO time stamp (YYYYMMDDHHmm, Hong Kong time) of the nowcast run. */
  updatedAt: string;
  fetchedAt: string;
  steps: RainNowcastStep[];
  /** True once a rain alert has been sent for the wet spell this nowcast belongs to. */
  alerted?: boolean;
}

export type ImageryType = "radar" | "lightning";
