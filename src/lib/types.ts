import type { Feature, Geometry } from "geojson";

/** Longitude/latitude pair in degrees, GeoJSON order. */
export type LonLat = readonly [lon: number, lat: number];

/** D3 rotation triple [lambda, phi, gamma] in degrees. */
export type Rotation = readonly [lambda: number, phi: number, gamma: number];

/** Unit quaternion [w, x, y, z] used for versor (rigid-sphere) dragging. */
export type Quaternion = readonly [w: number, x: number, y: number, z: number];

export type Stage = "idle" | "globe" | "flat";

export type ThemeMode = "light" | "dark" | "auto";
export type ResolvedTheme = "light" | "dark";

export interface CountryDatum {
  /** ISO 3166-1 numeric id, zero-padded to 3 chars; matches geometry id. */
  id: string;
  iso3: string;
  name: string;
  /** People per km² of land area. */
  density: number;
  population: number | null;
  landAreaKm2: number | null;
}

export interface DensityDataset {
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
  countries: CountryDatum[];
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
  datum: CountryDatum | null;
  centroid: LonLat;
  /** Spherical area in steradians; label priority. */
  area: number;
}
