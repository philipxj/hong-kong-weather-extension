# API and External Resources

This extension uses Hong Kong Observatory (HKO) data and imagery resources.
Keep this file updated when adding, removing, or changing external HKO requests.

## Official Documentation

- DATA.GOV.HK weather dataset search:
  https://data.gov.hk/tc-datasets/search/%E5%A4%A9%E6%B0%A3
- HKO Open Data introduction:
  https://www.hko.gov.hk/en/abouthko/opendata_intro.htm
- HKO Open Data API documentation (English):
  https://www.hko.gov.hk/en/weatherAPI/doc/files/HKO_Open_Data_API_Documentation.pdf
- HKO Open Data API documentation (Traditional Chinese):
  https://www.hko.gov.hk/tc/weatherAPI/doc/files/HKO_Open_Data_API_Documentation_tc.pdf
- HKO latest 15-minute UV index data dictionary:
  https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/HKO_open_data_15min_uvindex_Documentation.pdf
- HKO website intellectual property notice:
  https://www.hko.gov.hk/en/readme/readme.htm
- HKO non-commercial use conditions:
  https://www.hko.gov.hk/en/appweb/applink.htm

## Weather Information API

Base URL:

```text
https://data.weather.gov.hk/weatherAPI/opendata/weather.php
```

Method: `GET`

Return type: `JSON`

Shared query parameters:

| Parameter  | Values           | Notes                                                        |
| ---------- | ---------------- | ------------------------------------------------------------ |
| `dataType` | See table below  | Selects the weather dataset.                                 |
| `lang`     | `en`, `tc`, `sc` | Defaults to `en` if omitted. The extension defaults to `tc`. |

Current extension usage:

| `dataType`    | Purpose in this extension                                                                                                                   | Normalized in                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `rhrread`     | Current weather readings, station temperatures, HKO weather icon code, fallback UV index, district rainfall, tips, and local forecast text. | `src/shared/weather-service.ts` |
| `fnd`         | 9-day weather forecast row.                                                                                                                 | `src/shared/weather-service.ts` |
| `warnsum`     | Active warning summary, badge text, warning priority, and notification diffing.                                                             | `src/shared/weather-service.ts` |
| `warningInfo` | Detailed warning content, issue/update/expire times, and subtype fallback.                                                                  | `src/shared/weather-service.ts` |

Example requests:

```text
https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc
https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=fnd&lang=tc
https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=warnsum&lang=tc
https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=warningInfo&lang=tc
```

## Latest 15-minute UV Index CSV

The popup shows UV index in the current weather readings. The extension first
tries the dedicated latest 15-minute UV Open Data CSV and falls back to
`rhrread.uvindex` when the CSV is unavailable or malformed.

| Language | URL                                                                                            |
| -------- | ---------------------------------------------------------------------------------------------- |
| `tc`     | `https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_15min_uvindex_uc.csv` |
| `sc`     | `https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_15min_uvindex_sc.csv` |
| `en`     | `https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_15min_uvindex.csv`    |

DATA.GOV.HK dataset:
https://data.gov.hk/tc-data/dataset/hk-hko-rss-latest-fifteen-minute-mean-uv-index

## Latest 10-minute regional mean wind CSV

The popup shows one compact local wind reading (direction + 10-minute mean speed)
from the official HKO Open Data regional automatic weather station dataset.
This is a **current local observation**, not `fnd.forecastWind` (forecast wind)
and not tropical-cyclone-centre maximum wind from the cyclone track XML.

| Language | URL                                                                                         |
| -------- | ------------------------------------------------------------------------------------------- |
| `tc`     | `https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind_uc.csv` |
| `sc`     | `https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind_sc.csv` |
| `en`     | `https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind.csv`    |

Official documentation:

- DATA.GOV.HK dataset: https://data.gov.hk/en-data/dataset/hk-hko-rss-latest-ten-minute-wind-info
- File layout and field dictionary:
  https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/HKO_open_data_10min_wind_Documentation.pdf

