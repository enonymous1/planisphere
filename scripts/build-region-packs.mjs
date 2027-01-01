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
 *   public/data/regions/<pack>-context.json    (optional neighboring-
 *     area context polygons: GeoJSON Polygon/MultiPolygon features
 *     with id/name properties, validated against an expected list)
 *   public/data/regions/<pack>-<overlay>.json  (optional line overlays:
 *     GeoJSON LineString/MultiLineString features with a route property
 *     plus curated shield anchors in pack.config.json, snapped onto
 *     their route here, fail-loud past ~0.05 degrees)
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

/**
 * Nearest point on a set of lon/lat polylines to a target, in
 * latitude-scaled degrees (longitude compressed by cos(lat)) so the
 * snap distance reads like ground distance. Pure; unit-tested.
 */
export function nearestOnLines(lines, target) {
  const cosLat = Math.cos((target[1] * Math.PI) / 180);
  const scale = ([lon, lat]) => [lon * cosLat, lat];
  const [tx, ty] = scale(target);
  let best = null;
  let bestDistance = Infinity;
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i += 1) {
      const [ax, ay] = scale(line[i]);
      const [bx, by] = scale(line[i + 1]);
      const dx = bx - ax;
      const dy = by - ay;
      const lengthSq = dx * dx + dy * dy;
      const t =
        lengthSq === 0
          ? 0
          : Math.max(0, Math.min(1, ((tx - ax) * dx + (ty - ay) * dy) / lengthSq));
      const point = [ax + dx * t, ay + dy * t];
      const distance = Math.hypot(point[0] - tx, point[1] - ty);
      if (distance < bestDistance) {
        best = [point[0] / cosLat, point[1]];
        bestDistance = distance;
      }
    }
  }
  return best ? { point: best, distance: bestDistance } : null;
}

/** Validate + normalize one overlay extract. Pure; unit-tested. */
export function buildOverlay(config, overlay, geojson) {
  if (!Array.isArray(geojson.features)) fail(`${config.id}/${overlay.id}: no features array`);
  const routeProperty = overlay.routeProperty ?? "route";
  const routes = [];
  const seen = new Set();
  for (const feature of geojson.features) {
    const route = String(feature.properties?.[routeProperty] ?? "");
    if (!route) fail(`${config.id}/${overlay.id}: feature missing ${routeProperty}`);
    if (seen.has(route)) fail(`${config.id}/${overlay.id}: duplicate route ${route}`);
    seen.add(route);
    const geometry = feature.geometry ?? {};
    const rawLines =
      geometry.type === "LineString"
        ? [geometry.coordinates]
        : geometry.type === "MultiLineString"
          ? geometry.coordinates
          : null;
    if (!rawLines) fail(`${config.id}/${overlay.id}: route ${route} is not a line geometry`);
    const lines = rawLines.map((line) => {
      const points = line.map(([lon, lat]) => {
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
          fail(`${config.id}/${overlay.id}: route ${route} coordinate out of range`);
        }
        return [Math.round(lon * 10000) / 10000, Math.round(lat * 10000) / 10000];
      });
      const dedup = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
      if (dedup.length < 2) fail(`${config.id}/${overlay.id}: route ${route} has a degenerate line`);
      return dedup;
    });
    routes.push({ route, lines });
  }
  routes.sort((a, b) => Number(a.route) - Number(b.route) || a.route.localeCompare(b.route));
  const byRoute = new Map(routes.map((r) => [r.route, r.lines]));
  const shields = (overlay.shields ?? []).map((shield) => {
    const lines = byRoute.get(String(shield.route));
    if (!lines) fail(`${config.id}/${overlay.id}: shield route ${shield.route} has no geometry`);
    if (![1, 2, 3].includes(shield.tier)) {
      fail(`${config.id}/${overlay.id}: shield route ${shield.route} tier ${shield.tier} invalid`);
    }
    const snapped = nearestOnLines(lines, [shield.lon, shield.lat]);
    if (!snapped || snapped.distance > 0.05) {
      fail(
        `${config.id}/${overlay.id}: shield route ${shield.route} anchor ` +
          `(${shield.lon}, ${shield.lat}) snapped ${snapped?.distance.toFixed(3)}deg from the route; move the anchor`,
      );
    }
    return {
      route: String(shield.route),
      lon: Math.round(snapped.point[0] * 10000) / 10000,
      lat: Math.round(snapped.point[1] * 10000) / 10000,
      tier: shield.tier,
    };
  });
  shields.sort((a, b) => a.tier - b.tier || Number(a.route) - Number(b.route));
  return {
    metadata: { pack: config.id, overlay: overlay.id, ...overlay.metadata, routeCount: routes.length },
    routes,
    shields,
  };
}

/**
 * Validate a context zoom-out extent [west, south, east, north].
 * Pure; unit-tested. Returns the bounds or null when unset.
 */
