# Changelog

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
