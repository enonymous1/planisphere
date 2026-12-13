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
}

export interface PlacedLabel extends LabelCandidate {
  width: number;
  height: number;
}

export function placeLabels(
  candidates: readonly LabelCandidate[],
  measure: (text: string, fontSize: number) => number,
  maxLabels = 64,
): PlacedLabel[] {
  const sorted = [...candidates].sort((a, b) => b.priority - a.priority);
  const placed: PlacedLabel[] = [];
  for (const candidate of sorted) {
    if (placed.length >= maxLabels) break;
    const width = measure(candidate.text, candidate.fontSize);
    const height = candidate.fontSize;
    const box = {
      left: candidate.x - width / 2,
      right: candidate.x + width / 2,
      top: candidate.y - height / 2,
      bottom: candidate.y + height / 2,
    };
    const collides = placed.some((p) => {
      const pad = 3;
      return (
        box.left < p.x + p.width / 2 + pad &&
        box.right > p.x - p.width / 2 - pad &&
        box.top < p.y + p.height / 2 + pad &&
        box.bottom > p.y - p.height / 2 - pad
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
