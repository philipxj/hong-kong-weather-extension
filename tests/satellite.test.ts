import { describe, expect, test } from "vitest";

import {
  formatSatelliteObservedAt,
  isSatelliteStale,
  parseSatelliteMetadata,
  parseSatelliteObservation,
  satelliteFilename,
  satelliteFrameUrls,
  SATELLITE_IMAGE_ROOT,
  SATELLITE_METADATA_URL,
  SATELLITE_STALE_MS
} from "../src/shared/satellite";

const OFFICIAL_SCRIPT = `var mosaic_HK_VIS = [
["202612301420+301420_HK_VIS_NOAA21.png", " 2026-12-30 14:20 HKT", 0, new Date(1798611600000)],
["202612301337+301337_HK_VIS_NOAA20.png", " 2026-12-30 13:37 HKT", 0, new Date(1798609020000)],
["202612301239+301239_HK_VIS_NOAA21.png", " 2026-12-30 12:39 HKT", 0, new Date(1798605540000)]
]`;

describe("HKO satellite imagery", () => {
  test("uses the verified official HKO metadata and true-colour image endpoints", () => {
    expect(SATELLITE_METADATA_URL).toBe(
      "https://www.hko.gov.hk/wxinfo/intersat/satellite/image/data/mosaic_HK_VIS.js"
    );
    expect(SATELLITE_IMAGE_ROOT).toBe(
      "https://www.hko.gov.hk/wxinfo/intersat/satellite/image/t_colour"
    );
  });

  test("parses official JS metadata without eval and keeps newest-first frame order", () => {
    const frames = parseSatelliteMetadata(OFFICIAL_SCRIPT);

    expect(frames.map((frame) => frame.filename)).toEqual([
      "202612301420+301420_HK_VIS_NOAA21.png",
      "202612301337+301337_HK_VIS_NOAA20.png",
      "202612301239+301239_HK_VIS_NOAA21.png"
    ]);
    expect(frames[0]?.url).toBe(
      "https://www.hko.gov.hk/wxinfo/intersat/satellite/image/t_colour/202612301420+301420_HK_VIS_NOAA21.png"
    );
    expect(frames[0]?.observedAtHkt).toBe("202612301420");
    // 2026-12-30 14:20 HKT = 2026-12-30 06:20 UTC, regardless of HKO's epoch field.
    expect(frames[0]?.observedAtMs).toBe(Date.UTC(2026, 11, 30, 6, 20));
  });

  test("orders frame URLs oldest-first so the latest official frame is last", () => {
    const urls = satelliteFrameUrls(parseSatelliteMetadata(OFFICIAL_SCRIPT));

    expect(urls.map(satelliteFilename)).toEqual([
      "202612301239+301239_HK_VIS_NOAA21.png",
      "202612301337+301337_HK_VIS_NOAA20.png",
      "202612301420+301420_HK_VIS_NOAA21.png"
    ]);
    expect(urls.every((url) => url.startsWith(SATELLITE_IMAGE_ROOT))).toBe(true);
    expect(urls[0]).toContain("+301239_");
  });

  test("derives observation time from the filename as HKT and rejects invalid entries", () => {
    expect(parseSatelliteObservation("202612301420+301420_HK_VIS_NOAA21.png")).toEqual({
      observedAtHkt: "202612301420",
      observedAtMs: Date.UTC(2026, 11, 30, 6, 20)
    });
    expect(parseSatelliteObservation("202612302400+302400_HK_VIS_NOAA21.png")).toBeNull();
    expect(parseSatelliteObservation("not-a-satellite-frame.png")).toBeNull();

    const frames = parseSatelliteMetadata(`var mosaic_HK_VIS = [
["202612301420+301420_HK_VIS_NOAA21.png", " 2026-12-30 14:20 HKT", 0, new Date(1798611600000)],
["bad-frame.png", " 2026-12-30 14:20 HKT", 0, new Date(1798611600000)],
["../etc/passwd", " 2026-12-30 14:20 HKT", 0, new Date(1798611600000)]
]`);
    expect(frames).toHaveLength(1);
  });

  test("flags stale satellite observations by age and bounds future skew", () => {
    const observedAtMs = Date.UTC(2026, 11, 30, 6, 20);
    const filename = "202612301420+301420_HK_VIS_NOAA21.png";

    expect(isSatelliteStale(filename, observedAtMs + 60_000)).toBe(false);
    expect(isSatelliteStale(filename, observedAtMs + SATELLITE_STALE_MS - 1)).toBe(false);
    expect(isSatelliteStale(filename, observedAtMs + SATELLITE_STALE_MS + 1)).toBe(true);
    expect(isSatelliteStale(filename, observedAtMs - 10 * 60_000)).toBe(true);
    expect(isSatelliteStale(filename, observedAtMs - 6 * 60_000)).toBe(true);
    expect(isSatelliteStale(filename, observedAtMs - 60_000)).toBe(false);
  });

  test("formats the actual observation timestamp in all three languages", () => {
    const filename = "202612301420+301420_HK_VIS_NOAA21.png";

    expect(formatSatelliteObservedAt(filename, "tc")).toBe("香港時間 2026年12月30日 14:20");
    expect(formatSatelliteObservedAt(filename, "sc")).toBe("香港时间 2026年12月30日 14:20");
    expect(formatSatelliteObservedAt(filename, "en")).toBe("30 Dec 2026 14:20 HKT");
    expect(formatSatelliteObservedAt("bad-frame.png", "en")).toBe("");
  });
});
