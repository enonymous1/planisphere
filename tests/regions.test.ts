import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import {
  joinRegions,
  validateRegionContext,
  validateRegionJoin,
  validateRegionOverlay,
} from "../src/lib/data";
import {
  REGION_PACKS,
  regionDatasetById,
  regionPackForCountry,
} from "../src/lib/regions";
import { binColorFor, RAMPS, relativeLuminance, valueBin } from "../src/lib/scale";
import type {
  RegionContextFile,
  RegionDatasetFile,
  RegionGeometryFile,
  RegionOverlayFile,
} from "../src/lib/types";

const ROOT = join(__dirname, "..");

function loadGeometry(file: string): RegionGeometryFile {
  return JSON.parse(
    readFileSync(join(ROOT, "public/data/regions", file), "utf8"),
  ) as RegionGeometryFile;
}
function loadDataset(file: string): RegionDatasetFile {
  return JSON.parse(
    readFileSync(join(ROOT, "public/data/regions", file), "utf8"),
  ) as RegionDatasetFile;
}

describe("region pack registry", () => {
  it("virginia pack hangs off the USA with Albers hint and six datasets", () => {
    expect(REGION_PACKS.map((p) => p.id)).toEqual(["virginia"]);
    const pack = REGION_PACKS[0]!;
    expect(regionPackForCountry("840")?.id).toBe("virginia");
    expect(regionPackForCountry("250")).toBeNull();
    expect(regionPackForCountry(null)).toBeNull();
    expect(pack.projection).toEqual({
      type: "albers",
      parallels: [37.0, 39.5],
      originLatitude: 37.8,
      centralMeridian: -78.5,
    });
    expect(pack.datasets.map((d) => d.id)).toEqual(["sales-tax", "make-it", "wages", "broadband", "dominant-provider", "electric-territory"]);
    for (const descriptor of pack.datasets) {
      for (let i = 1; i < descriptor.thresholds.length; i += 1) {
        expect(descriptor.thresholds[i]!).toBeGreaterThan(descriptor.thresholds[i - 1]!);
      }
      expect(descriptor.formatValue(1234.5).length).toBeGreaterThan(0);
      expect(descriptor.contextFields.length).toBeGreaterThan(0);
      expect(descriptor.companion.url).toMatch(/^https:\/\/(enonymous1\.github\.io|justinlyons\.dev)\//);
    }
  });

  it("make-it is labeled CC BY-NC-SA with household type in copy", () => {
    const makeIt = regionDatasetById(REGION_PACKS[0]!, "make-it");
    expect(makeIt.source.license).toBe("CC BY-NC-SA 4.0");
    expect(makeIt.source.name).toContain("Economic Policy Institute");
    expect(makeIt.title).toContain("1 adult, 0 children");
    expect(makeIt.tableSourceNote).toContain("CC BY-NC-SA 4.0");
    expect(makeIt.tableSourceNote).toContain("not relicensed under MIT");
  });

  it("no hard-coded region dataset copy outside the registry", () => {
    const offenders: string[] = [];
    const scan = (dir: string) => {
      for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const path = join(dir, entry.name).split(sep).join("/");
        if (entry.isDirectory()) scan(path);
        else if (
          /\.(ts|tsx)$/.test(entry.name) &&
          path !== "src/lib/regions.ts" &&
          path !== "src/lib/scale.ts"
        ) {
          const text = readFileSync(join(ROOT, path), "utf8");
          if (/sales tax|make-it|weekly wage|broadband|dominant|provider|electric territory|cooperative|municipal|Virginia/i.test(text)) offenders.push(path);
        }
      }
    };
    scan("src");
    expect(offenders).toEqual([]);
  });

  it("fewer-bin datasets spread across the full ramp", () => {
    const thresholds = [5.65, 6.15, 6.65];
    expect(binColorFor(0, thresholds, "dark")).toBe("#16202a");
    expect(binColorFor(3, thresholds, "dark")).toBe("#e3eef7");
    expect(binColorFor(-1, thresholds, "dark")).toBe("#232323");
  });
});

