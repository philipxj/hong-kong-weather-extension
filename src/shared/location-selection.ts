import { browserApi } from "./browser-api";
import { DEFAULT_LOCATION_ID, isLocationId, type LocationId } from "./hk-locations";
import { getSettings, saveSettings } from "./weather-service";
import type { Settings } from "./types";

/** Stored values are untrusted: any unknown id falls back to the HKO default. */
export function normalizeLocationId(value: unknown): LocationId {
  return isLocationId(value) ? value : DEFAULT_LOCATION_ID;
}

/**
 * The single location-preference write path for every selection surface (Overview district
 * label, regional tab, options page). Unknown ids are ignored so an unsupported station cannot
 * silently reset the user's district; the default HKO location is an explicit valid choice.
 */
export async function selectWeatherLocation(requested: unknown): Promise<Settings> {
  const current = await getSettings();
  if (!isLocationId(requested) || requested === current.location) return current;

  const next: Settings = { ...current, location: requested };
  await saveSettings({ location: requested });
  // The background worker also reacts to storage.onChanged; ask it to reconcile the badge
  // immediately so a quick switch never leaves the previous district's badge behind.
  try {
    await browserApi.runtime.sendMessage<{ ok: boolean }>({ type: "updateBadge" });
  } catch {
    // Best effort: storage.onChanged still keeps the badge in sync in production.
  }
  return next;
}
