/**
 * Label placement helpers. Labels are drawn on the Canvas (one render
 * pass, no DOM nodes to trap scrolling or fight the gesture layer).
 * Collision suppression is a simple bounding-box overlap skip in
 * priority order — good enough for country names at map scale, and
 * honest about being approximate.
 */
export interface LabelCandidate {
  text: string;
  x: number;
  y: number;
  /** Higher wins. Country area for flat labels. */
  priority: number;
  fontSize: number;
  alpha: number;
  /** "center" (default) centers text on x; "left" starts text at x. */
  anchor?: "center" | "left" | "right";
  /** Canvas font weight; default 500. */
  weight?: number;
  /** Region-view label class, for draw style and counts. */
  kind?: "locality" | "marker" | "shield" | "context";
  /** Locality fit tier: label inside locality bounds, or overflow fill. */
  tier?: "within" | "overflow";
}

export interface PlacedLabel extends LabelCandidate {
  width: number;
  height: number;
}

export function placeLabels(
  candidates: readonly LabelCandidate[],
  measure: (text: string, fontSize: number, weight?: number) => number,
  maxLabels = 64,
): PlacedLabel[] {
  const sorted = [...candidates].sort((a, b) => b.priority - a.priority);
  const placed: PlacedLabel[] = [];
  const boxOf = (c: LabelCandidate, width: number) => ({
    left: c.anchor === "left" ? c.x : c.anchor === "right" ? c.x - width : c.x - width / 2,
    right: c.anchor === "left" ? c.x + width : c.anchor === "right" ? c.x : c.x + width / 2,
    top: c.y - c.fontSize / 2,
    bottom: c.y + c.fontSize / 2,
  });
  for (const candidate of sorted) {
    if (placed.length >= maxLabels) break;
    const width = measure(candidate.text, candidate.fontSize, candidate.weight);
    const height = candidate.fontSize;
    const box = boxOf(candidate, width);
    const collides = placed.some((p) => {
      const pad = 3;
      const other = boxOf(p, p.width);
      return (
        box.left < other.right + pad &&
        box.right > other.left - pad &&
        box.top < other.bottom + pad &&
        box.bottom > other.top - pad
      );
    });
    if (!collides) placed.push({ ...candidate, width, height });
  }
  return placed;
}

/** Continent label anchors (lon/lat) for the idle and expanded globe. */
export const CONTINENT_LABELS: readonly { name: string; lon: number; lat: number }[] = [
  { name: "NORTH AMERICA", lon: -102, lat: 47 },
  { name: "SOUTH AMERICA", lon: -60, lat: -16 },
  { name: "EUROPE", lon: 16, lat: 52 },
  { name: "AFRICA", lon: 20, lat: 6 },
  { name: "ASIA", lon: 88, lat: 48 },
  { name: "OCEANIA", lon: 138, lat: -26 },
  { name: "ANTARCTICA", lon: 45, lat: -82 },
];

/** Short label forms for names too long for globe-scale labels. */
const SHORT_NAMES: Record<string, string> = {
  "United States of America": "United States",
  "Dem. Rep. Congo": "DR Congo",
  "Central African Rep.": "Central African Rep.",
  "Dominican Rep.": "Dominican Rep.",
  "Bosnia and Herz.": "Bosnia",
  "United Arab Emirates": "UAE",
  "Trinidad and Tobago": "Trinidad",
  "Papua New Guinea": "Papua New Guinea",
  "Eq. Guinea": "Eq. Guinea",
  "S. Sudan": "South Sudan",
  "North Macedonia": "N. Macedonia",
  "Czechia": "Czechia",
  "eSwatini": "Eswatini",
};

export function shortCountryName(name: string): string {
  return SHORT_NAMES[name] ?? name;
}

export interface GlobeLabelInput {
  name: string;
  centroid: readonly [number, number];
  /** Spherical area in steradians; priority and footprint estimate. */
  area: number;
}

export interface GlobeLabelCandidate extends LabelCandidate {
  /** cos(angular distance from view center): 1 center, 0 limb. */
  facing: number;
  area: number;
}

/**
 * Country-label candidates for the expanded globe, as a pure function
 * so the facing/footprint rules are unit-testable without a canvas.
 *
 * Rules: front-facing only (facing > 0.35, alpha fades in by 0.75 so
 * labels dissolve at the limb instead of popping), area floor by zoom
 * tier, and the label must roughly fit the country's screen footprint
 * (projected radius ~ sqrt(area) * scale, foreshortened by facing;
 * factor 3.2 allows the usual cartographic overflow into ocean).
 * Collision suppression happens afterwards in placeLabels.
 */