describe.each(REGION_PACKS.flatMap((pack) => pack.datasets.map((d) => [pack, d] as const)))(
  "committed %s/%s pack join",
  (pack, descriptor) => {
    const geometry = loadGeometry(pack.geometryFile);
    const dataset = loadDataset(descriptor.file);

    it("geometry and dataset join exactly, 133/133", () => {
      expect(geometry.features).toHaveLength(133);
      expect(validateRegionJoin(geometry, dataset)).toEqual([]);
      expect(dataset.regions).toHaveLength(133);
      expect(dataset.noData).toEqual([]);
    });

    it("file metadata matches the descriptor", () => {
      expect(dataset.metadata.pack).toBe(pack.id);
      expect(dataset.metadata.dataset).toBe(descriptor.id);
      expect(dataset.metadata.year).toBe(descriptor.year);
      expect(dataset.metadata.license).toBe(descriptor.source.license);
    });

    it("values finite, bins populated, join carries context", () => {
      const counts = new Array<number>(descriptor.thresholds.length + 1).fill(0);
      for (const row of dataset.regions) {
        expect(Number.isFinite(row.value)).toBe(true);
        counts[valueBin(row.value, descriptor.thresholds)]! += 1;
        for (const field of descriptor.contextFields) {
          expect(field.key in row.context).toBe(true);
        }
      }
      for (const count of counts) expect(count).toBeGreaterThan(0);
      const joined = joinRegions(geometry, dataset);
      expect(joined).toHaveLength(133);
      expect(joined.every((r) => r.datum != null)).toBe(true);
      const spotsylvania = joined.find((r) => r.slug === "spotsylvania-county");
      expect(spotsylvania?.name).toBe("Spotsylvania County");
      expect(spotsylvania?.centroid[0]).toBeLessThan(-77);
      expect(spotsylvania?.centroid[0]).toBeGreaterThan(-78);
    });
  },
);

