import {
  getHourlyForecastWindow,
  HOUR_MS,
  hourlyStationForLocation,
  type HourlyForecast,
  type HourlyForecastHour,
  type HourlyStation
} from "../shared/hourly-forecast";
import { browserApi } from "../shared/browser-api";
import { hkoPageUrl } from "../shared/hko-links";
import { createInFlightTaskRunner } from "../shared/in-flight-task";
import {
  DEFAULT_IMAGERY_CACHE_TTL_MS,
  getImageryUrlsWithCache,
  getStoredImageryUrls
} from "../shared/imagery-cache";
import { fetchHko } from "../shared/hko-request";
import {
  formatSatelliteObservedAt,
  isSatelliteStale,
  parseSatelliteMetadata,
  parseSatelliteObservation,
  satelliteFilename,
  satelliteFrameUrls,
  SATELLITE_METADATA_URL
} from "../shared/satellite";
import {
  warningSignalIconAssetPath,
  warningSignalText,
  weatherIconAssetPath
} from "../shared/local-weather-assets";
import { weatherScene } from "./weather-scene";
import { weatherCaption } from "./weather-caption";
import {
  DEFAULT_SETTINGS,
  getCachedWeather,
  getSettings,
  getSignalWarnings,
  selectPrimaryTropicalCyclone,
  tropicalCycloneDirectionLabel
} from "../shared/weather-service";
import type {
  ForecastDay,
  ImageryType,
  Language,
  RadarRangeKm,
  Settings,
  TropicalCyclone,
  WeatherData,
  WeatherWarning
} from "../shared/types";
import { formatSpecialWeatherTips } from "./special-weather";
import { formatHongKongTime, millisecondsUntilNextMinute } from "./hong-kong-time";
import { loadImageryProgressively } from "./imagery-loader";
import { selectImagerySnapshots } from "./imagery-snapshots";
import { sidePanelFullTitle, sidePanelTabTitle } from "./imagery-tabs";
import { compactRadarRangeLabel } from "./radar-range-label";
import {
  acceptRainNowcastResponse,
  rainNowcastView,
  readingScope
} from "./location-reading";
import { createLocationSelector } from "./location-selector";
import { DEFAULT_LOCATION_ID, selectLocationTemperature } from "../shared/hk-locations";
import type { CurrentWind } from "../shared/wind";

// Hourly forecast rendering and localized controls share the popup rendering owner.
const HOURLY_VISIBLE_HOURS = 7;
const HOURLY_LOCALES = { tc: "zh-Hant-HK", sc: "zh-Hans-HK", en: "en-HK" };
const HOURLY_COPY = {
  tc: {
    title: "逐小時預報",
    range: "未來24小時",
    source: "來源：香港天文台自動分區天氣預報 · © 香港特區政府",
    previous: "較早3小時",
    next: "較後3小時",
    unavailable: "暫無此氣象站的逐小時預報",
    temperature: "預測氣溫",
    humidity: "預測相對濕度",
    weather: "預測天氣",
    current: "現時小時",
    fine: "晚間大致天晴",
    cloudy: "晚間大致多雲"
  },
  sc: {
    title: "逐小时预报",
    range: "未来24小时",
    source: "来源：香港天文台自动分区天气预报 · © 香港特区政府",
    previous: "较早3小时",
    next: "较后3小时",
    unavailable: "暂无此气象站的逐小时预报",
    temperature: "预测气温",
    humidity: "预测相对湿度",
    weather: "预测天气",
    current: "当前小时",
    fine: "晚间大致天晴",
    cloudy: "晚间大致多云"
  },
  en: {
    title: "Hourly forecast",
    range: "Next 24 hours",
    source: "Source: HKO Automatic Regional Weather Forecast · © HKSAR Government",
    previous: "Previous 3 hours",
    next: "Next 3 hours",
    unavailable: "Hourly forecast unavailable for this station",
    temperature: "Forecast temperature",
    humidity: "Forecast relative humidity",
    weather: "Forecast weather",
    current: "Current hour",
    fine: "Mainly fine night",
    cloudy: "Mainly cloudy night"
  }
};

const HOURLY_SVG_NS = "http://www.w3.org/2000/svg";

function createHourlySvg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {}
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(HOURLY_SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}

function formatHourlyDate(time: number, language: Language, withWeekday = true): string {
  return new Intl.DateTimeFormat(HOURLY_LOCALES[language], {
    timeZone: "Asia/Hong_Kong",
    month: "numeric",
    day: "numeric",
    ...(withWeekday ? { weekday: "short" } : {})
  }).format(time);
}

function formatHourlyTime(time: number): string {
  return new Intl.DateTimeFormat("en-HK", {
    timeZone: "Asia/Hong_Kong",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(time);
}

function formatHourlyTemperature(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 10) / 10}°C`;
}

function formatHourlyHumidity(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 10) / 10}%`;
}

function hourlyIconCaption(hour: HourlyForecastHour, language: Language): string {
  const icon = hour.icon;
  if (icon === null) return "—";
  if ([702, 712, 722, 742, 752].includes(icon)) return HOURLY_COPY[language].fine;
  if ([701, 711, 721, 741, 751].includes(icon)) return HOURLY_COPY[language].cloudy;
  return weatherCaption(icon, language) || "—";
}

/** Live OCF has additional night codes absent from bundled icons. Render a generic
 * night/cloud pictogram for the documented condition, without inventing moon phase. */
function hourlyWeatherIcon(
  hour: HourlyForecastHour,
  language: Language
): HTMLElement | SVGSVGElement {
  const path = weatherIconAssetPath(hour.icon);
  if (path) {
    const image = document.createElement("img");
    image.className = "hourly-weather-icon";
    image.src = browserApi.runtime.getUrl(path);
    image.alt = "";
    image.draggable = false;
    return image;
  }
  if (hour.icon !== null && hour.icon > 700) {
    const icon = createHourlySvg("svg", {
      viewBox: "0 0 32 32",
      "aria-hidden": "true",
      class: "hourly-weather-icon"
    });
    icon.append(
      createHourlySvg("path", { d: "M19 2a11 11 0 1 0 10 15A10 10 0 0 1 19 2Z", fill: "#edc55c" })
    );
    icon.append(
      createHourlySvg("path", {
        d: "M4 26a5 5 0 0 1 1-10 8 8 0 0 1 15 2 5 5 0 0 1 0 10H7Z",
        fill: "#dcebf5",
        stroke: "#537b9a",
        "stroke-width": 1.6
      })
    );
    // Mainly cloudy nights use a larger cloud, not a guessed lunar phase.
    if (hour.icon % 10 === 1) {
      icon.append(
        createHourlySvg("path", {
          d: "M12 26a5 5 0 0 1 1-10 7 7 0 0 1 13 3 4.5 4.5 0 0 1 0 9H15Z",
          fill: "#cbdfea",
          stroke: "#537b9a",
          "stroke-width": 1.2
        })
      );
    }
    icon.setAttribute("aria-label", hourlyIconCaption(hour, language));
    return icon;
  }
  const missing = document.createElement("span");
  missing.className = "hourly-weather-icon hourly-missing";
  missing.textContent = "—";
  return missing;
}

