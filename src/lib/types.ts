import type { Feature, Geometry } from "geojson";

/** Longitude/latitude pair in degrees, GeoJSON order. */
export type LonLat = readonly [lon: number, lat: number];

/** D3 rotation triple [lambda, phi, gamma] in degrees. */
export type Rotation = readonly [lambda: number, phi: number, gamma: number];

/** Unit quaternion [w, x, y, z] used for versor (rigid-sphere) dragging. */
export type Quaternion = readonly [w: number, x: number, y: number, z: number];

export type Stage = "idle" | "globe" | "flat" | "region";

export type ThemeMode = "light" | "dark" | "auto";
export type ResolvedTheme = "light" | "dark";

/** One country's row in a dataset file; `value` is the mapped quantity. */
export interface DatasetRow {
  /** ISO 3166-1 numeric id, zero-padded to 3 chars; matches geometry id. */
  id: string;
  iso3: string;
  name: string;
  value: number;
  /** Detail-card context, carried by every dataset. */
  population: number | null;
  landAreaKm2: number | null;
}

export interface DatasetFile {
  metadata: {
    title: string;
    indicator: string;
    indicatorName: string;
    year: number;
    source: string;
    sourceUrl: string;
    license: string;
    retrieved: string;
    note: string;
  };
  countries: DatasetRow[];
  noData: { id: string; name: string }[];
}

export interface CountryProperties {
  name: string;
}

export type CountryFeature = Feature<Geometry, CountryProperties> & {
  id?: string | number;
};

/** A country geometry joined with its datum (null datum = explicit no-data). */
export interface Country {
  id: string | null;
  name: string;
  feature: CountryFeature;
  datum: DatasetRow | null;
  centroid: LonLat;
  /** Spherical area in steradians; label priority. */
  area: number;
}

/** One locality/region row in a region-pack dataset file. */
export interface RegionRow {
  id: string;
  slug: string;
  name: string;
  value: number;
  context: Record<string, number | string | null>;
}

export interface RegionDatasetFile {
  metadata: {
    pack: string;
    dataset: string;
    title: string;
    indicator: string;
    year: number;
    source: string;
    sourceUrl: string;
    license: string;
    note: string;
  };
  regions: RegionRow[];
  noData: { id: string; slug: string; name: string }[];
}

export interface RegionProperties {
  id: string;
  slug: string;
  name: string;
}

export type RegionFeature = Feature<Geometry, RegionProperties>;

export interface RegionGeometryFile {
  metadata: {
    pack: string;
    label: string;
    parentCountryId: string;
    parentCountryLabel: string;
    projection: {
      type: string;
      parallels: [number, number];
      originLatitude: number;
      centralMeridian: number;
    };
    source: string;
    regionCount: number;
  };
  type: "FeatureCollection";
  features: RegionFeature[];
}

/** One route in a region-pack line overlay (lon/lat polylines). */
export interface RegionOverlayRoute {
  route: string;
  lines: [number, number][][];
}

/** Route shield anchor, snapped onto its route at build time. */
export interface RegionOverlayShield {
  route: string;
  lon: number;
  lat: number;
  /** 1 = primary routes (fit zoom), 2 = mid zoom, 3 = deep zoom. */
  tier: number;
}

export interface RegionOverlayFile {
  metadata: {
    pack: string;
    overlay: string;
    title: string;
    source: string;
    sourceUrl: string;
    license: string;
    note: string;
    routeCount: number;
  };
  routes: RegionOverlayRoute[];
  shields: RegionOverlayShield[];
}

export interface RegionContextProperties {
  id: string;
  name: string;
}

export type RegionContextFeature = Feature<Geometry, RegionContextProperties>;

/** Neighboring-area context polygons (orientation only, never data). */
export interface RegionContextFile {
  metadata: {
    pack: string;
    title: string;
    source: string;
    sourceUrl: string;
    license: string;
    note: string;
    /** Zoom-out extent [west, south, east, north], when the pack has one. */
    zoomOutBounds?: [number, number, number, number];
    featureCount: number;
  };
  type: "FeatureCollection";
  features: RegionContextFeature[];
}

/** A region geometry joined with its datum (null = explicit no-data). */
export interface Region {
  id: string;
  slug: string;
  name: string;
  feature: RegionFeature;
  datum: RegionRow | null;
  centroid: LonLat;
  area: number;
  /** Geographic bounds [[west, south], [east, north]]; label fit test. */
  bounds: [[number, number], [number, number]];
}
