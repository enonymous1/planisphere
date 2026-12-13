import { geoArea, geoBounds, geoCentroid } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { DatasetDescriptor } from "./datasets";
import type {
  RegionContextDescriptor,
  RegionDatasetDescriptor,
  RegionOverlayDescriptor,
  RegionPackDescriptor,
} from "./regions";
import type {
  Country,
  CountryFeature,
  DatasetFile,
  DatasetRow,
  Region,
  RegionContextFile,
  RegionDatasetFile,
  RegionGeometryFile,
  RegionOverlayFile,
} from "./types";

/**
 * Geometry/data loading and the runtime join. All fetches are same-origin
 * files under data/ — the app makes zero external calls.
 */

export type GeometryTier = "110m" | "50m";

export function dataUrl(path: string): string {
  // import.meta.env.BASE_URL is '/planisphere/' in production builds.
  return `${import.meta.env.BASE_URL}data/${path}`;
}

export async function fetchGeometry(tier: GeometryTier): Promise<CountryFeature[]> {
  const res = await fetch(dataUrl(`countries-${tier}.json`));
  if (!res.ok) throw new Error(`countries-${tier}.json: HTTP ${res.status}`);
  const topo = (await res.json()) as Topology<{
    countries: GeometryCollection<{ name: string }>;
  }>;
  const collection = feature(topo, topo.objects.countries);
  return collection.features as CountryFeature[];
}

export async function fetchDataset(descriptor: DatasetDescriptor): Promise<DatasetFile> {
  const res = await fetch(dataUrl(descriptor.file));
  if (!res.ok) throw new Error(`${descriptor.file}: HTTP ${res.status}`);
  return (await res.json()) as DatasetFile;
}

export function normalizeId(id: string | number | undefined | null): string | null {
  if (id == null || id === "") return null;
  return String(id).padStart(3, "0");
}

/**
 * Join geometry features to dataset rows by ISO numeric id. Features
 * without a row (or without an id at all — Kosovo, Somaliland,
 * N. Cyprus in world-atlas) get datum=null: explicit no-data.
 */
export function joinCountries(
  features: readonly CountryFeature[],
  dataset: DatasetFile,
  cache?: readonly Country[],
): Country[] {
  const byId = new Map<string, DatasetRow>(dataset.countries.map((c) => [c.id, c]));
  // Centroid/area only drive labels and focus zoom; reusing the 110m
  // values for the 50m tier avoids a main-thread hitch (241 spherical
  // centroid computations) in the middle of the unroll transition.
  const cached = new Map(
    (cache ?? []).filter((c) => c.id).map((c) => [c.id as string, c]),
  );
  return features.map((f) => {
    const id = normalizeId(f.id);
    const hit = id ? cached.get(id) : undefined;
    const centroid = hit ? hit.centroid : geoCentroid(f);
    return {
      id,
      name: f.properties.name,
      feature: f,
      datum: id ? (byId.get(id) ?? null) : null,
      centroid: [centroid[0], centroid[1]],
      area: hit ? hit.area : geoArea(f),
    };
  });
}

/**
 * Validate that every dataset row matched a geometry feature. Returns
 * the unmatched rows; the build-time script already enforces this, and
 * this runtime check (unit-tested) guards the committed files against
 * drifting apart.
 */
export function unmatchedDatasetRows(
  features: readonly CountryFeature[],
  dataset: DatasetFile,
): DatasetRow[] {
  const ids = new Set(features.map((f) => normalizeId(f.id)).filter(Boolean));
  return dataset.countries.filter((c) => !ids.has(c.id));
}


export async function fetchRegionGeometry(
  pack: RegionPackDescriptor,
): Promise<RegionGeometryFile> {
  const res = await fetch(dataUrl(`regions/${pack.geometryFile}`));
  if (!res.ok) throw new Error(`${pack.geometryFile}: HTTP ${res.status}`);
  return (await res.json()) as RegionGeometryFile;
}

export async function fetchRegionDataset(
  descriptor: RegionDatasetDescriptor,
): Promise<RegionDatasetFile> {
  const res = await fetch(dataUrl(`regions/${descriptor.file}`));
  if (!res.ok) throw new Error(`${descriptor.file}: HTTP ${res.status}`);
  return (await res.json()) as RegionDatasetFile;
}

/** Join pack geometry to a dataset by region id; no row = no-data. */
export function joinRegions(
  geometry: RegionGeometryFile,
  dataset: RegionDatasetFile,
): Region[] {
  const byId = new Map(dataset.regions.map((row) => [row.id, row]));
  return geometry.features.map((feature) => {
    const centroid = geoCentroid(feature);
    return {
      id: feature.properties.id,
      slug: feature.properties.slug,
      name: feature.properties.name,
      feature,
      datum: byId.get(feature.properties.id) ?? null,
      centroid: [centroid[0], centroid[1]],
      area: geoArea(feature),
      bounds: geoBounds(feature),
    };
  });
}