function renderHourlyChart(hours: HourlyForecastHour[], columns: number): SVGSVGElement {
  const chart = createHourlySvg("svg", {
    class: "hourly-chart",
    viewBox: `0 0 ${columns * 100} 60`,
    preserveAspectRatio: "none",
    "aria-hidden": "true"
  });
  const temperatures = hours.flatMap((hour) =>
    hour.temperature === null ? [] : [hour.temperature]
  );
  const low = Math.min(...temperatures);
  const high = Math.max(...temperatures);
  const spread = Math.max(3, high - low);
  const points = hours.map((hour, index) =>
    hour.temperature === null
      ? null
      : {
          x: index * 100 + 50,
          y: 42 - (20 * (hour.temperature - low)) / spread,
          time: hour.time,
          value: hour.temperature
        }
  );
  const defs = createHourlySvg("defs");
  const gradient = createHourlySvg("linearGradient", {
    id: "hourly-temperature-fill",
    x1: "0%",
    y1: "0%",
    x2: "0%",
    y2: "100%"
  });
  gradient.append(
    createHourlySvg("stop", { offset: "0%", "stop-color": "#63adea", "stop-opacity": ".36" }),
    createHourlySvg("stop", { offset: "100%", "stop-color": "#63adea", "stop-opacity": "0" })
  );
  defs.append(gradient);
  chart.append(defs);

  let segment: NonNullable<(typeof points)[number]>[] = [];
  function flush(): void {
    const start = segment[0];
    const end = segment.at(-1);
    if (start && end && segment.length > 1) {
      const d = segment.map(({ x, y }, i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");
      chart.append(
        createHourlySvg("path", {
          d: `${d} L${end.x} 60 L${start.x} 60 Z`,
          fill: "url(#hourly-temperature-fill)"
        }),
        createHourlySvg("path", { d, class: "hourly-temperature-line" })
      );
    }
    segment = [];
  }
  for (const point of points) {
    if (!point || (segment.length && point.time - segment.at(-1)!.time !== HOUR_MS)) flush();
    if (point) segment.push(point);
  }
  flush();
  for (const [index, point] of points.entries()) {
    const label = createHourlySvg("text", {
      x: index * 100 + 50,
      y: point ? point.y - 8 : 30,
      class: "hourly-temperature-label"
    });
    label.textContent = point ? formatHourlyTemperature(point.value) : "—";
    chart.append(label);
    if (point)
      chart.append(
        createHourlySvg("circle", {
          cx: point.x,
          cy: point.y,
          r: 3.5,
          class: "hourly-temperature-dot"
        })
      );
  }
  return chart;
}

function renderHourlyColumn(
  hour: HourlyForecastHour,
  language: Language,
  now: number,
  columns: number
): HTMLElement {
  const col = document.createElement("div");
  const localized = HOURLY_COPY[language];
  const current = hour.time === Math.floor(now / HOUR_MS) * HOUR_MS;
  col.className = "hourly-column";
  col.style.flexBasis = `${100 / columns}%`;
  col.dataset.time = String(hour.time);
  if (current) col.classList.add("is-current-hour");
  if (formatHourlyTime(hour.time) === "00:00") col.classList.add("is-new-day");
  col.setAttribute("role", "listitem");
  col.setAttribute(
    "aria-label",
    [
      formatHourlyDate(hour.time, language),
      formatHourlyTime(hour.time),
      current ? localized.current : "",
      `${localized.temperature}: ${formatHourlyTemperature(hour.temperature)}`,
      `${localized.weather}: ${hourlyIconCaption(hour, language)}`,
      `${localized.humidity}: ${formatHourlyHumidity(hour.humidity)}`
    ]
      .filter(Boolean)
      .join(", ")
  );
  const time = document.createElement("span");
  time.className = "hourly-time";
  time.textContent = formatHourlyTime(hour.time);
  if (formatHourlyTime(hour.time) === "00:00") time.title = formatHourlyDate(hour.time, language);
  const icon = hourlyWeatherIcon(hour, language);
  const humidity = document.createElement("span");
  humidity.className = "hourly-humidity";
  const drop = createHourlySvg("svg", {
    class: "hourly-droplet",
    viewBox: "0 0 12 16",
    "aria-hidden": "true"
  });
  drop.append(createHourlySvg("path", { d: "M6 0C4 4 0 8 0 11a6 5 0 0 0 12 0C12 8 8 4 6 0Z" }));
  humidity.append(drop, document.createTextNode(formatHourlyHumidity(hour.humidity)));
  // All visible pieces move inside the same scroll track. Accessible name carries
  // temperature from the visual HOURLY_SVG_NS, which is hidden from assistive technology.
  col.append(time, icon, humidity);
  return col;
}

class HourlyStrip {
  private initialized = false;
  private forecast: HourlyForecast | null = null;
  private station: HourlyStation | null = null;
  private language: Language = "tc";
  private hours: HourlyForecastHour[] = [];
  private renderKey = "";
  private lastTarget: number | null = null;
  private drag: { pointer: number; x: number; left: number; moved: boolean } | null = null;
  private readonly title: HTMLElement;
  private readonly date: HTMLElement;
  private readonly range: HTMLElement;
  private readonly source: HTMLElement;
  private readonly message: HTMLElement;
  private readonly viewport: HTMLElement;
  private readonly track: HTMLElement;
  private readonly previous: HTMLButtonElement;
  private readonly next: HTMLButtonElement;

  constructor(private readonly section: HTMLElement) {
    this.title = this.find("#hourly-title");
    this.date = this.find("#hourly-date");
    this.range = this.find("#hourly-range");
    this.source = this.find("#hourly-source");
    this.message = this.find("#hourly-unavailable");
    this.viewport = this.find("#hourly-viewport");
    this.track = this.find("#hourly-track");
    this.previous = this.find<HTMLButtonElement>("#hourly-previous");
    this.next = this.find<HTMLButtonElement>("#hourly-next");
    this.previous.addEventListener("click", () => this.move(-3));
    this.next.addEventListener("click", () => this.move(3));
    this.viewport.addEventListener("scroll", () => {
      this.updateControls();
      if (
        this.lastTarget !== null &&
        Math.abs(this.viewport.scrollLeft - this.lastTarget * this.columnWidth()) <= 1
      )
        this.lastTarget = null;
    });
    this.viewport.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      this.move(event.key === "ArrowLeft" ? -1 : 1);
    });
    this.viewport.addEventListener(
      "wheel",
      (event) => {
        this.lastTarget = null;
        if (event.shiftKey && event.deltaY && !event.deltaX) {
          event.preventDefault();
          const multiplier =
            event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.viewport.clientWidth : 1;
          // Shift-wheel moves by at least one whole hour even on physical wheel notches.
          this.move(
            Math.sign(event.deltaY) *
              Math.max(1, Math.round(Math.abs(event.deltaY * multiplier) / this.columnWidth()))
          );
        }
      },
      { passive: false }
    );
    this.viewport.addEventListener("pointerdown", (event) => {
      this.lastTarget = null;
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      this.drag = {
        pointer: event.pointerId,
        x: event.clientX,
        left: this.viewport.scrollLeft,
        moved: false
      };
      this.viewport.setPointerCapture(event.pointerId);
    });
    this.viewport.addEventListener("pointermove", (event) => {
      if (!this.drag || event.pointerId !== this.drag.pointer) return;
      const distance = event.clientX - this.drag.x;
      if (Math.abs(distance) < 4 && !this.drag.moved) return;
      event.preventDefault();
      this.drag.moved = true;
      this.viewport.classList.add("is-dragging");
      this.viewport.scrollLeft = this.drag.left - distance;
    });
    const endDrag = (event: PointerEvent) => {
      if (!this.drag || event.pointerId !== this.drag.pointer) return;
      const moved = this.drag.moved;
      const target = this.index();
      this.drag = null;
      this.viewport.classList.remove("is-dragging");
      if (this.viewport.hasPointerCapture(event.pointerId))
        this.viewport.releasePointerCapture(event.pointerId);
      if (moved) this.goTo(target);
    };
    this.viewport.addEventListener("pointerup", endDrag);
    this.viewport.addEventListener("pointercancel", endDrag);
    this.viewport.addEventListener("lostpointercapture", endDrag);
    new ResizeObserver(() => this.updateControls()).observe(this.viewport);
  }

  set(
    forecast: HourlyForecast | null,
    station: HourlyStation | null,
    language: Language,
    now = Date.now()
  ): void {
    this.initialized = true;
    this.forecast = forecast?.stationCode === station?.code ? forecast : null;
    this.station = station;
    this.language = language;
    this.tick(now);
  }

  tick(now = Date.now()): void {
    if (!this.initialized) return;
    const hours = this.forecast ? getHourlyForecastWindow(this.forecast, now) : [];
    const localized = HOURLY_COPY[this.language];
    const key = JSON.stringify([
      this.station?.code,
      this.forecast?.issuedAt,
      this.language,
      hours,
      Math.floor(now / HOUR_MS)
    ]);
    if (key === this.renderKey) return;
    const firstTime = this.hours[this.index()]?.time;
    const sameStation = this.section.dataset.station === this.station?.code;
    this.renderKey = key;
    this.hours = hours;
    this.section.dataset.station = this.station?.code ?? "";
    this.section.hidden = false;
    const available = hours.some(
      (hour) => hour.temperature !== null || hour.humidity !== null || hour.icon !== null
    );
    document.documentElement.classList.add("hourly-popup");
    document.documentElement.classList.toggle("hourly-popup-unavailable", !available);
    this.section.classList.toggle("hourly-unavailable", !available);
    this.title.textContent = localized.title;
    this.range.textContent = localized.range;
    this.message.textContent = localized.unavailable;
    this.message.hidden = available;
    this.viewport.hidden = !available;
    this.date.hidden = !available;
    this.range.hidden = !available;
    this.previous.hidden = !available;
    this.next.hidden = !available;
    this.source.hidden = !available;
    this.previous.setAttribute("aria-label", localized.previous);
    this.next.setAttribute("aria-label", localized.next);
    this.viewport.setAttribute("aria-label", localized.title);
    this.source.textContent = `${this.station?.label[this.language] ?? ""} · ${localized.source}`;
    this.track.replaceChildren();
    this.lastTarget = null;
    if (!available) return;
    const columns = Math.max(HOURLY_VISIBLE_HOURS, hours.length);
    this.track.style.width = `${(columns / HOURLY_VISIBLE_HOURS) * 100}%`;
    this.track.append(
      ...hours.map((hour) => renderHourlyColumn(hour, this.language, now, columns)),
      renderHourlyChart(hours, columns)
    );
    const preservedIndex =
      sameStation && firstTime !== undefined
        ? hours.findIndex((hour) => hour.time === firstTime)
        : -1;
    this.viewport.scrollLeft =
      Math.max(0, Math.min(this.maxIndex(), preservedIndex)) * this.columnWidth();
    this.updateControls();
  }

  private find<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = this.section.querySelector<T>(selector);
    if (!element) throw new Error(`Missing hourly forecast control: ${selector}`);
    return element;
  }

  private columnWidth(): number {
    return this.viewport.clientWidth / HOURLY_VISIBLE_HOURS || 1;
  }
  private maxIndex(): number {
    return Math.max(0, this.hours.length - HOURLY_VISIBLE_HOURS);
  }
  private index(): number {
    return Math.min(
      this.maxIndex(),
      Math.max(0, Math.round(this.viewport.scrollLeft / this.columnWidth()))
    );
  }
  private move(delta: number): void {
    this.goTo((this.lastTarget ?? this.index()) + delta);
  }

  private goTo(index: number): void {
    this.lastTarget = Math.min(this.maxIndex(), Math.max(0, index));
    this.viewport.scrollTo({
      left: this.lastTarget * this.columnWidth(),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
    });
    this.updateControls();
  }

  private updateControls(): void {
    if (this.viewport.hidden || !this.hours.length) return;
    const start = this.index();
    const first = this.hours[start]!;
    const last = this.hours[Math.min(start + HOURLY_VISIBLE_HOURS - 1, this.hours.length - 1)]!;
    const firstDate = formatHourlyDate(first.time, this.language);
    const lastDate = formatHourlyDate(last.time, this.language);
    this.date.textContent = firstDate === lastDate ? firstDate : `${firstDate} – ${lastDate}`;
    this.previous.disabled = this.viewport.scrollLeft <= 1;
    this.next.disabled =
      this.viewport.scrollLeft >= this.viewport.scrollWidth - this.viewport.clientWidth - 1;
  }
}

type WarningSignalClass = WeatherWarning["type"];
type SidePanelType = ImageryType | "typhoon";

type RefreshWeatherResponse = { ok: true; data: WeatherData } | { ok: false; error: string };
type RefreshRainNowcastResponse = { ok: true; data: WeatherData | null } | { ok: false };

interface PopupState {
  data: WeatherData | null;
  settings: Settings | null;
  updating: boolean;
  wind: CurrentWind | null;
}

interface ImageryItem {
  fallbackUrl: string;
  imageUrl?: string;
  ranges?: ImageryRangeImages[];
  selectedIndex?: number;
  selectedRangeId?: RadarRangeId;
}

type RadarRangeId = "range0" | "range1" | "range2";

interface ImageryRangeImages {
  id: RadarRangeId;
  label: string;
  urls: string[];
}

const state: PopupState = {
  data: null,
  settings: null,
  updating: false,
  wind: null
};
const runImageryLoad = createInFlightTaskRunner<void>();
const runSatelliteMetadata = createInFlightTaskRunner<string[]>();
let satelliteLoadState: "idle" | "loading" | "ready" | "error" = "idle";

const HKO_ROOT = "https://www.hko.gov.hk";
const RADAR_LIST_URL = `${HKO_ROOT}/wxinfo/radars/temp_json/nradar_img.json`;
const LIGHTNING_SCRIPT_URL = `${HKO_ROOT}/wxinfo/llis/llisradar/radar-image.js`;
const LIGHTNING_IMAGE_ROOT = `${HKO_ROOT}/wxinfo/llis/llisradar/images`;
const RADAR_RANGE_LABELS: Record<RadarRangeId, string> = {
  range0: "256km",
  range1: "128km",
  range2: "64km"
};
const VISIBLE_RADAR_RANGE_IDS: RadarRangeId[] = ["range0", "range1", "range2"];
const RADAR_RANGE_IDS_BY_KM: Record<RadarRangeKm, RadarRangeId> = {
  256: "range0",
  128: "range1",
  64: "range2"
};
/** Satellite is loaded on demand only; it is never part of progressive eager refresh. */
const EAGER_OTHER_IMAGERY_TYPES: ImageryType[] = ["radar", "lightning"];
const WEATHER_TITLE_MAX_FONT_SIZE = 40;
const WEATHER_TITLE_MIN_FONT_SIZE = 24;
const IMAGERY_STEP_FEEDBACK_MS = 360;
const IMAGERY_TOAST_MS = 1600;
const IMAGERY_STEP_HINT_STORAGE_KEY = "imageryStepHintDismissed";
const RAIN_DISTRICT_PROMPT_STORAGE_KEY = "rainDistrictPromptDismissed";
const IMAGERY: Record<ImageryType, ImageryItem> = {
  radar: {
    fallbackUrl: `${HKO_ROOT}/wxinfo/intersat/misc_images/icon_radar_tc.gif`,
    imageUrl: `${HKO_ROOT}/wxinfo/intersat/misc_images/icon_radar_tc.gif`
  },
  lightning: {
    fallbackUrl: `${HKO_ROOT}/en/wxinfo/intersat/misc_images/images/icon_radar_lightn_tc.gif`
  },
  satellite: {
    fallbackUrl: ""
  }
};
const COPY: Record<
  Language,
  {
    cacheNote: string;
    collapseImagery: string;
    expandImagery: string;
    fallbackWeather: string;
    forecastEmpty: string;
    forecastHumidity: string;
    humidityUnavailable: string;
    humidity: string;
    imageryExpandHint: string;
    imageryPreviewAction: string;
    imageryRetry: string;
    lastUpdated: string;
    loadingFailed: string;
    loadingSatellite: string;
    noWarningSignals: string;
    rainDistrictPrompt: string;
    rainDistrictPromptDismiss: string;
    noWeatherTips: string;
    imageryTimePrefix: string;
    radarRangeSuffix: string;
    radarSnapshot: string;
    satelliteAttribution: string;
    satelliteStale: string;
    settings: string;
    specialWeather: string;
    temperatureUnit: string;
    tropicalCyclone: string;
    tropicalCycloneTrack: string;
    tropicalCycloneTrackMap: string;
    tropicalCycloneTrackMapClose: string;
    tropicalCycloneTrackMapFailed: string;
    tropicalCycloneTrackMapLoading: string;
    tropicalCycloneTrackMapRetry: string;
    unableToLoad: string;
    updateFailed: string;
    updating: string;
    uvIndex: string;
    wind: string;
    windStationLabel: string;
    warning: string;
  }
