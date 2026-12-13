#!/usr/bin/env node
/**
 * Build lazy drill-down region packs from committed source extracts.
 *
 * Data-source-open by design: every directory under data/regions/ with a
 * pack.config.json is a pack. A pack supplies one GeoJSON geometry file,
 * one regions CSV (id/slug/name), and one values CSV per dataset
 * (id column + value column + optional context columns). This script
 * validates every join fail-loud — unmatched value rows, duplicate ids,
 * and regions with neither a value nor an explicit blank/no-data cell
 * fail the build — and emits same-origin lazy files:
 *   public/data/regions/<pack>-geometry.json
 *   public/data/regions/<pack>-<dataset>.json
 * Runtime never fetches the original sources. See docs/region-packs.md.
 *
 * Usage (single line, PowerShell-safe):
 *   npm run data:regions
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACKS_DIR = join(ROOT, "data/regions");
const OUT_DIR = join(ROOT, "public/data/regions");

function fail(message) {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

/** Minimal CSV reader: quoted cells, embedded commas/quotes, CRLF. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  const [header, ...body] = rows;
  if (!header) fail("empty CSV");
  return body.map((cells) =>
    Object.fromEntries(header.map((key, i) => [key, cells[i] ?? ""])),
  );
}

function readCsv(path) {
  return parseCsv(readFileSync(path, "utf8"));
}

function numberOrNull(raw, where) {
  if (raw === "" || raw == null || /^no[- ]?data$/i.test(String(raw).trim())) return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) fail(`${where}: not a number: ${raw}`);
  return value;
}

function signedRingArea(ring) {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return area / 2;
}

/**
 * Normalize ring winding to the D3 spherical convention (exterior
 * rings clockwise in lon/lat, holes counter-clockwise). Census
 * GeoJSON mostly already follows it, but a single reversed ring
 * makes D3 read the polygon as the complement of the sphere —
 * Washington County in the Virginia source is exactly that case.
 */
function normalizeWinding(geometry) {
  const fixPolygon = (polygon) =>
    polygon.map((ring, index) => {
      const area = signedRingArea(ring);
      const wantNegative = index === 0;
      return (wantNegative && area > 0) || (!wantNegative && area < 0)
        ? [...ring].reverse()
        : ring;
    });
  if (geometry.type === "Polygon") {
    return { type: "Polygon", coordinates: fixPolygon(geometry.coordinates) };
  }
  if (geometry.type === "MultiPolygon") {
    return {
      type: "MultiPolygon",
      coordinates: geometry.coordinates.map(fixPolygon),
    };
  }
  return geometry;
}

function roundCoords(value) {
  if (typeof value === "number") return Math.round(value * 10000) / 10000;
  if (Array.isArray(value)) return value.map(roundCoords);
  return value;
}

function buildPack(dirName) {
  const dir = join(PACKS_DIR, dirName);
  const config = JSON.parse(readFileSync(join(dir, "pack.config.json"), "utf8"));
  const regions = readCsv(join(dir, config.regionsFile));
  const regionById = new Map();
  const slugs = new Set();
  for (const row of regions) {
    const id = row[config.regionIdColumn];
    const slug = row[config.regionSlugColumn];
    const name = row[config.regionNameColumn];
    if (!id || !slug || !name) fail(`${config.id}: region row missing id/slug/name`);
    if (regionById.has(id)) fail(`${config.id}: duplicate region id ${id}`);
    if (slugs.has(slug)) fail(`${config.id}: duplicate region slug ${slug}`);
    regionById.set(id, { id, slug, name });
    slugs.add(slug);
  }

  const geojson = JSON.parse(readFileSync(join(dir, config.geometryFile), "utf8"));
  if (!Array.isArray(geojson.features)) fail(`${config.id}: geometry has no features array`);
  const geometryIds = new Set();
  const features = geojson.features.map((feature) => {
    const id = String(feature.properties?.[config.geometryIdProperty] ?? "");
    const region = regionById.get(id);
    if (!region) fail(`${config.id}: geometry id ${id || "(missing)"} has no region row`);
    if (geometryIds.has(id)) fail(`${config.id}: duplicate geometry id ${id}`);
    geometryIds.add(id);
    return {
      type: "Feature",
      properties: { id, slug: region.slug, name: region.name },
      geometry: (() => {
        const normalized = normalizeWinding(feature.geometry);
        return { type: normalized.type, coordinates: roundCoords(normalized.coordinates) };
      })(),
    };
  });
  for (const id of regionById.keys()) {
    if (!geometryIds.has(id)) fail(`${config.id}: region ${id} has no geometry`);
  }
  features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));

  mkdirSync(OUT_DIR, { recursive: true });
  const geometryPayload = {
    metadata: {
      pack: config.id,
      label: config.label,
      parentCountryId: config.parentCountryId,
      parentCountryLabel: config.parentCountryLabel,
      projection: config.projection,
      source: config.geometrySource,
      regionCount: features.length,
    },
    type: "FeatureCollection",
    features,
  };
  writeFileSync(
    join(OUT_DIR, `${config.id}-geometry.json`),
    JSON.stringify(geometryPayload) + "\n",
  );

  for (const dataset of config.datasets) {
    const rows = readCsv(join(dir, dataset.file));
    const seen = new Set();
    const values = [];
    const noData = [];
    for (const row of rows) {
      const id = row[dataset.idColumn];
      const region = regionById.get(id);
      if (!region) fail(`${config.id}/${dataset.id}: value row id ${id} matches no region`);
      if (seen.has(id)) fail(`${config.id}/${dataset.id}: duplicate value row id ${id}`);
      seen.add(id);
      const value = numberOrNull(row[dataset.valueColumn], `${config.id}/${dataset.id} ${id}`);
      if (value == null) {
        noData.push({ id, slug: region.slug, name: region.name });
        continue;
      }
      const context = {};
      for (const column of dataset.contextColumns ?? []) {
        context[column] = numberOrNull(row[column], `${config.id}/${dataset.id} ${id} ${column}`);
      }
      values.push({ id, slug: region.slug, name: region.name, value, context });
    }
    for (const region of regionById.values()) {
      if (!seen.has(region.id)) {
        fail(
          `${config.id}/${dataset.id}: region ${region.id} (${region.name}) has no value row; ` +
            "add a value or an explicit blank/no-data row",
        );
      }
    }
    values.sort((a, b) => a.name.localeCompare(b.name));
    noData.sort((a, b) => a.name.localeCompare(b.name));
    const payload = {
      metadata: { pack: config.id, dataset: dataset.id, ...dataset.metadata },
      regions: values,
      noData,
    };
    writeFileSync(
      join(OUT_DIR, `${config.id}-${dataset.id}.json`),
      JSON.stringify(payload, null, 1) + "\n",
    );
    console.log(
      `OK ${config.id}/${dataset.id}: ${values.length} regions with value, ${noData.length} explicit no-data`,
    );
  }
  console.log(`OK ${config.id} geometry: ${features.length} regions`);
}

function main() {
  if (!existsSync(PACKS_DIR)) fail("data/regions/ missing");
  const packs = readdirSync(PACKS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(PACKS_DIR, name, "pack.config.json")));
  if (packs.length === 0) fail("no region packs found under data/regions/");
  for (const pack of packs) buildPack(pack);
}

main();