Verified on 30 December 2026: the file has a header plus 30 automatic weather
station rows; HKO updates it about every 10 minutes. Columns are
`YYYYMMDDHHmn` (Hong Kong time), station name (localized to the CSV language),
10-minute mean wind direction (compass points / `Calm` / `Variable` / `N/A`),
10-minute mean speed in **km/hour** (blank when calm, `N/A` when unavailable),
and 10-minute maximum gust in km/hour. The data is provisional. The extension
parses and validates the documented column schema, timestamp, direction and
speed range in `src/shared/wind.ts`; it does not display gust, which is outside
the issue's scope. Calm renders as localized "Calm" / "無風" / "无风" with `--`
speed (HKO leaves the speed field blank), variable renders with its numeric
speed, and missing direction or speed renders as `--`.

Station selection:

| Selection                                                                                                                                                             | Station source                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `central-western`, `eastern`, `southern`, `yau-tsim-mong`, `kowloon-city`, `kwai-tsing`, `tuen-mun`, `yuen-long`, `north`, `tai-po`, `sha-tin`, `sai-kung`, `islands` | Mapped automatic weather station within that district (`src/shared/wind.ts`), verified against the live localized CSVs.                                                                                                                                       |
| `default`, `wan-chai`, `sham-shui-po`, `wong-tai-sin`, `kwun-tong`, `tsuen-wan`, or a mapped station absent from the current CSV                                      | Fallback to the HKO reference station `Central Pier` / `中環碼頭` / `中环码头`; the popup explicitly shows the station name in the card label so it is never mistaken for a district measurement. If the fallback station is also absent, the card is hidden. |

Cache and failure behaviour:

- Stored separately in `browserApi.storage.local` under `currentWind:{language}`
  as the whole per-language station snapshot, so district switching reuses the
  same fresh CSV without another HKO request.
- Independent 10-minute cache TTL (`WIND_REFRESH_MS`), plus source-issue
  freshness checks (reject observations older than 30 minutes or more than
  5 minutes in the future). Cache age never extends source-issue validity.
- Concurrent requests coalesce per language through `createInFlightTaskRunner`;
  popup open reuses a fresh cache and the refresh button forces a request.
- Requests go through `fetchHko` (HTTPS `data.weather.gov.hk`, 10-second timeout,
  bounded retry for network/429/5xx).
- A failed, stale or malformed response keeps the last valid snapshot while the
  observation is still within 30 minutes, and hides the wind card once the
  observation expires. It never writes to `weatherCache` or its slice states, so
  wind cannot make weather, warnings, badge or imagery stale or delay them.
- The CSV download coalesces per language; station selection is performed per
  caller so concurrent district switches always show their own mapped station.

Refresh paths:

| Trigger                                                    | Data requested                                                                                                                     |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Popup open                                                 | Only expired slices; zero HKO requests when every cached slice is fresh; expired 10-minute wind CSV only                            |
| Manual refresh, install, or startup                        | Current readings/UV, forecast, warning summary, conditional warning detail, tropical-cyclone list/tracks, and forced wind CSV       |
| Current weather alarm, default every 15 minutes            | `rhrread` and latest UV CSV                                                                                                         |
| Popup wind freshness check, 10-minute cache TTL            | Latest 10-minute regional mean wind CSV for the active language                                                                     |
| Forecast alarm, fixed every 120 minutes                    | `fnd`                                                                                                                               |
| Warning check alarm, default every 5 minutes               | `warnsum`; `warningInfo` only when the active summary identity or timestamps changed                                                |
| Tropical-cyclone freshness check, fixed at 60 mins         | Active-cyclone list and one track XML document per active cyclone                                                                   |
| Regional Weather tab opened or manual refresh while active | Regional-only `rhrread` station temperatures, past-hour station rainfall, and AWS relative humidity (see below)                    |

The background service worker is the authoritative weather-cache writer. The
popup and options page request refreshes through runtime messaging. A popup
open performs a freshness-aware request, while the refresh button and a
language change explicitly force every slice. The popup may render a matching
cache immediately while that background check runs.

The single `weatherCache` document tracks independent `fetchedAt`, `stale`, and
`error` state for current weather, forecast, warnings, and tropical cyclones.
Their TTLs are:

| Slice             | TTL                                                 |
| ----------------- | --------------------------------------------------- |
| Current weather   | User setting, clamped to 10-120 minutes; default 15 |
| Forecast          | 120 minutes                                         |
| Warnings          | User setting, clamped to 5-60 minutes; default 5    |
| Tropical cyclones | 60 minutes                                          |

