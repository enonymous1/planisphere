# Data provenance and licenses

Code in this repository is MIT (see `LICENSE`). The data files keep
their own licenses:

## Datasets — World Bank (CC BY-4.0)

`public/data/population-density.json` / `data/population-density.csv`
and `public/data/gdp-per-capita.json` / `data/gdp-per-capita.csv` are
derived from the World Bank World Development Indicators:

- `EN.POP.DNST` — population density (people per sq. km of land area)
- `NY.GDP.PCAP.CD` — GDP per capita (current US$)
- `SP.POP.TOTL` — total population (detail-card context)
- `AG.LND.TOTL.K2` — land area (sq. km, detail-card context)

Single reference year: **2023** for both datasets. Retrieved
2026-12-13 (UTC) via `scripts/build-data.mjs`, which joins each
indicator to geometry IDs and fails on unmatched rows. World Bank data
is licensed CC BY-4.0:
<https://data.worldbank.org/indicator/EN.POP.DNST> ·
<https://data.worldbank.org/indicator/NY.GDP.PCAP.CD>

Population density: 213 countries/territories have a 2023 value, 22
geometry features are explicit no-data. GDP per capita: 201 have a
value, 34 are explicit no-data (including North Korea, Cuba, Syria,
and Yemen). No-data entries are listed in each JSON `noData` array and
rendered as no-data, never as zero. A few World Bank rows have no
geometry at this map scale and are documented exceptions in the build
script: Gibraltar and Tuvalu (below the minimum polygon size of
Natural Earth 1:50m), the Channel Islands aggregate, and Kosovo
(geometry exists but carries no ISO numeric id in world-atlas).

## Boundaries — Natural Earth via world-atlas (public domain / ISC)

`public/data/countries-110m.json` and `public/data/countries-50m.json`
are the `world-atlas` 2.0.2 TopoJSON redistribution of Natural Earth
Admin-0 country boundaries (1:110m and 1:50m). Natural Earth data is
public domain; world-atlas packaging is ISC licensed.
<https://github.com/topojson/world-atlas>

Three 110m features (N. Cyprus, Somaliland, Kosovo) and five 50m
features carry no ISO numeric id in world-atlas; they render as no-data.

## Country code mapping — world-countries (ODbL)

The build script uses the `world-countries` 5.1.0 package (dev-only,
not shipped) to map World Bank ISO3 codes to ISO 3166-1 numeric ids.

## Region packs — Virginia drill-down (v0.3.0, orientation layer v0.3.1)

`data/regions/virginia/` holds the committed source extracts and
`public/data/regions/virginia-*.json` the lazy runtime files built by
`scripts/build-region-packs.mjs` (see `docs/region-packs.md`). All
six metrics cover 133/133 localities with no no-data rows.

- **Boundaries** (`geometry.geojson`): U.S. Census Bureau Cartographic
  Boundary Files 2025 (`cb_2025_us_county_500k`), via the companion
  virginia-sales-tax-map project. Public domain.
- **Combined sales tax rate** (`sales-tax.csv`): Virginia Tax, via
  virginia-sales-tax-map `data/rates.csv`, checked 2026-12-09,
  effective 2026-01-01. Public (Commonwealth of Virginia).
  <https://www.tax.virginia.gov/retail-sales-and-use-tax>
- **Required income, 1 adult and 0 children** (`make-it.csv`):
  Economic Policy Institute. 2026. Family Budget Calculator (2025
  dollars), family type `1p0c`, via virginia-make-it-map
  `data/epi_budgets.csv`. Changes from the original: Virginia rows
  only, one household type, columns renamed. **EPI-derived data is
  licensed CC BY-NC-SA 4.0** (see `LICENSE-CC-BY-NC-SA-4.0.txt` in
  this directory), per EPI's published terms for non-commercial use
  with attribution. This site is non-commercial: no ads, paywall, or
  sponsor solicitation. The EPI-derived data is not relicensed under
  MIT; the code and the other datasets keep their own terms.
  <https://www.epi.org/resources/budget/>
- **Average weekly wage, place of work** (`wages.csv`): U.S. Bureau
  of Labor Statistics, Quarterly Census of Employment and Wages,
  2025 annual average, via virginia-opportunities-map
  `data/qcew_locality.csv`. BLS material is in the public domain;
  citation requested. Mean wage for jobs located in the locality
  (place of work, not residence), covered employment only.
  <https://www.bls.gov/cew/>

