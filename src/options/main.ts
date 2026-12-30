import { optionsCopy } from "./options-copy";
import {
  ALL_BADGE_WARNING_CATEGORIES,
  ALL_NOTIFICATION_WARNING_CATEGORIES,
  getSettings,
  saveSettings
} from "../shared/weather-service";
import { optionsSaveAction } from "./save-action";
import { browserApi } from "../shared/browser-api";
import { DEFAULT_LOCATION_ID, HONG_KONG_LOCATIONS, isLocationId } from "../shared/hk-locations";
import type {
  BadgeWarningCategory,
  Language,
  NotificationWarningCategory,
  Settings
} from "../shared/types";

const form = query<HTMLFormElement>("#options-form");
const status = query<HTMLElement>("#save-status");
const testNotificationRow = query<HTMLElement>("#notification-test-row");
const testNotificationButton = query<HTMLButtonElement>("#test-notification");
const appVersion = query<HTMLElement>("#app-version");

const locationSelect = query<HTMLSelectElement>("#location", form);
let locationDirty = false;

const settings = await getSettings();
applyOptionsLanguage(settings.language);
hydrate(settings);
renderAppVersion();
renderDevDebugControls();

type TestNotificationResponse =
  | {
      ok: true;
      notification: { id: string; permission: string; visibleInChrome: boolean };
    }
  | { ok: false; error: string };

type RefreshWeatherResponse = { ok: true } | { ok: false; error: string };

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void save();
});
form.addEventListener("change", (event) => {
  const target = event.target;
  if (target === locationSelect) locationDirty = true;
  if (target instanceof HTMLInputElement && target.name === "language") {
    applyOptionsLanguage(target.value as Language);
  }
});
browserApi.storage.onChanged(async (changes, areaName) => {
  if (areaName !== "sync" || !changes.settings) return;
  const updated = await getSettings();
  if (!locationDirty) locationSelect.value = updated.location;
  Object.assign(settings, updated);
});
testNotificationButton.addEventListener("click", () => {
  void testNotification();
});

function hydrate(values: Settings): void {
  query<HTMLInputElement>(`input[name="language"][value="${values.language}"]`, form).checked =
    true;
  query<HTMLInputElement>("#notifyIssued", form).checked = values.notifyIssued;
  query<HTMLInputElement>("#notifyCancelled", form).checked = values.notifyCancelled;
  query<HTMLInputElement>("#notifyExtended", form).checked = values.notifyExtended;
  query<HTMLInputElement>("#notifyUpdated", form).checked = values.notifyUpdated;
  query<HTMLInputElement>("#notifyRainNowcast", form).checked = values.notifyRainNowcast;
  locationSelect.value = values.location;
  const selectedCategories = new Set(values.notifyWarningCategories);
  for (const input of queryAll<HTMLInputElement>('input[name="notifyWarningCategories"]', form)) {
    input.checked = selectedCategories.has(input.value as NotificationWarningCategory);
  }
  const selectedBadgeCategories = new Set(values.badgeWarningCategories);
  for (const input of queryAll<HTMLInputElement>('input[name="badgeWarningCategories"]', form)) {
    input.checked = selectedBadgeCategories.has(input.value as BadgeWarningCategory);
  }
  query<HTMLSelectElement>("#badgeMode", form).value = values.badgeMode;
  query<HTMLSelectElement>("#defaultRadarRangeKm", form).value = String(values.defaultRadarRangeKm);
  query<HTMLInputElement>("#currentRefreshMinutes", form).value = String(
    values.currentRefreshMinutes
  );
  query<HTMLInputElement>("#warningCheckMinutes", form).value = String(values.warningCheckMinutes);
}

function readForm(): Settings {
  return {
    language: query<HTMLInputElement>('input[name="language"]:checked', form)
      .value as Settings["language"],
    notifyIssued: query<HTMLInputElement>("#notifyIssued", form).checked,
    notifyCancelled: query<HTMLInputElement>("#notifyCancelled", form).checked,
    notifyExtended: query<HTMLInputElement>("#notifyExtended", form).checked,
    notifyUpdated: query<HTMLInputElement>("#notifyUpdated", form).checked,
    notifyWarningCategories: readNotificationWarningCategories(),
    badgeWarningCategories: readBadgeWarningCategories(),
    badgeMode: query<HTMLSelectElement>("#badgeMode", form).value as Settings["badgeMode"],
    location: isLocationId(locationSelect.value) ? locationSelect.value : DEFAULT_LOCATION_ID,
    notifyRainNowcast: query<HTMLInputElement>("#notifyRainNowcast", form).checked,
    defaultRadarRangeKm: Number(
      query<HTMLSelectElement>("#defaultRadarRangeKm", form).value
    ) as Settings["defaultRadarRangeKm"],
    currentRefreshMinutes: clampNumber(
      query<HTMLInputElement>("#currentRefreshMinutes", form).value,
      10,
      120,
      15
    ),
    warningCheckMinutes: clampNumber(
      query<HTMLInputElement>("#warningCheckMinutes", form).value,
      5,
      60,
      5
    )
  };
}