> = {
  tc: {
    cacheNote: "快取資料",
    collapseImagery: "縮小",
    expandImagery: "放大",
    fallbackWeather: "香港天氣",
    forecastEmpty: "沒有九天天氣預報資料。",
    forecastHumidity: "相對濕度",
    humidityUnavailable: "未有資料",
    humidity: "相對濕度",
    imageryExpandHint: "連按圖像放大",
    imageryPreviewAction: "天氣圖像預覽，按左右方向鍵轉圖，按 Enter 放大或縮小",
    imageryRetry: "重試",
    lastUpdated: "更新",
    loadingFailed: "未能載入",
    loadingSatellite: "載入衛星雲圖中...",
    noWarningSignals: "沒有警告信號",
    rainDistrictPrompt: "設定地區以顯示降雨預報 ›",
    rainDistrictPromptDismiss: "不再顯示",
    noWeatherTips: "沒有生效提示",
    imageryTimePrefix: "時間",
    radarRangeSuffix: "公里",
    radarSnapshot: "雷達圖",
    satelliteAttribution: "香港天文台衛星雲圖 · © 香港特區政府",
    satelliteStale: "過舊",
    settings: "設定",
    specialWeather: "特別天氣提示",
    temperatureUnit: "度",
    tropicalCyclone: "熱帶氣旋",
    tropicalCycloneTrack: "詳情",
    tropicalCycloneTrackMap: "路徑圖",
    tropicalCycloneTrackMapClose: "關閉",
    tropicalCycloneTrackMapFailed: "未能載入路徑圖",
    tropicalCycloneTrackMapLoading: "載入路徑圖中...",
    tropicalCycloneTrackMapRetry: "重新載入",
    unableToLoad: "未能載入天氣資料，亦沒有可用快取。",
    updateFailed: "更新失敗，正顯示快取資料。",
    updating: "更新中...",
    uvIndex: "紫外線指數",
    wind: "風向／風速",
    windStationLabel: "風（{station}）",
    warning: "警告"
  },
  sc: {
    cacheNote: "快取资料",
    collapseImagery: "缩小",
    expandImagery: "放大",
    fallbackWeather: "香港天气",
    forecastEmpty: "没有九天天气预报资料。",
    forecastHumidity: "相对湿度",
    humidityUnavailable: "未有资料",
    humidity: "相对湿度",
    imageryExpandHint: "连按图像放大",
    imageryPreviewAction: "天气图像预览，按左右方向键转图，按 Enter 放大或缩小",
    imageryRetry: "重试",
    lastUpdated: "更新",
    loadingFailed: "未能载入",
    loadingSatellite: "载入卫星云图中...",
    noWarningSignals: "没有警告信号",
    rainDistrictPrompt: "设置地区以显示降雨预报 ›",
    rainDistrictPromptDismiss: "不再显示",
    noWeatherTips: "没有生效提示",
    imageryTimePrefix: "时间",
    radarRangeSuffix: "公里",
    radarSnapshot: "雷达图",
    satelliteAttribution: "香港天文台卫星云图 · © 香港特区政府",
    satelliteStale: "过期",
    settings: "设定",
    specialWeather: "特别天气提示",
    temperatureUnit: "度",
    tropicalCyclone: "热带气旋",
    tropicalCycloneTrack: "详情",
    tropicalCycloneTrackMap: "路径图",
    tropicalCycloneTrackMapClose: "关闭",
    tropicalCycloneTrackMapFailed: "未能载入路径图",
    tropicalCycloneTrackMapLoading: "载入路径图中...",
    tropicalCycloneTrackMapRetry: "重新载入",
    unableToLoad: "未能载入天气资料，亦没有可用快取。",
    updateFailed: "更新失败，正显示快取资料。",
    updating: "更新中...",
    uvIndex: "紫外线指数",
    wind: "风向／风速",
    windStationLabel: "风（{station}）",
    warning: "警告"
  },
  en: {
    cacheNote: "Cached data",
    collapseImagery: "Collapse",
    expandImagery: "Expand",
    fallbackWeather: "Hong Kong Weather",
    forecastEmpty: "No forecast data available.",
    forecastHumidity: "Relative humidity",
    humidityUnavailable: "Unavailable",
    humidity: "Humidity",
    imageryExpandHint: "Double-click image to expand",
    imageryPreviewAction:
      "Weather imagery preview. Press Left or Right Arrow to change image, Enter to expand or collapse.",
    imageryRetry: "Retry",
    lastUpdated: "Updated",
    loadingFailed: "Unable to load",
    loadingSatellite: "Loading satellite imagery...",
    noWarningSignals: "No warning signals",
    rainDistrictPrompt: "Choose a district to see rain forecasts ›",
    rainDistrictPromptDismiss: "Don't show again",
    noWeatherTips: "No active notice",
    imageryTimePrefix: "Time",
    radarRangeSuffix: "km",
    radarSnapshot: "Radar snapshot",
    satelliteAttribution: "HKO satellite imagery · © HKSAR Government",
    satelliteStale: "Stale",
    settings: "Settings",
    specialWeather: "Special Weather Tips",
    temperatureUnit: "°C",
    tropicalCyclone: "Tropical Cyclone",
    tropicalCycloneTrack: "Detail",
    tropicalCycloneTrackMap: "Track Map",
    tropicalCycloneTrackMapClose: "Close",
    tropicalCycloneTrackMapFailed: "Unable to load track map",
    tropicalCycloneTrackMapLoading: "Loading track map...",
    tropicalCycloneTrackMapRetry: "Retry",
    unableToLoad: "Unable to load weather data and no cache is available.",
    updateFailed: "Update failed. Showing cached data.",
    updating: "Updating...",
    uvIndex: "UV Index",
    wind: "Wind",
    windStationLabel: "Wind ({station})",
    warning: "Warning"
  }
};

const els = {
  shell: query<HTMLElement>(".popup-shell"),
  loading: query<HTMLElement>("#loading"),
  content: query<HTMLElement>("#content"),
  updating: query<HTMLElement>("#updating"),
  error: query<HTMLElement>("#error"),
  cacheNote: query<HTMLElement>("#cache-note"),
  hongKongTime: query<HTMLElement>("#hong-kong-time"),
  lastUpdated: query<HTMLElement>("#last-updated"),
  weatherIcon: query<HTMLImageElement>("#weather-icon"),
  topTemp: query<HTMLElement>("#top-temp"),
  topHumidity: query<HTMLElement>("#top-humidity"),
  topUvValue: query<HTMLElement>("#top-uv-value"),
  topUvDesc: query<HTMLElement>("#top-uv-desc"),
  topSummary: query<HTMLElement>("#top-summary"),
  labelCurrentTemp: query<HTMLButtonElement>("#label-current-temp"),
  districtSelectorMenu: query<HTMLElement>("#district-selector-menu"),
  readingScopeNote: query<HTMLElement>("#reading-scope-note"),
  rainNowcast: query<HTMLElement>("#rain-nowcast"),
  rainDistrictPrompt: query<HTMLElement>("#rain-district-prompt"),
  rainDistrictPromptOpen: query<HTMLButtonElement>("#rain-district-prompt-open"),
  rainDistrictPromptDismiss: query<HTMLButtonElement>("#rain-district-prompt-dismiss"),
  labelHumidity: query<HTMLElement>("#label-humidity"),
  labelUv: query<HTMLElement>("#label-uv"),
  windReading: query<HTMLElement>("#wind-reading"),
  labelWind: query<HTMLElement>("#label-wind"),
  topWindDirection: query<HTMLElement>("#top-wind-direction"),
  topWindSpeed: query<HTMLElement>("#top-wind-speed"),
  topWindUnit: query<HTMLElement>("#top-wind-unit"),
  warningCount: query<HTMLElement>("#warning-count"),
  warningSignalRow: query<HTMLElement>("#warning-signal-row"),
  forecastList: query<HTMLElement>("#forecast-list"),
  imageryCard: query<HTMLElement>("#imagery-card"),
  imageryCaption: query<HTMLElement>(".imagery-caption"),
  imageryFallbackMessage: query<HTMLElement>("#imagery-fallback-message"),
  imageryRetry: query<HTMLButtonElement>("#imagery-retry"),
  imageryStale: query<HTMLElement>("#imagery-stale"),
  imageryTabList: query<HTMLElement>(".imagery-tabs"),
  radarRanges: query<HTMLElement>("#radar-ranges"),
  radarRangesDivider: query<HTMLElement>(".radar-ranges-divider"),
  specialWeatherOpen: query<HTMLButtonElement>("#special-weather-open"),
  typhoonMap: query<HTMLButtonElement>("#typhoon-map"),
  typhoonMapLabel: query<HTMLElement>("#typhoon-map-label"),
  typhoonTrackMap: query<HTMLButtonElement>("#typhoon-track-map"),
  typhoonTrackMapClose: query<HTMLButtonElement>("#typhoon-track-map-close"),
  typhoonTrackMapFallback: query<HTMLElement>("#typhoon-track-map-fallback"),
  typhoonTrackMapImage: query<HTMLImageElement>("#typhoon-track-map-image"),
  typhoonTrackMapMessage: query<HTMLElement>("#typhoon-track-map-message"),
  typhoonTrackMapOverlay: query<HTMLElement>("#typhoon-track-map-overlay"),
  typhoonTrackMapPanel: query<HTMLElement>(".typhoon-track-map-panel"),
  typhoonTrackMapRetry: query<HTMLButtonElement>("#typhoon-track-map-retry"),
  tropicalCycloneDistance: query<HTMLElement>("#tropical-cyclone-distance"),
  tropicalCycloneDistanceLabel: query<HTMLElement>("#tropical-cyclone-distance-label"),
  tropicalCycloneDescription: query<HTMLElement>("#tropical-cyclone-description"),
  tropicalCycloneKicker: query<HTMLElement>("#tropical-cyclone-kicker"),
  tropicalCycloneMeta: query<HTMLElement>("#tropical-cyclone-meta"),
  tropicalCycloneName: query<HTMLElement>("#tropical-cyclone-name"),
  tropicalCycloneSelect: query<HTMLSelectElement>("#tropical-cyclone-select"),
  tropicalCycloneTab: query<HTMLButtonElement>("#tropical-cyclone-tab"),
  tropicalCycloneTimeLabel: query<HTMLElement>("#tropical-cyclone-time-label"),
  tropicalCycloneView: query<HTMLElement>("#tropical-cyclone-view"),
  tropicalCycloneWindLabel: query<HTMLElement>("#tropical-cyclone-wind-label"),
  tropicalCycloneWind: query<HTMLElement>("#tropical-cyclone-wind"),
  imageryTabs: document.querySelectorAll<HTMLButtonElement>(".imagery-tab"),
  imageryOpen: query<HTMLElement>("#imagery-open"),
  imageryImage: query<HTMLImageElement>("#imagery-image"),
  imageryExpand: query<HTMLButtonElement>("#imagery-expand"),
  imageryFallback: query<HTMLElement>("#imagery-fallback"),
  imageryPosition: query<HTMLElement>("#imagery-position"),
  imageryStepper: query<HTMLElement>("#imagery-stepper"),
  imageryStepHint: query<HTMLElement>("#imagery-step-hint"),
  imageryStepHintLeft: query<HTMLElement>(".imagery-step-hint-left"),
  imageryStepHintRight: query<HTMLElement>(".imagery-step-hint-right"),
  imageryTitle: query<HTMLElement>("#imagery-title"),
  imageryToast: query<HTMLElement>("#imagery-toast"),
  imageryTime: query<HTMLElement>("#imagery-time"),
  specialWeatherTitle: query<HTMLElement>("#special-weather-title")
};

