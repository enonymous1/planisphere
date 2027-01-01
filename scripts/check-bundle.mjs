#!/usr/bin/env node
/**
 * Bundle-size budget guard. Fails CI if the initial JS+CSS payload
 * (gzip) or the lazy geometry tier grows past budget. Budgets were set
 * from the measured v0.1.0 build plus headroom; raising one should be a
 * deliberate, reviewed change — that is the point of the guard.
 *
 * Also asserts the zero-external-calls claim: no http(s) asset
 * references in the built HTML/JS/CSS except documentation links
 * (github.com / data.worldbank.org in text) and XML namespaces.
 *
 * Usage (single line, PowerShell-safe):
 *   npm run build
 *   npm run check:bundle
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");

// Measured v0.1.0: see README "Bundle" for the numbers these came from.
const BUDGETS = {
  initialJsCssGzip: 115 * 1024,
  geometry110Gzip: 48 * 1024,
  geometry50Gzip: 280 * 1024,
  datasetGzip: 10 * 1024,
  regionGeometryGzip: 96 * 1024,
  regionDatasetGzip: 10 * 1024,
  regionOverlayGzip: 32 * 1024,
  // v0.3.3: context widened 6 -> 15 states (every state intersecting
  // the fit viewport / zoom-out extent); measured ~40.9 KB gzip.
  regionContextGzip: 48 * 1024,
};

if (!existsSync(DIST)) {
  console.error("dist/ missing — run npm run build first.");
  process.exit(1);
}

function gzipSize(path) {
  return gzipSync(readFileSync(path)).length;
}

const assets = readdirSync(join(DIST, "assets"))
  .filter((name) => /\.(js|css)$/.test(name))
  .map((name) => join(DIST, "assets", name));
const initial = assets.reduce((sum, path) => sum + gzipSize(path), 0);
const geo110 = gzipSize(join(DIST, "data/countries-110m.json"));
const geo50 = gzipSize(join(DIST, "data/countries-50m.json"));
const dataset = gzipSize(join(DIST, "data/population-density.json"));
const datasetGdp = gzipSize(join(DIST, "data/gdp-per-capita.json"));
const regionGeometry = gzipSize(join(DIST, "data/regions/virginia-geometry.json"));
const regionSalesTax = gzipSize(join(DIST, "data/regions/virginia-sales-tax.json"));
const regionMakeIt = gzipSize(join(DIST, "data/regions/virginia-make-it.json"));
const regionWages = gzipSize(join(DIST, "data/regions/virginia-wages.json"));
const regionBroadband = gzipSize(join(DIST, "data/regions/virginia-broadband.json"));
const regionDominantProvider = gzipSize(join(DIST, "data/regions/virginia-dominant-provider.json"));
const regionElectricTerritory = gzipSize(join(DIST, "data/regions/virginia-electric-territory.json"));
const regionInterstates = gzipSize(join(DIST, "data/regions/virginia-interstates.json"));
const regionContext = gzipSize(join(DIST, "data/regions/virginia-context.json"));

const rows = [
  ["initial JS+CSS (gzip)", initial, BUDGETS.initialJsCssGzip],
  ["countries-110m.json (gzip, first load)", geo110, BUDGETS.geometry110Gzip],
  ["countries-50m.json (gzip, lazy)", geo50, BUDGETS.geometry50Gzip],
  ["population-density.json (gzip)", dataset, BUDGETS.datasetGzip],
  ["gdp-per-capita.json (gzip, lazy on switch)", datasetGdp, BUDGETS.datasetGzip],
  ["virginia-geometry.json (gzip, lazy on drill-in)", regionGeometry, BUDGETS.regionGeometryGzip],
  ["virginia-sales-tax.json (gzip, lazy)", regionSalesTax, BUDGETS.regionDatasetGzip],
  ["virginia-make-it.json (gzip, lazy)", regionMakeIt, BUDGETS.regionDatasetGzip],
  ["virginia-wages.json (gzip, lazy)", regionWages, BUDGETS.regionDatasetGzip],
  ["virginia-broadband.json (gzip, lazy)", regionBroadband, BUDGETS.regionDatasetGzip],
  ["virginia-dominant-provider.json (gzip, lazy)", regionDominantProvider, BUDGETS.regionDatasetGzip],
  ["virginia-electric-territory.json (gzip, lazy)", regionElectricTerritory, BUDGETS.regionDatasetGzip],
  ["virginia-interstates.json (gzip, lazy on drill-in)", regionInterstates, BUDGETS.regionOverlayGzip],
  ["virginia-context.json (gzip, lazy on drill-in)", regionContext, BUDGETS.regionContextGzip],
];

let failed = false;
for (const [label, actual, budget] of rows) {
  const ok = actual <= budget;
  if (!ok) failed = true;
  console.log(
    `${ok ? "OK  " : "FAIL"} ${label}: ${actual.toLocaleString()} B / budget ${budget.toLocaleString()} B`,
  );
}

// Zero external calls: scan built text assets for remote URLs.
const allowed = [
  "https://enonymous1.github.io/planisphere",
  "http://www.w3.org/",
  "https://github.com/enonymous1/planisphere",
  // Dataset source links (documentation only, never fetched).
  "https://data.worldbank.org/indicator/",
  // Region-pack source/companion links (documentation only, never fetched).
  "https://www.tax.virginia.gov/",
  "https://www.epi.org/",
  "https://www.bls.gov/",
  "https://broadbandmap.fcc.gov/",
  "https://justinlyons.dev/",
  "https://services1.arcgis.com/",
  "https://www2.census.gov/",
  "https://enonymous1.github.io/virginia-",
  "https://react.dev/errors/",
];
const textFiles = [
  join(DIST, "index.html"),
  ...assets,
];
for (const path of textFiles) {
  const text = readFileSync(path, "utf8");
  const urls = text.match(/https?:\/\/[^\s"'`)\\]+/g) ?? [];
  for (const url of urls) {
    if (!allowed.some((prefix) => url.startsWith(prefix))) {
      console.error(`FAIL external URL in ${path}: ${url}`);
      failed = true;
    }
  }
}
if (!failed) console.log("OK   zero external asset URLs in built HTML/JS/CSS");

const distBytes = walk(DIST).reduce((sum, path) => sum + statSync(path).size, 0);
console.log(`dist total: ${distBytes.toLocaleString()} B`);

process.exit(failed ? 1 : 0);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}
