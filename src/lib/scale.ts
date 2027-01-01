import type { ResolvedTheme } from "./types";

/**
 * Choropleth color scale, shared by every dataset.
 *
 * Both datasets span orders of magnitude (density: Greenland ~0.03/km²
 * to Monaco ~19,000/km²; GDP per capita: Burundi ~$250 to Monaco
 * ~$257,000), so a linear scale would paint almost every country the
 * same color and a quantile scale would hide the actual values behind
 * ranks. Each dataset declares log-spaced round thresholds in its
 * descriptor (src/lib/datasets.ts); the legend shows the thresholds
 * with country counts, so the bins stay honest.
 */

/** Every dataset uses 7 thresholds = 8 bins, one shared ramp. */
export const BIN_COUNT = 8;

/** Bin index 0..7 for a value, or -1 for no-data. Never treats null as 0. */
export function valueBin(
  value: number | null | undefined,
  thresholds: readonly number[],
): number {
  if (value == null || !Number.isFinite(value)) return -1;
  let bin = 0;
  while (bin < thresholds.length && value >= (thresholds[bin] ?? Infinity)) {
    bin += 1;
  }
  return bin;
}

export function binLabel(
  bin: number,
  thresholds: readonly number[],
  formatEdge: (value: number) => string,
): string {
  if (bin < 0) return "No data";
  if (bin === 0) return `< ${formatEdge(thresholds[0] ?? 0)}`;
  if (bin === thresholds.length) {
    return `≥ ${formatEdge(thresholds[thresholds.length - 1] ?? 0)}`;
  }
  return `${formatEdge(thresholds[bin - 1] ?? 0)}–${formatEdge(thresholds[bin] ?? 0)}`;
}

/** People/km²: small values keep decimals, large ones round. */
export function formatDensity(value: number): string {
  if (value >= 1000) return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (value >= 100) return value.toFixed(0);
  if (value >= 10) return value.toFixed(1);
  if (value >= 1) return value.toFixed(2);
  return value.toFixed(3);
}

/** Current US$: whole dollars, thousands separators. */
export function formatUsd(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

export function formatPopulation(value: number | null): string {
  if (value == null) return "—";
  return value.toLocaleString("en-US");
}

export function formatArea(value: number | null): string {
  if (value == null) return "—";
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 0 })} km²`;
}

/**
 * Sequential monochrome-ink ramp. Light theme: pale gray-blue to near
 * black. Dark theme: deep slate to near white. Luminance is monotonic in
 * both (unit-tested), so "darker/brighter = more" reads consistently
 * and the ramp survives grayscale printing.
 */
export const RAMPS: Record<ResolvedTheme, readonly string[]> = {
  light: [
    "#eef1f4",
    "#d7dee6",
    "#b9c6d4",
    "#93a9bf",
    "#6d88a3",
    "#4a6782",
    "#2c475e",
    "#122636",
  ],
  dark: [
    "#16202a",
    "#223140",
    "#30465a",
    "#425e76",
    "#597a96",
    "#7b9cb8",
    "#a8c2d8",
    "#e3eef7",
  ],
};

/**
 * Bin color for a dataset with `thresholds.length + 1` bins. World
 * datasets use all 8 ramp steps; region datasets with fewer honest
 * bins (e.g. four distinct sales-tax rates) spread across the full
 * ramp instead of clustering at the pale end.
 */
export function binColorFor(
  bin: number,
  thresholds: readonly number[],
  theme: ResolvedTheme,
): string {
  if (bin < 0) return binColor(bin, theme);
  const bins = thresholds.length + 1;
  const rampIndex =
    bins >= BIN_COUNT ? Math.min(bin, BIN_COUNT - 1) : Math.round((bin * (BIN_COUNT - 1)) / (bins - 1));
  return RAMPS[theme][rampIndex] ?? RAMPS[theme][0] ?? "#888888";
}

export function binColor(bin: number, theme: ResolvedTheme): string {
  if (bin < 0) return theme === "dark" ? "#232323" : "#e4e4e4";
  return RAMPS[theme][Math.min(bin, BIN_COUNT - 1)] ?? RAMPS[theme][0] ?? "#888888";
}

/** WCAG relative luminance of a #rrggbb color, for contrast checks/tests. */
export function relativeLuminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Percent rate with one decimal, e.g. a combined sales-tax rate. */
export function formatPercentRate(value: number): string {
  return `${value.toFixed(1)}%`;
}

export function formatPercentRateOrDash(value: number | null): string {
  return value == null ? "—" : formatPercentRate(value);
}

export function formatUsdOrDash(value: number | null): string {
  return value == null ? "—" : formatUsd(value);
}

export function formatCount(value: number | null): string {
  return value == null ? "—" : Math.round(value).toLocaleString("en-US");
}

export function formatDecimalOrDash(value: number | null): string {
  return value == null ? "—" : value.toFixed(2);
}

export function formatTextOrDash(value: string | null): string {
  return value == null || value === "" ? "—" : value;
}
