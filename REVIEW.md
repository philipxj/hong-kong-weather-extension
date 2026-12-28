# REVIEW.md — Hong Kong Weather extension

Instructions for AI code review, including the headless review that runs on
every PR (Codex with no tools: it sees only this file, the PR text and the
diff, so the rules it needs are written out here). Findings never approve or
block a merge on their own; the agent that opened the PR reads them and fixes
each valid P0/P1 or says on the PR why it is not valid.

## Baseline

- Report actionable P0, P1 and P2 defects, and P3 only when there is a concrete
  correctness or operational impact. Do not inflate severity.
- For each finding give severity, file/line, a reproducible failure scenario,
  impact and a short fix. Skip speculative, cosmetic or unrelated pre-existing
  issues.
- A bug fix must come with a regression test that fails without the fix; a
  weakened, skipped or deleted test is a finding unless the PR explains why and
  replaces it with stronger coverage.
- Secrets, tokens, credentials or private keys in the diff are always P0.

The full rules are in `AGENTS.md`.

## Passes (report only what the diff touches)

1. **Browser portability** — the extension must stay portable to Edge and
   Firefox. New extension APIs go behind small helpers in
   `src/shared/browser-api.ts`. Use `chrome.*` only where MV3 needs it. Flag
   Chrome-only behaviour that has no clear reason.
2. **Manifest and permissions** — any new permission, host permission or
   content script in `manifests/` is at least a P2 and needs a reason in the
   PR. Wildcard hosts, `<all_urls>` or remote code are P1.
3. **Data** — HKO API fetching and normalisation stay in
   `src/shared/weather-service.ts`. Fetches handle errors and empty or partial
   responses without a blank or crashed popup. Warning and badge logic must not
   show a stale or wrong signal; a missed or wrong typhoon or rainstorm signal is
   a P1.
4. **Popup layout** — the popup stays solid at 790x438. The forecast row never
   overlaps the readings, warning row, radar panel or typhoon button. Text fits
   its container. Layout changes come with Playwright bounding-box tests for no
   warnings, two, four and long warning text. Hiding a layout bug with overflow
   clipping is a finding.
5. **Security** — no `innerHTML` with API or user text (XSS); no `eval`
   or remote scripts; CSP is not loosened.
6. **Clean code** — no dead DOM, unused render functions or stale selectors.
   Logic tests go in `tests/*.test.mjs` and layout tests in
   `tests/*.spec.mjs`. Existing coverage is not removed without stronger
   replacement.
7. **Dependencies** — on a dependency bump, check that the lockfile matches,
   look for a major-version break in build, lint or Playwright, and for any new
   install scripts.
