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

/** Continent label anchors (lon/lat) for the expanded globe. */
export const CONTINENT_LABELS: readonly { name: string; lon: number; lat: number }[] = [
  { name: "NORTH AMERICA", lon: -102, lat: 47 },
  { name: "SOUTH AMERICA", lon: -60, lat: -16 },
  { name: "EUROPE", lon: 16, lat: 52 },
  { name: "AFRICA", lon: 20, lat: 6 },
  { name: "ASIA", lon: 88, lat: 48 },
  { name: "OCEANIA", lon: 138, lat: -26 },
  { name: "ANTARCTICA", lon: 45, lat: -82 },
];