export function validateZoomOutBounds(config, bounds) {
  if (bounds == null) return null;
  const ok =
    Array.isArray(bounds) &&
    bounds.length === 4 &&
    bounds.every((v) => Number.isFinite(v)) &&
    bounds[0] >= -180 &&
    bounds[2] <= 180 &&
    bounds[1] >= -90 &&
    bounds[3] <= 90 &&
    bounds[0] < bounds[2] &&
    bounds[1] < bounds[3];
  if (!ok) {
    fail(
      `${config.id}/context: zoomOutBounds must be [west, south, east, north] ` +
        `with west < east and south < north, got ${JSON.stringify(bounds)}`,
    );
  }
  return bounds;
}

/** Validate + normalize one context extract. Pure; unit-tested. */
export function buildContext(config, context, geojson) {
  if (!Array.isArray(geojson.features)) fail(`${config.id}/context: no features array`);
  const zoomOutBounds = validateZoomOutBounds(config, context.zoomOutBounds);
  const idProperty = context.idProperty ?? "id";
  const nameProperty = context.nameProperty ?? "name";
  const seen = new Set();
  const features = geojson.features.map((feature) => {
    const id = String(feature.properties?.[idProperty] ?? "");
    const name = String(feature.properties?.[nameProperty] ?? "");
    if (!id || !name) fail(`${config.id}/context: feature missing ${idProperty}/${nameProperty}`);
    if (seen.has(id)) fail(`${config.id}/context: duplicate context id ${id}`);
    seen.add(id);
    const geometry = feature.geometry ?? {};
    if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") {
      fail(`${config.id}/context: ${id} (${name}) is not a polygon geometry`);
    }
    const bbox = [Infinity, Infinity, -Infinity, -Infinity];
    const checkCoords = (value) => {
      if (typeof value === "number") return;
      if (!Array.isArray(value) || value.length === 0) {
        fail(`${config.id}/context: ${id} (${name}) has empty coordinates`);
      }
      if (typeof value[0] === "number") {
        const [lon, lat] = value;
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
          fail(`${config.id}/context: ${id} (${name}) coordinate out of range`);
        }
        bbox[0] = Math.min(bbox[0], lon);
        bbox[1] = Math.min(bbox[1], lat);
        bbox[2] = Math.max(bbox[2], lon);
        bbox[3] = Math.max(bbox[3], lat);
        return;
      }
      value.forEach(checkCoords);
    };
    checkCoords(geometry.coordinates);
    if (
      zoomOutBounds &&
      (bbox[2] < zoomOutBounds[0] ||
        bbox[0] > zoomOutBounds[2] ||
        bbox[3] < zoomOutBounds[1] ||
        bbox[1] > zoomOutBounds[3])
    ) {
      fail(
        `${config.id}/context: ${id} (${name}) does not intersect zoomOutBounds; ` +
          "context features must fill the fit viewport / zoom-out extent",
      );
    }
    const normalized = normalizeWinding(geometry);
    return {
      type: "Feature",
      properties: { id, name },
      geometry: { type: normalized.type, coordinates: roundCoords(normalized.coordinates) },
    };
  });
  for (const expected of context.expected ?? []) {
    if (!seen.has(String(expected))) {
      fail(`${config.id}/context: expected context feature ${expected} missing`);
    }
  }
  if (context.expected && seen.size !== context.expected.length) {
    fail(`${config.id}/context: ${seen.size} features, expected ${context.expected.length}`);
  }
  features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));
  return {
    metadata: {
      pack: config.id,
      ...context.metadata,
      ...(zoomOutBounds ? { zoomOutBounds } : {}),
      featureCount: features.length,
    },
    type: "FeatureCollection",
    features,
  };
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
      for (const entry of dataset.contextColumns ?? []) {
        const column = typeof entry === "string" ? entry : entry.column;
        if (!column || !(column in row)) {
          fail(`${config.id}/${dataset.id}: context column ${column} missing from ${dataset.file}`);
        }
        if (typeof entry === "object" && entry.type === "text") {
          const text = String(row[column] ?? "").trim();
          context[column] = text === "" || /^no[- ]?data$/i.test(text) ? null : text;
        } else {
          context[column] = numberOrNull(row[column], `${config.id}/${dataset.id} ${id} ${column}`);
        }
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

  if (config.context) {
    const geojson = JSON.parse(readFileSync(join(dir, config.context.file), "utf8"));
    const payload = buildContext(config, config.context, geojson);
    writeFileSync(
      join(OUT_DIR, `${config.id}-context.json`),
      JSON.stringify(payload) + "\n",
    );
    console.log(`OK ${config.id}/context: ${payload.features.length} context polygons`);
  }

  for (const overlay of config.overlays ?? []) {
    const geojson = JSON.parse(readFileSync(join(dir, overlay.file), "utf8"));
    const payload = buildOverlay(config, overlay, geojson);
    writeFileSync(
      join(OUT_DIR, `${config.id}-${overlay.id}.json`),
      JSON.stringify(payload) + "\n",
    );
    console.log(
      `OK ${config.id}/${overlay.id}: ${payload.routes.length} routes, ${payload.shields.length} shields`,
    );
  }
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

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
