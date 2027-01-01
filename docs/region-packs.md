# Region packs (drill-down)

A region pack is a subnational choropleth hanging off one parent
country — globe → flat world → pack localities, and back. Virginia
(133 counties and independent cities, off the USA) is the first pack.
The format is deliberately data-source-open: another state's counties
or another country's admin-1 regions should be a data directory plus
a descriptor entry, not engine surgery.

## Adding a pack

1. Create `data/regions/<pack-id>/` with:
   - `geometry.geojson` — GeoJSON FeatureCollection; each feature
     carries a stable id property (e.g. FIPS `geoid`).
   - `localities.csv` (name configurable) — one row per region:
     id, slug, display name.
   - One values CSV per dataset — id column, value column, and any
     context columns for the detail card. Context columns are numeric
     by default; an entry `{column, type: "text"}` carries a name
     field (for example a dominant provider) through to the card and
     table as text. A blank or `no-data` value
     cell is an explicit no-data region; a missing row fails the
     build. No-data is never zero.
   - `pack.config.json` — pack id/label, parent country (ISO numeric
     id + label), geometry/region file and column names, projection
     hint (Albers parallels, origin latitude, central meridian),
     geometry source/provenance, and per-dataset file/columns plus
     metadata (title, indicator, year, source, source URL, license,
     note). Licenses are per dataset and travel into the emitted
     file's metadata — a non-commercial dataset stays labeled and is
     never relicensed under the code's MIT license.
2. Run `npm run data:regions`. It validates every join fail-loud
   (unmatched value rows, duplicate ids/slugs, regions without a
   value or explicit no-data, geometry without a region row) and
   emits lazy same-origin files:
   `public/data/regions/<pack-id>-geometry.json` (compact GeoJSON,
   coordinates rounded to 4 decimals) and
   `public/data/regions/<pack-id>-<dataset-id>.json` per dataset, and
   `public/data/regions/<pack-id>-<overlay-id>.json` per overlay.
   Runtime fetches geometry + the active dataset only on drill-in;
   other datasets load lazily on switch. Zero external calls.
3. Add a typed descriptor to `src/lib/regions.ts` (copy, thresholds,
   formatters, context fields, source/license, companion link).
   Optional orientation aids ride the same descriptor: `markers`
   (star markers — a pack capital via `localitySlug`, whose star sits
   on that locality's geometry centroid, and/or context places by
   lon/lat outside the boundary; never data, never picked) and
   `overlays` (lazy lon/lat line geometry such as interstate routes:
   a GeoJSON extract of LineString/MultiLineString features with a
   route property in the pack directory, an `overlays` entry in
   `pack.config.json` with metadata/license and curated shield
   anchors `{route, lon, lat, tier}`, and a descriptor entry with
   file/style/source. The builder validates routes and snaps each
   shield onto its route, failing loud past ~0.05 degrees; the
   runtime draws lines above fills and below labels/stars, shields
   collision-arbitrated below locality labels, tier 1 at fit zoom,
   tiers 2/3 as the view zooms in) and `context` (muted
   neighboring-area polygons behind the pack: a GeoJSON extract of
   Polygon/MultiPolygon features with id/name properties, a
   `context` entry in `pack.config.json` with metadata/license, an
   `expected` id list, and optional `zoomOutBounds`
   `[west, south, east, north]` — all validated fail-loud by the
   builder (bounds sane, every context feature intersecting the
   extent) — and a descriptor entry with file, curated label anchors
   `{name, lon, lat}` inside the visible slice of each context area,
   the same `zoomOutBounds`, and source. Include every area
   intersecting the pack fit viewport or the zoom-out extent so
   zooming out never reveals blank land wedges. Context renders
   below fills, overlays clip to context + pack, labels are muted
   and collision-arbitrated below within-bounds locality labels
   (above overflow labels/shields); never data, never picked. The
   region view lands at pack fit zoom and can zoom out to the
   `zoomOutBounds` extent (the zoom floor); zooming out past it by
   the roll-up ratio exits to the world).
   Legend, detail card, data table, search, breadcrumb, deep links
   (`?region=<pack>&locality=<slug>&rdata=<dataset>`), and the
   drill affordance on the parent country pick it up from the
   registry. A grep test guards against hard-coded pack copy
   creeping into components.
