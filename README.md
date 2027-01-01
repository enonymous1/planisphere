# planisphere

[![CI](https://github.com/enonymous1/planisphere/actions/workflows/ci.yml/badge.svg)](https://github.com/enonymous1/planisphere/actions/workflows/ci.yml)
[![Pages](https://github.com/enonymous1/planisphere/actions/workflows/pages.yml/badge.svg)](https://github.com/enonymous1/planisphere/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Live:** <https://enonymous1.github.io/planisphere/>

A theme-aware black-or-white screen with a monochrome globe in the
center. Drag it and it spins in place; click it and it grows into a
choropleth globe — population density or GDP per capita, switchable in
the top bar; keep zooming — or press **Unroll map** — and the globe
*unrolls* into a flat choropleth of every country. Select the United
States and **Drill into Virginia** zooms further, into all 133
Virginia localities colored by combined sales tax rate, required
income, average weekly wage, share of locations with a
residential terrestrial 100/20 Mbps broadband offer, or top wired
provider reach, or cooperative and municipal
electric territory share. Zoom back out and the map rolls
itself back into a globe.

![planisphere idle globe, dark theme](screenshots/desktop-dark.png)

| Desktop light | Mobile dark |
| --- | --- |
| ![Desktop light](screenshots/desktop-light.png) | ![Mobile dark](screenshots/mobile-dark.png) |

| Expanded choropleth globe | Unrolled (deep link `?view=flat&country=840`) |
| --- | --- |
| ![Expanded globe colored by population density](screenshots/desktop-globe-dark.png) | ![Flat choropleth with United States detail card](screenshots/desktop-flat-dark.png) |

| GDP per capita (`?data=gdp&view=flat&country=840`) | Mid-unroll |
| --- | --- |
| ![Flat GDP-per-capita choropleth](screenshots/desktop-flat-gdp-dark.png) | ![Mid-transition frame](screenshots/transition-mid.png) |

| Virginia drill-down (`?region=virginia&locality=spotsylvania-county`) | Virginia on mobile (`?region=virginia&rdata=make-it`) |
| --- | --- |
| ![Virginia localities colored by combined sales tax rate, Spotsylvania County detail card](screenshots/desktop-region-dark.png) | ![Virginia localities colored by required income on mobile](screenshots/mobile-region-dark.png) |

| Virginia broadband (`?region=virginia&locality=spotsylvania-county&rdata=broadband`) | Virginia broadband on mobile (`?region=virginia&rdata=broadband`) |
| --- | --- |
| ![Virginia localities colored by share of locations with a residential terrestrial 100/20 Mbps offer, Spotsylvania County detail card](screenshots/desktop-region-broadband-dark.png) | ![Virginia localities colored by broadband 100/20 offer share on mobile](screenshots/mobile-region-broadband-dark.png) |

| Virginia top provider (`?region=virginia&locality=spotsylvania-county&rdata=dominant-provider`) | Virginia top provider on mobile (`?region=virginia&rdata=dominant-provider`) |
| --- | --- |
| ![Virginia localities colored by top wired provider reach, Spotsylvania County detail card](screenshots/desktop-region-provider-dark.png) | ![Virginia localities colored by top wired provider reach on mobile](screenshots/mobile-region-provider-dark.png) |

| Virginia electric territory (`?region=virginia&locality=spotsylvania-county&rdata=electric-territory`) | Virginia electric territory on mobile (`?region=virginia&rdata=electric-territory`) |
| --- | --- |
| ![Virginia localities colored by cooperative and municipal electric territory share, Spotsylvania County detail card](screenshots/desktop-region-territory-dark.png) | ![Virginia localities colored by cooperative and municipal electric territory share on mobile](screenshots/mobile-region-territory-dark.png) |

## What it does

- **Idle:** near-empty screen, slowly rotating monochrome globe with
  continent labels, Light/Dark/Auto theme picker (Auto default,
  follows the OS live). Drag to rotate it in place (auto-rotation
  resumes ~3s after you let go, easing any two-finger-twist roll
  back to north-up); **Reset view** (or `R`) tweens back
  to the default orientation and resumes the spin; click to expand.
- **Expanded globe:** click/tap to expand with the clicked point
  rotating to center, fill crossfading from monochrome to the active
  dataset's choropleth; drag to rotate freely (versor/quaternion
  dragging with inertia — the sphere moves as one rigid body, spin
  capped at 8 rad/s so beyond-the-limb flicks cannot whip it
  around); wheel/pinch to zoom, two-finger twist to roll (the
  expanded globe keeps a deliberate roll); country labels fade in as continent labels
  fade out (front-facing, footprint-checked, collision-suppressed);
  click any country to select it and rotate it to center (your zoom
  is preserved).
- **Datasets:** population density and GDP per capita (both World
  Bank, 2023), switchable from the top bar with a per-country color
  crossfade. The registry in `src/lib/datasets.ts` is the modular
  seam — see "Adding a dataset" below.
- **Unrolled map:** the projection itself morphs from orthographic to
  Equal Earth while expanding to the viewport; pan/zoom; country
  labels by zoom tier with collision suppression; click a country to
  pan/zoom it to center and see its value, population, and land area.
  Clicking open ocean only deselects — the view never jumps away.
- **Drill-down region packs:** select a country with a pack (the USA)
  and **Drill into Virginia** — or search "Virginia" — zooms/crossfades
  into an Albers locality choropleth with breadcrumb
  (World › United States of America › Virginia), pan/zoom, click-to-home
  localities, and six switchable metrics: combined sales tax rate
  (Virginia Tax, 2026), required income for 1 adult and 0 children
  (EPI Family Budget Calculator 2026, CC BY-NC-SA 4.0), average
  weekly wage at place of work (BLS QCEW, 2025), and share of
  locations with a residential terrestrial 100/20 Mbps broadband
  offer (FCC Broadband Data Collection, June 30, 2026, satellite
  excluded), and owner-grouped top wired provider reach among wired
  100/20 locations (same FCC vintage; reach, not subscribers), and
  cooperative plus municipal electric territory share (Virginia
  Department of Energy 2022; territory, not pole ownership) —
  each 133/133 localities, each detail card linking
  out to its companion map or post.
  Esc, the breadcrumb, **Back to world**, or zooming out returns to
  the flat world with the USA selected. Drill-in/out follows a
  camera path — home centered on the USA first if needed, then pan
  to Virginia while zooming (reverse on exit). Locality labels are
  bounds-aware: every locality whose name fits within its projected
  bounds at a readable size is labeled first (82 of 133 at
  1440×900 fit zoom, 92 at 1920×1080), overflow labels fill only
  collision-free space. Richmond (capital) and Washington, DC carry
  star markers, interstate routes with shields draw as an
  orientation overlay (clipped to the drawn geography), and the
  surrounding states (every state intersecting the fit viewport or
  the zoom-out extent) render muted behind Virginia with state-name
  labels for context — no data, never selectable. Zooming out past
  Virginia fit reaches a surrounding-states extent before exiting
  to the world. Packs are data-source-open:
  see [`docs/region-packs.md`](docs/region-packs.md).
- **Roll up:** zoom out past the threshold or press **Roll up** and
  the morph reverses smoothly back into a globe.
- **Deep links:** `?view=globe`, `?data=gdp&view=flat&country=840`
  (ISO numeric id), and `?region=virginia&locality=spotsylvania-county&rdata=make-it`
  land directly in that view; exploring updates the URL with
  `replaceState`, never spamming history.
- **Accessible by construction:** full keyboard operation (arrows
  rotate/pan, `+`/`-` zoom, Enter expand/unroll, Esc roll up), a
  country/locality search combobox, a sortable data table as the non-visual
  alternative to the Canvas, dynamic canvas `aria-label`,
  `prefers-reduced-motion` respected (no auto-rotate, instant
  transitions), axe-clean in both themes.

## Architecture: React shell, imperative engine

The interesting decision in this codebase is where React stops.

```mermaid
flowchart LR
    subgraph React["React 19 + TypeScript shell"]
        UI["Theme picker · search · legend<br/>detail card · data table · URL state"]
        State["useReducer state machine<br/>idle → globe → flat → region"]
    end
    subgraph Engine["GlobeEngine (plain TypeScript)"]
        Canvas["Canvas 2D render loop"]
        Morph["Orthographic → Equal Earth<br/>projection interpolation"]
        Gestures["Versor drag · pinch/wheel<br/>inertia · picking · labels"]
    end
    Data["Same-origin data files<br/>110m first load · 50m lazy<br/>dataset JSON (registry)"]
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
when the unroll lands. While anything is moving (rotation,
inertia, morph) the engine renders 110m; settled in the flat view it
renders 50m where the detail is visible. Device pixel ratio is
capped at 2.

## Data and methodology

Two datasets, one registry. Everything dataset-specific — copy,
source/license, scale thresholds, formatters, detail-card context
fields — lives in a typed descriptor in `src/lib/datasets.ts`; the
legend, detail card, data table, search sublabels, wordmark subtitle,
canvas `aria-label`, and engine fill all read from the active
descriptor (a grep test guards against hard-coded dataset copy
creeping back into components).

| Dataset | Indicator | Coverage (2023) | No-data |
| --- | --- | ---: | ---: |
| Population density | `EN.POP.DNST` (people/sq. km) | 213 | 22 |
| GDP per capita | `NY.GDP.PCAP.CD` (current US$) | 201 | 34 |

- **Source:** World Bank World Development Indicators, single
  reference year **2023** for both, plus `SP.POP.TOTL` and
  `AG.LND.TOTL.K2` as detail-card context. CC BY-4.0, attributed
  in-app. Fetched at data-prep time by `scripts/build-data.mjs` and
  committed as JSON/CSV; the runtime never calls the World Bank. The
  non-default dataset file (~7 KB gzip) loads lazily on first switch.
- **Join validation:** the build script joins each indicator to
  geometry IDs and *fails* on unmatched rows. No-data is explicit
  (hatched flat, legend entry, never zero): density gaps are mostly
  small territories plus Taiwan and Antarctica; GDP additionally
  lacks North Korea, Cuba, Syria, Yemen, Eritrea, and South Sudan,
  among others. Gibraltar and Tuvalu have World Bank values but no
  polygon at 1:50m scale — documented exceptions, not silent drops.
  Unit tests re-check both committed files against the geometry.
- **Color scales:** log-spaced bins with round thresholds and legend
  counts. Density `<1, 1–3, 3–10, …, ≥1,000` (roughly a tripling per
  bin; Greenland ~0.03/km² to Monaco ~19,000/km²). GDP per capita
  `<$1k, $1k–$2.5k, …, ≥$80k` (roughly a doubling per bin, 13–34
  countries per bin; Burundi ~$250 to Monaco ~$257,000, with
  Luxembourg, Qatar, Norway, and the USA sharing the top bin instead
  of stretching the scale). A linear scale would paint nearly every
  country one color; quantile bins would hide values behind ranks.
  Ramps are monochrome-ink, luminance-monotonic in both themes
  (unit-tested).
- **Boundaries:** Natural Earth Admin-0 via world-atlas 2.0.2
  (public domain / ISC). Full provenance in
  [`data/NOTICE.md`](data/NOTICE.md).

### Virginia region pack

| Metric | Source | Coverage | License |
| --- | --- | ---: | --- |
| Combined sales tax rate (2026) | Virginia Tax via virginia-sales-tax-map | 133/133 | Public (Commonwealth of Virginia) |
| Required income, 1 adult 0 children (2026, 2025 $) | EPI Family Budget Calculator via virginia-make-it-map | 133/133 | CC BY-NC-SA 4.0 |
| Average weekly wage, place of work (2025) | BLS QCEW via virginia-opportunities-map | 133/133 | Public domain (BLS) |
| Locations with a residential terrestrial 100/20 Mbps offer (2026) | FCC Broadband Data Collection via CORI mirror | 133/133 | Public (FCC BDC) |
| Top wired provider reach (2026) | FCC Broadband Data Collection via CORI mirror | 133/133 | Public (FCC BDC) |
| Cooperative and municipal electric territory (2022) | Virginia Department of Energy; ownership via SCC list and EIA Form 861 2025 | 133/133 | Virginia Energy terms (attribution) |

Locality boundaries are Census cartographic boundary files (public
domain) in a Virginia-tuned Albers projection (parallels 37.0/39.5,
origin 37.8, meridian −78.5). Sales tax has only four distinct
combined rates (5.3/6.0/6.3/7.0%), so its scale has four honest bins
labeled with the exact rates. Broadband is the share of locations
where at least one provider reports a residential terrestrial
(fiber, cable, DSL, or fixed wireless) offer of 100/20 Mbps or
faster, satellite excluded, over locations with any reported offer
(FCC Broadband Data Collection as of June 30, 2026, November 2026
revision, via the CORI mirror; provider-reported maximum advertised
speeds, so availability, not subscription, measured speed, price, or
an address-level guarantee). Top provider reach divides the largest
owner-grouped wired provider's reported 100/20 locations by all
wired 100/20 locations; it is reach, not subscribers or exclusivity,
and the card names the dominant provider (Cox labeled "Cox (now
Spectrum)" for the pre-merger June 2026 vintage). Electric
territory is the cooperative plus municipal share of mapped service
territory area inside each locality (Virginia Department of Energy
2022 generalized polygons, 98.686 percent statewide coverage,
ownership classified from the SCC list and EIA Form 861 2025); it is
not pole ownership, pole count, customers, or attachable plant, and
the card splits cooperative, municipal, and investor-owned shares. The EPI-derived make-it data is
**CC BY-NC-SA 4.0** — attributed in-app, kept in its own labeled
files, never relicensed under MIT; this site is non-commercial (no
ads, paywall, or sponsor solicitation). Source extracts live in
`data/regions/virginia/`; `npm run data:regions` validates every join
fail-loud and emits the lazy runtime files. Adding another pack is a
data directory plus a descriptor — [`docs/region-packs.md`](docs/region-packs.md).

### Adding a dataset

1. Add an entry to `DATASETS` in `scripts/build-data.mjs` and run
   `npm run data:build` (fetch + join validation + JSON/CSV).
2. Add a descriptor to `src/lib/datasets.ts` (7 log-spaced thresholds
   = 8 shared bins, formatters, source/license).
3. Done — selector, legend, card, table, search, and `?data=` deep
   link pick it up from the registry.

## Bundle

Measured v0.3.7 production build, enforced by
`scripts/check-bundle.mjs` in CI (budgets are measured + headroom;
raising one is a deliberate change):

| Payload | Gzip | Budget |
| --- | ---: | ---: |
| Initial JS + CSS | 107,620 B | 115 KB |
| `countries-110m.json` (first load) | 38,423 B | 48 KB |
| `population-density.json` (first load) | 7,267 B | 10 KB |
| `gdp-per-capita.json` (lazy, on switch) | 7,069 B | 10 KB |
| `countries-50m.json` (lazy, on unroll) | 232,879 B | 280 KB |
| `virginia-geometry.json` (lazy, on drill-in) | 81,377 B | 96 KB |
| `virginia-sales-tax.json` (lazy) | 2,565 B | 10 KB |
| `virginia-make-it.json` (lazy) | 6,100 B | 10 KB |
| `virginia-wages.json` (lazy) | 4,613 B | 10 KB |
| `virginia-broadband.json` (lazy) | 5,812 B | 10 KB |
| `virginia-dominant-provider.json` (lazy) | 6,100 B | 10 KB |
| `virginia-electric-territory.json` (lazy) | 5,733 B | 10 KB |
| `virginia-interstates.json` (lazy, on drill-in) | 19,421 B | 32 KB |
| `virginia-context.json` (lazy, on drill-in) | 40,815 B | 48 KB |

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
desktop/mobile × dark/light set plus expanded-globe, flat (both
datasets), and mid-transition frames into `screenshots/` with a
manifest (including per-shot label counts), runs axe on desktop views
in both themes (fails on any violation), samples the unroll
transition for smoothness, and verifies idle-drag rotation, the
spin cap / two-finger twist / pinch gestures, and the
dataset switch in a real browser. It needs a local Chrome/Chromium
(`CHROME_PATH` overrides discovery).

Regenerate the datasets (World Bank fetch + join validation):

```powershell
npm run data:build
```

Regenerate the region packs from the committed source extracts
(join validation, no network):

```powershell
npm run data:regions
```

## Deploy

Pushing to `main` runs the Pages workflow: validate → build → deploy
as separate jobs (see [`docs/workflows.md`](docs/workflows.md) for why
they are split, and for every action's vendor/link/usage). Repository
Settings → Pages → Source must be **GitHub Actions**.

## Tests

159 Vitest unit tests cover the pure parts: stage state machine
(including region enter/exit),
projection interpolation endpoints (t=0 exactly orthographic, t=1
exactly Equal Earth, invert round-trips), versor/quaternion math
(including simulated drags against D3), dataset bins and ramp
luminance monotonicity, both committed dataset/geometry joins, the
registry contract (including the no-hard-coded-copy grep guard),
region-pack registry/joins/licenses, markers and the interstate
overlay (committed file + builder snap/validation), theme/URL state
(including region deep links), label collision, globe-label and
footprint-aware region-label selection, drill camera-path math,
idle reset view,
idle-drag rotation, auto-rotation resume, spin cap / disc clamp /
two-finger twist math and engine gesture flows, colorMix/regionMix
transitions, region pan bounds/click-home/Esc, and the engine's
StrictMode mount/destroy symmetry.

## License

Code: MIT. Data: World Bank CC BY-4.0, Natural Earth and Census
boundaries/roads public domain, BLS public domain, Virginia Tax public,
FCC Broadband Data Collection public,
and EPI-derived make-it data CC BY-NC-SA 4.0 (non-commercial,
share-alike; not relicensed under MIT) — see
[`data/NOTICE.md`](data/NOTICE.md) and
[`data/LICENSE-CC-BY-NC-SA-4.0.txt`](data/LICENSE-CC-BY-NC-SA-4.0.txt).
