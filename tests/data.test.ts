import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { describe, expect, it } from "vitest";
import { joinCountries, normalizeId, unmatchedDatasetRows } from "../src/lib/data";
import { DATASETS, datasetById } from "../src/lib/datasets";
import { BIN_COUNT, valueBin } from "../src/lib/scale";
import type { CountryFeature, DatasetFile } from "../src/lib/types";

const ROOT = join(__dirname, "..");

function loadFeatures(tier: string): CountryFeature[] {
  const topo = JSON.parse(
    readFileSync(join(ROOT, "public/data", `countries-${tier}.json`), "utf8"),
  ) as Topology<{ countries: GeometryCollection<{ name: string }> }>;
  return feature(topo, topo.objects.countries).features as CountryFeature[];
}

function loadDataset(file: string): DatasetFile {
  return JSON.parse(readFileSync(join(ROOT, "public/data", file), "utf8")) as DatasetFile;
}

describe("dataset registry", () => {
  it("descriptors are complete and thresholds monotonic", () => {
    expect(DATASETS.map((d) => d.id)).toEqual(["density", "gdp"]);
    for (const descriptor of DATASETS) {
      expect(descriptor.thresholds).toHaveLength(BIN_COUNT - 1);
      for (let i = 1; i < descriptor.thresholds.length; i += 1) {
        expect(descriptor.thresholds[i]!).toBeGreaterThan(descriptor.thresholds[i - 1]!);
      }
      expect(descriptor.source.license).toBe("CC BY-4.0");
      expect(descriptor.formatValue(1234.5).length).toBeGreaterThan(0);
      expect(descriptor.contextFields.length).toBeGreaterThan(0);
    }
  });

  it("no hard-coded dataset copy outside the registry", () => {
    // The modularity contract: components/engine read copy from the
    // descriptor. Guard against "population density" creeping back in.
    const offenders: string[] = [];
    const scan = (dir: string) => {
      for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        // Normalize to forward slashes: join() yields backslashes on
        // Windows, and the allowlist below is written with "/".
        const path = join(dir, entry.name).split(sep).join("/");
        if (entry.isDirectory()) scan(path);
        else if (
          /\.(ts|tsx)$/.test(entry.name) &&
          path !== "src/lib/datasets.ts" &&
          // scale.ts hosts the per-dataset formatters; its doc comments
          // may name the quantities they format.
          path !== "src/lib/scale.ts"
        ) {
          const text = readFileSync(join(ROOT, path), "utf8");
          if (/population density|GDP per capita|people\/km/i.test(text)) {
            offenders.push(path);
          }
        }
      }
    };
    scan("src");
    expect(offenders).toEqual([]);
  });
});

describe.each(DATASETS.map((d) => [d.id, d] as const))(
  "committed %s dataset join (guards data/geometry drift)",
  (_id, descriptor) => {
    const dataset = loadDataset(descriptor.file);

    it("every dataset row matches a 50m geometry feature", () => {
      expect(unmatchedDatasetRows(loadFeatures("50m"), dataset)).toEqual([]);
    });

    it("file metadata matches the descriptor", () => {
      expect(dataset.metadata.indicator).toBe(descriptor.source.indicator);
      expect(dataset.metadata.year).toBe(descriptor.year);
      expect(dataset.metadata.license).toBe(descriptor.source.license);
      expect(dataset.countries.length).toBeGreaterThan(190);
    });

    it("no-data list is explicit and disjoint from data rows", () => {
      const dataIds = new Set(dataset.countries.map((c) => c.id));
      for (const entry of dataset.noData) {
        expect(dataIds.has(entry.id)).toBe(false);
      }
      expect(dataset.noData.map((d) => d.name)).toContain("Antarctica");
    });

    it("values are positive and finite; bins are populated", () => {
      const counts = new Array<number>(BIN_COUNT).fill(0);
      for (const country of dataset.countries) {
        expect(country.value).toBeGreaterThan(0);
        expect(Number.isFinite(country.value)).toBe(true);
        counts[valueBin(country.value, descriptor.thresholds)]! += 1;
      }
      // No empty bins and no single bin swallowing the map.
      for (const count of counts) {
        expect(count).toBeGreaterThan(0);
        expect(count).toBeLessThan(dataset.countries.length / 2);
      }
    });

    it("join gives datum=null for no-id and no-data features, never zero", () => {
      const countries = joinCountries(loadFeatures("50m"), dataset);
      const kosovo = countries.find((c) => c.name === "Kosovo");
      expect(kosovo?.id).toBeNull();
      expect(kosovo?.datum).toBeNull();
      const antarctica = countries.find((c) => c.name === "Antarctica");
      expect(antarctica?.datum).toBeNull();
      const usa = countries.find((c) => c.id === "840");
      expect(usa?.datum?.iso3).toBe("USA");
    });
  },
);

describe("dataset specifics", () => {
  it("density outliers land where expected", () => {
    const byIso3 = new Map(
      loadDataset(datasetById("density").file).countries.map((c) => [c.iso3, c]),
    );
    expect(byIso3.get("USA")?.value).toBeGreaterThan(30);
    expect(byIso3.get("USA")?.value).toBeLessThan(45);
    expect(byIso3.get("MCO")?.value).toBeGreaterThan(10000);
    expect(byIso3.get("GRL")?.value).toBeLessThan(1);
  });

  it("gdp coverage: known gaps are explicit no-data", () => {
    const dataset = loadDataset(datasetById("gdp").file);
    const noDataNames = dataset.noData.map((d) => d.name);
    expect(noDataNames).toContain("North Korea");
    expect(noDataNames).toContain("Cuba");
    expect(noDataNames).toContain("Syria");
    const byIso3 = new Map(dataset.countries.map((c) => [c.iso3, c]));
    expect(byIso3.get("USA")?.value).toBeGreaterThan(70000);
    expect(byIso3.get("MCO")?.value).toBeGreaterThan(200000);
    expect(byIso3.get("BDI")?.value).toBeLessThan(500);
  });

  it("normalizeId zero-pads and rejects empty", () => {
    expect(normalizeId(4)).toBe("004");
    expect(normalizeId("840")).toBe("840");
    expect(normalizeId(undefined)).toBeNull();
    expect(normalizeId("")).toBeNull();
  });
});