const hourlyStrip = new HourlyStrip(query("#hourly-forecast"));
let hourlyLoadGeneration = 0;
let loadGeneration = 0;
let districtGeneration = 0;

const districtSelector = createLocationSelector({
  toggle: els.labelCurrentTemp,
  menu: els.districtSelectorMenu,
  onApplied: (settings) => {
    void onDistrictApplied(settings);
  }
});

query<HTMLButtonElement>("#refresh").addEventListener("click", () => {
  void load({ force: true });
});
query<HTMLButtonElement>("#hko-page").addEventListener("click", () => {
  void browserApi.tabs.create({ url: hkoPageUrl(activeLanguage(), "index.html") });
});
query<HTMLButtonElement>("#settings").addEventListener("click", openOptions);
els.rainDistrictPromptOpen.addEventListener("click", () => {
  void browserApi.tabs.create({ url: browserApi.runtime.getUrl("options/index.html#location") });
});
els.rainDistrictPromptDismiss.addEventListener("click", () => {
  rainDistrictPromptDismissed = true;
  els.rainDistrictPrompt.hidden = true;
  void browserApi.storage.local.set({ [RAIN_DISTRICT_PROMPT_STORAGE_KEY]: true });
});
els.typhoonMap.addEventListener("click", () => {
  const url =
    els.typhoonMap.dataset.trackUrl || hkoPageUrl(activeLanguage(), "wxinfo/currwx/tc_pos.htm");
  void browserApi.tabs.create({ url });
});
els.typhoonTrackMap.addEventListener("click", () => showTropicalCycloneTrackMap());
els.typhoonTrackMapClose.addEventListener("click", hideTropicalCycloneTrackMap);
els.typhoonTrackMapRetry.addEventListener("click", () => {
  showTropicalCycloneTrackMap({ forceReload: true });
});
els.typhoonTrackMapOverlay.addEventListener("click", (event) => {
  if (event.target === els.typhoonTrackMapOverlay) hideTropicalCycloneTrackMap();
});
els.typhoonTrackMapImage.addEventListener("load", () => {
  els.typhoonTrackMapImage.hidden = false;
  setTrackMapMessageState("hidden");
});
els.typhoonTrackMapImage.addEventListener("error", () => {
  els.typhoonTrackMapImage.hidden = true;
  setTrackMapMessageState("error");
});
els.tropicalCycloneSelect.addEventListener("change", () => {
  selectTropicalCyclone(els.tropicalCycloneSelect.value);
});
els.specialWeatherOpen.addEventListener("click", () => {
  void browserApi.tabs.create({ url: hkoPageUrl(activeLanguage(), "sweather_tips.html") });
});
let previewClickTimer: number | undefined;
let previewFeedbackTimer: number | undefined;
let imageryToastTimer: number | undefined;
let imageryStepHintDismissed = true;
let rainDistrictPromptDismissed = true;
let selectedTropicalCycloneIndex = 0;
let tropicalCycloneIdSignature = "";
let hongKongTimeTimer: number | undefined;

els.imageryOpen.addEventListener("click", (event) => {
  if (shouldIgnorePreviewAction(event.target)) return;
  const rect = els.imageryOpen.getBoundingClientRect();
  const direction = event.clientX < rect.left + rect.width / 2 ? -1 : 1;
  clearPreviewClickTimer();
  previewClickTimer = window.setTimeout(() => {
    previewClickTimer = undefined;
    if (event.isTrusted) dismissImageryStepHint();
    if (stepImagerySnapshot(direction)) {
      showImageryStepFeedback(direction);
    }
  }, 220);
});
els.imageryOpen.addEventListener("dblclick", (event) => {
  if (shouldIgnorePreviewAction(event.target)) return;
  clearPreviewClickTimer();
  clearImageryStepFeedback();
  event.preventDefault();
  toggleImageryExpanded();
});
els.imageryOpen.addEventListener("keydown", (event) => {
  if (shouldIgnorePreviewAction(event.target)) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    clearPreviewClickTimer();
    const direction = event.key === "ArrowLeft" ? -1 : 1;
    if (event.isTrusted) dismissImageryStepHint();
    if (stepImagerySnapshot(direction) && event.isTrusted) {
      showImageryStepFeedback(direction);
    }
    return;
  }

  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    clearPreviewClickTimer();
    clearImageryStepFeedback();
    toggleImageryExpanded();
  }
});
els.imageryExpand.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleImageryExpanded({ showToast: true });
});
document.addEventListener(
  "click",
  (event) => {
    if (!els.imageryCard.classList.contains("is-expanded")) return;
    if (event.target instanceof Node && els.imageryCard.contains(event.target)) return;
    collapseImageryExpanded();
  },
  { capture: true }
);
els.imageryImage.addEventListener("error", () => {
  const type = toImageryType(els.imageryOpen.dataset.imagery);
  if (type === "satellite") {
    showImageryFallback(copy().loadingFailed, true);
    return;
  }
  const fallbackUrl = IMAGERY[type].fallbackUrl;
  if (els.imageryImage.src !== fallbackUrl) {
    els.imageryImage.src = fallbackUrl;
  } else {
    showImageryFallback(copy().loadingFailed, false);
  }
});
els.imageryRetry.addEventListener("click", (event) => {
  event.stopPropagation();
  void runImageryLoad("satellite-imagery", () => loadSatelliteOnDemand({ force: true }));
});
els.imageryTabs.forEach((tab) => {
  tab.addEventListener("click", () => selectSidePanel(toSidePanelType(tab.dataset.panel)));
});

els.loading.textContent = "Loading weather data...";
startHongKongTimeClock();
await loadImageryStepHintPreference();
await loadRainDistrictPromptPreference();
await load();

async function load({ force = false }: { force?: boolean } = {}): Promise<void> {
  const generation = ++loadGeneration;
  districtGeneration = ++districtGeneration;
  const settings = await getSettings();
  if (generation !== loadGeneration) return;
  state.settings = settings;
  applyLanguage(state.settings.language);
  setUpdating(true);

  try {
    const cached = await getCachedWeather();
    if (generation !== loadGeneration) return;
    if (cached && cachedMatchesSettings(cached) && !force) {
      state.data = cached;
      render();
    }

    const data = await refreshThroughBackground(force);
    if (generation !== loadGeneration) return;
    state.data = data;
  } catch (error) {
    if (generation !== loadGeneration) return;
    const cached = await getCachedWeather();
    if (generation !== loadGeneration) return;
    if (cached && cachedMatchesSettings(cached)) {
      state.data = {
        ...cached,
        stale: true,
        error: {
          message: errorMessage(error, copy().unableToLoad)
        }
      };
    } else {
      renderFatalError(error);
      return;
    }
  } finally {
    if (generation === loadGeneration) {
      setUpdating(false);
      if (state.data) {
        void loadHourlyForecast(force);
        void loadCurrentWind(force);
      }
    }
  }
  render();
  if (hasChosenDistrict()) void loadRainNowcast(force);
}

/** Applies a district change from the Overview label or the regional tab (#83). */
async function onDistrictApplied(settings: Settings): Promise<void> {
  // Weather slices are location-independent, so an in-flight load() can still finish and
  // clear its own updating state; only district-scoped nowcast/hourly responses are invalidated.
  districtGeneration = ++districtGeneration;
  state.settings = settings;
  // The single cache document still holds the previous district's nowcast; hide it until
  // the authoritative background refresh returns one for the new selection.
  if (state.data) state.data = { ...state.data, rainNowcast: null };
  // Do not keep showing the previous station's hourly forecast or wind while the new one loads.
  hourlyStrip.set(null, hourlyStationForLocation(settings.location), settings.language);
  state.wind = null;
  applyLanguage(settings.language);
  if (!state.data) {
    await load();
    return;
  }
  render();
  void loadHourlyForecast(false);
  void loadCurrentWind(false);
  if (hasChosenDistrict()) void loadRainNowcast(false);
}

/** Load separately so a slow or undocumented OCF source cannot block the Overview. */
async function loadHourlyForecast(force: boolean): Promise<void> {
  const settings = state.settings;
  if (!settings) return;
  const station = hourlyStationForLocation(settings.location);
  const generation = ++hourlyLoadGeneration;
  const district = districtGeneration;
  let forecast: HourlyForecast | null = null;
  try {
    const response = await browserApi.runtime.sendMessage<{
      ok: boolean;
      hourly?: HourlyForecast | null;
    }>({
      type: "refreshHourlyForecast",
      force
    });
    if (response?.ok) forecast = response.hourly ?? null;
  } catch {
    // Keep the daily forecast accessible when the optional regional source fails.
  }
  if (
    generation !== hourlyLoadGeneration ||
    district !== districtGeneration ||
    state.settings?.location !== settings.location ||
    state.settings?.language !== settings.language
  )
    return;
  hourlyStrip.set(forecast, station, settings.language);
}

/** Independent 10-minute HKO regional wind reading; failure never blocks the Overview. */
async function loadCurrentWind(force: boolean): Promise<void> {
  const settings = state.settings;
  if (!settings) return;
  try {
    const response = await browserApi.runtime.sendMessage<{
      ok: boolean;
      wind?: CurrentWind | null;
    }>({
      type: "refreshCurrentWind",
      force
    });
    if (!response?.ok) return;
    if (
      state.settings?.language !== settings.language ||
      state.settings?.location !== settings.location
    )
      return;
    state.wind = response.wind ?? null;
    renderWind();
  } catch {
    // Keep the last displayed wind reading, if any.
  }
}

/** The nowcast is a separate, slower download, so it fills in after the rest of the popup. */
async function loadRainNowcast(force: boolean): Promise<void> {
  const generation = districtGeneration;
  const location = state.settings?.location ?? DEFAULT_LOCATION_ID;
  try {
    const response = await browserApi.runtime.sendMessage<RefreshRainNowcastResponse>({
      type: "refreshRainNowcast",
      force
    });
    const current = state.data;
    if (!current) return;
    const next = acceptRainNowcastResponse(
      current,
      response,
      location,
      generation,
      districtGeneration,
      Date.now()
    );
    if (!next) return;
    state.data = next;
    renderRainNowcastFor(next);
  } catch {
    // The rain line is optional; keep whatever is already shown.
  }
}

function hasChosenDistrict(): boolean {
  return (state.settings?.location ?? DEFAULT_LOCATION_ID) !== DEFAULT_LOCATION_ID;
}

/**
 * The default location only samples around the Observatory, which reads like a district the
 * user never picked, so it asks for a district (dismissible) instead of showing that rain.
 */
function renderRainNowcastFor(data: WeatherData): void {
  const location = state.settings?.location ?? DEFAULT_LOCATION_ID;
  const showPrompt = !hasChosenDistrict() && !rainDistrictPromptDismissed;
  els.rainDistrictPrompt.hidden = !showPrompt;
  renderRainNowcast(rainNowcastView(data.rainNowcast, location, data.language, Date.now()));
}

function cachedMatchesSettings(data: WeatherData): boolean {
  return data.language === activeLanguage();
}

async function refreshThroughBackground(force: boolean): Promise<WeatherData> {
  const response = await browserApi.runtime.sendMessage<RefreshWeatherResponse>({
    type: "refreshWeather",
    force
  });
  if (response?.ok) return response.data;
  throw new Error(response?.error || "Refresh failed");
}

