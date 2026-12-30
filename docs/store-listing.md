# Store Listing Metadata

Keep public store listing text in git when it affects how users discover,
understand, or verify the extension. Browser store dashboards are still the
place where listings are submitted, but this file records the intended copy so
future releases can review changes in pull requests.

## Chrome Web Store

- Store: Chrome Web Store
- Version recorded: `0.1.14`
- Extension ID: `chmlbbhplbepjboepkcngfnmbellhfge`
- Listing URL:
  https://chromewebstore.google.com/detail/%E9%A6%99%E6%B8%AF%E5%A4%A9%E6%B0%A3%E8%AD%A6%E5%A0%B1/chmlbbhplbepjboepkcngfnmbellhfge

### Short Description

快速查看香港現時天氣、天氣警告、雷達圖、閃電位置及 7 天天氣預報。

### Release Notes

#### 0.1.14

- Add relative humidity to the daily forecast overview.
- Show weather warning icons on the extension toolbar and alternate temperature and humidity in automatic badge mode.
- Add a horizontally scrollable 24-hour regional forecast.
- Keep the district rain forecast updated when current weather falls back to cached data or the previous rain forecast expires.

#### 0.1.13

- Add a "My district" setting. The popup temperature, toolbar badge and rain forecast use the chosen district's readings.
- Show a two-hour rain forecast for the chosen district in the popup, e.g. "約 20 分鐘後有微雨，17:18 起轉大雨", with optional rain alerts.
- Open the district setting after a fresh install, and remind users without a district that choosing one shows the rain forecast.
- Add a default radar range setting (256, 128 or 64 km).

#### 0.1.12

- Fix a blank radar image on slow popup startup by waiting for image loading before advancing the animation.

#### 0.1.11

- Refine the compact popup layout and radar playback controls.
- Show a shared km unit for radar and lightning distance controls.
- Keep the lightning time and distance controls compact and right aligned.
- Improve weather refresh handling and update build dependencies.

#### 0.1.10

- Show the correct fine-weather caption for lunar-phase night icons instead of an update-status message.
- Apply the night scene consistently to all HKO night weather icons.

#### 0.1.9

- Fix duplicate tropical cyclone names in current weather data.
- Improve toolbar badge text contrast for tropical cyclone warning signals.

#### 0.1.8

- Fix popup spacing around tropical cyclone and special weather sections.
- Keep warning signals, imagery controls, and forecast rows from overlapping in compact popup layouts.

#### 0.1.7

- Add tropical cyclone popup details and a track map view inside the extension.
- Adjust toolbar warning badge colors for clearer active-warning status.

#### 0.1.6

- Fix cancelled HKO rainstorm warnings being shown as active toolbar and popup
  warning signals.

#### 0.1.5

- Add a first-use hint for stepping through radar, satellite, and lightning
  images in the popup.
- Submit Edge uploads for review automatically from the release workflow, with
  post-certification publishing handled by Microsoft Edge Add-ons.

#### 0.1.4

- Localize weather warning notification titles for Traditional Chinese and
  Simplified Chinese users.
- Add notification category filters, including separate amber, red, and black
  rainstorm controls.

#### 0.1.2

- Rebuild and resubmit the current browser extension package for Chrome Web Store review.

#### 0.1.1

- Open-source launch metadata cleanup.
- Package version synced with the extension manifest version.
- Public contribution metadata and issue templates added.
- Firefox add-on ID remains stable for future Firefox/AMO updates.

## Maintenance Notes

- Keep manifest descriptions in `manifests/chromium.json` and
  `manifests/firefox.json` aligned unless a browser-specific reason is
  documented.
- Record store dashboard text here before or alongside submitting a new store
  version.
- Do not commit store credentials, dashboard-only secrets, or generated upload
  packages.
