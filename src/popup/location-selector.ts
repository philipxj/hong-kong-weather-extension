import {
  DEFAULT_LOCATION_ID,
  HONG_KONG_LOCATIONS,
  isLocationId,
  type LocationId
} from "../shared/hk-locations";
import { selectWeatherLocation } from "../shared/location-selection";
import type { Language, Settings } from "../shared/types";
import { currentTemperatureLabel } from "./location-reading";

const COPY: Record<
  Language,
  {
    heading: string;
    toggleHint: string;
    defaultOption: string;
    defaultOptionTitle: string;
    optionTitle: (name: string, station: string) => string;
  }
> = {
  tc: {
    heading: "選擇地區",
    toggleHint: "按一下選擇地區，切換氣溫、工具列徽章及降雨預報",
    defaultOption: "全港",
    defaultOptionTitle: "全港（香港天文台總部）",
    optionTitle: (name, station) => `${name}（${station} 氣象站）`
  },
  sc: {
    heading: "选择地区",
    toggleHint: "按一下选择地区，切换气温、工具栏徽章及降雨预报",
    defaultOption: "全港",
    defaultOptionTitle: "全港（香港天文台总部）",
    optionTitle: (name, station) => `${name}（${station} 气象站）`
  },
  en: {
    heading: "Choose district",
    toggleHint: "Choose a district to switch temperature, toolbar badge and rain forecast",
    defaultOption: "Hong Kong-wide",
    defaultOptionTitle: "Hong Kong-wide (Hong Kong Observatory)",
    optionTitle: (name, station) => `${name} (${station} station)`
  }
};

/** Shared selection handler for the Overview label and the regional tab (#83). */
export async function applyLocationSelection(requested: unknown): Promise<Settings> {
  return selectWeatherLocation(requested);
}

export interface LocationSelectorConfig {
  toggle: HTMLButtonElement;
  menu: HTMLElement;
  onApplied: (settings: Settings, previous: LocationId) => void;
}

export interface LocationSelector {
  render(language: Language, selected: LocationId): void;
  close(options?: { restoreFocus?: boolean }): void;
  isOpen(): boolean;
}