function render(): void {
  const data = state.data;
  if (!data) return;
  applyLanguage(data.language);
  const localized = copy(data.language);

  els.loading.hidden = true;
  els.content.hidden = false;
  els.error.hidden = !data.error;
  els.error.textContent = data.error ? `${localized.updateFailed} ${data.error.message}` : "";
  els.cacheNote.textContent = data.stale ? localized.cacheNote : "";
  renderHongKongTime();
  els.lastUpdated.textContent = `${formatUpdateTime(data.fetchedAt)} ${localized.lastUpdated}`;

  const caption = weatherCaption(data.current.icon, data.language);
  const scene = weatherScene(data.current.icon);
  els.shell.dataset.weatherScene = scene;
  els.content.dataset.weatherScene = scene;
  setWeatherIcon(els.weatherIcon, data.current.icon, caption);
  const location = state.settings?.location ?? DEFAULT_LOCATION_ID;
  const temperature = selectLocationTemperature(data.current, location, data.language);
  els.topTemp.textContent = formatDegree(temperature.value);
  els.topHumidity.textContent = formatUnit(data.current.humidity, "%");
  els.topUvValue.textContent = String(data.current.uvIndex ?? "--");
  els.topUvDesc.textContent = data.current.uvDesc ? `(${data.current.uvDesc})` : "";
  renderWind();
  els.topSummary.textContent = caption || data.current.forecast || localized.fallbackWeather;

  renderRainNowcastFor(data);
  renderSpecialWeather(data.current.tips);
  fitWeatherTitle();
  renderTropicalCyclonePanel(data.tropicalCyclones);
  renderWarningSignals(data.warnings);
  renderForecast(data.forecast);
  selectSidePanel(defaultSidePanelType());
  void runImageryLoad("popup-imagery", loadImagery);
}

function renderWind(): void {
  const wind = state.wind;
  const language = state.settings?.language ?? activeLanguage();
  if (!wind || wind.language !== language) {
    els.windReading.hidden = true;
    return;
  }
  const localized = copy(language);
  els.labelWind.textContent = wind.fallback
    ? localized.windStationLabel.replace("{station}", wind.station)
    : localized.wind;
  els.windReading.title = `${wind.station} · ${wind.observedAt}`;
  els.topWindDirection.textContent = wind.directionText;
  const hasSpeed = typeof wind.speedKmh === "number" && Number.isFinite(wind.speedKmh);
  els.topWindSpeed.textContent = hasSpeed ? String(Math.round(wind.speedKmh!)) : "--";
  els.topWindUnit.hidden = !hasSpeed;
  els.windReading.hidden = false;
}

function renderRainNowcast(text: string | null): void {
  els.rainNowcast.hidden = !text;
  els.rainNowcast.textContent = text ?? "";
}

function renderWarningSignals(warnings: WeatherWarning[]): void {
  els.warningSignalRow.replaceChildren();
  const signalWarnings = getSignalWarnings(warnings);

  if (!signalWarnings.length) {
    const emptySignal = document.createElement("div");
    emptySignal.className = "warning-signal-empty";
    emptySignal.textContent = copy().noWarningSignals;
    els.warningSignalRow.append(emptySignal);
    return;
  }

  signalWarnings.slice(0, 4).forEach((warning) => {
    const signal = document.createElement("button");
    const signalType = signalTypeClass(warning);
    signal.className = `warning-signal warning-signal-${signalType}`;
    signal.type = "button";
    signal.title = warning.name;
    signal.setAttribute("aria-label", warning.name || copy().warning);
    signal.append(warningSignalElement(warning, signalType));
    signal.addEventListener("click", () => {
      void browserApi.tabs.create({ url: hkoPageUrl(activeLanguage(), "detail.htm") });
    });
    els.warningSignalRow.append(signal);
  });
}

function renderSpecialWeather(tips: string[]): void {
  const text = formatSpecialWeatherTips(tips);
  els.specialWeatherOpen.hidden = !text;
  els.warningCount.textContent = text ?? "";
  if (text) {
    els.specialWeatherOpen.title = text;
    els.specialWeatherOpen.setAttribute("aria-label", `${copy().specialWeather}: ${text}`);
  } else {
    els.specialWeatherOpen.removeAttribute("title");
    els.specialWeatherOpen.removeAttribute("aria-label");
  }
}

function fitWeatherTitle(): void {
  els.topSummary.style.removeProperty("font-size");
  els.topSummary.style.removeProperty("max-width");

  const titleRect = els.topSummary.getBoundingClientRect();
  const rightEdge = els.topSummary.parentElement?.getBoundingClientRect().right ?? titleRect.right;
  const availableWidth = Math.floor(Math.max(110, rightEdge - titleRect.left - 8));

  els.topSummary.style.maxWidth = `${availableWidth}px`;
  els.topSummary.style.fontSize = `${WEATHER_TITLE_MAX_FONT_SIZE}px`;

  for (
    let size = WEATHER_TITLE_MAX_FONT_SIZE;
    size > WEATHER_TITLE_MIN_FONT_SIZE && els.topSummary.scrollWidth > els.topSummary.clientWidth;
    size -= 1
  ) {
    els.topSummary.style.fontSize = `${size - 1}px`;
  }
}

function renderTropicalCyclonePanel(cyclones: TropicalCyclone[] = []): void {
  const activeCyclones = cyclones.filter(Boolean);
  const idSignature = activeCyclones.map((cyclone) => cyclone.id).join("|");
  if (idSignature !== tropicalCycloneIdSignature) {
    tropicalCycloneIdSignature = idSignature;
    selectedTropicalCycloneIndex = 0;
  }
  selectedTropicalCycloneIndex = clampIndex(selectedTropicalCycloneIndex, activeCyclones.length);
  const cyclone =
    activeCyclones[selectedTropicalCycloneIndex] ?? selectPrimaryTropicalCyclone(cyclones);
  els.tropicalCycloneTab.hidden = !cyclone;
  els.tropicalCycloneView.hidden = !cyclone;
  renderSidePanelTabLabels();

  if (!cyclone) {
    els.typhoonMap.dataset.trackUrl = "";
    els.typhoonTrackMap.dataset.trackMapUrl = "";
    hideTropicalCycloneTrackMap();
    els.tropicalCycloneKicker.textContent = copy().tropicalCyclone;
    els.tropicalCycloneName.textContent = "";
    els.tropicalCycloneName.hidden = true;
    els.tropicalCycloneName.removeAttribute("title");
    els.tropicalCycloneMeta.textContent = "";
    els.tropicalCycloneDistance.textContent = "";
    els.tropicalCycloneWind.textContent = "";
    els.tropicalCycloneDescription.textContent = "";
    els.tropicalCycloneDescription.hidden = true;
    els.tropicalCycloneSelect.replaceChildren();
    els.tropicalCycloneSelect.hidden = true;
    els.typhoonTrackMap.textContent = copy().tropicalCycloneTrackMap;
    els.typhoonTrackMap.removeAttribute("title");
    els.typhoonTrackMap.removeAttribute("aria-label");
    els.typhoonMapLabel.textContent = copy().tropicalCycloneTrack;
    els.typhoonMap.removeAttribute("title");
    els.typhoonMap.removeAttribute("aria-label");
    return;
  }

  const localized = copy();
  const name = formatTropicalCycloneName(cyclone);
  const observedAt = formatTropicalCycloneObservedAt(cyclone.observedAtHkt);
  const distance = formatTropicalCycloneDistance(cyclone);
  const windValue = formatTropicalCycloneWindValue(cyclone);
  const meta = formatTropicalCycloneMeta(cyclone);
  const wind = formatTropicalCycloneWind(cyclone);
  const position = formatTropicalCyclonePosition(
    selectedTropicalCycloneIndex,
    activeCyclones.length
  );
  const label = [localized.tropicalCyclone, position, name, meta, wind, cyclone.description]
    .filter(Boolean)
    .join("\n");

  els.typhoonMap.dataset.trackUrl = cyclone.trackUrl;
  els.typhoonTrackMap.dataset.trackMapUrl = cyclone.trackMapUrl;
  els.tropicalCycloneKicker.textContent = localized.tropicalCyclone;
  els.tropicalCycloneName.textContent = name;
  els.tropicalCycloneName.hidden = activeCyclones.length !== 1;
  if (name) {
    els.tropicalCycloneName.title = name;
  } else {
    els.tropicalCycloneName.removeAttribute("title");
  }
  els.tropicalCycloneMeta.textContent = observedAt || "--";
  els.tropicalCycloneDistance.textContent = distance || "--";
  els.tropicalCycloneWind.textContent = windValue || "--";
  els.tropicalCycloneDescription.textContent = cyclone.description;
  els.tropicalCycloneDescription.hidden = !cyclone.description;
  renderTropicalCycloneSelect(activeCyclones);
  els.tropicalCycloneTimeLabel.textContent = localText({ tc: "時間", sc: "时间", en: "Time" });
  els.tropicalCycloneDistanceLabel.textContent = localText({
    tc: "位置",
    sc: "位置",
    en: "Position"
  });
  els.tropicalCycloneWindLabel.textContent = localText({ tc: "風速", sc: "风速", en: "Wind" });
  els.typhoonTrackMap.textContent = localized.tropicalCycloneTrackMap;
  els.typhoonMapLabel.textContent = localized.tropicalCycloneTrack;
  els.typhoonMap.title = label;
  els.typhoonMap.setAttribute("aria-label", label);
  els.typhoonTrackMap.title = localized.tropicalCycloneTrackMap;
  els.typhoonTrackMap.setAttribute("aria-label", localized.tropicalCycloneTrackMap);
}

function formatTropicalCycloneName(cyclone: TropicalCyclone): string {
  return [cyclone.classification, cyclone.name].filter(Boolean).join(" ") || copy().tropicalCyclone;
}

function showTropicalCycloneTrackMap({
  forceReload = false
}: { forceReload?: boolean } = {}): void {
  const url = els.typhoonTrackMap.dataset.trackMapUrl;
  if (!url) return;

  els.typhoonTrackMapOverlay.hidden = false;
  setTrackMapMessageState("loading");
  els.typhoonTrackMapImage.alt = copy().tropicalCycloneTrackMap;

  if (forceReload) {
    els.typhoonTrackMapImage.hidden = true;
    els.typhoonTrackMapImage.removeAttribute("src");
    els.typhoonTrackMapImage.src = url;
    return;
  }

  if (els.typhoonTrackMapImage.src !== url) {
    els.typhoonTrackMapImage.hidden = true;
    els.typhoonTrackMapImage.src = url;
    return;
  }

  if (els.typhoonTrackMapImage.complete && els.typhoonTrackMapImage.naturalWidth > 0) {
    els.typhoonTrackMapImage.hidden = false;
    setTrackMapMessageState("hidden");
  }
}

function hideTropicalCycloneTrackMap(): void {
  els.typhoonTrackMapOverlay.hidden = true;
}

function setTrackMapMessageState(state: "hidden" | "loading" | "error"): void {
  const visible = state !== "hidden";
  els.typhoonTrackMapOverlay.classList.toggle("has-message", visible);
  els.typhoonTrackMapPanel.classList.toggle("is-message", visible);
  els.typhoonTrackMapMessage.hidden = !visible;
  els.typhoonTrackMapRetry.hidden = state !== "error";
  if (state === "loading") {
    els.typhoonTrackMapFallback.textContent = copy().tropicalCycloneTrackMapLoading;
  } else if (state === "error") {
    els.typhoonTrackMapFallback.textContent = copy().tropicalCycloneTrackMapFailed;
  }
}

function selectTropicalCyclone(value: string): void {
  const cyclones = state.data?.tropicalCyclones ?? [];
  if (!cyclones.length) return;
  selectedTropicalCycloneIndex = clampIndex(Number(value), cyclones.length);
  renderTropicalCyclonePanel(cyclones);
  selectSidePanel("typhoon");
}

