import { geoArea, geoCentroid } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { DatasetDescriptor } from "./datasets";
import type { Country, CountryFeature, DatasetFile, DatasetRow } from "./types";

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
