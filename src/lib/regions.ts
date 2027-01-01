import {
  formatCount,
  formatPercentRate,
  formatDecimalOrDash,
  formatPercentRateOrDash,
  formatTextOrDash,
  formatUsd,
  formatUsdOrDash,
} from "./scale";
import type { RegionRow } from "./types";

/**
 * Region-pack registry — the drill-down seam (v0.3.0).
 *
 * A pack is a subnational choropleth hanging off one parent country:
 * lazy geometry + one lazy file per dataset under public/data/regions/,
 * built from committed source extracts by scripts/build-region-packs.mjs
 * (see docs/region-packs.md). Everything pack/dataset-specific lives in
 * these descriptors, mirroring src/lib/datasets.ts: legend, detail card,
 * data table, search sublabels, subtitle, aria labels, and engine fill
 * read from the active descriptor. Adding a pack (another state's
 * counties, another country's admin-1 regions) is a data directory plus
 * a descriptor entry — no engine surgery.
 */

export type RegionPackId = "virginia";
export type RegionDatasetId =
  | "sales-tax"
  | "make-it"
  | "wages"
  | "broadband"
  | "dominant-provider"
  | "electric-territory";

export interface RegionContextField {
  key: string;
  label: string;
  /** Text fields carry names (dominant provider, largest utility). */
  kind?: "number" | "text";
  format: (value: number | null) => string;
  formatText?: (value: string | null) => string;
}

export interface RegionDatasetDescriptor {
  id: RegionDatasetId;
  title: string;
  shortLabel: string;
  subtitle: string;
  legendTitle: string;
  unit: string;
  year: number;
  /** Same-origin file under public/data/regions/. */
  file: string;
  source: {
    name: string;
    indicator: string;
    license: string;
    url: string;
  };
  /** Honest bins for this metric; may be fewer than the world's 8. */
  thresholds: readonly number[];
  /** Exact bin labels when thresholds sit between discrete values. */
  legendBinLabels?: readonly string[];
  formatValue: (value: number) => string;
  formatShort: (value: number) => string;
  formatEdge: (value: number) => string;
  contextFields: readonly RegionContextField[];
  tableSourceNote: string;
  /** Link out to the full companion map for this metric. */
  companion: { label: string; url: string };
}

/**
 * Orientation star marker (v0.3.1): a pack capital and/or nearby
 * context places a reader orients by. Markers are not data — they
 * never enter search, the table, or picking. When localitySlug names
 * a pack locality, the star sits on that locality's geometry centroid
 * (lon/lat is the fallback); context markers use lon/lat directly and
 * may sit outside the pack boundary.
 */
export interface RegionMarkerDescriptor {
  name: string;
  lon: number;
  lat: number;
  kind: "capital" | "context";
  localitySlug?: string;
}

/**
 * Orientation line overlay (v0.3.1), e.g. interstate routes: lazy
 * lon/lat line geometry plus route shields, built from a committed
 * extract by scripts/build-region-packs.mjs. Drawn above locality
 * fills, below labels and stars; never picked, never a data layer.
 */
export interface RegionOverlayDescriptor {
  id: string;
  label: string;
  /** Same-origin file under public/data/regions/. */
  file: string;
  style: "interstates";
  source: {
    name: string;
    license: string;
    url: string;
  };
}

/**
 * Neighboring-area context layer (v0.3.2, widened v0.3.3): muted
 * polygons around the pack (every area intersecting the pack fit
 * viewport or the zoom-out extent, e.g. surrounding states) so the
 * pack does not float in blank background and overlay lines have
 * somewhere to run. Lazy geometry built from a committed extract;
 * label anchors are curated lon/lat inside the visible slice of
 * each context area. `zoomOutBounds` [west, south, east, north]
 * frames the region view's zoom-out tier: the pack still lands at
 * fit zoom, but the user can zoom out until this extent fills the
 * viewport, and zooming out past it exits to the world. Orientation
 * only — never selectable, never in search/table, no data value.
 */
export interface RegionContextDescriptor {
  /** Same-origin file under public/data/regions/. */
  file: string;
  labels: readonly { name: string; lon: number; lat: number }[];
  zoomOutBounds?: readonly [number, number, number, number];
  source: {
    name: string;
    license: string;
    url: string;
  };
}