export function createLocationSelector(config: LocationSelectorConfig): LocationSelector {
  const { toggle, menu, onApplied } = config;
  const shell = toggle.closest<HTMLElement>(".popup-shell");
  if (!shell) throw new Error("District selector must live inside the popup shell");
  const optionsElement = menu.querySelector<HTMLElement>("#district-selector-options");
  const headingElement = menu.querySelector<HTMLElement>("#district-selector-heading");
  if (!optionsElement || !headingElement) throw new Error("Missing district selector elements");
  const options: HTMLElement = optionsElement;
  const heading: HTMLElement = headingElement;

  let language: Language = "tc";
  let selected: LocationId = DEFAULT_LOCATION_ID;
  let open = false;
  let applying = false;
  let rendered = false;

  const visibleOptions = (): HTMLButtonElement[] =>
    [...options.querySelectorAll<HTMLButtonElement>("[role='option']")].filter(
      (option) => !option.hidden
    );

  function focusOption(index: number): void {
    const list = visibleOptions();
    if (!list.length) return;
    const safe = Math.min(Math.max(0, index), list.length - 1);
    list[safe]?.focus();
  }

  function selectedIndex(): number {
    return Math.max(
      0,
      visibleOptions().findIndex((option) => option.dataset.locationId === selected)
    );
  }

  function positionMenu(): void {
    menu.hidden = false;
    const toggleRect = toggle.getBoundingClientRect();
    const shellRect = shell!.getBoundingClientRect();
    const left = Math.min(
      Math.max(6, toggleRect.left - shellRect.left),
      Math.max(6, shellRect.width - menu.offsetWidth - 6)
    );
    const below = toggleRect.bottom - shellRect.top + 4;
    const above = toggleRect.top - shellRect.top - menu.offsetHeight - 4;
    const top =
      below + menu.offsetHeight <= shellRect.height - 6
        ? below
        : Math.max(6, above);
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function show(): void {
    if (open) return;
    open = true;
    positionMenu();
    toggle.setAttribute("aria-expanded", "true");
    focusOption(selectedIndex());
  }

  function close({ restoreFocus = false }: { restoreFocus?: boolean } = {}): void {
    if (!open) return;
    open = false;
    menu.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    if (restoreFocus) toggle.focus();
  }

  async function activate(option: HTMLButtonElement): Promise<void> {
    const requested = option.dataset.locationId;
    if (!isLocationId(requested) || applying) return;
    applying = true;
    try {
      const previous = selected;
      const settings = await applyLocationSelection(requested);
      close({ restoreFocus: true });
      if (settings.location !== previous) onApplied(settings, previous);
    } finally {
      applying = false;
    }
  }

  toggle.addEventListener("click", () => {
    if (open) close({ restoreFocus: true });
    else show();
  });
  toggle.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown" && event.key !== "ArrowUp")
      return;
    event.preventDefault();
    if (open) {
      close({ restoreFocus: true });
      return;
    }
    show();
    if (event.key === "ArrowUp") focusOption(selectedIndex() - 1);
  });
  menu.addEventListener("keydown", (event) => {
    const list = visibleOptions();
    const current = list.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      close({ restoreFocus: true });
      return;
    }
    if (event.key === "Tab") {
      close();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      focusOption((current < 0 ? selectedIndex() : current) + delta);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusOption(event.key === "Home" ? 0 : list.length - 1);
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && current >= 0) {
      event.preventDefault();
      void activate(list[current]!);
    }
  });
  menu.addEventListener("click", (event) => {
    const option = (event.target instanceof Element ? event.target : null)?.closest<HTMLButtonElement>(
      "[role='option']"
    );
    if (option && menu.contains(option)) void activate(option);
  });
  document.addEventListener(
    "click",
    (event) => {
      if (!open) return;
      const target = event.target;
      if (target instanceof Node && (toggle.contains(target) || menu.contains(target))) return;
      close();
    },
    { capture: true }
  );
  document.addEventListener("keydown", (event) => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      close({ restoreFocus: true });
    }
  });
  // With #81's three-tab navigation, hide the popover if the Overview panel is left.
  const overview = document.querySelector<HTMLElement>("#content");
  if (overview) {
    new MutationObserver(() => {
      if (overview.hidden) close();
    }).observe(overview, { attributes: true, attributeFilter: ["hidden"] });
  }

  function render(nextLanguage: Language, nextSelected: LocationId): void {
    const next = isLocationId(nextSelected) ? nextSelected : DEFAULT_LOCATION_ID;
    // A background refresh re-renders the popup; keep the open menu and focused option
    // untouched when neither the language nor the district changed.
    if (rendered && language === nextLanguage && selected === next) return;
    rendered = true;
    const wasOpen = open;
    language = nextLanguage;
    selected = next;
    const copy = COPY[language] ?? COPY.tc;
    const name = selected === DEFAULT_LOCATION_ID ? null : HONG_KONG_LOCATIONS.find(
      (location) => location.id === selected
    )?.name[language] ?? null;
    const label = currentTemperatureLabel(name, language);
    const chevron = toggle.querySelector<HTMLElement>(".district-selector-chevron");
    const labelNode = toggle.querySelector<HTMLElement>(".district-selector-label");
    if (labelNode) labelNode.textContent = label;
    if (chevron) chevron.textContent = "▾";
    toggle.title = `${label} — ${copy.toggleHint}`;
    toggle.setAttribute("aria-label", `${label} — ${copy.toggleHint}`);
    toggle.setAttribute("aria-haspopup", "listbox");
    toggle.setAttribute("aria-controls", "district-selector-options");
    heading.textContent = copy.heading;
    options.setAttribute("aria-label", copy.heading);

    const items: Array<{ id: LocationId; label: string; title: string }> = [
      { id: DEFAULT_LOCATION_ID, label: copy.defaultOption, title: copy.defaultOptionTitle },
      ...HONG_KONG_LOCATIONS.map((location) => ({
        id: location.id,
        label: location.name[language],
        title: copy.optionTitle(location.name[language], location.temperatureStation[language])
      }))
    ];
    options.replaceChildren(
      ...items.map((item) => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "district-selector-option";
        option.setAttribute("role", "option");
        option.dataset.locationId = item.id;
        option.textContent = item.label;
        option.title = item.title;
        option.setAttribute("aria-label", item.title);
        option.setAttribute("aria-selected", String(item.id === selected));
        return option;
      })
    );
    if (wasOpen) {
      close();
    }
  }

  return {
    render,
    close,
    isOpen: () => open
  };
}