describe("region dataset specifics", () => {
  const pack = REGION_PACKS[0]!;

  it("sales tax: only the four real combined rates", () => {
    const dataset = loadDataset(regionDatasetById(pack, "sales-tax").file);
    const rates = [...new Set(dataset.regions.map((r) => r.value))].sort();
    expect(rates).toEqual([5.3, 6.0, 6.3, 7.0]);
    const counts = rates.map((rate) => dataset.regions.filter((r) => r.value === rate).length);
    expect(counts).toEqual([94, 28, 8, 3]);
  });

  it("make-it and wages ranges are sane", () => {
    const makeIt = loadDataset(regionDatasetById(pack, "make-it").file);
    const totals = makeIt.regions.map((r) => r.value);
    expect(Math.min(...totals)).toBeGreaterThan(30000);
    expect(Math.max(...totals)).toBeLessThan(90000);
    const wages = loadDataset(regionDatasetById(pack, "wages").file);
    const weekly = wages.regions.map((r) => r.value);
    expect(Math.min(...weekly)).toBeGreaterThan(600);
    expect(Math.max(...weekly)).toBeLessThan(3000);
  });

  it("broadband: audit distribution, definition, and known localities", () => {
    const descriptor = regionDatasetById(pack, "broadband");
    expect(descriptor.thresholds).toEqual([80, 90, 95, 99]);
    expect(descriptor.title).toContain("residential terrestrial 100/20");
    expect(descriptor.tableSourceNote).toContain("satellite excluded");
    expect(descriptor.tableSourceNote).toContain("June 30, 2026");
    expect(descriptor.tableSourceNote).toContain("CORI");
    expect(descriptor.companion.url).toBe(
      "https://justinlyons.dev/blog/why-one-wired-provider-is-the-norm/",
    );
    const dataset = loadDataset(descriptor.file);
    const counts = new Array<number>(5).fill(0);
    for (const row of dataset.regions) {
      expect(row.value).toBeGreaterThan(0);
      expect(row.value).toBeLessThanOrEqual(100);
      counts[valueBin(row.value, descriptor.thresholds)]! += 1;
    }
    expect(counts).toEqual([20, 30, 16, 37, 30]);
    const craig = dataset.regions.find((r) => r.slug === "craig-county")!;
    expect(craig.value).toBe(26.36);
    expect(craig.context.below_100_20).toBe(2246);
    const spotsylvania = dataset.regions.find((r) => r.slug === "spotsylvania-county")!;
    expect(spotsylvania.value).toBe(92.35);
    expect(spotsylvania.context.fiber_pct).toBe(67.26);
    expect(spotsylvania.context.cable_pct).toBe(85.75);
    expect(spotsylvania.context.median_wired_providers_100).toBe(2);
    expect(spotsylvania.context.below_100_20).toBe(3944);
    expect(spotsylvania.context.denom_locations).toBe(51569);
    // Statewide location-weighted headline from the audit: 93.37%.
    const numerator = dataset.regions.reduce(
      (sum, r) => sum + (r.value / 100) * Number(r.context.denom_locations ?? 0),
      0,
    );
    const denominator = dataset.regions.reduce(
      (sum, r) => sum + Number(r.context.denom_locations ?? 0),
      0,
    );
    expect(Math.round((numerator / denominator) * 10000) / 100).toBe(93.37);
  });

  it("dominant provider: audit distribution, definition, and known localities", () => {
    const descriptor = regionDatasetById(pack, "dominant-provider");
    expect(descriptor.thresholds).toEqual([75, 90, 97, 99.5]);
    expect(descriptor.title).toContain("wired 100/20");
    expect(descriptor.tableSourceNote).toContain("Reach is not subscribers");
    expect(descriptor.tableSourceNote).toContain("Cox (now Spectrum)");
    expect(descriptor.tableSourceNote).toContain("August 20, 2026");
    const dataset = loadDataset(descriptor.file);
    const counts = new Array<number>(5).fill(0);
    const values = dataset.regions.map((r) => r.value).sort((a, b) => a - b);
    for (const row of dataset.regions) counts[valueBin(row.value, descriptor.thresholds)]! += 1;
    expect(counts).toEqual([32, 30, 12, 27, 32]);
    expect(values[0]).toBe(48.09);
    expect(values[66]).toBe(92.94);
    expect(values[132]).toBe(100);
    const craig = dataset.regions.find((r) => r.slug === "craig-county")!;
    expect(craig.value).toBe(85.56);
    expect(craig.context.dominant_provider).toBe("RiverStreet");
    expect(craig.context.single_brand_share_pct).toBe(100);
    const scott = dataset.regions.find((r) => r.slug === "scott-county")!;
    expect(scott.value).toBe(99.72);
    expect(scott.context.dominant_provider).toBe("MountaiNet + Scott County Telephone Coop");
    const spotsylvania = dataset.regions.find((r) => r.slug === "spotsylvania-county")!;
    expect(spotsylvania.value).toBe(91.3);
    expect(spotsylvania.context.dominant_provider).toBe("Xfinity");
    expect(spotsylvania.context.cable_only_share_pct).toBe(26.16);
    expect(spotsylvania.context.single_brand_share_pct).toBe(31.31);
    expect(dataset.regions.filter((r) => r.context.dominant_provider === "Cox (now Spectrum)")).toHaveLength(15);
    expect(dataset.regions.some((r) => r.context.dominant_provider === "Cox")).toBe(false);
  });

  it("electric territory: audit distribution, definition, and known localities", () => {
    const descriptor = regionDatasetById(pack, "electric-territory");
    expect(descriptor.thresholds).toEqual([10, 50, 75, 90]);
    expect(descriptor.title).toBe("Cooperative and municipal electric territory");
    expect(descriptor.tableSourceNote).toContain("Service territory is not pole ownership");
    expect(descriptor.tableSourceNote).toContain("98.686 percent");
    expect(descriptor.tableSourceNote).toContain("56-466.1");
    expect(descriptor.tableSourceNote).toContain("20.74 percent");
    const dataset = loadDataset(descriptor.file);
    const counts = new Array<number>(5).fill(0);
    const values = dataset.regions.map((r) => r.value).sort((a, b) => a - b);
    for (const row of dataset.regions) counts[valueBin(row.value, descriptor.thresholds)]! += 1;
    expect(counts).toEqual([52, 20, 25, 15, 21]);
    expect(values[0]).toBe(0);
    expect(values[66]).toBe(43.876);
    expect(values[132]).toBe(100);
    expect(dataset.regions.filter((r) => r.value > 50)).toHaveLength(61);
    const spotsylvania = dataset.regions.find((r) => r.slug === "spotsylvania-county")!;
    expect(spotsylvania.value).toBe(81.105);
    expect(spotsylvania.context.largest_utility).toBe("Rappahannock Electric Cooperative");
    expect(spotsylvania.context.cooperative_share_pct).toBe(81.106);
    expect(spotsylvania.context.investor_share_pct).toBe(18.895);
    expect(spotsylvania.context.largest_utility_share_pct).toBe(81.098);
    const craig = dataset.regions.find((r) => r.slug === "craig-county")!;
    expect(craig.value).toBe(90.62);
    expect(craig.context.largest_utility).toBe("Craig-Botetourt Electric Cooperative");
  });

  it("validateRegionJoin catches drift", () => {
    const geometry = loadGeometry(pack.geometryFile);
    const dataset = loadDataset(regionDatasetById(pack, "sales-tax").file);
    const broken: RegionDatasetFile = {
      ...dataset,
      regions: dataset.regions.slice(1),
      noData: [{ id: "99999", slug: "nowhere", name: "Nowhere" }],
    };
    const problems = validateRegionJoin(geometry, broken);
    expect(problems.length).toBeGreaterThanOrEqual(2);
  });
});