The current wind reading is not a `weatherCache` slice: its snapshot has the
independent 10-minute TTL described above.

Legacy caches without slice metadata remain displayable but every slice is
treated as expired once. Slice commits re-read the latest cache and merge only
the data they own, so overlapping alarm and manual refreshes cannot restore an
older value from another slice. A failed slice keeps its last successful data;
in particular, transient cyclone failures do not replace a valid cyclone list
with an empty result.

Implementation notes:

- Fetching is centralized in `src/shared/weather-service.ts`.
- HKO requests pass through `src/shared/hko-request.ts`. It accepts only HTTPS
  URLs on `data.weather.gov.hk`, `www.weather.gov.hk`, and `www.hko.gov.hk`; only station data paths are accepted on `maps.weather.gov.hk`.
- Each request attempt times out after 10 seconds. Network errors, timeouts,
  HTTP 429, and HTTP 5xx responses retry at most twice with bounded 250 ms and
  750 ms delays. Schema/parse failures and other HTTP 4xx responses do not
  retry.
- Response validation is kept in `src/shared/hko-schemas.ts`.
- Normalized extension-facing types are kept in `src/shared/types.ts`.
- HKO may omit fields when values are null or unavailable, so schemas should remain tolerant of missing optional fields.

## Regional Weather Dashboard (on-demand datasets)

The 分區天氣 panel reuses the official `rhrread.temperature.data` station array
(zero additional requests on Overview startup) and loads two regional-only
datasets on demand when the regional tab is selected or while it is active on
manual refresh. Every request goes through `src/shared/hko-request.ts` and is
parsed in `src/shared/weather-service.ts`, with station catalog, row assembly,
caching and staleness in `src/shared/regional-weather.ts`.

| Dataset                                          | URL                                                                                            | Purpose and observation interval                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current station temperatures (`rhrread`)         | `https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc\|sc\|en` | 27 station temperatures in °C with `temperature.recordTime`; also supplies district rainfall aggregates with `rainfall.startTime`/`endTime`, kept separate from station rows.                                                                                                                                                                                        |
| Past-hour rainfall at automatic weather stations | `https://data.weather.gov.hk/weatherAPI/opendata/hourlyRainfall.php?lang=tc\|sc\|en`           | Station rainfall in mm during the 1-hour period ending at `obsTime` (documented in the HKO Open Data API documentation, section 5). `value: "M"` or any non-numeric value is missing, never zero. Provisional data with limited validation.                                                                                                                          |
| Latest AWS relative humidity (HKO website)       | `https://www.hko.gov.hk/wxinfo/awsgis/latestReadings_AWS1_v2.txt`                              | CSV-like plain text headed `Latest readings recorded at HH:mm Hong Kong Time D Month YYYY`, with `STN` station codes and `RH` percentages. Station codes match the 27 `rhrread` stations via HKO's own station register (`https://www.hko.gov.hk/en/wxinfo/awsgis/files/irwip-station-config-aws.js`, inspected 2026-12-30). Blank RH cells are missing, never zero. |

Station identity rules:

- All three datasets are matched to the **same physical station** by exact
  localized station name (`rhrread` and `hourlyRainfall.php`) or by the
  station's HKO AWS code (`latestReadings_AWS1_v2.txt`). District rainfall
  aggregates from `rhrread.rainfall` are **never** attributed to an individual
  station row.
- Unmatched values, maintenance flags (`M`) and blank cells render as `--`,
  explicitly described as missing rather than zero.
- Only stations with an entry in `HONG_KONG_LOCATIONS.temperatureStation` are
  clickable; clicking saves that district through the existing settings and
  `updateBadge` flow so Overview updates. Other stations are display-only.
- Regions: Hong Kong Island / Kowloon / New Territories / All, with localized
  station and district names in `tc`, `sc` and `en`.

Caching and freshness:

- Stored in `browserApi.storage.local` under `regionalWeatherCache`, independent
  of `weatherCache`, with separate `fetchedAt`, `sourceTime`, `stale` and `error`
  state per dataset.
- TTLs: station temperatures and hourly station rainfall 10 minutes, AWS
  readings 5 minutes; source observation timestamps older than 3 hours or more
  than 5 minutes in the future are rejected as stale.
