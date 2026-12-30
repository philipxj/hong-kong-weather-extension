import { beforeEach, describe, expect, it, vi } from "vitest";

import { applyLocationSelection } from "../src/popup/location-selector";
import { HONG_KONG_LOCATIONS, isLocationId } from "../src/shared/hk-locations";
import { REGIONAL_STATIONS } from "../src/shared/regional-weather";
import { DEFAULT_SETTINGS, getSettings } from "../src/shared/weather-service";
import type { Settings } from "../src/shared/types";

const storage = new Map<string, unknown>();
const sentMessages: string[] = [];

vi.mock("../src/shared/browser-api", () => ({
  browserApi: {
    storage: {
      sync: {
        get: <T>(key: string) => ({
          [key]: storage.get(`hk-weather-alerts:sync:${key}`) as T | undefined
        }),
        set: (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) {
            storage.set(`hk-weather-alerts:sync:${key}`, value);
          }
          return Promise.resolve();
        }
      }
    },
    runtime: {
      sendMessage: (message: { type: string }) => {
        sentMessages.push(message.type);
        return Promise.resolve({ ok: true });
      }
    }
  }
}));

beforeEach(() => {
  storage.clear();
  sentMessages.length = 0;
  storage.set("hk-weather-alerts:sync:settings", DEFAULT_SETTINGS satisfies Settings);
});

describe("regional dashboard and quick district switching integration", () => {
  it("maps every Overview district to a valid regional station and never leaves a district unreachable", () => {
    const mapped = REGIONAL_STATIONS.flatMap((station) =>
      station.locationId === null ? [] : [station.locationId]
    );
    for (const locationId of mapped) {
      expect(isLocationId(locationId)).toBe(true);
    }
    expect(new Set(mapped)).toEqual(new Set(HONG_KONG_LOCATIONS.map((location) => location.id)));
  });

  it("reuses the shared district selection path for regional click-through with badge reconciliation", async () => {
    const settings = await applyLocationSelection("sha-tin");
    expect(settings.location).toBe("sha-tin");
    expect(sentMessages).toEqual(["updateBadge"]);
    expect((await getSettings()).location).toBe("sha-tin");

    sentMessages.length = 0;
    await applyLocationSelection("sha-tin");
    expect(sentMessages).toEqual([]);

    await applyLocationSelection("unsupported-station");
    expect((await getSettings()).location).toBe("sha-tin");
    expect(sentMessages).toEqual([]);
  });
});
