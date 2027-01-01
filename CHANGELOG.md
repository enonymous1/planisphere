# Changelog

## v0.3.7 — 2026-12-31

- **Virginia electric-territory layer.** Sixth Virginia metric:
  cooperative plus municipal share of mapped electric service
  territory area (Virginia Department of Energy 2022 territories,
  ownership classified from the Virginia SCC list and EIA Form 861
  2025), 133/133 localities, thresholds [10, 50, 75, 90] with bin
  counts 52/20/25/15/21 and median 43.88 percent. Card context:
  largest utility name, cooperative/municipal/investor-owned split,
  largest utility share, and covered-area share. Service territory
  is not pole ownership, and the copy carries the three
  pole-attachment regimes (FCC, Va. Code 56-466.1, neither). Deep
  link `?region=virginia&rdata=electric-territory`. Picker labels
  shortened so six metrics fit the header.

## v0.3.6 — 2026-12-31

- **Virginia dominant-provider layer.** Fifth Virginia metric:
  owner-grouped top wired provider reach as a share of locations
  with a wired residential 100/20 Mbps offer (FCC Broadband Data
  Collection as of June 30, 2026, November 2026 revision, via the
  CORI mirror), 133/133 localities, thresholds [75, 90, 97, 99.5]
  with bin counts 32/30/12/27/32 and median 92.94 percent. Detail
  card context: dominant provider name (new string context field;
  Cox labeled "Cox (now Spectrum)" for the pre-merger vintage),
  cable-only share, single-brand share, effective providers on an
  offer-share basis, and wired locations. Reach is not subscribers
  or exclusivity, and the copy says so. Deep link
  `?region=virginia&rdata=dominant-provider`.

## v0.3.5 — 2026-12-31

- **Virginia broadband layer.** Fourth Virginia metric: percent of
  locations with a residential terrestrial 100/20 Mbps offer (FCC
  Broadband Data Collection as of June 30, 2026, November 2026
  revision, via the CORI `cori.data.fcc` mirror; satellite excluded
  from the numerator, denominator is locations with any reported
  offer), 133/133 localities, thresholds [80, 90, 95, 99] with bin
  counts 20/30/16/37/30, statewide 93.37 percent and 193,797
  locations below 100/20. Detail card context: fiber and cable
  shares of locations, median wired providers at 100/20, locations
  below 100/20, and the denominator. Provider-reported maximum
  advertised speeds; availability is not subscription, measured
  speed, price, or an address-level guarantee, and the copy says so.
  Deep link `?region=virginia&rdata=broadband`; the card links to
  the companion blog post on why one wired provider is the norm.
  Lazy file inside the existing 10 KB region-dataset budget; zero
  external calls preserved. Top-provider share is deferred: it needs
  a provider-level aggregation the audit extract does not carry.

## v0.3.0 — 2026-12-13

- **Drill-down region packs.** A generic, data-source-open pack system
  (typed descriptor + committed source extracts + fail-loud join
  validation in `scripts/build-region-packs.mjs`, documented in
  `docs/region-packs.md`): another state's counties or another
  country's admin-1 regions is a data directory plus a descriptor,
  not engine surgery. Pack geometry/data lazy-load on drill-in only;
  initial bundle stays inside the existing budget.
- **Virginia pack (first instance).** Select the USA and "Drill into
  Virginia" (or search "Virginia", or deep-link
  `?region=virginia&locality=<slug>&rdata=<dataset>`) zooms/crossfades
  into all 133 localities in Virginia-tuned Albers, with breadcrumb
  World › United States of America › Virginia, pan/zoom with the same
  deviation bounds as the flat map, click-to-home localities, locality
  search, data table, and Esc/breadcrumb/zoom-out back to the flat
  world with the USA selected. Three metrics, each 133/133: combined
  sales tax rate (Virginia Tax, 2026, four exact-rate bins), required
  income for 1 adult and 0 children (EPI Family Budget Calculator
  2026 in 2025 dollars, **CC BY-NC-SA 4.0**, labeled in-app and in
  `data/NOTICE.md`/`data/LICENSE-CC-BY-NC-SA-4.0.txt`, never
  relicensed under MIT), and average weekly wage at place of work
  (BLS QCEW, 2025). Detail cards link out to the companion Virginia
  maps. One Census polygon (Washington County) ships with reversed
  ring winding; the pack builder normalizes winding to the D3
  convention so it does not render as the complement of the sphere.

## v0.2.3 — 2026-12-13

- **Unroll homes to the selected country.** If a country is
  selected before unrolling (click, search, deep link), the morph
  now lands on its flat home view — centroid centered at
  zoom-for-area zoom, via the same shared `flatHomeView` math as
  click/search homing — instead of fit-world. Applies to every
  unroll trigger (button, double-click, wheel past the threshold,
  Enter). No selection keeps the fit-world landing; roll-up is
  unchanged.
- **Flat drag no longer shoots at fit scale.** The pan bounds
  inverted when the map was smaller than the viewport (fit scale,
  vertically, on most screens), so the first grab pinned the map
  to one end and further dragging did nothing until zooming in.
  Bounds are now deviation-based: identical to before when the map
  exceeds the viewport, margin-sized give around center when it
  doesn't. The first drag after homing a northern country (whose
  centered view sits deliberately outside the bounds) also moves
  smoothly instead of snapping back inside.

## v0.2.2 — 2026-12-12