- **Broadband 100/20 offers** (`broadband.csv`): FCC Broadband Data
  Collection, data as of June 30, 2026 (November 2026 revision),
  pulled 2026-12-28 via the CORI `cori.data.fcc` mirror because the
  FCC direct download and BDC public data API are token-gated.
  Headline is locations with a residential terrestrial (fiber,
  cable, DSL, or fixed wireless) offer of 100/20 Mbps or faster as a
  share of locations with any reported offer; satellite is excluded
  from the numerator, which satellite coverage makes the denominator
  effectively all broadband-serviceable locations. Context: fiber
  and cable shares of locations, median wired providers at 100/20,
  locations below 100/20, and the denominator. Provider-reported
  maximum advertised speeds; availability is not subscription,
  measured speed, price, or a guarantee an order succeeds at a given
  address. County aggregates only, no Fabric location data. FCC BDC
  data is offered free with no copyright restriction; attribution
  requested. <https://broadbandmap.fcc.gov/about>

- **Top wired provider reach** (`dominant-provider.csv`): same FCC
  Broadband Data Collection June 30, 2026 (November 2026 revision)
  CORI-mirror pull as broadband. Headline is the largest
  owner-grouped wired provider's reported residential wired 100/20
  locations as a share of locations with any wired 100/20 offer.
  Context: dominant provider name (Cox labeled "Cox (now Spectrum)"
  because the vintage predates the August 20, 2026 Charter-Cox
  merger close), cable-only share of terrestrial 100/20 locations,
  single-brand share of wired locations, effective providers on an
  offer-share basis, and wired locations. Reach is not subscribers
  or exclusivity. County aggregates only, no Fabric location data.
  FCC BDC data is offered free with no copyright restriction;
  attribution requested. <https://broadbandmap.fcc.gov/about>

- **Cooperative and municipal electric territory**
  (`electric-territory.csv`): derived per-locality area shares from
  Virginia Department of Energy, Utility Service Territories in
  Virginia 2022 polygons (generalized estimation; statewide union
  coverage 98.686 percent), intersected with Census locality
  boundaries and area-weighted over covered territory inside each
  locality. Raw polygons are not redistributed. Ownership type was
  hand-coded from the Virginia SCC utility list and EIA Form 861
  2025 (EIA material public domain). Context: largest utility name,
  cooperative/municipal/investor-owned shares of covered territory,
  largest utility share, and covered-area share. Service territory
  is not pole ownership, pole count, customers, or attachable
  plant. Virginia Department of Energy terms require source
  attribution and a description of modifications (this paragraph),
  with no implied approval.
  <https://services1.arcgis.com/svR4Fvpv5xPThQN4/arcgis/rest/services/Utility_Service_Territories_in_Virginia_2022/FeatureServer/0>

- **Surrounding-state context** (`context.geojson` →
  `public/data/regions/virginia-context.json`): U.S. Census Bureau
  Cartographic Boundary Files 2025 (`cb_2025_us_state_500k`,
  1:500,000, shoreline-clipped), retrieved 2026-12-13 from
  <https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_state_500k.zip>
  (upstream zip sha256
  `9cbfe171dad1555e11770c981d8f4db9e687a65c86f5bdae684eeb487e2e9b80`).
  Every state intersecting the Virginia fit viewport or the
  zoom-out extent [-86, 33.8, -73.8, 41.2]: Alabama, Delaware, the
  District of Columbia, Georgia, Indiana, Kentucky, Maryland, New
  Jersey, New York, North Carolina, Ohio, Pennsylvania, South
  Carolina, Tennessee, and West Virginia (extract expanded
  2026-12-14 from the same upstream file). Douglas-Peucker
  simplified at 0.004 degrees, coordinates rounded to 4 decimals.
  Public domain with acknowledgment. Orientation only — context
  polygons carry no data value and are never selectable.
- **Interstate overlay** (`interstates.geojson` →
  `public/data/regions/virginia-interstates.json`): U.S. Census
  Bureau TIGER/Line 2025 primary roads
  (`tl_2025_us_primaryroads`), public domain with acknowledgment.
  Interstate routes only (RTTYP `I`, plain `I-<number>` names;
  business/HOV variants excluded), clipped to Virginia plus a small
  margin so corridors reach Washington, DC and cross state borders,
  Douglas-Peucker simplified; 19 routes, 28 shield anchors snapped
  to their routes at build time. Orientation only — no figure is
  derived from roads.
  <https://www2.census.gov/geo/tiger/TIGER2025/PRIMARYROADS/tl_2025_us_primaryroads.zip>
