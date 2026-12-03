import { describe, expect, test } from "vitest";
import { DEFAULT_SETTINGS } from "../src/shared/weather-service";
import { optionsSaveAction } from "../src/options/save-action";

describe("options save action", () => {
  test("does not refresh weather for notification-only changes", () => {
    expect(
      optionsSaveAction(DEFAULT_SETTINGS, {
        ...DEFAULT_SETTINGS,
        notifyUpdated: !DEFAULT_SETTINGS.notifyUpdated
      })
    ).toBe("save-only");
  });

  test("does not refresh weather for notification category changes", () => {
    expect(
      optionsSaveAction(DEFAULT_SETTINGS, {
        ...DEFAULT_SETTINGS,
        notifyWarningCategories: ["rain-black"]
      })
    ).toBe("save-only");
  });

  test("updates the badge from cache for badge-only changes", () => {
    expect(
      optionsSaveAction(DEFAULT_SETTINGS, {
        ...DEFAULT_SETTINGS,
        badgeMode: "temperature"
      })
    ).toBe("update-badge");
  });

  test("updates the badge from cache for toolbar badge warning category changes", () => {
    expect(
      optionsSaveAction(DEFAULT_SETTINGS, {
        ...DEFAULT_SETTINGS,
        badgeWarningCategories: ["thunderstorm"]
      })
    ).toBe("update-badge");
  });

  test("updates the badge from cached station readings when the location changes", () => {
    expect(
      optionsSaveAction(DEFAULT_SETTINGS, {
        ...DEFAULT_SETTINGS,
        location: "sha-tin"
      })
    ).toBe("update-badge");
  });

  test("only saves when rain alerts are toggled; the background reschedules polling", () => {
    expect(
      optionsSaveAction(DEFAULT_SETTINGS, {
        ...DEFAULT_SETTINGS,
        notifyRainNowcast: true
      })
    ).toBe("save-only");
  });

  test("refreshes weather when language changes", () => {
    expect(
      optionsSaveAction(DEFAULT_SETTINGS, {
        ...DEFAULT_SETTINGS,
        language: "en"
      })
    ).toBe("refresh-weather");
  });
});
