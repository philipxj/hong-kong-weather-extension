import { browserApi } from "../shared/browser-api";
import { weatherIconAssetPath } from "../shared/local-weather-assets";
import type { ForecastDay, Language, WeatherData } from "../shared/types";

/**
 * Self-contained nine-day Forecast panel for the #81 three-tab navigation contract.
 *
 * Contract for #81 (no second tab system is implemented here):
 * - Panel element ID: `forecast-panel`; tab hook: `[data-panel="forecast"]`.
 * - `hk-weather:open-forecast` (cancelable, detail `{ date?: string }`) is dispatched when an
 *   Overview day is activated. A tab controller may call preventDefault() to own tab switching
 *   and call `setForecastPanelVisible(true)` / `closeForecastPanel()`; otherwise this module
 *   toggles `#content` and `#forecast-panel` as a fallback. Set `--forecast-tab-space` on
 *   `.popup-shell` if the tab strip takes vertical space above the panel.
 * - `hk-weather:close-forecast` (cancelable) is dispatched by the panel's Back control.
 * - `renderForecastPanel(data)` renders from the existing weather cache with no extra fetch.
 */
export const FORECAST_PANEL_ID = "forecast-panel";
export const FORECAST_OPEN_EVENT = "hk-weather:open-forecast";
export const FORECAST_CLOSE_EVENT = "hk-weather:close-forecast";
export const FORECAST_DATE_ATTRIBUTE = "data-forecast-date";

const LOCALES: Record<Language, string> = {
  tc: "zh-Hant-HK",
  sc: "zh-Hans-HK",
  en: "en-HK"
};

const UNAVAILABLE = "—";

const COPY: Record<
  Language,
  {
    back: string;
    empty: string;
    issued: string;
    loading: string;
    overviewLabel: string;
    overviewMissing: string;
    panelLabel: string;
    source: string;
    stale: string;
    updated: string;
  }
> = {
  tc: {
    back: "返回概覽",
    empty: "沒有九天天氣預報資料。",
    issued: "天文台發佈",
    loading: "載入九天天氣預報中...",
    overviewLabel: "官方天氣概況",
    overviewMissing: "未有官方天氣概況資料",
    panelLabel: "九天天氣預報",
    source: "來源：香港天文台九天天氣預報 · © 香港特區政府",
    stale: "快取資料",
    updated: "更新"
  },
  sc: {
    back: "返回概览",
    empty: "没有九天天气预报资料。",
    issued: "天文台发布",
    loading: "载入九天天气预报中...",
    overviewLabel: "官方天气概况",
    overviewMissing: "未有官方天气概况资料",
    panelLabel: "九天天气预报",
    source: "来源：香港天文台九天天气预报 · © 香港特区政府",
    stale: "快取资料",
    updated: "更新"
  },
  en: {
    back: "Back to Overview",
    empty: "No nine-day forecast data available.",
    issued: "HKO issued",
    loading: "Loading nine-day weather forecast...",
    overviewLabel: "Official weather overview",
    overviewMissing: "Official weather overview unavailable",
    panelLabel: "Nine-Day Weather Forecast",
    source: "Source: Hong Kong Observatory Nine-Day Weather Forecast · © HKSAR Government",
    stale: "Cached data",
    updated: "Updated"
  }
};

export function forecastCopy(language: Language): (typeof COPY)[Language] {
  return COPY[language] ?? COPY.tc;
}

export function formatForecastDate(date: string, weekday: string, language: Language): string {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec((date || "").trim());
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const utc = new Date(Date.UTC(year, month - 1, day));
    if (
      utc.getUTCFullYear() === year &&
      utc.getUTCMonth() + 1 === month &&
      utc.getUTCDate() === day
    ) {
      const locale = LOCALES[language] ?? LOCALES.tc;
      const datePart = new Intl.DateTimeFormat(locale, {
        timeZone: "UTC",
        month: language === "en" ? "short" : "long",
        day: "numeric"
      }).format(utc);
      const weekdayPart = new Intl.DateTimeFormat(locale, {
        timeZone: "UTC",
        weekday: "short"
      }).format(utc);
      return language === "en" ? `${weekdayPart} ${datePart}` : `${datePart} ${weekdayPart}`;
    }
  }
  return formatForecastWeekday(weekday, language);
}