export function globeLabelCandidates(
  countries: readonly GlobeLabelInput[],
  center: readonly [number, number],
  project: (lonLat: readonly [number, number]) => [number, number] | null,
  options: {
    scale: number;
    minArea: number;
    fontSize: number;
    fade: number;
    measure: (text: string, fontSize: number) => number;
    viewport: { width: number; height: number };
  },
): GlobeLabelCandidate[] {
  const { scale, minArea, fontSize, fade, measure, viewport } = options;
  if (fade <= 0) return [];
  const candidates: GlobeLabelCandidate[] = [];
  for (const country of countries) {
    if (country.area < minArea) continue;
    const facing = Math.cos(angularDistanceDeg(center, country.centroid));
    if (facing <= 0.35) continue;
    const point = project(country.centroid);
    if (!point) continue;
    if (point[0] < 0 || point[0] > viewport.width) continue;
    if (point[1] < 0 || point[1] > viewport.height) continue;
    const text = shortCountryName(country.name);
    const width = measure(text, fontSize);
    const footprint = 3.2 * Math.sqrt(country.area) * scale * Math.sqrt(facing);
    if (width > footprint) continue;
    candidates.push({
      text,
      x: point[0],
      y: point[1],
      priority: country.area,
      fontSize,
      alpha: fade * Math.min(1, (facing - 0.35) / 0.4),
      facing,
      area: country.area,
    });
  }
  return candidates;
}

export interface RegionLabelInput {
  slug: string;
  name: string;
  centroid: readonly [number, number];
  /** Spherical area in steradians; priority and footprint estimate. */
  area: number;
  /** Geographic bounds [[west, south], [east, north]], when known. */
  bounds?: readonly [readonly [number, number], readonly [number, number]];
}

/**
 * Locality-label candidates for a drill-down region pack, as a pure
 * function so the eligibility rules are unit-testable without a canvas.
 *
 * Two tiers (v0.3.2, Justin: every locality whose name fits within
 * its bounds and stays readable should be labeled at fit view):
 *
 * 1. Within-bounds tier — guaranteed first. The label, measured at
 *    the chosen font (never shrunk below 10px to force a fit), must
 *    fit inside the locality's projected bounds around its centroid:
 *    measured width <= twice the smaller centroid-to-edge distance
 *    horizontally, font height likewise vertically. Factor 1.0, no
 *    overflow allowance: bounds are a rectangle around an irregular
 *    polygon, so the rectangle already grants slack the polygon does
 *    not have; any further factor would spill labels into neighbors.
 * 2. Overflow tier — the v0.3.1 footprint rule fills remaining space:
 *    name roughly fits the on-screen footprint (equivalent-square
 *    side sqrt(area) * scale, factor 0.6), OR clears the zoom-tier
 *    area floor (the phone-fit safety net that keeps the largest
 *    localities labeled when the map shrinks but labels stay 10.5px).
 *
 * Priority encodes the guarantee: forced (selected/hover) > markers
 * (engine-side) > within-bounds > overflow, area order inside each
 * tier — so collision arbitration in placeLabels can never suppress
 * a within-bounds label in favor of an overflow one. Density stays
 * at least v0.3.1 level because tier 2 is exactly the old rule.
 */
export function regionLabelCandidates(
  regions: readonly RegionLabelInput[],
  project: (lonLat: readonly [number, number]) => [number, number] | null,
  options: {
    scale: number;
    zoom: number;
    fontSize: number;
    alpha: number;
    measure: (text: string, fontSize: number) => number;
    viewport: { width: number; height: number };
    forcedSlugs?: ReadonlySet<string>;
  },
): LabelCandidate[] {
  const { scale, zoom, alpha, measure, viewport } = options;
  const fontSize = Math.max(10, options.fontSize);
  const minArea = zoom >= 4 ? 0.000002 : zoom >= 2 ? 0.00001 : 0.00004;
  const candidates: LabelCandidate[] = [];
  for (const region of regions) {
    const point = project(region.centroid);
    if (!point) continue;
    if (point[0] < -40 || point[0] > viewport.width + 40) continue;
    if (point[1] < -20 || point[1] > viewport.height + 20) continue;
    const text = region.name.replace(/ (County|City)$/, "");
    const forced = options.forcedSlugs?.has(region.slug) ?? false;
    const width = measure(text, fontSize);
    let within = false;
    if (region.bounds) {
      const [[west, south], [east, north]] = region.bounds;
      const corners = [
        project([west, south]),
        project([east, south]),
        project([west, north]),
        project([east, north]),
      ];
      if (corners.every((c) => c != null)) {
        const xs = corners.map((c) => c![0]);
        const ys = corners.map((c) => c![1]);
        const roomX = 2 * Math.min(point[0] - Math.min(...xs), Math.max(...xs) - point[0]);
        const roomY = 2 * Math.min(point[1] - Math.min(...ys), Math.max(...ys) - point[1]);
        within = width <= roomX && fontSize <= roomY;
      }
    }
    if (!forced && !within && region.area < minArea) {
      const footprint = 0.6 * Math.sqrt(region.area) * scale;
      if (width > footprint) continue;
    }
    candidates.push({
      text,
      x: point[0],
      y: point[1],
      priority: forced ? 1e9 + region.area : within ? 1e6 + region.area : region.area,
      fontSize,
      alpha,
      tier: within ? "within" : "overflow",
    });
  }
  return candidates;
}

function angularDistanceDeg(
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const rad = Math.PI / 180;
  const va = cartesianDeg(a, rad);
  const vb = cartesianDeg(b, rad);
  const dot = va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2];
  return Math.acos(Math.min(1, Math.max(-1, dot)));
}

function cartesianDeg(
  [lon, lat]: readonly [number, number],
  rad: number,
): [number, number, number] {
  const lambda = lon * rad;
  const phi = lat * rad;
  const cosPhi = Math.cos(phi);
  return [cosPhi * Math.cos(lambda), cosPhi * Math.sin(lambda), Math.sin(phi)];
}