4. Add provenance to `data/NOTICE.md`, a bundle budget row in
   `scripts/check-bundle.mjs` for the lazy files, and let the
   committed-join tests in `tests/regions.test.ts` cover the new
   pack (they iterate the registry).

## Virginia pack specifics

- Geometry: Census cartographic boundary files via the companion
  virginia-sales-tax-map; Albers parallels 37.0/39.5, origin 37.8,
  meridian −78.5 (same constants as the Virginia maps).
- Sales tax: combined rate, Virginia Tax via virginia-sales-tax-map
  (checked 2026-12-09). Only four distinct rates exist, so the scale
  has four honest bins.
- Make-it: EPI Family Budget Calculator 2026 (2025 dollars), 1 adult
  and 0 children, via virginia-make-it-map. CC BY-NC-SA 4.0 — see
  `data/NOTICE.md` and `data/LICENSE-CC-BY-NC-SA-4.0.txt`.
- Wages: BLS QCEW average weekly wage, 2025 annual average, place of
  work, via virginia-opportunities-map. Public domain, citation
  requested.
- Electric territory (v0.3.7): cooperative plus municipal share of
  mapped electric service territory area, Virginia Department of
  Energy 2022 generalized polygons (98.686 percent statewide
  coverage), ownership from the SCC list and EIA Form 861 2025.
  Thresholds [10, 50, 75, 90], counts 52/20/25/15/21. Territory is
  not pole ownership; largest utility is a text context field.
- Dominant provider (v0.3.6): owner-grouped top wired provider
  reach, share of locations with a wired residential 100/20 Mbps
  offer, same FCC BDC June 30, 2026 CORI-mirror vintage. Thresholds
  [75, 90, 97, 99.5], counts 32/30/12/27/32, median 92.94 percent.
  Reach, not subscribers or exclusivity; dominant name is a text
  context field, Cox labeled "Cox (now Spectrum)".
- Broadband (v0.3.5): share of locations with a residential
  terrestrial 100/20 Mbps offer, FCC Broadband Data Collection as of
  June 30, 2026 (November 2026 revision) via the CORI mirror,
  satellite excluded from the numerator, denominator locations with
  any reported offer. Thresholds [80, 90, 95, 99], counts
  20/30/16/37/30. Provider-reported maximum advertised speeds;
  refresh needs the CORI mirror or a free FCC BDC API token.

- Orientation (v0.3.1): Richmond (capital, filled star on the city
  centroid) and Washington, DC (context, hollow star) markers, plus
  an interstate overlay — Census TIGER/Line 2025 primary roads
  (public domain), interstates only, clipped to Virginia plus a
  small margin, 19 routes / 28 shields. Locality labels are
  bounds-aware (v0.3.2): a locality whose measured name fits
  within its projected bounds around its centroid at >=10px is
  guaranteed a label first (factor 1.0, no overflow allowance —
  the bounds rectangle already grants slack); the v0.3.1 footprint
  rule then fills collision-free space. Fit zoom labels 82/133
  localities at 1440x900 and 92/133 at 1920x1080 (was 29/49),
  6 at 390x844 (was 4).
  Drill-in/out follows a camera path: home centered on the parent
  country first if needed, then pan the geographic center to the
  pack while zooming (reverse on exit).
- Context (v0.3.2, widened v0.3.3): every state intersecting the
  Virginia fit viewport or the zoom-out extent
  `[-86, 33.8, -73.8, 41.2]` — AL, DE, DC, GA, IN, KY, MD, NJ, NY,
  NC, OH, PA, SC, TN, WV — from Census cartographic boundary files
  2025 (`cb_2025_us_state_500k`, public domain), muted below the
  lowest choropleth bin in both themes, state-name labels anchored
  in each state's visible slice (DC omitted — its star labels it;
  NJ/NY/AL are corner slices and fill unlabeled), interstates
  clipped to context + Virginia. Zooming out past Virginia fit
  reaches the surrounding-states extent; past that, exit to world.
