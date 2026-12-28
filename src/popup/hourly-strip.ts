import { browserApi } from "../shared/browser-api";
import {
  getHourlyForecastWindow,
  HOUR_MS,
  type HourlyForecast,
  type HourlyForecastHour,
  type HourlyStation
} from "../shared/hourly-forecast";
import { weatherIconAssetPath } from "../shared/local-weather-assets";
import type { Language } from "../shared/types";
import { weatherCaption } from "./weather-caption";

const VISIBLE_HOURS = 7;
const LOCALES = { tc: "zh-Hant-HK", sc: "zh-Hans-HK", en: "en-HK" };
const COPY = {
  tc: {
    title: "逐小時預報",
    range: "未來24小時",
    source: "來源：香港天文台自動預報（非官方預報）· © 香港特區政府",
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
    source: "来源：香港天文台自动预报（非官方预报）· © 香港特区政府",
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
    source: "Source: HKO automatic model · unofficial forecast · © HKSAR Government",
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

const SVG = "http://www.w3.org/2000/svg";

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {}
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}

function hkDate(time: number, language: Language, withWeekday = true): string {
  return new Intl.DateTimeFormat(LOCALES[language], {
    timeZone: "Asia/Hong_Kong",
    month: "numeric",
    day: "numeric",
    ...(withWeekday ? { weekday: "short" } : {})
  }).format(time);
}

function hkHour(time: number): string {
  return new Intl.DateTimeFormat("en-HK", {
    timeZone: "Asia/Hong_Kong",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(time);
}

function formatTemperature(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 10) / 10}°C`;
}

function formatHumidity(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 10) / 10}%`;
}

function iconCaption(hour: HourlyForecastHour, language: Language): string {
  const icon = hour.icon;
  if (icon === null) return "—";
  if ([702, 712, 722, 742, 752].includes(icon)) return COPY[language].fine;
  if ([701, 711, 721, 741, 751].includes(icon)) return COPY[language].cloudy;
  return weatherCaption(icon, language) || "—";
}

/** Live OCF has additional night codes absent from bundled icons. Render a generic
 * night/cloud pictogram for the documented condition, without inventing moon phase. */
function weatherIcon(hour: HourlyForecastHour, language: Language): HTMLElement | SVGSVGElement {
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
    const icon = svg("svg", {
      viewBox: "0 0 32 32",
      "aria-hidden": "true",
      class: "hourly-weather-icon"
    });
    icon.append(svg("path", { d: "M19 2a11 11 0 1 0 10 15A10 10 0 0 1 19 2Z", fill: "#edc55c" }));
    icon.append(
      svg("path", {
        d: "M4 26a5 5 0 0 1 1-10 8 8 0 0 1 15 2 5 5 0 0 1 0 10H7Z",
        fill: "#dcebf5",
        stroke: "#537b9a",
        "stroke-width": 1.6
      })
    );
    // Mainly cloudy nights use a larger cloud, not a guessed lunar phase.
    if (hour.icon % 10 === 1) {
      icon.append(
        svg("path", {
          d: "M12 26a5 5 0 0 1 1-10 7 7 0 0 1 13 3 4.5 4.5 0 0 1 0 9H15Z",
          fill: "#cbdfea",
          stroke: "#537b9a",
          "stroke-width": 1.2
        })
      );
    }
    icon.setAttribute("aria-label", iconCaption(hour, language));
    return icon;
  }
  const missing = document.createElement("span");
  missing.className = "hourly-weather-icon hourly-missing";
  missing.textContent = "—";
  return missing;
}

