import { describe, expect, it } from "vitest";
import {
  globeLabelCandidates,
  placeLabels,
  regionLabelCandidates,
  shortCountryName,
} from "../src/lib/labels";
import { readStoredThemeMode, resolveTheme, storeThemeMode } from "../src/lib/theme";
import { parseUrlState, serializeUrlState } from "../src/lib/urlState";

describe("theme mode", () => {
  it("defaults to auto and stores the mode, not the resolved theme", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(readStoredThemeMode(storage)).toBe("auto");
    storeThemeMode(storage, "dark");
    expect(readStoredThemeMode(storage)).toBe("dark");
    storeThemeMode(storage, "auto");
    expect(readStoredThemeMode(storage)).toBe("auto");
  });

  it("survives throwing storage and garbage values", () => {
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readStoredThemeMode(throwing)).toBe("auto");
    expect(() => storeThemeMode(throwing, "light")).not.toThrow();
    expect(readStoredThemeMode({ getItem: () => "purple" })).toBe("auto");
    expect(readStoredThemeMode(null)).toBe("auto");
  });

  it("auto follows the system, explicit modes win", () => {
    expect(resolveTheme("auto", true)).toBe("dark");
    expect(resolveTheme("auto", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("deep-link URL state", () => {
  it("parses view and country, padding numeric ids", () => {
    expect(parseUrlState("")).toEqual({ stage: "idle", countryId: null, datasetId: "density", regionId: null, localitySlug: null, regionDatasetId: "sales-tax" });
    expect(parseUrlState("?view=flat&country=840")).toEqual({
      stage: "flat",
      countryId: "840",
      datasetId: "density",
      regionId: null,
      localitySlug: null,
      regionDatasetId: "sales-tax",
    });
    expect(parseUrlState("?view=globe&country=4")).toEqual({
      stage: "globe",
      countryId: "004",
      datasetId: "density",
      regionId: null,
      localitySlug: null,
      regionDatasetId: "sales-tax",
    });
    expect(parseUrlState("?data=gdp&view=flat")).toEqual({
      stage: "flat",
      countryId: null,
      datasetId: "gdp",
      regionId: null,
      localitySlug: null,
      regionDatasetId: "sales-tax",
    });
  });

  it("rejects garbage", () => {
    expect(parseUrlState("?view=sideways&country=USA&data=banana")).toEqual({
      stage: "idle",
      countryId: null,
      datasetId: "density",
      regionId: null,
      localitySlug: null,
      regionDatasetId: "sales-tax",
    });
    expect(parseUrlState("?region=atlantis&locality=Bad_Slug&rdata=banana").stage).toBe("idle");
    expect(parseUrlState("?country=1234").countryId).toBeNull();
  });

  it("serializes round-trip, idle is empty", () => {
    const base = { regionId: null, localitySlug: null, regionDatasetId: "sales-tax" as const };
    expect(serializeUrlState({ stage: "idle", countryId: null, datasetId: "density", ...base })).toBe("");
    expect(serializeUrlState({ stage: "idle", countryId: null, datasetId: "gdp", ...base })).toBe(
      "?data=gdp",
    );
    const state = { stage: "flat" as const, countryId: "250", datasetId: "gdp" as const, ...base };
    expect(parseUrlState(serializeUrlState(state))).toEqual(state);
  });

  it("region deep links round-trip and imply the parent country", () => {
    const parsed = parseUrlState("?region=virginia&locality=spotsylvania-county&rdata=make-it");
    expect(parsed).toEqual({
      stage: "region",
      countryId: "840",
      datasetId: "density",
      regionId: "virginia",
      localitySlug: "spotsylvania-county",
      regionDatasetId: "make-it",
    });
    expect(serializeUrlState(parsed)).toBe(
      "?region=virginia&locality=spotsylvania-county&rdata=make-it",
    );
    expect(parseUrlState(serializeUrlState(parsed))).toEqual(parsed);
    expect(serializeUrlState(parseUrlState("?region=virginia"))).toBe("?region=virginia");
    const broadband = parseUrlState("?region=virginia&rdata=broadband");
    expect(broadband.stage).toBe("region");
    expect(broadband.regionDatasetId).toBe("broadband");
    expect(serializeUrlState(broadband)).toBe("?region=virginia&rdata=broadband");
    const provider = parseUrlState("?region=virginia&rdata=dominant-provider");
    expect(provider.regionDatasetId).toBe("dominant-provider");
    expect(serializeUrlState(provider)).toBe("?region=virginia&rdata=dominant-provider");
    const territory = parseUrlState("?region=virginia&rdata=electric-territory");
    expect(territory.regionDatasetId).toBe("electric-territory");
    expect(serializeUrlState(territory)).toBe("?region=virginia&rdata=electric-territory");
  });
});

describe("label placement", () => {
  const measure = (text: string, fontSize: number) => text.length * fontSize * 0.6;

  it("higher priority wins collisions", () => {
    const placed = placeLabels(
      [
        { text: "Small", x: 100, y: 100, priority: 1, fontSize: 11, alpha: 1 },
        { text: "Bigland", x: 104, y: 102, priority: 10, fontSize: 11, alpha: 1 },
        { text: "Faraway", x: 400, y: 300, priority: 1, fontSize: 11, alpha: 1 },
      ],
      measure,
    );
    expect(placed.map((p) => p.text)).toEqual(["Bigland", "Faraway"]);
  });

  it("respects the label cap", () => {
    const candidates = Array.from({ length: 100 }, (_, i) => ({
      text: `C${i}`,
      x: i * 100,
      y: 0,
      priority: 100 - i,
      fontSize: 11,
      alpha: 1,
    }));
    expect(placeLabels(candidates, measure, 10)).toHaveLength(10);
  });
});

describe("globe country labels", () => {
  const measure = (text: string, fontSize: number) => text.length * fontSize * 0.55;
  const project = (lonLat: readonly [number, number]): [number, number] => [
    600 + lonLat[0] * 3,
    400 - lonLat[1] * 3,
  ];
  const options = {
    scale: 340,
    minArea: 0.0035,
    fontSize: 11,
    fade: 1,
    measure,
    viewport: { width: 1200, height: 800 },
  };

  it("front-facing only, limb fade, area floor", () => {
    const candidates = globeLabelCandidates(
      [
        { name: "Centerland", centroid: [0, 0], area: 0.02 },
        { name: "Backside", centroid: [170, 0], area: 0.02 },
        { name: "Limbia", centroid: [75, 0], area: 0.02 },
        { name: "Tiny", centroid: [5, 5], area: 0.0001 },
      ],
      [0, 0],
      project,
      options,
    );
    const names = candidates.map((c) => c.text);
    expect(names).toContain("Centerland");
    expect(names).not.toContain("Backside");
    expect(names).not.toContain("Tiny");
    const limb = candidates.find((c) => c.text === "Limbia");
    const center = candidates.find((c) => c.text === "Centerland");
    expect(center?.alpha).toBe(1);
    if (limb) expect(limb.alpha).toBeLessThan(0.6);
  });

  it("label must roughly fit the country footprint", () => {
    const candidates = globeLabelCandidates(
      [{ name: "A Very Long Country Name Indeed", centroid: [0, 0], area: 0.004 }],
      [0, 0],
      project,
      options,
    );
    expect(candidates).toEqual([]);
  });

  it("short names for globe labels", () => {
    expect(shortCountryName("United States of America")).toBe("United States");
    expect(shortCountryName("France")).toBe("France");
  });
});

describe("region locality labels", () => {
  const measure = (text: string, fontSize: number) => text.length * fontSize * 0.52;
  const project = (lonLat: readonly [number, number]): [number, number] => [
    720 + lonLat[0] * 10,
    450 - lonLat[1] * 10,
  ];
  const regions = [
    { slug: "big-county", name: "Big County", centroid: [0, 0] as const, area: 0.00006 },
    { slug: "mid-county", name: "Mid County", centroid: [10, 0] as const, area: 0.00002 },
    { slug: "tiny-city", name: "Tiny City", centroid: [20, 0] as const, area: 0.000001 },
  ];
  const options = {
    scale: 11298,
    zoom: 1,
    fontSize: 10.5,
    alpha: 1,
    measure,
    viewport: { width: 1440, height: 900 },
  };

  it("footprint eligibility admits mid-size localities the area floor missed", () => {
    const names = regionLabelCandidates(regions, project, options).map((c) => c.text);
    expect(names).toContain("Big");
    expect(names).toContain("Mid"); // area 2e-5 < old 4e-5 floor, footprint fits
    expect(names).not.toContain("Tiny");
  });

  it("area floor keeps the largest labeled at phone fit scale", () => {
    const names = regionLabelCandidates(regions, project, { ...options, scale: 3060 }).map(
      (c) => c.text,
    );
    expect(names).toEqual(["Big"]);
  });

  it("selected/hovered localities are forced at top priority", () => {
    const candidates = regionLabelCandidates(regions, project, {
      ...options,
      forcedSlugs: new Set(["tiny-city"]),
    });
    const tiny = candidates.find((c) => c.text === "Tiny");
    expect(tiny).toBeDefined();
    expect(tiny!.priority).toBeGreaterThan(1e8);
    const placed = placeLabels(
      [
        ...candidates,
        { text: "Marker", x: tiny!.x + 10, y: tiny!.y, priority: 1e8, fontSize: 11.5, alpha: 1 },
      ],
      measure,
    );
    expect(placed.map((p) => p.text)).toContain("Tiny");
  });

  it("within-bounds tier: label fits projected bounds around centroid", () => {
    // project() maps 1 degree = 10px. Bounds 12 degrees wide = 120px
    // room; "Fits" at 10.5px measures ~22px. Bounds 1 degree wide
    // gives 10px room: same name cannot fit within bounds.
    const wide = {
      slug: "fits-county",
      name: "Fits County",
      centroid: [0, 0] as const,
      area: 0.000001,
      bounds: [[-6, -2], [6, 2]] as const,
    };
    const narrow = {
      slug: "spills-county",
      name: "Spills County",
      centroid: [20, 0] as const,
      area: 0.000001,
      bounds: [[19.5, -2], [20.5, 2]] as const,
    };
    const candidates = regionLabelCandidates([wide, narrow], project, options);
    const fits = candidates.find((c) => c.text === "Fits");
    expect(fits?.tier).toBe("within");
    expect(fits!.priority).toBeGreaterThan(1e6);
    // Spills is neither within bounds nor footprint/floor eligible.
    expect(candidates.find((c) => c.text === "Spills")).toBeUndefined();
  });

  it("within-bounds label is never suppressed by an overflow label", () => {
    const within = {
      slug: "fits-county",
      name: "Fits County",
      centroid: [0, 0] as const,
      area: 0.000001,
      bounds: [[-6, -2], [6, 2]] as const,
    };
    // Huge area (overflow tier, top area priority) at nearly the
    // same spot, but bounds too narrow for its name.
    const overflow = {
      slug: "huge-county",
      name: "Huge County",
      centroid: [0.5, 0] as const,
      area: 0.001,
      bounds: [[0, -2], [1, 2]] as const,
    };
    const candidates = regionLabelCandidates([overflow, within], project, options);
    expect(candidates.find((c) => c.text === "Huge")?.tier).toBe("overflow");
    const placed = placeLabels(candidates, measure);
    expect(placed.map((p) => p.text)).toContain("Fits");
    expect(placed.map((p) => p.text)).not.toContain("Huge");
  });

  it("font never shrinks below 10px to force a fit", () => {
    const candidates = regionLabelCandidates(regions, project, { ...options, fontSize: 7 });
    for (const candidate of candidates) expect(candidate.fontSize).toBe(10);
  });

  it("right-anchored labels collide on their true box", () => {
    const placed = placeLabels(
      [
        { text: "Marker", x: 500, y: 100, priority: 10, fontSize: 11, alpha: 1, anchor: "right" },
        { text: "Lefty", x: 470, y: 100, priority: 1, fontSize: 11, alpha: 1 },
        { text: "Righty", x: 560, y: 100, priority: 1, fontSize: 11, alpha: 1 },
      ],
      measure,
    );
    expect(placed.map((p) => p.text)).toEqual(["Marker", "Righty"]);
  });
});
