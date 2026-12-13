# Changelog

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
  only when the unroll starts; DPR capped at 2; 110m while moving,
  50m when settled flat.
- Labels by zoom tier (continents on the globe, collision-suppressed
  country labels flat), deep links (`?view=flat&country=840`),
  keyboard operation, country search combobox, sortable data table as
  the non-visual alternative, reduced-motion support.
- 50 Vitest unit tests (state machine, projection endpoints, versor,
  color scale, dataset join, engine StrictMode lifecycle), Playwright
  screenshot set with axe checks (0 violations, both themes) and a
  sampled transition-smoothness check, bundle-size budget guard.
