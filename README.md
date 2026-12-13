# planisphere

[![CI](https://github.com/enonymous1/planisphere/actions/workflows/ci.yml/badge.svg)](https://github.com/enonymous1/planisphere/actions/workflows/ci.yml)
[![Pages](https://github.com/enonymous1/planisphere/actions/workflows/pages.yml/badge.svg)](https://github.com/enonymous1/planisphere/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Live:** <https://enonymous1.github.io/planisphere/>

A theme-aware black-or-white screen with a monochrome globe in the
center. Click it and it grows; drag and it spins freely in your hand;
keep zooming — or press **Unroll map** — and the globe *unrolls* into a
flat choropleth of population density for every country. Zoom back out
and the map rolls itself back into a globe.

![planisphere idle globe, dark theme](screenshots/desktop-dark.png)

| Desktop light | Mobile dark |
| --- | --- |
| ![Desktop light](screenshots/desktop-light.png) | ![Mobile dark](screenshots/mobile-dark.png) |

| Unrolled choropleth (deep link `?view=flat&country=840`) | Mid-unroll |
| --- | --- |
| ![Flat choropleth with United States detail card](screenshots/desktop-flat-dark.png) | ![Mid-transition frame](screenshots/transition-mid.png) |

## What it does

- **Idle:** near-empty screen, slowly rotating monochrome globe,
  Light/Dark/Auto theme picker (Auto default, follows the OS live).
- **Expanded globe:** click/tap to expand with the clicked point
  rotating to center; drag to rotate freely (versor/quaternion
  dragging with inertia — the sphere moves as one rigid body);
  wheel/pinch to zoom; continent labels.
- **Unrolled map:** the projection itself morphs from orthographic to
  Equal Earth while expanding to the viewport. Country borders and
  the population-density choropleth fade in; pan/zoom; country labels
  by zoom tier with collision suppression; click a country for its
  density, population, and land area.
- **Roll up:** zoom out past the threshold or press **Roll up** and
  the morph reverses smoothly back into a globe.
- **Deep links:** `?view=globe`, `?view=flat&country=840` (ISO numeric
  id) land directly in that view; exploring updates the URL with
  `replaceState`, never spamming history.
- **Accessible by construction:** full keyboard operation (arrows
  rotate/pan, `+`/`-` zoom, Enter expand/unroll, Esc roll up), a
  country search combobox, a sortable data table as the non-visual
  alternative to the Canvas, dynamic canvas `aria-label`,
  `prefers-reduced-motion` respected (no auto-rotate, instant
  transitions), axe-clean in both themes.

## Architecture: React shell, imperative engine

The interesting decision in this codebase is where React stops.

```mermaid
flowchart LR
    subgraph React["React 19 + TypeScript shell"]
        UI["Theme picker · search · legend<br/>detail card · data table · URL state"]
        State["useReducer state machine<br/>idle → globe → flat"]
    end
    subgraph Engine["GlobeEngine (plain TypeScript)"]
        Canvas["Canvas 2D render loop"]
        Morph["Orthographic → Equal Earth<br/>projection interpolation"]
        Gestures["Versor drag · pinch/wheel<br/>inertia · picking · labels"]
    end
    Data["Same-origin data files<br/>110m first load · 50m lazy<br/>density JSON"]
    UI --> State
    State -- "discrete commands<br/>(expand / unroll / focus)" --> Engine
    Engine -- "discrete events only<br/>(stage, select, hover)" --> State
    Data --> Engine
    Data --> UI
```

React owns everything discrete: theme, stage, selection, legend,
search, detail card, table, URL. The `GlobeEngine` class owns
everything continuous: the Canvas, the `requestAnimationFrame` loop,
projection interpolation, gestures, inertia, labels, and picking. It
mounts into a ref from `useEffect`, emits only discrete events back,
and never triggers a React re-render per frame. D3 and React both want
to own the DOM; the working pattern is that React renders the element
and the engine owns everything inside it.

`mount()`/`destroy()` are idempotent and fully symmetric (listeners,
rAF, ResizeObserver), which makes React StrictMode double-effects
safe — that property is guard-tested, because a leaked listener would
double every gesture on remount.

TypeScript is strict (`noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`) and earns its keep at the seams: the
stage state machine is a discriminated union, geometry/data joins are
typed end to end, and the versor math is hand-rolled in typed,
unit-tested code rather than pulled in as an untyped package.

### Stack

- Vite 8 + React 19 + TypeScript, plain CSS custom properties
  (no Tailwind — the design is a monochrome canvas plus a handful of
  controls, and theme tokens stay exact).
- Modular D3 only: `d3-geo` + `topojson-client`, tree-shaken.
  No Next.js (nothing to server-render), no state library
  (`useReducer` covers it), no WebGL (a shader globe cannot unroll
  into a choropleth — that morph is the whole trick).
- **Zero external calls at runtime.** Geometry and data are
  same-origin files; a CI guard scans the build for remote URLs.

### The unroll

One D3 projection whose raw form interpolates point-by-point between
orthographic and Equal Earth, both normalized to a common scale.
Equal Earth is chosen over Mercator/equirectangular because it is
equal-area: country areas stay honest, which matters when the fill
encodes people *per km²*. Clipping follows the morph — a 90° clip
circle for the globe, switching to antimeridian cutting once mostly
flat (a near-180° clip circle slices polar polygons into horizontal
streaks; see `ANTIMERIDIAN_SWITCH` in `src/lib/projection.ts`).
Rotation interpolates by quaternion slerp, scale in log space, all
driven by one rAF tween with cubic easing. The screenshot script
samples the morph during a real unroll and fails if it does not pass
through intermediate values monotonically.

### Geometry tiers and adaptive quality

Natural Earth boundaries via world-atlas TopoJSON: **110m** (~38 KB
gzip) loads first for the globe; **50m** (~233 KB gzip) is fetched
only when the unroll starts. While anything is moving (rotation,
inertia, morph) the engine renders 110m; settled in the flat view it
renders 50m where the detail is visible. Device pixel ratio is
capped at 2.

## Data and methodology

- **Dataset:** World Bank World Development Indicators,
  `EN.POP.DNST` (population density, people per sq. km of land area),
  single reference year **2023**, plus `SP.POP.TOTL` and
  `AG.LND.TOTL.K2` for the detail card. CC BY-4.0, attributed in-app.
  Fetched at data-prep time by `scripts/build-data.mjs` and committed
  as JSON/CSV; the runtime never calls the World Bank.
- **Join validation:** the build script joins indicators to geometry
  IDs and *fails* on unmatched rows. 213 countries have a 2023 value;
  22 geometry features are explicit no-data (hatched, legend entry,
  never zero). Gibraltar and Tuvalu have World Bank values but no
  polygon at 1:50m scale — documented exceptions, not silent drops.
  A unit test re-checks the committed files against each other.
- **Color scale:** log-spaced bins (`<1, 1–3, 3–10, …, ≥1,000`).
  Density spans five orders of magnitude (Greenland ~0.03/km², Monaco
  ~19,000/km²); a linear scale would paint nearly every country one
  color, and quantile bins would hide values behind ranks. Each legend
  step is roughly a tripling, with country counts. Ramps are
  monochrome-ink, luminance-monotonic in both themes (unit-tested).
- **Boundaries:** Natural Earth Admin-0 via world-atlas 2.0.2
  (public domain / ISC). Full provenance in
  [`data/NOTICE.md`](data/NOTICE.md).

## Bundle

Measured v0.1.0 production build, enforced by
`scripts/check-bundle.mjs` in CI (budgets are measured + headroom;
raising one is a deliberate change):

| Payload | Gzip | Budget |
| --- | ---: | ---: |
| Initial JS + CSS | 92,817 B | 115 KB |
| `countries-110m.json` (first load) | 38,423 B | 48 KB |
| `population-density.json` | 7,270 B | 10 KB |
| `countries-50m.json` (lazy, on unroll) | 232,879 B | 280 KB |

## Develop

Requires Node ≥ 20.19. Every command is a single line (PowerShell-safe):

```powershell
npm ci
npm run dev
```

`npm run dev` / `npm run preview` use a next-available-port wrapper:
the configured port (5173/4173) is a preference — if it is taken, the
next free port is used and the actual URL is logged. Nothing is ever
killed to free a port. The app is served under `/planisphere/` to
match the GitHub Pages project path.

Gates (the same ones CI runs):

```powershell
npm run typecheck
npm test
npm run build
npm run check:bundle
npm run screenshots
```

`npm run screenshots` serves `dist/` locally, captures the standard
desktop/mobile × dark/light set plus flat and mid-transition frames
into `screenshots/` with a manifest, runs axe on idle and flat views
in both themes (fails on any violation), and samples the unroll
transition for smoothness. It needs a local Chrome/Chromium
(`CHROME_PATH` overrides discovery).

Regenerate the dataset (World Bank fetch + join validation):

```powershell
npm run data:build
```

## Deploy

Pushing to `main` runs the Pages workflow: validate → build → deploy
as separate jobs (see [`docs/workflows.md`](docs/workflows.md) for why
they are split, and for every action's vendor/link/usage). Repository
Settings → Pages → Source must be **GitHub Actions**.

## Tests

50 Vitest unit tests cover the pure parts: stage state machine,
projection interpolation endpoints (t=0 exactly orthographic, t=1
exactly Equal Earth, invert round-trips), versor/quaternion math,
density bins and ramp luminance monotonicity, the committed
dataset/geometry join, theme/URL state, label collision placement,
and the engine's StrictMode mount/destroy symmetry.

## License

Code: MIT. Data: World Bank CC BY-4.0, Natural Earth public domain —
see [`data/NOTICE.md`](data/NOTICE.md).
