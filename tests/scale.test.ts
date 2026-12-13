import { describe, expect, it } from "vitest";
import { datasetById } from "../src/lib/datasets";
import {
  BIN_COUNT,
  RAMPS,
  binColor,
  binLabel,
  formatDensity,
  formatUsd,
  relativeLuminance,
  valueBin,
} from "../src/lib/scale";

const density = datasetById("density");
const gdp = datasetById("gdp");
const densityBin = (v: number | null | undefined) => valueBin(v, density.thresholds);

describe("density bins", () => {
  it("no-data is -1, never bin 0", () => {
    expect(densityBin(null)).toBe(-1);
    expect(densityBin(undefined)).toBe(-1);
    expect(densityBin(Number.NaN)).toBe(-1);
  });

  it("log-spaced thresholds", () => {
    expect(densityBin(0.03)).toBe(0); // Greenland
    expect(densityBin(0.99)).toBe(0);
    expect(densityBin(1)).toBe(1);
    expect(densityBin(2.9)).toBe(1);
    expect(densityBin(3)).toBe(2);
    expect(densityBin(36)).toBe(4); // USA-ish
    expect(densityBin(150)).toBe(5);
    expect(densityBin(999)).toBe(6);
    expect(densityBin(1000)).toBe(7);
    expect(densityBin(19000)).toBe(7); // Monaco, top bin, no washout
  });

  it("labels cover every bin plus no-data, per dataset", () => {
    for (const descriptor of [density, gdp]) {
      expect(binLabel(-1, descriptor.thresholds, descriptor.formatEdge)).toBe("No data");
      for (let bin = 0; bin < BIN_COUNT; bin += 1) {
        expect(
          binLabel(bin, descriptor.thresholds, descriptor.formatEdge).length,
        ).toBeGreaterThan(0);
      }
    }
    expect(binLabel(0, density.thresholds, density.formatEdge)).toBe("< 1");
    expect(binLabel(BIN_COUNT - 1, density.thresholds, density.formatEdge)).toContain("≥");
    expect(binLabel(0, gdp.thresholds, gdp.formatEdge)).toBe("< $1k");
    expect(binLabel(BIN_COUNT - 1, gdp.thresholds, gdp.formatEdge)).toBe("≥ $80k");
  });

  it("gdp bins: outliers share the top bin, no washout", () => {
    const bin = (v: number) => valueBin(v, gdp.thresholds);
    expect(bin(250)).toBe(0); // Burundi
    expect(bin(999)).toBe(0);
    expect(bin(1000)).toBe(1);
    expect(bin(7897)).toBe(3); // median-ish
    expect(bin(82587)).toBe(7); // USA
    expect(bin(256800)).toBe(7); // Monaco
  });

  it("formatting keeps small densities readable", () => {
    expect(formatDensity(0.031)).toBe("0.031");
    expect(formatDensity(36.2)).toBe("36.2");
    expect(formatDensity(19000)).toBe("19,000");
    expect(formatUsd(82586.78)).toBe("$82,587");
    expect(formatUsd(249.8)).toBe("$250");
  });
});

describe("choropleth ramps", () => {
  it("both ramps have one color per bin", () => {
    expect(RAMPS.light).toHaveLength(BIN_COUNT);
    expect(RAMPS.dark).toHaveLength(BIN_COUNT);
  });

  it("light ramp luminance decreases monotonically (denser = darker)", () => {
    const values = RAMPS.light.map(relativeLuminance);
    for (let i = 1; i < values.length; i += 1) {
      expect(values[i] ?? Infinity).toBeLessThan(values[i - 1] ?? -Infinity);
    }
  });

  it("dark ramp luminance increases monotonically (denser = brighter)", () => {
    const values = RAMPS.dark.map(relativeLuminance);
    for (let i = 1; i < values.length; i += 1) {
      expect(values[i] ?? -Infinity).toBeGreaterThan(values[i - 1] ?? Infinity);
    }
  });

  it("adjacent bins are distinguishable", () => {
    for (const theme of ["light", "dark"] as const) {
      const values = RAMPS[theme].map(relativeLuminance);
      for (let i = 1; i < values.length; i += 1) {
        expect(Math.abs((values[i] ?? 0) - (values[i - 1] ?? 0))).toBeGreaterThan(0.008);
      }
    }
  });

  it("binColor handles no-data and clamps", () => {
    expect(binColor(-1, "light")).not.toBe(binColor(0, "light"));
    expect(binColor(99, "dark")).toBe(RAMPS.dark[BIN_COUNT - 1]);
  });
});