function renderTropicalCycloneSelect(cyclones: TropicalCyclone[]): void {
  els.tropicalCycloneSelect.replaceChildren(
    ...cyclones.map((cyclone, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = formatTropicalCycloneName(cyclone);
      return option;
    })
  );
  els.tropicalCycloneSelect.value = String(selectedTropicalCycloneIndex);
  els.tropicalCycloneSelect.hidden = cyclones.length <= 1;
  els.tropicalCycloneSelect.title = localText({
    tc: "選擇熱帶氣旋",
    sc: "选择热带气旋",
    en: "Select tropical cyclone"
  });
}

function formatTropicalCyclonePosition(index: number, count: number): string {
  if (count <= 0) return "1/1";
  return `${index + 1}/${count}`;
}

function clampIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(0, index), count - 1);
}

function formatTropicalCycloneMeta(cyclone: TropicalCyclone): string {
  return [
    formatTropicalCycloneObservedAt(cyclone.observedAtHkt),
    formatTropicalCycloneDistance(cyclone)
  ]
    .filter(Boolean)
    .join(" · ");
}

function formatTropicalCycloneObservedAt(value: string | null): string {
  if (!value || !/^\d{10}$/.test(value)) return "";
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const hour = value.slice(8, 10);

  if (activeLanguage() === "en") {
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec"
    ];
    return `${hour}:00 HKT ${day} ${months[month - 1] ?? ""}`.trim();
  }

  return localText({
    tc: `香港時間 ${month}月${day}日${hour}時`,
    sc: `香港时间 ${month}月${day}日${hour}时`,
    en: ""
  });
}

function formatTropicalCycloneDistance(
  cyclone: TropicalCyclone,
  { compact = false }: { compact?: boolean } = {}
): string {
  if (cyclone.distanceKm == null) return "";
  const language = activeLanguage();
  const direction = tropicalCycloneDirectionLabel(cyclone.directionFromHongKong, language);
  const distance = formatNumber(cyclone.distanceKm);
  if (compact) {
    if (language === "en") return `${distance} km ${direction ?? ""}`.trim();
    return `${direction ?? ""}${distance}公里`;
  }

  if (language === "en") {
    return direction
      ? `about ${distance} km ${direction} of Hong Kong`
      : `about ${distance} km from Hong Kong`;
  }

  const place = localText({ tc: "香港", sc: "香港", en: "Hong Kong" });
  const about = localText({ tc: "約", sc: "约", en: "about" });
  const unit = localText({ tc: "公里", sc: "公里", en: "km" });
  return direction
    ? `${place}以${direction}${about} ${distance} ${unit}`
    : `${place}${about} ${distance} ${unit}`;
}

function formatTropicalCycloneWind(
  cyclone: TropicalCyclone,
  { compact = false }: { compact?: boolean } = {}
): string {
  if (cyclone.maxWindKmh == null) return "";
  const speed = formatNumber(cyclone.maxWindKmh);
  if (activeLanguage() === "en") {
    return compact ? `${speed} km/h` : `Maximum sustained wind near centre ${speed} km/h`;
  }
  return compact
    ? `${speed}公里/時`
    : `${localText({
        tc: "中心附近最高持續風速",
        sc: "中心附近最高持续风速",
        en: ""
      })} ${localText({ tc: "每小時", sc: "每小时", en: "" })} ${speed} ${localText({
        tc: "公里",
        sc: "公里",
        en: ""
      })}`;
}

function formatTropicalCycloneWindValue(cyclone: TropicalCyclone): string {
  if (cyclone.maxWindKmh == null) return "";
  const speed = formatNumber(cyclone.maxWindKmh);
  if (activeLanguage() === "en") return `${speed} km/h`;
  return `${localText({ tc: "每小時", sc: "每小时", en: "" })} ${speed} ${localText({
    tc: "公里",
    sc: "公里",
    en: ""
  })}`;
}

async function loadImagery(): Promise<void> {
  const currentType = toImageryType(els.imageryOpen.dataset.imagery);
  await loadImageryProgressively({
    currentType,
    otherTypes: EAGER_OTHER_IMAGERY_TYPES.filter((type) => type !== currentType),
    hydrateFromStored: hydrateStoredImagery,
    refresh: refreshImagery,
    getCurrentType: () => toImageryType(els.imageryOpen.dataset.imagery),
    renderType: selectImagery
  });
}

function selectSidePanel(type: SidePanelType = "radar"): void {
  const safeType = type === "typhoon" && els.tropicalCycloneTab.hidden ? "radar" : type;
  els.imageryCard.dataset.panel = safeType;
  els.imageryTabs.forEach((tab) => {
    tab.setAttribute("aria-selected", String(toSidePanelType(tab.dataset.panel) === safeType));
  });

  if (safeType === "typhoon") {
    collapseImageryExpanded();
    els.tropicalCycloneView.hidden = false;
    els.imageryOpen.hidden = true;
    els.imageryCaption.hidden = true;
    els.radarRanges.hidden = true;
    els.radarRangesDivider.hidden = true;
    els.imageryStepHint.hidden = true;
    hideImageryToast();
    return;
  }

  els.tropicalCycloneView.hidden = true;
  els.imageryOpen.hidden = false;
  els.imageryCaption.hidden = false;
  selectImagery(safeType);
  if (safeType === "satellite") {
    void runImageryLoad("satellite-imagery", () => loadSatelliteOnDemand());
  }
}

function defaultSidePanelType(): SidePanelType {
  const current = toSidePanelType(els.imageryCard.dataset.panel);
  if (current === "typhoon" && els.tropicalCycloneTab.hidden) return "radar";
  return current;
}

function selectImagery(type: ImageryType = "radar"): void {
  const item = IMAGERY[type];
  els.imageryOpen.dataset.imagery = type;
  const canCropMap =
    usesRadarRanges(type) && usesSnapshotControls(type) && Boolean(currentImageryUrls(type).length);
  els.imageryImage.classList.toggle("imagery-image-crop-map", canCropMap);
  els.imageryImage.classList.toggle("imagery-image-lightning", type === "lightning" && canCropMap);
  const title = imageryTitle(type);
  const url = item.imageUrl || item.fallbackUrl;
  if (type === "satellite" && !url) {
    els.imageryImage.hidden = true;
    els.imageryImage.removeAttribute("src");
    showImageryFallback(
      satelliteLoadState === "error" ? copy().loadingFailed : copy().loadingSatellite,
      satelliteLoadState === "error"
    );
  } else {
    hideImageryFallback();
    els.imageryImage.hidden = false;
    els.imageryImage.src = url;
  }
  els.imageryImage.alt = title;
  renderImageryCaption(type);
  renderImageryStepper(type);
  renderRadarRanges(type);
  renderImageryStepHint(type);
  if (toSidePanelType(els.imageryCard.dataset.panel) === "typhoon") {
    els.radarRanges.hidden = true;
    els.radarRangesDivider.hidden = true;
    els.imageryStepHint.hidden = true;
  }
}

function showImageryFallback(message: string, canRetry: boolean): void {
  els.imageryFallbackMessage.textContent = message;
  els.imageryRetry.hidden = !canRetry;
  els.imageryFallback.hidden = false;
}

function hideImageryFallback(): void {
  els.imageryFallback.hidden = true;
  els.imageryRetry.hidden = true;
}

function renderImageryCaption(type: ImageryType, language: Language = activeLanguage()): void {
  const filename = type === "satellite" ? satelliteFilename(IMAGERY.satellite.imageUrl ?? "") : "";
  const observation = filename ? parseSatelliteObservation(filename) : null;
  const localized = copy(language);
  const time =
    type === "satellite"
      ? observation
        ? `${observation.observedAtHkt.slice(8, 10)}:${observation.observedAtHkt.slice(10, 12)}`
        : "--"
      : imageTime(IMAGERY[type].imageUrl);
  els.imageryTitle.textContent = time ? localized.imageryTimePrefix : imageryTitle(type);
  els.imageryTime.textContent = time;
  const stale = Boolean(observation && isSatelliteStale(filename, Date.now()));
  els.imageryStale.hidden = !stale;
  els.imageryStale.textContent = stale ? localized.satelliteStale : "";
  if (type === "satellite") {
    const observedAt = observation ? formatSatelliteObservedAt(filename, language) : "";
    const caption = [
      localized.satelliteAttribution,
      observedAt,
      stale ? localized.satelliteStale : ""
    ]
      .filter(Boolean)
      .join(" · ");
    els.imageryCaption.setAttribute("title", caption);
    els.imageryCaption.setAttribute("aria-label", caption);
  } else {
    els.imageryCaption.removeAttribute("title");
    els.imageryCaption.removeAttribute("aria-label");
  }
}

function toggleImageryExpanded({ showToast = false }: { showToast?: boolean } = {}): void {
  const wasExpanded = els.imageryCard.classList.contains("is-expanded");
  els.imageryCard.classList.toggle("is-expanded");
  renderImageryExpandButton();
  if (!wasExpanded && els.imageryCard.classList.contains("is-expanded") && showToast) {
    showImageryToast();
  } else {
    hideImageryToast();
  }
}

function collapseImageryExpanded(): void {
  els.imageryCard.classList.remove("is-expanded");
  renderImageryExpandButton();
  hideImageryToast();
}

function renderRadarRanges(type: ImageryType): void {
  els.radarRanges.replaceChildren();
  const ranges = usesRadarRanges(type) ? (IMAGERY[type].ranges ?? []) : [];
  els.radarRanges.style.setProperty("--range-count", String(Math.max(1, ranges.length)));
  const showRanges = ranges.length > 0;
  els.radarRanges.hidden = !showRanges;
  els.radarRangesDivider.hidden = !showRanges;
  if (!showRanges) return;

  for (const range of ranges) {
    const button = document.createElement("button");
    button.className = "radar-range";
    button.type = "button";
    const labels = compactRadarRangeLabel(range.label, copy().radarRangeSuffix);
    button.textContent = labels.visible;
    button.title = labels.accessible;
    button.setAttribute("aria-label", labels.accessible);
    const isSelected = range.id === IMAGERY[type].selectedRangeId;
    button.setAttribute("aria-selected", String(isSelected));
    button.setAttribute("aria-pressed", String(isSelected));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      selectImageryRange(type, range.id);
    });
    els.radarRanges.append(button);
  }
  if (ranges.length) {
    const unit = document.createElement("span");
    unit.className = "radar-range-unit";
    unit.textContent = "km";
    unit.setAttribute("aria-hidden", "true");
    els.radarRanges.append(unit);
  }
}

function selectImageryRange(type: ImageryType, id: RadarRangeId): void {
  IMAGERY[type].selectedRangeId = id;
  const urls = currentImageryUrls(type);
  IMAGERY[type].selectedIndex = Math.max(0, urls.length - 1);
  IMAGERY[type].imageUrl = urls.at(-1) || IMAGERY[type].fallbackUrl;
  selectImagery(type);
}

function selectImagerySnapshot(type: ImageryType, index: number): void {
  const urls = currentImageryUrls(type);
  const url = urls[index];
  if (!url) return;
  IMAGERY[type].selectedIndex = index;
  IMAGERY[type].imageUrl = url;
  selectImagery(type);
}

function stepImagerySnapshot(direction: -1 | 1): boolean {
  const type = toImageryType(els.imageryOpen.dataset.imagery);
  const snapshots = latestImagerySnapshotUrls(type);
  if (!snapshots.length) return false;

  const selectedIndex = IMAGERY[type].selectedIndex ?? snapshots.at(-1)?.originalIndex ?? 0;
  const currentDisplayIndex = Math.max(
    0,
    snapshots.findIndex((item) => item.originalIndex === selectedIndex)
  );
  const nextDisplayIndex = currentDisplayIndex + direction;
  const next = snapshots[nextDisplayIndex];
  if (!next) return false;

  selectImagerySnapshot(type, next.originalIndex);
  return true;
}