function formatForecastWeekday(weekday: string, language: Language): string {
  const value = (weekday || "").trim();
  if (!value) return UNAVAILABLE;
  if (language === "en") return value.slice(0, 3);
  const chinese: Record<string, string> = {
    Sun: "日",
    Mon: "一",
    Tue: "二",
    Wed: "三",
    Thu: "四",
    Fri: "五",
    Sat: "六"
  };
  return chinese[value.slice(0, 3)] ?? value.replace(/星期|週|周|禮拜/g, "");
}

export function formatForecastTemperature(minTemp: number | null, maxTemp: number | null): string {
  if (minTemp === null && maxTemp === null) return UNAVAILABLE;
  const format = (value: number | null) => (value === null ? UNAVAILABLE : String(value));
  return `${format(minTemp)}–${format(maxTemp)}°C`;
}

export function formatForecastHumidity(humidity: string): string {
  const value = (humidity || "").trim();
  if (!value) return UNAVAILABLE;
  const normalized = value.replace("-", "–");
  return normalized.includes("%") ? normalized : `${normalized}%`;
}

export function formatForecastWind(wind: string): string {
  const value = (wind || "").trim();
  return value || UNAVAILABLE;
}

function formatUpdateTime(value: string, language: Language): string {
  if (!value) return UNAVAILABLE;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(LOCALES[language] ?? LOCALES.tc, {
    timeZone: "Asia/Hong_Kong",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(date);
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderForecastPanel(
  data: WeatherData | null,
  options: { loading?: boolean; language?: Language } = {}
): void {
  const panel = document.getElementById(FORECAST_PANEL_ID);
  if (!panel) return;

  const language = data?.language ?? options.language ?? "tc";
  const localized = forecastCopy(language);
  const focusedDate =
    panel.querySelector<HTMLElement>(".forecast-detail-day.is-focused")?.dataset.forecastDate ??
    null;

  panel.setAttribute("aria-label", localized.panelLabel);
  panel.replaceChildren();

  const header = element("div", "forecast-panel-header");
  const headingRow = element("div", "forecast-panel-heading-row");
  headingRow.append(element("h2", "forecast-panel-title", localized.panelLabel));
  const back = element("button", "forecast-detail-back", localized.back);
  back.type = "button";
  back.addEventListener("click", () => closeForecastPanel());
  headingRow.append(back);
  header.append(headingRow);

  const situation = data?.forecastOverview?.generalSituation?.trim() ?? "";
  if (situation) {
    const overview = element("div", "forecast-overview");
    overview.append(element("span", "forecast-overview-label", localized.overviewLabel));
    overview.append(element("p", "forecast-general-situation", situation));
    if (data?.forecastOverview?.updateTime) {
      overview.append(
        element(
          "span",
          "forecast-overview-issued",
          `${localized.issued} ${formatUpdateTime(data.forecastOverview.updateTime, language)}`
        )
      );
    }
    header.append(overview);
  } else if (data && data.forecast.length > 0) {
    header.append(element("div", "forecast-overview-missing", localized.overviewMissing));
  }

  const forecastStale = data?.sliceStates?.forecast.stale ?? data?.stale ?? false;
  const forecastError = data?.sliceStates?.forecast.error ?? data?.error ?? null;
  if (options.loading) header.append(element("div", "forecast-panel-loading", localized.loading));
  if (forecastStale) header.append(element("div", "forecast-panel-stale", localized.stale));
  if (forecastError?.message) {
    header.append(element("div", "forecast-panel-error", forecastError.message));
  }
  panel.append(header);

  const list = element("div", "forecast-detail-list");
  list.className = "forecast-detail-list";
  list.setAttribute("role", "list");
  list.setAttribute("aria-label", localized.panelLabel);
  const days = data?.forecast ?? [];
  if (!days.length) {
    list.append(
      element("div", "empty-state", options.loading ? localized.loading : localized.empty)
    );
  } else {
    for (const day of days) {
      list.append(renderForecastDay(day, language));
    }
  }
  panel.append(list);

  const footer = element("div", "forecast-panel-footer");
  footer.append(element("span", "forecast-panel-source", localized.source));
  const fetchedAt = data?.sliceStates?.forecast.fetchedAt ?? data?.fetchedAt ?? "";
  const update = `${localized.updated} ${formatUpdateTime(fetchedAt, language)}`;
  footer.append(element("span", "forecast-panel-update", update));
  panel.append(footer);

  if (focusedDate) {
    panel
      .querySelector<HTMLElement>(
        `.forecast-detail-day[data-forecast-date="${CSS.escape(focusedDate)}"]`
      )
      ?.classList.add("is-focused");
  }
}

function renderForecastDay(day: ForecastDay, language: Language): HTMLElement {
  const row = element("div", "forecast-detail-day");
  row.setAttribute("role", "listitem");
  row.tabIndex = -1;
  if (day.date) row.setAttribute(FORECAST_DATE_ATTRIBUTE, day.date);

  const date = element(
    "span",
    "forecast-detail-date",
    formatForecastDate(day.date, day.weekday, language)
  );
  const icon = document.createElement("img");
  icon.className = "forecast-detail-icon";
  const iconPath = weatherIconAssetPath(day.icon);
  if (iconPath) {
    icon.src = browserApi.runtime.getUrl(iconPath);
    icon.alt = day.text || "";
  } else {
    icon.alt = "";
    icon.hidden = true;
  }
  icon.draggable = false;

  const temp = element(
    "span",
    "forecast-detail-temp",
    formatForecastTemperature(day.minTemp, day.maxTemp)
  );
  const humidity = element(
    "span",
    "forecast-detail-humidity",
    formatForecastHumidity(day.humidity)
  );
  const wind = element("span", "forecast-detail-wind", formatForecastWind(day.wind));
  const text = element("span", "forecast-detail-text", day.text.trim() || UNAVAILABLE);

  row.append(date, icon, temp, humidity, wind, text);
  row.setAttribute(
    "aria-label",
    [date.textContent, temp.textContent, humidity.textContent, wind.textContent, text.textContent]
      .filter(Boolean)
      .join(", ")
  );
  return row;
}

export function setForecastPanelVisible(visible: boolean): boolean {
  const panel = document.getElementById(FORECAST_PANEL_ID);
  if (!panel) return false;
  const content = document.getElementById("content");
  if (content) content.hidden = visible;
  document.getElementById("overview-panel")?.toggleAttribute("hidden", visible);
  panel.hidden = !visible;
  document.querySelectorAll<HTMLElement>('[data-panel="forecast"]').forEach((tab) => {
    tab.setAttribute("aria-selected", String(visible));
  });
  document.querySelectorAll<HTMLElement>('[data-panel="overview"]').forEach((tab) => {
    tab.setAttribute("aria-selected", String(!visible));
  });
  return true;
}

export function openForecastPanel(date?: string | null): void {
  document.dispatchEvent(
    new CustomEvent<{ date: string | null }>(FORECAST_OPEN_EVENT, {
      bubbles: true,
      cancelable: true,
      detail: { date: date ?? null }
    })
  );
}

export function closeForecastPanel(): void {
  const event = new CustomEvent(FORECAST_CLOSE_EVENT, { bubbles: true, cancelable: true });
  document.dispatchEvent(event);
  if (!event.defaultPrevented) setForecastPanelVisible(false);
}

export function focusForecastDate(date: string): void {
  const panel = document.getElementById(FORECAST_PANEL_ID);
  if (!panel || !date) return;
  const row = panel.querySelector<HTMLElement>(
    `.forecast-detail-day[${FORECAST_DATE_ATTRIBUTE}="${CSS.escape(date)}"]`
  );
  if (!row) return;
  panel.querySelectorAll(".forecast-detail-day.is-focused").forEach((node) => {
    node.classList.remove("is-focused");
  });
  row.classList.add("is-focused");
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest" });
}

/** Wires the existing seven Overview cards to the Forecast panel without changing their visuals. */
export function installForecastPanelNavigation(): void {
  const list = document.getElementById("forecast-list");
  if (!list) return;
  list.addEventListener("click", (event) => {
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(".legacy-forecast-day")
        : null;
    const date = row?.dataset.forecastDate;
    if (date) openForecastPanel(date);
  });
  list.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(".legacy-forecast-day")
        : null;
    const date = row?.dataset.forecastDate;
    if (!date) return;
    event.preventDefault();
    openForecastPanel(date);
  });
  document.addEventListener(FORECAST_OPEN_EVENT, (event) => {
    const custom = event as CustomEvent<{ date?: string | null }>;
    // Defer the fallback so a #81 tab controller can claim the event synchronously.
    queueMicrotask(() => {
      if (!event.defaultPrevented) setForecastPanelVisible(true);
      if (custom.detail?.date) focusForecastDate(custom.detail.date);
    });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.getElementById(FORECAST_PANEL_ID)?.hidden) {
      closeForecastPanel();
    }
  });
}
