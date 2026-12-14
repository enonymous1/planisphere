import { geoEqualEarthRaw, geoOrthographicRaw } from "d3-geo";
import { describe, expect, it } from "vitest";
import {
  cameraPathPoint,
  clipAngleForMorph,
  createMorphProjection,
  EQUAL_EARTH_Y_EXTENT,
  easeInOutCubic,
  fadeWindow,
  fitScaleForUnitBounds,
  interpolatedRaw,
  interpolateLogScale,
  regionZoomFloor,
} from "../src/lib/projection";

describe("projection interpolation endpoints", () => {
  it("t=0 is exactly orthographic", () => {
    const raw = interpolatedRaw(0);
    for (const [lambda, phi] of [[0, 0], [0.5, 0.3], [-1.2, -0.4], [1.5, 1.0]] as const) {
      expect(raw(lambda, phi)).toEqual(geoOrthographicRaw(lambda, phi));
    }
  });

  it("t=1 is exactly normalized Equal Earth", () => {
    const raw = interpolatedRaw(1);
    for (const [lambda, phi] of [[0, 0], [0.5, 0.3], [-1.2, -0.4], [3.0, 0.9]] as const) {
      const [ex, ey] = geoEqualEarthRaw(lambda, phi);
      expect(raw(lambda, phi)).toEqual([
        ex / EQUAL_EARTH_Y_EXTENT,
        ey / EQUAL_EARTH_Y_EXTENT,
      ]);
    }
  });

  it("midpoint lies between the endpoints", () => {
    const lambda = 1.0;
    const phi = 0.4;
    const start = interpolatedRaw(0)(lambda, phi);
    const mid = interpolatedRaw(0.5)(lambda, phi);
    const end = interpolatedRaw(1)(lambda, phi);
    expect(mid[0]).toBeCloseTo((start[0] + end[0]) / 2, 10);
    expect(mid[1]).toBeCloseTo((start[1] + end[1]) / 2, 10);
  });

  it("clamps t outside [0,1]", () => {
    expect(interpolatedRaw(-2)(0.3, 0.2)).toEqual(interpolatedRaw(0)(0.3, 0.2));
    expect(interpolatedRaw(5)(0.3, 0.2)).toEqual(interpolatedRaw(1)(0.3, 0.2));
  });

  it("clip angle goes 90 (globe) to ~180 (flat)", () => {
    expect(clipAngleForMorph(0)).toBe(90);
    expect(clipAngleForMorph(1)).toBeCloseTo(179.9, 10);
    expect(clipAngleForMorph(0.5)).toBeGreaterThan(90);
    expect(clipAngleForMorph(0.5)).toBeLessThan(179.9);
  });

  it("projection inverts its own output at both endpoints", () => {
    for (const t of [0, 0.5, 1]) {
      const projection = createMorphProjection(t);
      projection.scale(200).translate([400, 300]).rotate([20, -10, 0]);
      const point = projection([-30, 25]);
      expect(point).not.toBeNull();
      const back = projection.invert!(point!);
      expect(back?.[0]).toBeCloseTo(-30, 4);
      expect(back?.[1]).toBeCloseTo(25, 4);
    }
  });
});

describe("easing and scale interpolation", () => {
  it("easeInOutCubic endpoints and midpoint", () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 10);
  });

  it("log scale interpolation is geometric", () => {
    expect(interpolateLogScale(100, 400, 0)).toBeCloseTo(100, 10);
    expect(interpolateLogScale(100, 400, 1)).toBeCloseTo(400, 10);
    expect(interpolateLogScale(100, 400, 0.5)).toBeCloseTo(200, 10);
  });
});

describe("drill camera path", () => {
  it("pans center parent -> pack while log-zooming, monotonic", () => {
    const from = { center: [-103.6, 44.7] as const, scale: 512 };
    const to = { center: [-78.5, 37.8] as const, scale: 11298 };
    let lastScale = 0;
    let lastLon = -Infinity;
    for (let i = 0; i <= 10; i += 1) {
      const point = cameraPathPoint(from, to, i / 10);
      expect(point.scale).toBeGreaterThan(lastScale);
      expect(point.center[0]).toBeGreaterThan(lastLon);
      // Center stays in the parent->pack corridor the whole way.
      expect(point.center[0]).toBeGreaterThanOrEqual(-103.6);
      expect(point.center[0]).toBeLessThanOrEqual(-78.5 + 1e-9);
      expect(point.center[1]).toBeGreaterThanOrEqual(37.8);
      expect(point.center[1]).toBeLessThanOrEqual(44.7);
      lastScale = point.scale;
      lastLon = point.center[0];
    }
    expect(cameraPathPoint(from, to, 0).center).toEqual([-103.6, 44.7]);
    expect(cameraPathPoint(from, to, 0).scale).toBeCloseTo(512, 6);
    expect(cameraPathPoint(from, to, 1).scale).toBeCloseTo(11298, 6);
  });

  it("longitude takes the shortest arc across the antimeridian", () => {
    const point = cameraPathPoint(
      { center: [170, 60], scale: 100 },
      { center: [-170, 60], scale: 400 },
      0.5,
    );
    expect(Math.abs(point.center[0])).toBeCloseTo(180, 6);
  });

  it("fadeWindow ramps smoothly inside its window only", () => {
    expect(fadeWindow(0, 0.45, 1)).toBe(0);
    expect(fadeWindow(0.45, 0.45, 1)).toBe(0);
    expect(fadeWindow(0.725, 0.45, 1)).toBeCloseTo(0.5, 6);
    expect(fadeWindow(1, 0.45, 1)).toBe(1);
  });
});

describe("region zoom-out tier math (v0.3.3)", () => {
  it("fitScaleForUnitBounds fits the tighter axis with padding fractions", () => {
    // Unit box 0.2 x 0.1 in 1440x900 at 0.94/0.88: width allows
    // 6768, height allows 7920, so width rules.
    expect(
      fitScaleForUnitBounds([[-0.1, -0.05], [0.1, 0.05]], { width: 1440, height: 900 }, 0.94, 0.88),
    ).toBeCloseTo(6768, 6);
    // Tall box: height rules.
    expect(
      fitScaleForUnitBounds([[-0.05, -0.1], [0.05, 0.1]], { width: 1440, height: 900 }, 0.94, 0.88),
    ).toBeCloseTo(3960, 6);
  });

  it("regionZoomFloor is the context/pack fit ratio, clamped sane", () => {
    // Virginia-scale numbers: pack fit ~11298, context extent fit
    // ~5700 at 1440x900, so the floor sits near half of fit zoom.
    expect(regionZoomFloor(11298, 5700)).toBeCloseTo(0.5045, 3);
    expect(regionZoomFloor(11298, null)).toBe(1);
    expect(regionZoomFloor(11298, 20000)).toBe(1);
    expect(regionZoomFloor(11298, 10)).toBe(0.05);
    expect(regionZoomFloor(0, 5700)).toBe(1);
  });
});