function renderImageryStepper(type: ImageryType): void {
  const snapshots = latestImagerySnapshotUrls(type);
  const selectedIndex = IMAGERY[type].selectedIndex ?? snapshots.at(-1)?.originalIndex ?? 0;
  const currentDisplayIndex = snapshots.findIndex((item) => item.originalIndex === selectedIndex);
  const safeDisplayIndex = currentDisplayIndex >= 0 ? currentDisplayIndex : snapshots.length - 1;
  const hasSnapshots = usesSnapshotControls(type) && snapshots.length > 0;

  els.imageryStepper.hidden = !hasSnapshots;
  els.imageryPosition.hidden = !hasSnapshots;
  els.imageryPosition.textContent = hasSnapshots
    ? `${safeDisplayIndex + 1} / ${snapshots.length}`
    : "-- / --";
}

async function loadRainDistrictPromptPreference(): Promise<void> {
  const stored = await browserApi.storage.local.get<boolean>(RAIN_DISTRICT_PROMPT_STORAGE_KEY);
  rainDistrictPromptDismissed = stored[RAIN_DISTRICT_PROMPT_STORAGE_KEY] === true;
}

async function loadImageryStepHintPreference(): Promise<void> {
  const stored = await browserApi.storage.local.get<boolean>(IMAGERY_STEP_HINT_STORAGE_KEY);
  imageryStepHintDismissed = stored[IMAGERY_STEP_HINT_STORAGE_KEY] === true;
}

function dismissImageryStepHint(): void {
  if (imageryStepHintDismissed) return;
  imageryStepHintDismissed = true;
  renderImageryStepHint(toImageryType(els.imageryOpen.dataset.imagery));
  void browserApi.storage.local.set({ [IMAGERY_STEP_HINT_STORAGE_KEY]: true });
}

function renderImageryStepHint(type: ImageryType): void {
  const snapshots = latestImagerySnapshotUrls(type);
  const selectedIndex = IMAGERY[type].selectedIndex ?? snapshots.at(-1)?.originalIndex ?? 0;
  const currentDisplayIndex = snapshots.findIndex((item) => item.originalIndex === selectedIndex);
  const safeDisplayIndex = currentDisplayIndex >= 0 ? currentDisplayIndex : snapshots.length - 1;
  const hasStepHint = usesSnapshotControls(type) && snapshots.length > 1;

  els.imageryStepHint.hidden =
    imageryStepHintDismissed || !hasStepHint || els.imageryStepper.hidden;
  els.imageryStepHintLeft.classList.toggle("is-disabled", safeDisplayIndex <= 0);
  els.imageryStepHintRight.classList.toggle(
    "is-disabled",
    safeDisplayIndex >= snapshots.length - 1
  );
}

function selectedImageryRange(type: ImageryType): ImageryRangeImages | undefined {
  return (IMAGERY[type].ranges ?? []).find((range) => range.id === IMAGERY[type].selectedRangeId);
}

function currentImageryUrls(type: ImageryType): string[] {
  return selectedImageryRange(type)?.urls ?? [];
}

function latestImagerySnapshotUrls(
  type: ImageryType
): Array<{ originalIndex: number; url: string }> {
  return selectImagerySnapshots(type, currentImageryUrls(type));
}

function usesSnapshotControls(type: ImageryType): boolean {
  return type === "radar" || type === "lightning" || type === "satellite";
}

function usesRadarRanges(type: ImageryType): boolean {
  return type === "radar" || type === "lightning";
}

async function getRadarRanges(): Promise<ImageryRangeImages[]> {
  const ranges = await getImageryUrlsWithCache("radar", getRadarRangePaths);
  const rangeEntries = ranges.filter(isCachedRadarRangePath);
  if (!rangeEntries.length && ranges.length) {
    return parseRadarRangePaths(await getRadarRangePaths());
  }

  return parseRadarRangePaths(rangeEntries);
}

async function hydrateStoredImagery(type: ImageryType): Promise<void> {
  if (type === "satellite") {
    applySatelliteUrls(await getStoredImageryUrls("satellite"));
    return;
  }
  const ranges = parseImageryRangePaths(type, await getStoredImageryUrls(type));
  if (ranges.length) applyImageryRanges(type, ranges);
}

async function refreshImagery(type: ImageryType): Promise<void> {
  if (type === "satellite") {
    await loadSatelliteOnDemand();
    return;
  }
  applyImageryRanges(type, await getImageryRanges(type));
}

async function getImageryRanges(type: ImageryType): Promise<ImageryRangeImages[]> {
  return type === "lightning" ? getLightningRanges() : getRadarRanges();
}

function parseImageryRangePaths(type: ImageryType, ranges: string[]): ImageryRangeImages[] {
  const rangeEntries = ranges.filter(isCachedRadarRangePath);
  return type === "lightning"
    ? parseLightningRangePaths(rangeEntries)
    : parseRadarRangePaths(rangeEntries);
}

/** Fetch official HKO true-colour satellite frame URLs through the approved request layer. */
async function fetchSatelliteFrameUrls(): Promise<string[]> {
  const script = await fetchHko(SATELLITE_METADATA_URL, {
    readResponse: (response) => response.text()
  });
  return satelliteFrameUrls(parseSatelliteMetadata(script));
}

async function loadSatelliteOnDemand({ force = false }: { force?: boolean } = {}): Promise<void> {
  const showSatellite = (): boolean =>
    toSidePanelType(els.imageryCard.dataset.panel) === "satellite";
  satelliteLoadState = "loading";
  if (!force) {
    await hydrateStoredImagery("satellite").catch(() => undefined);
    if (showSatellite()) selectImagery("satellite");
  }

  try {
    const urls = await runSatelliteMetadata("satellite-metadata", () =>
      getImageryUrlsWithCache(
        "satellite",
        fetchSatelliteFrameUrls,
        Date.now(),
        force ? 0 : DEFAULT_IMAGERY_CACHE_TTL_MS
      )
    );
    applySatelliteUrls(urls);
    satelliteLoadState = "ready";
  } catch {
    satelliteLoadState = "error";
    if (showSatellite()) {
      showImageryFallback(copy().loadingFailed, true);
    }
    return;
  }

  if (showSatellite()) {
    // A forced retry must re-request the image even when the URL did not change.
    if (force) els.imageryImage.removeAttribute("src");
    selectImagery("satellite");
  }
}

function applySatelliteUrls(urls: string[]): void {
  const item = IMAGERY.satellite;
  item.ranges = urls.length ? [{ id: "range0", label: "satellite", urls }] : [];
  item.selectedRangeId = "range0";
  item.selectedIndex = Math.max(0, urls.length - 1);
  item.imageUrl = urls.at(-1) ?? "";
}

function applyImageryRanges(type: ImageryType, ranges: ImageryRangeImages[]): void {
  const item = IMAGERY[type];
  item.ranges = ranges;
  const defaultRangeId =
    RADAR_RANGE_IDS_BY_KM[
      state.settings?.defaultRadarRangeKm ?? DEFAULT_SETTINGS.defaultRadarRangeKm
    ];
  item.selectedRangeId = item.selectedRangeId ?? defaultRangeId;
  if (!selectedImageryRange(type)) {
    item.selectedRangeId = ranges[0]?.id ?? defaultRangeId;
  }

  const urls = currentImageryUrls(type);
  item.selectedIndex = Math.max(0, urls.length - 1);
  item.imageUrl = urls.at(-1) || item.fallbackUrl;
}

function parseRadarRangePaths(ranges: string[]): ImageryRangeImages[] {
  const grouped = new Map<RadarRangeId, string[]>();
  for (const entry of ranges) {
    const [id, path] = entry.split("|");
    if (!isRadarRangeId(id) || !path) continue;
    grouped.set(id, [...(grouped.get(id) ?? []), `${HKO_ROOT}/wxinfo/radars/${path}`]);
  }

  return VISIBLE_RADAR_RANGE_IDS.map((id) => ({
    id,
    label: RADAR_RANGE_LABELS[id],
    urls: grouped.get(id) ?? []
  })).filter((range) => range.urls.length);
}

function isCachedRadarRangePath(value: string): boolean {
  const [id, path] = value.split("|");
  return isRadarRangeId(id) && Boolean(path);
}

