#!/usr/bin/env node
/**
 * Build the committed population-density dataset from the World Bank API.
 *
 * Runtime never calls the World Bank: this script runs at data-prep time,
 * joins the indicators to the Natural Earth / world-atlas country geometry
 * IDs, validates the join, and writes:
 *   public/data/population-density.json  (what the app fetches, same-origin)
 *   data/population-density.csv          (human-readable open-data copy)
 *
 * Indicators (single reference year, explicit no-data — never zero):
 *   EN.POP.DNST  population density (people per sq. km of land area)
 *   SP.POP.TOTL  total population
 *   AG.LND.TOTL.K2  land area (sq. km)
 * World Bank data is CC BY-4.0; see data/NOTICE.md.
 *
 * The join FAILS (non-zero exit) if a World Bank country row cannot be
 * matched to a geometry ID, apart from the documented exceptions below.
 * Geometry features with no data are listed explicitly as no-data.
 *
 * Usage (single line, PowerShell-safe):
 *   npm run data:build
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const YEAR = 2023;
const INDICATORS = {
  density: "EN.POP.DNST",
  population: "SP.POP.TOTL",
  landAreaKm2: "AG.LND.TOTL.K2",
};

// World Bank rows that legitimately have no world-atlas geometry.
// Each entry needs a reason; anything else unmatched fails the build.
const DOCUMENTED_EXCEPTIONS = new Map([
  ["XKX", "Kosovo: geometry feature exists but carries no ISO numeric id in world-atlas"],
  ["CHI", "Channel Islands: World Bank aggregate of Jersey + Guernsey, no single geometry"],
  ["INX", "World Bank 'not classified' aggregate, not a place"],
  ["GIB", "Gibraltar: below the minimum polygon size of Natural Earth 1:50m, no geometry"],
  ["TUV", "Tuvalu: below the minimum polygon size of Natural Earth 1:50m, no geometry"],
]);

// World Bank ISO3 codes that differ from world-countries cca3.
const ISO3_ALIASES = new Map([
  ["ROM", "ROU"],
  ["ZAR", "COD"],
  ["TMP", "TLS"],
  ["ADO", "AND"],
]);

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.json();
}

async function fetchIndicator(code) {
  const url =
    `https://api.worldbank.org/v2/country/all/indicator/${code}` +
    `?format=json&per_page=20000&date=${YEAR}`;
  const [meta, rows] = await fetchJson(url);
  if (!rows) throw new Error(`No rows for ${code}`);
  return { lastUpdated: meta.lastupdated, rows };
}

async function fetchCountries() {
  const url = "https://api.worldbank.org/v2/country/all?format=json&per_page=20000";
  const [, rows] = await fetchJson(url);
  // Aggregates (World, regions, income groups) have region id "NA".
  return new Map(
    rows.filter((r) => r.region && r.region.id !== "NA").map((r) => [r.id, r]),
  );
}

function geometryIds() {
  const topo = JSON.parse(
    readFileSync(join(ROOT, "public/data/countries-50m.json"), "utf8"),
  );
  const geoms = topo.objects.countries.geometries;
  const byId = new Map();
  const noIdNames = [];
  for (const g of geoms) {
    if (g.id) byId.set(String(g.id).padStart(3, "0"), g.properties.name);
    else noIdNames.push(g.properties.name);
  }
  return { byId, noIdNames };
}

function iso3ToNumeric() {
  const countries = JSON.parse(
    readFileSync(join(ROOT, "node_modules/world-countries/countries.json"), "utf8"),
  );
  const map = new Map();
  for (const c of countries) {
    if (c.ccn3) map.set(c.cca3, String(c.ccn3).padStart(3, "0"));
  }
  return map;
}

async function main() {
  const [wbCountries, ...indicatorResults] = await Promise.all([
    fetchCountries(),
    ...Object.values(INDICATORS).map(fetchIndicator),
  ]);
  const values = {};
  Object.keys(INDICATORS).forEach((key, i) => {
    values[key] = new Map(
      indicatorResults[i].rows
        .filter((r) => r.countryiso3code)
        .map((r) => [r.countryiso3code, r.value]),
    );
  });

  const { byId: geometryById, noIdNames } = geometryIds();
  const numericByIso3 = iso3ToNumeric();

  const countries = [];
  const unmatched = [];
  const exceptionsUsed = [];
  for (const [iso3, wb] of wbCountries) {
    const density = values.density.get(iso3);
    if (density == null) continue; // no-data for the reference year
    const alias = ISO3_ALIASES.get(iso3) ?? iso3;
    const numeric = numericByIso3.get(alias);
    if (!numeric || !geometryById.has(numeric)) {
      if (DOCUMENTED_EXCEPTIONS.has(iso3)) {
        exceptionsUsed.push(`${iso3} (${wb.name}): ${DOCUMENTED_EXCEPTIONS.get(iso3)}`);
      } else {
        unmatched.push(`${iso3} (${wb.name}) numeric=${numeric ?? "none"}`);
      }
      continue;
    }
    countries.push({
      id: numeric,
      iso3,
      name: geometryById.get(numeric),
      density: round(density, 4),
      population: values.population.get(iso3) ?? null,
      landAreaKm2: roundOrNull(values.landAreaKm2.get(iso3), 1),
    });
  }

  if (unmatched.length > 0) {
    console.error("FAIL: World Bank rows with no matching geometry id:");
    for (const line of unmatched) console.error(`  ${line}`);
    console.error("Add a mapping or a documented exception; do not ship a silent drop.");
    process.exit(1);
  }

  countries.sort((a, b) => a.name.localeCompare(b.name));
  const withData = new Set(countries.map((c) => c.id));
  const noData = [...geometryById.entries()]
    .filter(([id]) => !withData.has(id))
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const payload = {
    metadata: {
      title: "Population density by country",
      indicator: INDICATORS.density,
      indicatorName: "Population density (people per sq. km of land area)",
      year: YEAR,
      source: "World Bank World Development Indicators",
      sourceUrl: "https://data.worldbank.org/indicator/EN.POP.DNST",
      license: "CC BY-4.0",
      retrieved: new Date().toISOString().slice(0, 10),
      worldBankLastUpdated: indicatorResults[0].lastUpdated,
      alsoIncluded: [INDICATORS.population, INDICATORS.landAreaKm2],
      note:
        "Single reference year. Countries/territories without a value are " +
        "listed in noData and rendered as no-data, never as zero.",
      exceptions: exceptionsUsed,
      geometryWithoutId: noIdNames,
    },
    countries,
    noData,
  };

  writeFileSync(
    join(ROOT, "public/data/population-density.json"),
    JSON.stringify(payload, null, 1) + "\n",
  );
  const csv = [
    "id,iso3,name,density_people_per_km2,population,land_area_km2,year",
    ...countries.map((c) =>
      [c.id, c.iso3, csvCell(c.name), c.density, c.population ?? "", c.landAreaKm2 ?? "", YEAR].join(","),
    ),
  ].join("\n");
  writeFileSync(join(ROOT, "data/population-density.csv"), csv + "\n");

  console.log(
    `OK: ${countries.length} countries with ${YEAR} density, ` +
      `${noData.length} geometry features no-data, ` +
      `${exceptionsUsed.length} documented exceptions.`,
  );
  for (const line of exceptionsUsed) console.log(`  exception: ${line}`);
  console.log(`  no-data: ${noData.map((d) => d.name).join(", ")}`);
}

function round(value, places) {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}
function roundOrNull(value, places) {
  return value == null ? null : round(value, places);
}
function csvCell(text) {
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