function chartFor(hours: HourlyForecastHour[], columns: number): SVGSVGElement {
  const chart = svg("svg", {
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
  const defs = svg("defs");
  const gradient = svg("linearGradient", {
    id: "hourly-temperature-fill",
    x1: "0%",
    y1: "0%",
    x2: "0%",
    y2: "100%"
  });
  gradient.append(
    svg("stop", { offset: "0%", "stop-color": "#63adea", "stop-opacity": ".36" }),
    svg("stop", { offset: "100%", "stop-color": "#63adea", "stop-opacity": "0" })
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
        svg("path", {
          d: `${d} L${end.x} 60 L${start.x} 60 Z`,
          fill: "url(#hourly-temperature-fill)"
        }),
        svg("path", { d, class: "hourly-temperature-line" })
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
    const label = svg("text", {
      x: index * 100 + 50,
      y: point ? point.y - 8 : 30,
      class: "hourly-temperature-label"
    });
    label.textContent = point ? formatTemperature(point.value) : "—";
    chart.append(label);
    if (point)
      chart.append(
        svg("circle", { cx: point.x, cy: point.y, r: 3.5, class: "hourly-temperature-dot" })
      );
  }
  return chart;
}

function hourColumn(
  hour: HourlyForecastHour,
  language: Language,
  now: number,
  columns: number
): HTMLElement {
  const col = document.createElement("div");
  const localized = COPY[language];
  const current = hour.time === Math.floor(now / HOUR_MS) * HOUR_MS;
  col.className = "hourly-column";
  col.style.flexBasis = `${100 / columns}%`;
  col.dataset.time = String(hour.time);
  if (current) col.classList.add("is-current-hour");
  if (hkHour(hour.time) === "00:00") col.classList.add("is-new-day");
  col.setAttribute("role", "listitem");
  col.setAttribute(
    "aria-label",
    [
      hkDate(hour.time, language),
      hkHour(hour.time),
      current ? localized.current : "",
      `${localized.temperature}: ${formatTemperature(hour.temperature)}`,
      `${localized.weather}: ${iconCaption(hour, language)}`,
      `${localized.humidity}: ${formatHumidity(hour.humidity)}`
    ]
      .filter(Boolean)
      .join(", ")
  );
  const time = document.createElement("span");
  time.className = "hourly-time";
  time.textContent = hkHour(hour.time);
  if (hkHour(hour.time) === "00:00") time.title = hkDate(hour.time, language);
  const icon = weatherIcon(hour, language);
  const humidity = document.createElement("span");
  humidity.className = "hourly-humidity";
  const drop = svg("svg", { class: "hourly-droplet", viewBox: "0 0 12 16", "aria-hidden": "true" });
  drop.append(svg("path", { d: "M6 0C4 4 0 8 0 11a6 5 0 0 0 12 0C12 8 8 4 6 0Z" }));
  humidity.append(drop, document.createTextNode(formatHumidity(hour.humidity)));
  // All visible pieces move inside the same scroll track. Accessible name carries
  // temperature from the visual SVG, which is hidden from assistive technology.
  col.append(time, icon, humidity);
  return col;
}

export class HourlyStrip {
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
    const localized = COPY[this.language];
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
    const columns = Math.max(VISIBLE_HOURS, hours.length);
    this.track.style.width = `${(columns / VISIBLE_HOURS) * 100}%`;
    this.track.append(
      ...hours.map((hour) => hourColumn(hour, this.language, now, columns)),
      chartFor(hours, columns)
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
    return this.viewport.clientWidth / VISIBLE_HOURS || 1;
  }
  private maxIndex(): number {
    return Math.max(0, this.hours.length - VISIBLE_HOURS);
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
    const last = this.hours[Math.min(start + VISIBLE_HOURS - 1, this.hours.length - 1)]!;
    const firstDate = hkDate(first.time, this.language);
    const lastDate = hkDate(last.time, this.language);
    this.date.textContent = firstDate === lastDate ? firstDate : `${firstDate} – ${lastDate}`;
    this.previous.disabled = this.viewport.scrollLeft <= 1;
    this.next.disabled =
      this.viewport.scrollLeft >= this.viewport.scrollWidth - this.viewport.clientWidth - 1;
  }
}