async function getRadarRangePaths(): Promise<string[]> {
  const response = await fetch(`${RADAR_LIST_URL}?${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to load radar image list.");
  const data: unknown = await response.json();
  return radarRangeEntries(data).flatMap(({ id, entries }) =>
    extractImagePaths(entries).map((path) => `${id}|${path}`)
  );
}

async function getLightningRanges(): Promise<ImageryRangeImages[]> {
  const ranges = await getImageryUrlsWithCache("lightning", getLightningRangePaths);
  const rangeEntries = ranges.filter(isCachedRadarRangePath);
  if (!rangeEntries.length && ranges.length) {
    return parseLightningRangePaths(await getLightningRangePaths());
  }

  return parseLightningRangePaths(rangeEntries);
}

function parseLightningRangePaths(ranges: string[]): ImageryRangeImages[] {
  const grouped = new Map<RadarRangeId, string[]>();
  for (const entry of ranges) {
    const [id, filename] = entry.split("|");
    if (!isRadarRangeId(id) || !filename) continue;
    grouped.set(id, [...(grouped.get(id) ?? []), `${LIGHTNING_IMAGE_ROOT}/${filename}`]);
  }

  return VISIBLE_RADAR_RANGE_IDS.map((id) => ({
    id,
    label: RADAR_RANGE_LABELS[id],
    urls: grouped.get(id) ?? []
  })).filter((range) => range.urls.length);
}

async function getLightningRangePaths(): Promise<string[]> {
  const response = await fetch(`${LIGHTNING_SCRIPT_URL}?${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to load lightning image list.");
  const script = await response.text();
  return [
    ...extractLightningArrayPaths(script, "cgPngArray", "range0"),
    ...extractLightningArrayPaths(script, "cgPngArray64", "range2")
  ];
}

function extractLightningArrayPaths(
  script: string,
  arrayName: string,
  rangeId: RadarRangeId
): string[] {
  const escapedArrayName = arrayName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [...script.matchAll(new RegExp(`${escapedArrayName}\\[\\d+\\]="([^"]+)"`, "g"))];
  return matches
    .map((match) => `${rangeId}|${match[1] ?? ""}`)
    .filter((entry) => !entry.endsWith("|"));
}

function extractImagePaths(entries: unknown[]): string[] {
  return entries
    .map((entry) => String(entry).match(/"([^"]+)"/)?.[1])
    .filter((path): path is string => Boolean(path));
}

function radarRangeEntries(value: unknown): Array<{ entries: unknown[]; id: RadarRangeId }> {
  if (!value || typeof value !== "object") return [];
  const radar = "radar" in value ? value.radar : undefined;
  if (!radar || typeof radar !== "object") return [];
  const radarRecord = radar as Record<string, unknown>;

  return VISIBLE_RADAR_RANGE_IDS.map((id) => {
    const range = radarRecord[id];
    const image = range && typeof range === "object" && "image" in range ? range.image : undefined;
    return {
      id,
      entries: Array.isArray(image) ? image : []
    };
  });
}

function signalTypeClass(warning: WeatherWarning): WarningSignalClass {
  return warning.type;
}

function warningSignalElement(
  warning: WeatherWarning,
  type: WarningSignalClass
): HTMLImageElement | HTMLSpanElement {
  const iconPath = warningSignalIconAssetPath(warning);
  if (iconPath) {
    const icon = document.createElement("img");
    icon.className = "warning-signal-icon";
    icon.src = browserApi.runtime.getUrl(iconPath);
    icon.alt = warning.name || type;
    return icon;
  }

  const glyph = document.createElement("span");
  glyph.className = "warning-signal-icon warning-signal-glyph";
  glyph.textContent = warningSignalText(warning);
  glyph.setAttribute("aria-hidden", "true");
  glyph.dataset.signalType = type;
  return glyph;
}

function renderForecast(forecast: ForecastDay[]): void {
  els.forecastList.replaceChildren();
  if (!forecast.length) {
    els.forecastList.append(empty(copy().forecastEmpty));
    return;
  }

  forecast.slice(0, 7).forEach((item) => {
    const row = document.createElement("div");
    row.className = "legacy-forecast-day";

    const date = document.createElement("div");
    date.className = "legacy-forecast-date";
    date.textContent = formatLegacyDate(item.date, item.weekday);

    const icon = document.createElement("img");
    icon.className = "legacy-forecast-icon";
    icon.alt = weatherCaption(item.icon, activeLanguage()) || item.text || "";
    setWeatherIcon(icon, item.icon, icon.alt);

    const temp = document.createElement("div");
    temp.className = "legacy-forecast-temp";
    temp.textContent = `${formatNumber(item.minTemp)}-${formatNumber(item.maxTemp)} ${copy().temperatureUnit}`;

    const humidity = document.createElement("div");
    humidity.className = "legacy-forecast-humidity";
    const humidityText = typeof item.humidity === "string" ? item.humidity.replace("-", "–") : "";
    const humidityLabel = document.createElement("span");
    humidityLabel.className = "legacy-forecast-humidity-label";
    humidityLabel.textContent = `${copy().forecastHumidity}: ${humidityText || copy().humidityUnavailable}`;
    const humidityValue = document.createElement("span");
    humidityValue.className = "legacy-forecast-humidity-value";
    humidityValue.textContent = humidityText || "—";
    humidityValue.setAttribute("aria-hidden", "true");
    humidity.append(humidityLabel, humidityValue);

    row.append(date, icon, temp, humidity);
    els.forecastList.append(row);
  });
}

function renderFatalError(error: unknown): void {
  els.loading.hidden = true;
  els.content.hidden = true;
  els.error.hidden = false;
  els.error.textContent = `${copy().unableToLoad} ${errorMessage(error, "")}`;
}

function setUpdating(value: boolean): void {
  state.updating = value;
  els.updating.hidden = !value;
}

function startHongKongTimeClock(): void {
  renderHongKongTime();
  scheduleNextHongKongTimeTick();
}

function scheduleNextHongKongTimeTick(): void {
  if (hongKongTimeTimer !== undefined) {
    window.clearTimeout(hongKongTimeTimer);
  }
  hongKongTimeTimer = window.setTimeout(() => {
    renderHongKongTime();
    // Rain timing is relative to now; drop elapsed half hours and runs that have gone stale.
    if (state.data) renderRainNowcastFor(state.data);
    hourlyStrip.tick();
    renderImageryCaption(toImageryType(els.imageryOpen.dataset.imagery));
    scheduleNextHongKongTimeTick();
  }, millisecondsUntilNextMinute(new Date()));
}

function renderHongKongTime(): void {
  els.hongKongTime.textContent = formatHongKongTime(new Date(), activeLanguage());
}

function openOptions(): void {
  void browserApi.runtime.openOptionsPage();
}

function applyLanguage(language: Language): void {
  const localized = copy(language);
  document.documentElement.lang =
    language === "en" ? "en" : language === "sc" ? "zh-Hans" : "zh-Hant";
  const location = state.settings?.location ?? DEFAULT_LOCATION_ID;
  districtSelector.render(language, location);
  renderReadingScope(language);
  els.labelHumidity.textContent = localized.humidity;
  els.labelUv.textContent = localized.uvIndex;
  els.specialWeatherTitle.textContent = localized.specialWeather;
  els.updating.textContent = localized.updating;
  renderHongKongTime();
  els.imageryOpen.setAttribute("aria-label", localized.imageryPreviewAction);
  els.typhoonMapLabel.textContent = localized.tropicalCycloneTrack;
  els.typhoonTrackMap.textContent = localized.tropicalCycloneTrackMap;
  els.typhoonTrackMapClose.textContent = localized.tropicalCycloneTrackMapClose;
  els.typhoonTrackMapClose.setAttribute("aria-label", localized.tropicalCycloneTrackMapClose);
  els.typhoonTrackMapOverlay.setAttribute("aria-label", localized.tropicalCycloneTrackMap);
  els.typhoonTrackMapImage.alt = localized.tropicalCycloneTrackMap;
  els.typhoonTrackMapRetry.textContent = localized.tropicalCycloneTrackMapRetry;
  els.typhoonTrackMapRetry.setAttribute("aria-label", localized.tropicalCycloneTrackMapRetry);
  renderImageryExpandButton(language);
  els.imageryRetry.textContent = localized.imageryRetry;
  els.imageryRetry.setAttribute("aria-label", localized.imageryRetry);
  if (!els.imageryFallback.hidden) {
    els.imageryFallbackMessage.textContent =
      satelliteLoadState === "error" ? localized.loadingFailed : localized.loadingSatellite;
  }
  renderImageryCaption(toImageryType(els.imageryOpen.dataset.imagery), language);
  els.rainDistrictPromptOpen.textContent = localized.rainDistrictPrompt;
  els.rainDistrictPromptDismiss.title = localized.rainDistrictPromptDismiss;
  els.rainDistrictPromptDismiss.setAttribute("aria-label", localized.rainDistrictPromptDismiss);
  query<HTMLButtonElement>("#settings").title = localized.settings;
  query<HTMLButtonElement>("#settings").setAttribute("aria-label", localized.settings);
  renderSidePanelTabLabels(language);
}

function renderReadingScope(language: Language): void {
  const location = state.settings?.location ?? DEFAULT_LOCATION_ID;
  const hasStationReading = state.data
    ? selectLocationTemperature(state.data.current, location, language).locationName !== null
    : true;
  const scope = readingScope(location, language, hasStationReading);
  els.readingScopeNote.textContent = scope.note ?? "";
  els.labelCurrentTemp.parentElement?.setAttribute("title", scope.temperatureTitle);
  els.labelHumidity.parentElement?.setAttribute("title", scope.humidityTitle);
  els.labelUv.parentElement?.setAttribute("title", scope.uvTitle);
}

function activeLanguage(): Language {
  return state.data?.language ?? state.settings?.language ?? "tc";
}

function copy(language: Language = activeLanguage()): (typeof COPY)[Language] {
  return COPY[language] ?? COPY.tc;
}

function localText(
  values: Record<Language, string>,
  language: Language = activeLanguage()
): string {
  return values[language] ?? values.tc;
}

function clearPreviewClickTimer(): void {
  if (previewClickTimer === undefined) return;
  window.clearTimeout(previewClickTimer);
  previewClickTimer = undefined;
}

function showImageryStepFeedback(direction: -1 | 1): void {
  clearImageryStepFeedback();
  const className = direction < 0 ? "is-stepping-left" : "is-stepping-right";
  void els.imageryOpen.offsetWidth;
  els.imageryOpen.classList.add(className);
  previewFeedbackTimer = window.setTimeout(clearImageryStepFeedback, IMAGERY_STEP_FEEDBACK_MS);
}

function clearImageryStepFeedback(): void {
  if (previewFeedbackTimer !== undefined) {
    window.clearTimeout(previewFeedbackTimer);
    previewFeedbackTimer = undefined;
  }
  els.imageryOpen.classList.remove("is-stepping-left", "is-stepping-right");
}

function showImageryToast(): void {
  if (imageryToastTimer !== undefined) {
    window.clearTimeout(imageryToastTimer);
    imageryToastTimer = undefined;
  }
  els.imageryToast.textContent = copy().imageryExpandHint;
  els.imageryToast.hidden = false;
  imageryToastTimer = window.setTimeout(hideImageryToast, IMAGERY_TOAST_MS);
}

function hideImageryToast(): void {
  if (imageryToastTimer !== undefined) {
    window.clearTimeout(imageryToastTimer);
    imageryToastTimer = undefined;
  }
  els.imageryToast.hidden = true;
}

function shouldIgnorePreviewAction(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest(".imagery-stepper, .radar-playback, button, input"))
  );
}

function renderImageryExpandButton(language: Language = activeLanguage()): void {
  const localized = copy(language);
  const label = els.imageryCard.classList.contains("is-expanded")
    ? localized.collapseImagery
    : localized.expandImagery;
  els.imageryExpand.textContent = label;
  els.imageryExpand.title = label;
  els.imageryExpand.setAttribute("aria-label", label);
}

function imageryTitle(type: ImageryType, language: Language = activeLanguage()): string {
  return sidePanelFullTitle(type, language, 0);
}

function renderSidePanelTabLabels(language: Language = activeLanguage()): void {
  const cycloneCount = state.data?.tropicalCyclones.length ?? 0;
  els.imageryTabList.classList.toggle("has-four-tabs", cycloneCount > 0);
  els.imageryTabs.forEach((tab) => {
    const type = toSidePanelType(tab.dataset.panel);
    const fullTitle = sidePanelFullTitle(type, language, cycloneCount);
    tab.textContent = sidePanelTabTitle(type, language, cycloneCount);
    tab.title = fullTitle;
    tab.setAttribute("aria-label", fullTitle);
  });
}

function empty(message: string): HTMLElement {
  const node = document.createElement("div");
  node.className = "empty-state";
  node.textContent = message;
  return node;
}

function formatUnit(value: number | string | null, unit: string): string {
  return value == null || value === "" ? "--" : `${value}${unit}`;
}

function formatDegree(value: number | string | null): string {
  return value == null || value === "" ? "--" : `${formatNumber(value)}°`;
}

function formatNumber(value: number | string | null): string {
  if (value == null || value === "") return "--";
  return Number.isInteger(value) ? String(value) : String(value);
}

function formatLegacyDate(value: string, weekday: string): string {
  const date = /^\d{8}$/.test(value || "")
    ? `${Number(value.slice(4, 6))}/${Number(value.slice(6, 8))}`
    : value || "--";
  return `${date} ${weekdayShort(weekday, activeLanguage())}`.trim();
}

function imageTime(value: string | undefined): string {
  const match = String(value || "").match(/_(\d{12})\./);
  if (!match) return "";
  const stamp = match[1] ?? "";
  return `${Number(stamp.slice(8, 10))}:${stamp.slice(10, 12)}`;
}

function formatUpdateTime(value: string): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString(dateLocale(activeLanguage()), {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    timeZone: "Asia/Hong_Kong"
  });
}

function weekdayShort(value: string, language: Language): string {
  const weekday = String(value || "").trim();
  if (language === "en") return weekday.slice(0, 3) || weekday;

  const english: Record<string, string> = {
    Sun: "日",
    Mon: "一",
    Tue: "二",
    Wed: "三",
    Thu: "四",
    Fri: "五",
    Sat: "六"
  };
  const englishWeekday = english[weekday.slice(0, 3)];
  if (englishWeekday) return englishWeekday;
  return weekday.replace("星期", "").replace("周", "").replace("週", "").replace("禮拜", "");
}

function localWeatherIconUrl(icon: number | string | null): string {
  const assetPath = weatherIconAssetPath(icon);
  return assetPath ? browserApi.runtime.getUrl(assetPath) : "";
}

function setWeatherIcon(img: HTMLImageElement, icon: number | string | null, alt = ""): void {
  const url = localWeatherIconUrl(icon);
  img.alt = alt;
  img.hidden = !url;
  if (!url) {
    img.removeAttribute("src");
    return;
  }
  img.src = url;
}

function dateLocale(language: Language): string {
  if (language === "en") return "en-HK";
  if (language === "sc") return "zh-Hans-HK";
  return "zh-Hant-HK";
}

function toImageryType(value: string | undefined): ImageryType {
  if (value === "satellite") return value;
  if (value === "lightning") return value;
  return "radar";
}

function toSidePanelType(value: string | undefined): SidePanelType {
  if (value === "typhoon") return "typhoon";
  return toImageryType(value);
}

function isRadarRangeId(value: string | undefined): value is RadarRangeId {
  return value === "range0" || value === "range1" || value === "range2";
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function query<T extends Element>(selector: string, root: ParentNode = document): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required element: ${selector}`);
  return element;
}