describe("region markers and interstate overlay", () => {
  const pack = REGION_PACKS[0]!;

  it("capital + context markers are descriptor data", () => {
    expect(pack.markers?.map((m) => [m.name, m.kind])).toEqual([
      ["Richmond", "capital"],
      ["Washington, DC", "context"],
    ]);
    expect(pack.markers?.[0]?.localitySlug).toBe("richmond-city");
  });

  it("committed overlay validates: routes, shields, metadata", () => {
    const overlayDescriptor = pack.overlays?.[0];
    expect(overlayDescriptor?.id).toBe("interstates");
    const overlay = JSON.parse(
      readFileSync(join(ROOT, "public/data/regions", overlayDescriptor!.file), "utf8"),
    ) as RegionOverlayFile;
    expect(validateRegionOverlay(overlay)).toEqual([]);
    expect(overlay.metadata.pack).toBe(pack.id);
    expect(overlay.metadata.license).toContain("Public domain");
    const routes = overlay.routes.map((r) => r.route);
    for (const main of ["64", "66", "77", "81", "85", "95"]) {
      expect(routes).toContain(main);
      expect(overlay.shields.some((sh) => sh.route === main && sh.tier === 1)).toBe(true);
    }
    // Every shield sits on its route (builder snapped it): nearest
    // route vertex within ~0.035 degrees (snap is to segments).
    for (const shield of overlay.shields) {
      const route = overlay.routes.find((r) => r.route === shield.route)!;
      const nearest = Math.min(
        ...route.lines.flatMap((line) =>
          line.map(([lon, lat]) => Math.hypot(lon - shield.lon, lat - shield.lat)),
        ),
      );
      expect(nearest).toBeLessThan(0.035);
    }
  });

  it("builder overlay validation fails loud on drift", async () => {
    // @ts-expect-error plain .mjs build script, no type declarations
    const builder = await import("../scripts/build-region-packs.mjs");
    const config = { id: "test-pack" };
    const overlay = {
      id: "interstates",
      routeProperty: "route",
      metadata: { title: "t", source: "s", sourceUrl: "u", license: "l", note: "n" },
      shields: [{ route: "95", lon: -77.4, lat: 38.3, tier: 1 }],
    };
    const geojson = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { route: "95" },
          geometry: { type: "LineString", coordinates: [[-77.5, 38.2], [-77.3, 38.4]] },
        },
      ],
    };
    const built = builder.buildOverlay(config, overlay, geojson);
    expect(built.routes).toHaveLength(1);
    expect(built.shields[0].route).toBe("95");
    // Shield for a route with no geometry fails.
    expect(() =>
      builder.buildOverlay(
        config,
        { ...overlay, shields: [{ route: "64", lon: -78, lat: 38, tier: 1 }] },
        geojson,
      ),
    ).toThrow();
    // Anchor far from its route fails instead of floating.
    expect(() =>
      builder.buildOverlay(
        config,
        { ...overlay, shields: [{ route: "95", lon: -70, lat: 40, tier: 1 }] },
        geojson,
      ),
    ).toThrow();
    const snapped = builder.nearestOnLines([[[-77.5, 38.2], [-77.3, 38.4]]], [-77.4, 38.3]);
    expect(snapped.distance).toBeLessThan(0.01);
  });
});

