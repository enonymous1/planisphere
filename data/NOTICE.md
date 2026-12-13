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