- **Click-to-home at every stage.** Clicking/tapping a country on
  the expanded globe now selects it and rotates its centroid to
  center (preserving your zoom, unless zoomed well below the
  expanded default); on the flat map it pans/zooms to frame it —
  the same homing the initial click and search selection already
  did, through the one shared `focusCountry` path. Ocean clicks
  only deselect, drags never home, and double-click unroll
  snap-completes the home so the morph starts centered on the
  clicked country. Hint text updated to say so.
- **Detail card top-left on desktop.** The country card moves from
  bottom-right to under the wordmark, sharing the left column with
  the legend; at short viewports the legend compacts and the card
  caps its height with a themed scrollbar so they never overlap.
  Mobile keeps the full-width bottom sheet.

## v0.2.1 — 2026-12-12

- **Windows CI fix.** The dataset-copy grep guard compared
  `path.join` output against a forward-slash allowlist; on Windows
  `join` yields backslashes, so the two allowlisted files
  (`src/lib/datasets.ts`, `src/lib/scale.ts`) were flagged as
  offenders and `npm test` failed on the windows-latest runner.
  Paths are now normalized to forward slashes before comparison.
  No runtime change.

## v0.2.0 — 2026-12-12

- **Choropleth on the expanded globe.** The idle globe stays
  monochrome; expanding crossfades country fill to the active
  dataset's choropleth (a `colorMix` view state animated with the
  scale), the legend appears at globe stage, and unrolling is now a
  geometry-only morph. Collapsing crossfades back to monochrome;
  roll-up keeps colors. Gesture interrupts still snap-complete.
- **Modular dataset registry + second dataset.** Everything
  dataset-specific (copy, source/license, thresholds, formatters,
  detail-card context fields) lives in a typed descriptor in
  `src/lib/datasets.ts`; legend, card, table, search, subtitle, and
  aria labels read from it, guarded by a grep test. New dataset: GDP
  per capita (World Bank `NY.GDP.PCAP.CD`, current US$, 2023; 201
  countries, 34 explicit no-data including North Korea, Cuba, Syria,
  and Yemen), with a segmented selector in the top bar, per-country
  color crossfade on switch, and `?data=gdp` deep links. Adding a
  dataset is now: one entry in `scripts/build-data.mjs`, one
  descriptor, done.
- **Labels at every stage.** Continent labels on the idle globe
  (small, limb-fading, carried by auto-rotation), crossfading out as
  collision-suppressed country labels fade in on the expanded globe
  (front-facing only, footprint-checked, area-prioritized, fewer
  while rotating fast). Flat-map labels unchanged.
- **Idle drag rotates in place.** Dragging the small globe no longer
  force-expands; it rotates at idle scale with inertia, and
  auto-rotation resumes ~3s after the last interaction. Click/tap
  still expands; wheel/pinch zoom-in still expands; arrow keys from
  idle rotate in place (consistent with drag), Enter/Space expands.
  Idle hint is now "Drag to rotate · click to expand".

## v0.1.1 — 2026-12-12

Two bugs found in first hands-on testing, both fixed with guard tests:

- **Choropleth never appeared if you gestured during the unroll.**
  Pointer-down and wheel zoom cancelled the 1.5s morph tween
  mid-flight while the stage was already "flat", freezing the map as
  monochrome land with continent labels and a legend describing
  colors that never arrived. Interrupting a transition now
  snap-completes it (including the 50m detail load) instead of
  freezing it. Choropleth color also leads the geometry slightly
  during the morph so density reads earlier.
- **Drag up/down was reversed** (left/right felt roughly right but
  drifted). The versor math used an axis convention that did not
  match D3's rotation frame, and the engine composed the drag delta
  on the wrong side. Rewritten in D3's frame
  (R = Rx(γ)·Ry(−φ)·Rz(λ)); inertia, idle spin, and arrow keys
  audited under the same convention — land now follows the pointer
  and the arrow keys, idle spin is Earth-like eastward. New tests
  simulate real drags against `geoOrthographic` (grabbed point must
  land on the pointer) — the self-consistency tests that shipped
  green in v0.1.0 could not catch this class of bug.
- Also: dragging the idle globe no longer fights the expand
  transition, arrow keys from idle actually expand, and release
  inertia no longer spins the globe hundreds of degrees after a
  flick (found by the headless-browser drag check added for this
  release; velocity now comes from drag samples and the step itself
  decays).

## v0.1.0 — 2026-12-12

First release.

- Theme-aware monochrome globe (Light/Dark/Auto, Auto default) that
  expands on click, rotates freely with versor dragging and inertia,
  and unrolls — orthographic → Equal Earth projection morph — into a
  flat population-density choropleth (World Bank EN.POP.DNST, 2023).
  Zooming out or "Roll up" reverses the morph back into a globe.
- React 19 + TypeScript shell (theme, stage, search, legend, detail
  card, data table, deep links) around an imperative Canvas
  `GlobeEngine`; modular D3 (`d3-geo`, `topojson-client`), hand-rolled
  typed versor math, no runtime CDN or external calls.
- Lazy geometry tiers: Natural Earth 110m on first load, 50m fetched
  when the unroll lands; DPR capped at 2; 110m while moving,
  50m when settled flat.
- Labels by zoom tier (continents on the globe, collision-suppressed
  country labels flat), deep links (`?view=flat&country=840`),
  keyboard operation, country search combobox, sortable data table as
  the non-visual alternative, reduced-motion support.
- 50 Vitest unit tests (state machine, projection endpoints, versor,
  color scale, dataset join, engine StrictMode lifecycle), Playwright
  screenshot set with axe checks (0 violations, both themes) and a
  sampled transition-smoothness check, bundle-size budget guard.