function readNotificationWarningCategories(): NotificationWarningCategory[] {
  const selected = queryAll<HTMLInputElement>('input[name="notifyWarningCategories"]:checked', form)
    .map((input) => input.value)
    .filter((value): value is NotificationWarningCategory =>
      ALL_NOTIFICATION_WARNING_CATEGORIES.includes(value as NotificationWarningCategory)
    );
  return selected;
}

function readBadgeWarningCategories(): BadgeWarningCategory[] {
  const selected = queryAll<HTMLInputElement>('input[name="badgeWarningCategories"]:checked', form)
    .map((input) => input.value)
    .filter((value): value is BadgeWarningCategory =>
      ALL_BADGE_WARNING_CATEGORIES.includes(value as BadgeWarningCategory)
    );
  return selected;
}

async function save(): Promise<void> {
  const next = readForm();
  // An Options tab left open while the popup quick-switches must not write back its stale
  // district; omit an untouched location so the partial save preserves the latest choice.
  const payload: Partial<Settings> = locationDirty ? next : { ...next };
  if (!locationDirty) delete payload.location;
  await saveSettings(payload);
  const saved = await getSettings();
  const action = optionsSaveAction(settings, saved);

  if (action === "refresh-weather") {
    const response = await browserApi.runtime.sendMessage<RefreshWeatherResponse>({
      type: "refreshWeather",
      force: true
    });
    if (!response?.ok) throw new Error(response?.error ?? "Refresh failed");
  } else if (action === "update-badge") {
    const response = await browserApi.runtime.sendMessage<RefreshWeatherResponse>({
      type: "updateBadge"
    });
    if (!response?.ok) throw new Error(response?.error ?? "Badge update failed");
  }

  Object.assign(settings, saved);
  status.textContent = optionsCopy(saved.language).saved;
  setTimeout(() => {
    status.textContent = "";
  }, 1800);
}

async function testNotification(): Promise<void> {
  const language = query<HTMLInputElement>('input[name="language"]:checked', form)
    .value as Settings["language"];
  const copy = optionsCopy(language);
  try {
    const response = await browserApi.runtime.sendMessage<TestNotificationResponse>({
      type: "testNotification",
      language
    });
    if (!response?.ok) throw new Error(response?.error ?? "Notification test failed");
    status.textContent = response.notification.visibleInChrome
      ? copy.testNotificationSent
      : copy.testNotificationCreatedNoPopup;
  } catch {
    status.textContent = copy.testNotificationFailed;
  }
  setTimeout(() => {
    status.textContent = "";
  }, 2200);
}

function applyOptionsLanguage(language: Language): void {
  const copy = optionsCopy(language);
  document.documentElement.lang =
    language === "en" ? "en" : language === "sc" ? "zh-Hans" : "zh-Hant";
  document.title = `香港天氣預報 ${copy.options}`;
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((element) => {
    const key = element.dataset.i18n as keyof typeof copy | undefined;
    if (!key) return;
    element.textContent = copy[key];
  });
  renderLocationOptions(language);
}

function renderLocationOptions(language: Language): void {
  const selected = locationSelect.value || DEFAULT_LOCATION_ID;
  const defaultOption = new Option(optionsCopy(language).locationDefault, DEFAULT_LOCATION_ID);
  const districtOptions = HONG_KONG_LOCATIONS.map(
    (location) => new Option(location.name[language], location.id)
  );
  locationSelect.replaceChildren(defaultOption, ...districtOptions);
  locationSelect.value = selected;
}

function renderAppVersion(): void {
  const version = browserApi.runtime.getManifest().version;
  appVersion.textContent = version ? `v${version}` : "";
}

function renderDevDebugControls(): void {
  if (import.meta.env.DEV) {
    testNotificationRow.hidden = false;
    return;
  }

  testNotificationRow.remove();
}

function clampNumber(value: string, min: number, max: number, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function query<T extends Element>(selector: string, root: ParentNode = document): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required element: ${selector}`);
  return element;
}

function queryAll<T extends Element>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}