- Concurrent requests for the same dataset and language coalesce; a failed
  dataset preserves its last successful data and shows a localized partial/stale
  notice instead of replacing values with zero.
- No new host permissions are required: both `https://data.weather.gov.hk/*`
  and `https://www.hko.gov.hk/*` are already declared in the Chromium and
  Firefox manifests. The request validator independently restricts hosts to
  these HKO origins.

Attribution and conditions:

- The panel credits Hong Kong Observatory and © HKSAR Government, and links to
  HKO's [IP notice](https://www.hko.gov.hk/en/readme/readme.htm) and
  [non-commercial conditions](https://www.hko.gov.hk/en/appweb/applink.htm).
- `hourlyRainfall.php` is documented open data; `latestReadings_AWS1_v2.txt` is
  an unversioned HKO website resource (like the OCF feed above), so its path,
  columns and coverage may change without notice. It is HKO website material,
  not a DATA.GOV.HK open dataset; non-commercial use only, with attribution,
  accurate reproduction and disclaimer obligations.

## HKO Imagery and Pages

These resources are used by the popup imagery panel and external-link buttons.
They are not part of the Weather Information API above, but radar and lightning
imagery are core extension features and remain covered by the current
`https://www.hko.gov.hk/*` host permission.

| Resource               | URL                                                              | Purpose                                         |
| ---------------------- | ---------------------------------------------------------------- | ----------------------------------------------- |
| Radar image list       | `https://www.hko.gov.hk/wxinfo/radars/temp_json/nradar_img.json` | Finds the latest radar image path.              |
| Radar page             | `https://www.hko.gov.hk/tc/wxinfo/radars/radar_range1.htm`       | Opens the official radar page.                  |
| Lightning image script | `https://www.hko.gov.hk/wxinfo/llis/llisradar/radar-image.js`    | Finds the latest lightning image filename.      |
| Lightning image root   | `https://www.hko.gov.hk/wxinfo/llis/llisradar/images`            | Builds the latest lightning image URL.          |
| Lightning page         | `https://www.hko.gov.hk/tc/wxinfo/llis/llisradar.shtml`          | Opens the official lightning page.              |
| Typhoon track page     | `https://www.hko.gov.hk/tc/wxinfo/currwx/tc_pos.htm`             | Opens the official tropical cyclone track page. |
| Active cyclone list    | `https://www.weather.gov.hk/wxinfo/currwx/tc_list.xml`           | Finds active cyclone IDs and track XML URLs.    |
| Cyclone track XML      | `https://www.weather.gov.hk/wxinfo/currwx/hko_tctrack_{id}.xml`  | Loads the latest analyzed cyclone position.     |

## Bundled HKO Icon Materials

Weather icons and warning signal icons are bundled in `assets/hko/` so the
popup can render official HKO icons without runtime-loading HKO icon URLs.

| Resource             | Source URL pattern                                   | Bundled path pattern                     |
| -------------------- | ---------------------------------------------------- | ---------------------------------------- |
| Weather icons        | `https://www.hko.gov.hk/images/wxicon/pic{code}.png` | `assets/hko/weather-icons/pic{code}.png` |
| Warning signal icons | `https://www.hko.gov.hk/images_e/{prefix}.gif`       | `assets/hko/warning-icons/{prefix}.gif`  |

The bundled HKO icon files are third-party HKO/Government materials. They are
not covered by the repository MIT License; see `assets/hko/NOTICE.md`.

## Extension Permissions

Current Chromium MV3 host permissions are declared in `manifests/chromium.json`:

```json
["https://data.weather.gov.hk/*", "https://www.hko.gov.hk/*"]
```

When porting to another browser, keep API access behind `src/shared/browser-api.ts`
where browser extension APIs differ, and keep HKO fetch URL changes reflected in
this file.

## Automatic regional hourly forecast (OCF / ARWF)

The optional Overview strip requests the Hong Kong Observatory's automatic
regional forecast separately from the official seven-day forecast. It is
model-generated, not an observation or manually issued official forecast.
The documented product and current station selector are:

- [HKO product notes](https://maps.weather.gov.hk/ocf/help_e.html)
- [HKO text-only station selector](https://maps.weather.gov.hk/ocf/text_e.html)
- [HKO station register](https://www.weather.gov.hk/en/cis/stn.htm)

The internal, **unversioned** website resource
`https://maps.weather.gov.hk/ocf/dat/{StationCode}.xml` returned HTTP 200,
`text/xml; charset=utf-8`, and actual JSON on 28 December 2026. It is not
a documented Open Data API; the path, format, station coverage and values
may change without notice. All 19 selected station IDs were independently
queried; the existing district temperature-station mappings are retained:

| Location          | OCF station                 |
| ----------------- | --------------------------- |
| Default           | HKO (Hong Kong Observatory) |
| Central & Western | HKP                         |
| Wan Chai          | HPV                         |
| Eastern           | SKW                         |
| Southern          | HKS                         |
| Yau Tsim Mong     | KP                          |
| Sham Shui Po      | SSP                         |
| Kowloon City      | KLT                         |
| Wong Tai Sin      | WTS                         |
| Kwun Tong         | KTG                         |
| Kwai Tsing        | TY1                         |
| Tsuen Wan         | TW                          |
| Tuen Mun          | TUN                         |
| Yuen Long         | YLP                         |
| North             | TKL                         |
| Tai Po            | TPO                         |
| Sha Tin           | SHA                         |
| Sai Kung          | JKB                         |
| Islands           | HKA                         |

Observed fields: matching `StationCode`, `Latitude`, `Longitude`,
`LastModified` (HKT YYYYMMDDHHmmss), `ModelTime`, and
`HourlyWeatherForecast[]` with `ForecastHour` (HKT YYYYMMDDHH),
`ForecastTemperature`, optional `ForecastRelativeHumidity`, optional
`ForecastWeather`. The full feeds had 219 hourly records; the other ten
temperature-station feeds had 218. Some station files did not have humidity
or weather-icon codes at all. No other station is substituted: absent
individual measurements are shown as unavailable. There is no interpolation
between missing hours or extrapolation of icons across periods.
The full feeds had weather codes at 02, 05, 08, 11, 14, 17, 20, 23 HKT.
The product notes specify corresponding three-hour periods; the adapter treats
each observed terminal hour as the end of its 00–02, 03–05, etc. interval
and never borrows from adjacent periods. The icon mapping assumes this
observed convention; no versioned timestamp-anchor contract exists.
Extra documented night code variants use a generic night-cloud pictogram,
not a guessed moon phase.

The product notes state forecasts normally update around noon and midnight.
The tested files' payloads reported 20261228093208 HKT and model timestamp
2026122700; do not assume the issue arrives at an exact wall-clock hour.
Cache each station separately with the source issue time and fetch time.
On popup open reuse a valid cache for one hour; manual refresh forces a request.
Concurrent requests coalesce by station. Reject a source issue older than
18 hours (12h nominal interval plus 6h delay tolerance), a future issue beyond
five minutes, the wrong station, malformed response, or no usable upcoming
hours. Cache age never extends the source issue's validity. A failed fetch
does not overwrite the daily forecast or replace a newer issue. Only the
background service worker performs this optional request; scrolling does not
fetch or change data. The minute clock drops elapsed or expired hours.

The new single-host permission in both Chromium/Firefox manifests is
`https://maps.weather.gov.hk/ocf/dat/*`. WebExtension host permissions may
be interpreted at origin scope; the HKO request validator independently
restricts this origin to the station JSON file paths. No new third-party
backend, broad wildcard or remote script is used. The raw HTTP response
does not advertise CORS; the production extension's host permission is
needed rather than relying on public web-page CORS.

The HKO [IP notice](https://www.hko.gov.hk/en/readme/readme.htm) and
[non-commercial conditions](https://www.hko.gov.hk/en/appweb/applink.htm)
apply to website materials including its subdomains, with attribution,
accurate reproduction and disclaimer obligations. The popup identifies the
station, HKO Automatic Regional Weather Forecast source, and HKSAR Government
ownership. The source credit links directly to HKO's product notes, which
explain the automatic model forecasts and how they differ from manually
issued forecasts.
For non-commercial use only; do not treat the OCF website feed as
DATA.GOV.HK open data or as permission to commercialize it. Before any store
publication verify the provider's current conditions and complete the notice
requirements; prior written authorization is required for commercial use.
