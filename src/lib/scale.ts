import type { ResolvedTheme } from "./types";

/**
 * Population-density color scale.
 *
 * Density spans five orders of magnitude (Greenland ~0.03/km², Monaco
 * ~19,000/km²), so a linear scale would paint almost every country the
 * same color and a quantile scale would hide the actual values behind
 * ranks. Log-spaced bins with round thresholds keep the legend honest:
 * each step is roughly a tripling of density.
 */
export const DENSITY_THRESHOLDS = [1, 3, 10, 30, 100, 300, 1000] as const;
export const BIN_COUNT = DENSITY_THRESHOLDS.length + 1;

/** Bin index 0..7 for a density, or -1 for no-data. Never treats null as 0. */
export function densityBin(density: number | null | undefined): number {
  if (density == null || !Number.isFinite(density)) return -1;
  let bin = 0;
  while (bin < DENSITY_THRESHOLDS.length && density >= (DENSITY_THRESHOLDS[bin] ?? Infinity)) {
    bin += 1;
  }
  return bin;
}

export function binLabel(bin: number): string {
  if (bin < 0) return "No data";
  if (bin === 0) return `< ${DENSITY_THRESHOLDS[0]}`;
  if (bin === BIN_COUNT - 1) {
    return `≥ ${formatDensity(DENSITY_THRESHOLDS[DENSITY_THRESHOLDS.length - 1] ?? 1000)}`;
  }
  return `${DENSITY_THRESHOLDS[bin - 1] ?? 0}–${DENSITY_THRESHOLDS[bin] ?? 0}`;
}

export function formatDensity(value: number): string {
  if (value >= 1000) return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (value >= 100) return value.toFixed(0);
  if (value >= 10) return value.toFixed(1);
  if (value >= 1) return value.toFixed(2);
  return value.toFixed(3);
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
 * both (unit-tested), so "darker/brighter = denser" reads consistently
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