describe("neighboring-state context layer", () => {
  const pack = REGION_PACKS[0]!;

  it("descriptor carries context file, labels, zoom-out bounds, Census source", () => {
    expect(pack.context?.file).toBe("virginia-context.json");
    expect(pack.context?.labels.map((l) => l.name)).toEqual([
      "MARYLAND",
      "WEST VIRGINIA",
      "KENTUCKY",
      "TENNESSEE",
      "NORTH CAROLINA",
      "PENNSYLVANIA",
      "OHIO",
      "DELAWARE",
      "SOUTH CAROLINA",
      "GEORGIA",
      "INDIANA",
    ]);
    // NC/TN anchors sit in the visible slice at Virginia fit framing
    // (v0.3.3: they were drawn but unlabeled in frame before).
    const bounds = pack.context!.zoomOutBounds!;
    expect(bounds).toEqual([-86, 33.8, -73.8, 41.2]);
    for (const label of pack.context!.labels) {
      expect(Number.isFinite(label.lon)).toBe(true);
      expect(Number.isFinite(label.lat)).toBe(true);
      expect(label.lon).toBeGreaterThanOrEqual(bounds[0]);
      expect(label.lon).toBeLessThanOrEqual(bounds[2]);
      expect(label.lat).toBeGreaterThanOrEqual(bounds[1]);
      expect(label.lat).toBeLessThanOrEqual(bounds[3]);
    }
    expect(pack.context?.source.name).toContain("cb_2025_us_state_500k");
    expect(pack.context?.source.license).toContain("Public domain");
  });

  it("committed context validates: fifteen surrounding states, metadata honest", () => {
    const context = JSON.parse(
      readFileSync(join(ROOT, "public/data/regions", pack.context!.file), "utf8"),
    ) as RegionContextFile;
    expect(validateRegionContext(context)).toEqual([]);
    // Every state intersecting the fit viewport / zoom-out extent:
    // AL DE DC GA IN KY MD NJ NY NC OH PA SC TN WV.
    expect(context.features.map((f) => f.properties.id).sort()).toEqual([
      "01",
      "10",
      "11",
      "13",
      "18",
      "21",
      "24",
      "34",
      "36",
      "37",
      "39",
      "42",
      "45",
      "47",
      "54",
    ]);
    expect(context.metadata.zoomOutBounds).toEqual([-86, 33.8, -73.8, 41.2]);
    expect(context.metadata.pack).toBe(pack.id);
    expect(context.metadata.license).toContain("Public domain");
    // Context is orientation only: no slug/value keys to pick or join.
    for (const feature of context.features) {
      expect(Object.keys(feature.properties).sort()).toEqual(["id", "name"]);
    }
  });

  it("context fill sits visually below the lowest choropleth bin", () => {
    // Palette values in GlobeEngine; dark context darker than the
    // lowest dark bin, light context paler than the lowest light bin.
    expect(relativeLuminance("#0e1319")).toBeLessThan(relativeLuminance(RAMPS.dark[0]!));
    expect(relativeLuminance("#f4f5f7")).toBeGreaterThan(relativeLuminance(RAMPS.light[0]!));
    // And still distinguishable from the page background.
    expect(relativeLuminance("#0e1319")).toBeGreaterThan(relativeLuminance("#000000"));
    expect(relativeLuminance("#f4f5f7")).toBeLessThan(relativeLuminance("#ffffff"));
  });

  it("builder context validation fails loud on drift", async () => {
    // @ts-expect-error plain .mjs build script, no type declarations
    const builder = await import("../scripts/build-region-packs.mjs");
    const config = { id: "test-pack" };
    const context = {
      idProperty: "geoid",
      nameProperty: "name",
      expected: ["24"],
      metadata: { title: "t", source: "s", sourceUrl: "u", license: "l", note: "n" },
    };
    const square = [
      [-77, 38],
      [-76, 38],
      [-76, 39],
      [-77, 39],
      [-77, 38],
    ];
    const geojson = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { geoid: "24", name: "Maryland" },
          geometry: { type: "Polygon", coordinates: [square] },
        },
      ],
    };
    const built = builder.buildContext(config, context, geojson);
    expect(built.features).toHaveLength(1);
    expect(built.metadata.featureCount).toBe(1);
    // Zoom-out bounds validate and ride into metadata (v0.3.3).
    const withBounds = builder.buildContext(
      config,
      { ...context, zoomOutBounds: [-80, 36, -74, 41] },
      geojson,
    );
    expect(withBounds.metadata.zoomOutBounds).toEqual([-80, 36, -74, 41]);
    expect(() =>
      builder.buildContext(config, { ...context, zoomOutBounds: [-74, 36, -80, 41] }, geojson),
    ).toThrow();
    expect(() =>
      builder.buildContext(config, { ...context, zoomOutBounds: [-80, 41, -74, 36] }, geojson),
    ).toThrow();
    // A context feature outside the extent fails (it fills nothing).
    expect(() =>
      builder.buildContext(config, { ...context, zoomOutBounds: [-70, 36, -66, 41] }, geojson),
    ).toThrow();
    // Missing expected feature fails.
    expect(() =>
      builder.buildContext(config, { ...context, expected: ["24", "54"] }, geojson),
    ).toThrow();
    // Duplicate id fails.
    expect(() =>
      builder.buildContext(config, context, {
        ...geojson,
        features: [...geojson.features, ...geojson.features],
      }),
    ).toThrow();
    // Non-polygon fails.
    expect(() =>
      builder.buildContext(config, context, {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { geoid: "24", name: "Maryland" },
            geometry: { type: "LineString", coordinates: [[-77, 38], [-76, 39]] },
          },
        ],
      }),
    ).toThrow();
  });
});
