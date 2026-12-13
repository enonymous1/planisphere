import { readFileSync } from "node:fs";
import { join } from "node:path";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { describe, expect, it } from "vitest";
import { joinCountries, normalizeId, unmatchedDatasetRows } from "../src/lib/data";
import type { CountryFeature, DensityDataset } from "../src/lib/types";

const ROOT = join(__dirname, "..");

function loadFeatures(tier: string): CountryFeature[] {
  const topo = JSON.parse(
    readFileSync(join(ROOT, "public/data", `countries-${tier}.json`), "utf8"),
  ) as Topology<{ countries: GeometryCollection<{ name: string }> }>;
  return feature(topo, topo.objects.countries).features as CountryFeature[];
}

function loadDataset(): DensityDataset {
  return JSON.parse(
    readFileSync(join(ROOT, "public/data/population-density.json"), "utf8"),
  ) as DensityDataset;
}

describe("committed dataset join (guards data/geometry drift)", () => {
  it("every dataset row matches a 50m geometry feature", () => {
    expect(unmatchedDatasetRows(loadFeatures("50m"), loadDataset())).toEqual([]);
  });

  it("dataset is the documented World Bank indicator and year", () => {
    const dataset = loadDataset();
    expect(dataset.metadata.indicator).toBe("EN.POP.DNST");
    expect(dataset.metadata.year).toBe(2023);
    expect(dataset.metadata.license).toBe("CC BY-4.0");
    expect(dataset.countries.length).toBeGreaterThan(200);
  });

  it("no-data list is explicit and disjoint from data rows", () => {
    const dataset = loadDataset();
    const dataIds = new Set(dataset.countries.map((c) => c.id));
    for (const entry of dataset.noData) {
      expect(dataIds.has(entry.id)).toBe(false);
    }
    expect(dataset.noData.map((d) => d.name)).toContain("Antarctica");
  });

  it("densities are positive and finite; outliers land where expected", () => {
    const dataset = loadDataset();
    for (const country of dataset.countries) {
      expect(country.density).toBeGreaterThan(0);
      expect(Number.isFinite(country.density)).toBe(true);
    }
    const byIso3 = new Map(dataset.countries.map((c) => [c.iso3, c]));
    expect(byIso3.get("USA")?.density).toBeGreaterThan(30);
    expect(byIso3.get("USA")?.density).toBeLessThan(45);
    expect(byIso3.get("MCO")?.density).toBeGreaterThan(10000);
    expect(byIso3.get("GRL")?.density).toBeLessThan(1);
  });

  it("join gives datum=null for no-id and no-data features, never zero", () => {
    const countries = joinCountries(loadFeatures("50m"), loadDataset());
    const kosovo = countries.find((c) => c.name === "Kosovo");
    expect(kosovo?.id).toBeNull();
    expect(kosovo?.datum).toBeNull();
    const antarctica = countries.find((c) => c.name === "Antarctica");
    expect(antarctica?.datum).toBeNull();
    const usa = countries.find((c) => c.id === "840");
    expect(usa?.datum?.iso3).toBe("USA");
  });

  it("normalizeId zero-pads and rejects empty", () => {
    expect(normalizeId(4)).toBe("004");
    expect(normalizeId("840")).toBe("840");
    expect(normalizeId(undefined)).toBeNull();
    expect(normalizeId("")).toBeNull();
  });
});
