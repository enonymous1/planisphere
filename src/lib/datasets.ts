import { formatArea, formatDensity, formatPopulation, formatUsd } from "./scale";
import type { DatasetRow } from "./types";

/**
 * Dataset registry — the modular seam of the app.
 *
 * Everything dataset-specific lives in one descriptor: identity, copy,
 * source/license, scale thresholds, formatters, and the detail-card
 * context fields. The legend, detail card, data table, search
 * sublabels, wordmark subtitle, canvas aria-label, and the engine's
 * choropleth fill all read from the active descriptor; no component
 * hard-codes a dataset's name or unit.
 *
 * Adding a dataset is three steps:
 *   1. Add an entry to DATASETS in scripts/build-data.mjs and run
 *      `npm run data:build` (fetches, joins to geometry IDs, fails on
 *      unmatched rows, writes public/data/<slug>.json + data/<slug>.csv).
 *   2. Add a descriptor below (7 log-spaced thresholds = 8 shared bins).
 *   3. Done — selector, legend, card, table, search, and ?data= deep
 *      link pick it up from the registry.
 */

export type DatasetId = "density" | "gdp";

export interface ContextField {
  key: "population" | "landAreaKm2";
  label: string;
  format: (value: number | null) => string;
}

export interface DatasetDescriptor {
  id: DatasetId;
  /** Full title, e.g. detail-card row and table heading. */
  title: string;
  /** Selector button label. */
  shortLabel: string;
  /** Wordmark subtitle. */
  subtitle: string;
  /** Legend heading. */
  legendTitle: string;
  /** Unit shown next to the detail-card value. */
  unit: string;
  year: number;
  /** Same-origin file under public/data/. */
  file: string;
  source: {
    name: string;
    indicator: string;
    license: string;
    url: string;
  };
  /** 7 log-spaced round thresholds -> 8 bins on the shared ramp. */
  thresholds: readonly number[];
  formatValue: (value: number) => string;
  /** Compact value for search sublabels and the hover chip. */
  formatShort: (value: number) => string;
  /** Legend bin-edge formatter (may differ from formatValue). */
  formatEdge: (value: number) => string;
  contextFields: readonly ContextField[];
  /** Source line for the data table footer. */
  tableSourceNote: string;
}

const CONTEXT_FIELDS: readonly ContextField[] = [
  { key: "population", label: "Population", format: formatPopulation },
  { key: "landAreaKm2", label: "Land area", format: formatArea },
];

export const DATASETS: readonly DatasetDescriptor[] = [
  {
    id: "density",
    title: "Population density",
    shortLabel: "Density",
    subtitle: "population density, unrolled",
    legendTitle: "People per km²",
    unit: "people/km²",
    year: 2023,
    file: "population-density.json",
    source: {
      name: "World Bank",
      indicator: "EN.POP.DNST",
      license: "CC BY-4.0",
      url: "https://data.worldbank.org/indicator/EN.POP.DNST",
    },
    // Roughly a tripling per bin; Monaco (~19,000) sits in the top bin
    // without washing out the rest.
    thresholds: [1, 3, 10, 30, 100, 300, 1000],
    formatValue: formatDensity,
    formatShort: (value) => `${formatDensity(value)}/km²`,
    formatEdge: (value) => value.toLocaleString("en-US"),
    contextFields: CONTEXT_FIELDS,
    tableSourceNote:
      "Source: World Bank EN.POP.DNST / SP.POP.TOTL / AG.LND.TOTL.K2, 2023 (CC BY-4.0). Boundaries: Natural Earth via world-atlas.",
  },
  {
    id: "gdp",
    title: "GDP per capita",
    shortLabel: "GDP / capita",
    subtitle: "GDP per capita, unrolled",
    legendTitle: "GDP per capita (US$)",
    unit: "current US$",
    year: 2023,
    file: "gdp-per-capita.json",
    source: {
      name: "World Bank",
      indicator: "NY.GDP.PCAP.CD",
      license: "CC BY-4.0",
      url: "https://data.worldbank.org/indicator/NY.GDP.PCAP.CD",
    },
    // Roughly a doubling per bin (201 countries, 13–34 per bin).
    // Monaco (~$257k), Luxembourg (~$133k), Qatar (~$80k) share the
    // top bin with the USA and Norway instead of stretching the scale.
    thresholds: [1000, 2500, 5000, 10000, 20000, 40000, 80000],
    formatValue: formatUsd,
    formatShort: formatUsd,
    formatEdge: (value) => `$${(value / 1000).toLocaleString("en-US")}k`,
    contextFields: CONTEXT_FIELDS,
    tableSourceNote:
      "Source: World Bank NY.GDP.PCAP.CD / SP.POP.TOTL / AG.LND.TOTL.K2, 2023 (CC BY-4.0). Boundaries: Natural Earth via world-atlas.",
  },
];

export const DEFAULT_DATASET_ID: DatasetId = "density";

export function datasetById(id: DatasetId): DatasetDescriptor {
  return DATASETS.find((d) => d.id === id) ?? DATASETS[0]!;
}

export function isDatasetId(value: string | null | undefined): value is DatasetId {
  return DATASETS.some((d) => d.id === value);
}

/** Detail-card context value for a row (population / land area). */
export function contextValue(row: DatasetRow, field: ContextField): number | null {
  return row[field.key];
}