export interface RegionPackDescriptor {
  id: RegionPackId;
  label: string;
  parentCountryId: string;
  parentCountryLabel: string;
  /** Search/drill affordance copy. */
  drillLabel: string;
  geometryFile: string;
  idProperty: string;
  nameProperty: string;
  slugProperty: string;
  projection: {
    type: "albers";
    parallels: readonly [number, number];
    originLatitude: number;
    centralMeridian: number;
  };
  markers?: readonly RegionMarkerDescriptor[];
  overlays?: readonly RegionOverlayDescriptor[];
  context?: RegionContextDescriptor;
  datasets: readonly RegionDatasetDescriptor[];
  defaultDatasetId: RegionDatasetId;
}

export const REGION_PACKS: readonly RegionPackDescriptor[] = [
  {
    id: "virginia",
    label: "Virginia",
    parentCountryId: "840",
    parentCountryLabel: "United States of America",
    drillLabel: "Drill into Virginia",
    geometryFile: "virginia-geometry.json",
    idProperty: "id",
    nameProperty: "name",
    slugProperty: "slug",
    projection: {
      type: "albers",
      parallels: [37.0, 39.5],
      originLatitude: 37.8,
      centralMeridian: -78.5,
    },
    defaultDatasetId: "sales-tax",
    markers: [
      {
        name: "Richmond",
        // Richmond City geometry centroid; the engine prefers the
        // locality centroid when the pack geometry is loaded.
        lon: -77.4755,
        lat: 37.5295,
        kind: "capital",
        localitySlug: "richmond-city",
      },
      { name: "Washington, DC", lon: -77.0369, lat: 38.9072, kind: "context" },
    ],
    overlays: [
      {
        id: "interstates",
        label: "Interstate routes",
        file: "virginia-interstates.json",
        style: "interstates",
        source: {
          name: "U.S. Census Bureau TIGER/Line 2025 primary roads",
          license: "Public domain (Census Bureau); acknowledgment requested",
          url: "https://www2.census.gov/geo/tiger/TIGER2025/PRIMARYROADS/tl_2025_us_primaryroads.zip",
        },
      },
    ],
    context: {
      file: "virginia-context.json",
      // Curated anchors inside the visible slice of each surrounding
      // state at Virginia fit framing (v0.3.3: NC/TN anchors moved
      // into frame; PA/OH/DE added; SC/GA/IN anchors sit in the
      // zoom-out extent and appear there). DC is omitted (its star
      // marker already labels it); NJ/NY/AL enter frame only as
      // corner slices, so they fill without a label.
      labels: [
        { name: "MARYLAND", lon: -76.85, lat: 39.05 },
        { name: "WEST VIRGINIA", lon: -80.7, lat: 38.75 },
        { name: "KENTUCKY", lon: -82.9, lat: 37.85 },
        { name: "TENNESSEE", lon: -82.2, lat: 36.1 },
        { name: "NORTH CAROLINA", lon: -77.8, lat: 36.05 },
        { name: "PENNSYLVANIA", lon: -77.6, lat: 39.95 },
        { name: "OHIO", lon: -82.4, lat: 39.6 },
        { name: "DELAWARE", lon: -75.5, lat: 39.0 },
        { name: "SOUTH CAROLINA", lon: -81.0, lat: 34.6 },
        { name: "GEORGIA", lon: -83.5, lat: 34.3 },
        { name: "INDIANA", lon: -85.2, lat: 39.9 },
      ],
      // Surrounding-states extent: every state intersecting this
      // rectangle is in the context extract, so zooming out to it
      // never reveals blank land wedges (ocean stays background).
      zoomOutBounds: [-86, 33.8, -73.8, 41.2],
      source: {
        name: "U.S. Census Bureau Cartographic Boundary Files 2025 (cb_2025_us_state_500k)",
        license: "Public domain (Census Bureau); acknowledgment requested",
        url: "https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_state_500k.zip",
      },
    },
    datasets: [
      {
        id: "sales-tax",
        title: "Combined sales tax rate",
        shortLabel: "Sales tax",
        subtitle: "Virginia localities · combined sales tax rate",
        legendTitle: "Combined rate",
        unit: "combined rate",
        year: 2026,
        file: "virginia-sales-tax.json",
        source: {
          name: "Virginia Tax",
          indicator: "combined state + local + regional rate",
          license: "Public (Commonwealth of Virginia)",
          url: "https://www.tax.virginia.gov/retail-sales-and-use-tax",
        },
        // Only four distinct combined rates exist (5.3/6.0/6.3/7.0);
        // thresholds sit between them so each bin is one real rate.
        thresholds: [5.65, 6.15, 6.65],
        legendBinLabels: ["5.3%", "6.0%", "6.3%", "7.0%"],
        formatValue: formatPercentRate,
        formatShort: formatPercentRate,
        formatEdge: formatPercentRate,
        contextFields: [
          { key: "state_rate", label: "State rate", format: formatPercentRateOrDash },
          { key: "local_rate", label: "Local rate", format: formatPercentRateOrDash },
          { key: "regional_rate", label: "Regional rate", format: formatPercentRateOrDash },
          { key: "grocery_rate", label: "Grocery rate", format: formatPercentRateOrDash },
        ],
        tableSourceNote:
          "Source: Virginia Tax combined rates via the Virginia sales-tax map (checked 2026-12-09, effective 2026-01-01). Boundaries: U.S. Census Bureau cartographic boundary files (public domain).",
        companion: {
          label: "Open the Virginia sales-tax map",
          url: "https://enonymous1.github.io/virginia-sales-tax-map/",
        },
      },
      {
        id: "make-it",
        title: "Required income (1 adult, 0 children)",
        shortLabel: "Make-it",
        subtitle: "Virginia localities · required income, 1 adult, 0 children",
        legendTitle: "Required income / year",
        unit: "per year (2025 dollars)",
        year: 2026,
        file: "virginia-make-it.json",
        source: {
          name: "Economic Policy Institute. 2026. Family Budget Calculator",
          indicator: "family type 1p0c total (2025 dollars)",
          license: "CC BY-NC-SA 4.0",
          url: "https://www.epi.org/resources/budget/",
        },
        thresholds: [45000, 50000, 55000, 65000],
        formatValue: formatUsd,
        formatShort: formatUsd,
        formatEdge: (value) => `$${(value / 1000).toLocaleString("en-US")}k`,
        contextFields: [
          { key: "housing", label: "Housing", format: formatUsdOrDash },
          { key: "food", label: "Food", format: formatUsdOrDash },
          { key: "transportation", label: "Transportation", format: formatUsdOrDash },
          { key: "health_care", label: "Health care", format: formatUsdOrDash },
          { key: "taxes", label: "Taxes", format: formatUsdOrDash },
        ],
        tableSourceNote:
          "Source: Economic Policy Institute. 2026. Family Budget Calculator (2025 dollars), 1 adult and 0 children, via the Virginia make-it map. EPI-derived data licensed CC BY-NC-SA 4.0; not relicensed under MIT. Boundaries: U.S. Census Bureau (public domain).",
        companion: {
          label: "Open the Virginia make-it map",
          url: "https://enonymous1.github.io/virginia-make-it-map/",
        },
      },
      {
        id: "wages",
        title: "Average weekly wage (place of work)",
        shortLabel: "Wage",
        subtitle: "Virginia localities · average weekly wage, place of work",
        legendTitle: "Average weekly wage",
        unit: "per week, mean, place of work",
        year: 2025,
        file: "virginia-wages.json",
        source: {
          name: "U.S. Bureau of Labor Statistics, QCEW",
          indicator: "average weekly wage, annual average",
          license: "Public domain (BLS); citation requested",
          url: "https://www.bls.gov/cew/",
        },
        thresholds: [900, 1000, 1100, 1300],
        formatValue: formatUsd,
        formatShort: (value) => `${formatUsd(value)}/wk`,
        formatEdge: formatUsd,
        contextFields: [
          { key: "employment", label: "Covered employment", format: formatCount },
          { key: "establishments", label: "Establishments", format: formatCount },
          { key: "avg_annual_pay", label: "Average annual pay", format: formatUsdOrDash },
        ],
        tableSourceNote:
          "Source: U.S. Bureau of Labor Statistics, Quarterly Census of Employment and Wages, 2025 annual average (place of work, not residence), via the Virginia opportunities map. Boundaries: U.S. Census Bureau (public domain).",
        companion: {
          label: "Open the Virginia opportunities map",
          url: "https://enonymous1.github.io/virginia-opportunities-map/",
        },
      },
      {
        id: "broadband",
        title: "Locations with a residential terrestrial 100/20 offer",
        shortLabel: "Broadband",
        subtitle:
          "Virginia localities · share of locations with a residential terrestrial 100/20 Mbps offer",
        legendTitle: "Locations with 100/20 offer",
        unit: "share of locations; satellite excluded",
        year: 2026,
        file: "virginia-broadband.json",
        source: {
          name: "FCC Broadband Data Collection via CORI mirror",
          indicator:
            "share of locations with a residential terrestrial 100/20 Mbps offer (satellite excluded)",
          license: "Public (FCC BDC; no copyright restriction, attribution requested)",
          url: "https://broadbandmap.fcc.gov/about",
        },
        // Audit distribution: min 26.36 (Craig), median 95.38, 30 at
        // or above 99. Bins spread the rural tail and separate the
        // saturated metro top: counts 20 / 30 / 16 / 37 / 30.
        thresholds: [80, 90, 95, 99],
        formatValue: formatPercentRate,
        formatShort: formatPercentRate,
        formatEdge: (value) => `${value}%`,
        contextFields: [
          { key: "fiber_pct", label: "Fiber share of locations", format: formatPercentRateOrDash },
          { key: "cable_pct", label: "Cable share of locations", format: formatPercentRateOrDash },
          {
            key: "median_wired_providers_100",
            label: "Median wired providers at 100/20",
            format: formatCount,
          },
          { key: "below_100_20", label: "Locations below 100/20", format: formatCount },
          { key: "denom_locations", label: "Locations (denominator)", format: formatCount },
        ],
        tableSourceNote:
          "Source: FCC Broadband Data Collection, data as of June 30, 2026 (November 2026 revision), via the CORI cori.data.fcc mirror. Share of broadband-serviceable locations where at least one provider reports a residential terrestrial (fiber, cable, DSL, or fixed wireless) offer of 100/20 Mbps or faster; satellite excluded, denominator is locations with any reported offer. Provider-reported maximum advertised speeds: availability is not subscription, measured speed, price, or a guarantee an order succeeds at a given address, and a locality share is not address availability. Boundaries: U.S. Census Bureau (public domain).",
        companion: {
          label: "Read why one wired provider is the norm",
          url: "https://justinlyons.dev/blog/why-one-wired-provider-is-the-norm/",
        },
      },
      {
        id: "dominant-provider",
        title: "Top wired provider share of wired 100/20 locations",
        shortLabel: "Provider",
        subtitle:
          "Virginia localities · top wired provider reach among wired 100/20 locations",
        legendTitle: "Top provider reach",
        unit: "share of wired 100/20 locations; reach, not subscribers",
        year: 2026,
        file: "virginia-dominant-provider.json",
        source: {
          name: "FCC Broadband Data Collection via CORI mirror",
          indicator:
            "owner-grouped top wired provider share of locations with a wired residential 100/20 Mbps offer",
          license: "Public (FCC BDC; no copyright restriction, attribution requested)",
          url: "https://broadbandmap.fcc.gov/about",
        },
        // Audit distribution: min 48.09, median 92.94, max 100.
        // Counts 32 / 30 / 12 / 27 / 32. Sequential reach only;
        // categorical brand coloring was rejected in the audit.
        thresholds: [75, 90, 97, 99.5],
        formatValue: formatPercentRate,
        formatShort: formatPercentRate,
        formatEdge: (value) => `${value}%`,
        contextFields: [
          {
            key: "dominant_provider",
            label: "Dominant wired provider",
            kind: "text",
            format: () => "—",
            formatText: formatTextOrDash,
          },
          {
            key: "cable_only_share_pct",
            label: "Cable-only share of terrestrial 100/20 locations",
            format: formatPercentRateOrDash,
          },
          {
            key: "single_brand_share_pct",
            label: "Single-brand share of wired locations",
            format: formatPercentRateOrDash,
          },
          {
            key: "effective_providers",
            label: "Effective providers (offer-share basis)",
            format: formatDecimalOrDash,
          },
          { key: "wired_locations", label: "Wired 100/20 locations", format: formatCount },
        ],
        tableSourceNote:
          "Source: FCC Broadband Data Collection, data as of June 30, 2026 (November 2026 revision), via the CORI cori.data.fcc mirror. The mapped value is the largest owner-grouped wired provider's reach: locations where it reports a residential wired 100/20 Mbps or faster offer, as a share of locations with any wired 100/20 offer. Reach is not subscribers, exclusivity, measured speed, or price; locations can have more than one wired provider, so provider reaches can sum above 100 percent. Brands sharing an FCC provider_id are grouped as one owner. Cox is labeled Cox (now Spectrum) because the June 2026 vintage predates the August 20, 2026 Charter-Cox merger close. Provider-reported maximum advertised speeds; a locality share is not address availability. Boundaries: U.S. Census Bureau (public domain).",
        companion: {
          label: "Read why one wired provider is the norm",
          url: "https://justinlyons.dev/blog/why-one-wired-provider-is-the-norm/",
        },
      },
      {
        id: "electric-territory",
        title: "Cooperative and municipal electric territory",
        shortLabel: "Territory",
        subtitle:
          "Virginia localities · share of mapped electric service territory held by cooperatives and municipal utilities",
        legendTitle: "Co-op + municipal share of territory",
        unit: "share of covered territory area; not a pole count",
        year: 2022,
        file: "virginia-electric-territory.json",
        source: {
          name: "Virginia Department of Energy utility service territories",
          indicator:
            "cooperative plus municipal share of mapped electric service territory area in the locality",
          license: "Virginia Department of Energy terms (attribution and modification note)",
          url: "https://services1.arcgis.com/svR4Fvpv5xPThQN4/arcgis/rest/services/Utility_Service_Territories_in_Virginia_2022/FeatureServer/0",
        },
        // Audit distribution: min 0, median 43.88, max 100; counts
        // 52 / 20 / 25 / 15 / 21. Covered-area denominator excludes
        // coastal water and other unmapped locality area.
        thresholds: [10, 50, 75, 90],
        formatValue: formatPercentRate,
        formatShort: formatPercentRate,
        formatEdge: (value) => `${value}%`,
        contextFields: [
          {
            key: "largest_utility",
            label: "Largest electric utility by territory",
            kind: "text",
            format: () => "—",
            formatText: formatTextOrDash,
          },
          {
            key: "cooperative_share_pct",
            label: "Cooperative share of covered territory",
            format: formatPercentRateOrDash,
          },
          {
            key: "municipal_share_pct",
            label: "Municipal share of covered territory",
            format: formatPercentRateOrDash,
          },
          {
            key: "investor_share_pct",
            label: "Investor-owned share of covered territory",
            format: formatPercentRateOrDash,
          },
          {
            key: "largest_utility_share_pct",
            label: "Largest utility share of covered territory",
            format: formatPercentRateOrDash,
          },
          {
            key: "covered_area_pct",
            label: "Locality area covered by territory layer",
            format: formatPercentRateOrDash,
          },
        ],
        tableSourceNote:
          "Source: Virginia Department of Energy, Utility Service Territories in Virginia 2022, a generalized dissolve the publisher describes as an estimation of coverage, not an accurate calculation of service; ownership type classified from the Virginia SCC utility list and EIA Form 861 (2025). Shares are area-weighted over the territory area mapped inside each locality (statewide coverage 98.686 percent), so coastal water in the locality boundary is excluded from the denominator. Service territory is not pole ownership: poles in a territory may be owned by a telephone company under joint use, and some distribution plant is underground, so this share is not a share of poles, customers, or attachable plant; cooperative plus municipal territory is 47.18 percent of Virginia area but 20.74 percent of EIA-861 customers. Pole-attachment rules follow the pole owner: investor-owned electric and telephone poles fall under FCC rules (Virginia has not reverse-preempted), cooperative poles under Va. Code 56-466.1 with SCC enforcement, and municipal poles under neither regime. Boundaries: U.S. Census Bureau (public domain).",
        companion: {
          label: "Read why one wired provider is the norm",
          url: "https://justinlyons.dev/blog/why-one-wired-provider-is-the-norm/",
        },
      },
    ],
  },
];

export function regionPackById(id: string | null | undefined): RegionPackDescriptor | null {
  return REGION_PACKS.find((pack) => pack.id === id) ?? null;
}

export function regionPackForCountry(countryId: string | null): RegionPackDescriptor | null {
  if (!countryId) return null;
  return REGION_PACKS.find((pack) => pack.parentCountryId === countryId) ?? null;
}

export function regionDatasetById(
  pack: RegionPackDescriptor,
  id: string | null | undefined,
): RegionDatasetDescriptor {
  return pack.datasets.find((d) => d.id === id) ?? pack.datasets[0]!;
}

export function isRegionDatasetId(
  pack: RegionPackDescriptor,
  value: string | null | undefined,
): value is RegionDatasetId {
  return pack.datasets.some((d) => d.id === value);
}

export function regionContextValue(row: RegionRow, field: RegionContextField): number | null {
  const value = row.context[field.key];
  return typeof value === "number" ? value : null;
}

export function regionContextText(row: RegionRow, field: RegionContextField): string {
  const value = row.context[field.key] ?? null;
  if (field.kind === "text") {
    return (field.formatText ?? formatTextOrDash)(typeof value === "string" ? value : null);
  }
  return field.format(typeof value === "number" ? value : null);
}