/**
 * Validate a committed pack dataset against its geometry. Returns
 * human-readable problems; empty means the join is exact: every value
 * row matches geometry, every geometry feature has a value or an
 * explicit no-data entry, and the two lists are disjoint. The build
 * script enforces this at data-prep time; this runtime check is
 * unit-tested against the committed files so they cannot drift.
 */
export function validateRegionJoin(
  geometry: RegionGeometryFile,
  dataset: RegionDatasetFile,
): string[] {
  const problems: string[] = [];
  const geometryIds = new Set(geometry.features.map((f) => f.properties.id));
  const valueIds = new Set<string>();
  for (const row of dataset.regions) {
    if (!geometryIds.has(row.id)) problems.push(`value row ${row.id} matches no geometry`);
    if (valueIds.has(row.id)) problems.push(`duplicate value row ${row.id}`);
    valueIds.add(row.id);
    if (!Number.isFinite(row.value)) problems.push(`value row ${row.id} is not finite`);
  }
  const noDataIds = new Set<string>();
  for (const entry of dataset.noData) {
    if (!geometryIds.has(entry.id)) problems.push(`no-data row ${entry.id} matches no geometry`);
    if (valueIds.has(entry.id)) problems.push(`region ${entry.id} is both value and no-data`);
    noDataIds.add(entry.id);
  }
  for (const id of geometryIds) {
    if (!valueIds.has(id) && !noDataIds.has(id)) {
      problems.push(`geometry ${id} has neither value nor explicit no-data`);
    }
  }
  return problems;
}

export async function fetchRegionContext(
  descriptor: RegionContextDescriptor,
): Promise<RegionContextFile> {
  const res = await fetch(dataUrl(`regions/${descriptor.file}`));
  if (!res.ok) throw new Error(`${descriptor.file}: HTTP ${res.status}`);
  return (await res.json()) as RegionContextFile;
}

/**
 * Validate a committed context file: features unique with id/name and
 * polygon geometry, metadata count honest. The build script enforces
 * this (plus expected-feature and winding checks) at data-prep time;
 * this guards the committed file.
 */
export function validateRegionContext(context: RegionContextFile): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const feature of context.features) {
    const { id, name } = feature.properties;
    if (!id || !name) problems.push("context feature missing id/name");
    if (ids.has(id)) problems.push(`duplicate context id ${id}`);
    ids.add(id);
    if (feature.geometry.type !== "Polygon" && feature.geometry.type !== "MultiPolygon") {
      problems.push(`context ${id} is not a polygon geometry`);
    }
  }
  if (context.metadata.featureCount !== context.features.length) {
    problems.push("metadata featureCount does not match features");
  }
  return problems;
}

export async function fetchRegionOverlay(
  descriptor: RegionOverlayDescriptor,
): Promise<RegionOverlayFile> {
  const res = await fetch(dataUrl(`regions/${descriptor.file}`));
  if (!res.ok) throw new Error(`${descriptor.file}: HTTP ${res.status}`);
  return (await res.json()) as RegionOverlayFile;
}

/**
 * Validate a committed overlay file: routes unique with finite
 * in-range coordinates, every shield naming a shipped route with a
 * sane tier. The build script enforces this (and snaps shields onto
 * their routes) at data-prep time; this guards the committed file.
 */
export function validateRegionOverlay(overlay: RegionOverlayFile): string[] {
  const problems: string[] = [];
  const routes = new Set<string>();
  for (const route of overlay.routes) {
    if (routes.has(route.route)) problems.push(`duplicate route ${route.route}`);
    routes.add(route.route);
    if (route.lines.length === 0) problems.push(`route ${route.route} has no lines`);
    for (const line of route.lines) {
      if (line.length < 2) problems.push(`route ${route.route} has a degenerate line`);
      for (const [lon, lat] of line) {
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
          problems.push(`route ${route.route} has an out-of-range coordinate`);
        }
      }
    }
  }
  for (const shield of overlay.shields) {
    if (!routes.has(shield.route)) problems.push(`shield I-${shield.route} has no route geometry`);
    if (![1, 2, 3].includes(shield.tier)) problems.push(`shield I-${shield.route} tier ${shield.tier} invalid`);
    if (!Number.isFinite(shield.lon) || !Number.isFinite(shield.lat)) {
      problems.push(`shield I-${shield.route} anchor is not finite`);
    }
  }
  if (overlay.metadata.routeCount !== overlay.routes.length) {
    problems.push("metadata routeCount does not match routes");
  }
  return problems;
}
