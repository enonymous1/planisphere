import { geoOrthographic } from "d3-geo";
import { describe, expect, it } from "vitest";
import type { Rotation } from "../src/lib/types";
import {
  cartesian,
  deltaQuaternion,
  multiply,
  normalize,
  quaternionFromRotation,
  rotationFromQuaternion,
  slerp,
} from "../src/lib/versor";

describe("versor math", () => {
  it("cartesian returns unit vectors", () => {
    for (const point of [[0, 0], [90, 0], [-45, 60], [180, -30]] as const) {
      const v = cartesian(point);
      expect(Math.hypot(...v)).toBeCloseTo(1, 10);
    }
    expect(cartesian([0, 0])).toEqual([1, 0, 0]);
    expect(cartesian([0, 90])[2]).toBeCloseTo(1, 10);
  });

  it("rotation -> quaternion -> rotation round-trips", () => {
    for (const rotation of [
      [0, 0, 0],
      [20, -18, 0],
      [-100, 40, 0],
      [170, -60, 0],
      [10, 20, 30],
      [-100, 40, -25],
      [170, -60, 15],
      [0, 0, 45],
    ] as const) {
      const back = rotationFromQuaternion(quaternionFromRotation(rotation));
      expect(back[0]).toBeCloseTo(rotation[0], 6);
      expect(back[1]).toBeCloseTo(rotation[1], 6);
      expect(back[2]).toBeCloseTo(rotation[2], 6);
    }
  });

  it("identity quaternion is a no-op rotation", () => {
    expect(rotationFromQuaternion([1, 0, 0, 0])).toEqual([0, 0, 0]);
  });

  it("delta quaternion rotates one point to the other", () => {
    const a = cartesian([0, 0]);
    const b = cartesian([90, 0]);
    const q = deltaQuaternion(a, b);
    // Rotating by q should be a 90 degree turn: |angle| = pi/2.
    expect(2 * Math.acos(Math.abs(q[0]))).toBeCloseTo(Math.PI / 2, 6);
    expect(Math.hypot(...q)).toBeCloseTo(1, 10);
  });

  it("delta of identical points is identity", () => {
    const v = cartesian([30, 40]);
    expect(deltaQuaternion(v, v)).toEqual([1, 0, 0, 0]);
  });

  it("multiply composes and stays normalized", () => {
    const q = multiply(
      quaternionFromRotation([30, 0, 0]),
      quaternionFromRotation([0, 20, 0]),
    );
    expect(Math.hypot(...q)).toBeCloseTo(1, 10);
  });

  it("slerp endpoints and midpoint", () => {
    const a = quaternionFromRotation([0, 0, 0]);
    const b = quaternionFromRotation([90, 0, 0]);
    expect(rotationFromQuaternion(slerp(a, b, 0))[0]).toBeCloseTo(0, 6);
    expect(rotationFromQuaternion(slerp(a, b, 1))[0]).toBeCloseTo(90, 6);
    expect(rotationFromQuaternion(slerp(a, b, 0.5))[0]).toBeCloseTo(45, 6);
  });

  it("slerp takes the short way across the sign flip", () => {
    const a = quaternionFromRotation([0, 0, 0]);
    const b = normalize([-1, 0.001, 0, 0]);
    const mid = slerp(a, b, 0.5);
    expect(Math.hypot(...mid)).toBeCloseTo(1, 10);
    expect(Math.abs(rotationFromQuaternion(mid)[1])).toBeLessThan(5);
  });
});

/**
 * The drag contract, checked against D3 itself rather than against our
 * own algebra: grab the sphere at one pixel, drag to another, and the
 * grabbed lon/lat must land on the pointer. Self-consistency tests
 * (round-trips, unit length) cannot catch a wrong axis convention —
 * v0.1.0 shipped exactly that bug (drag up moved land down) with every
 * versor test green. This simulation is the guard.
 */
describe("versor drag against d3-geo", () => {
  function drag(rotation: Rotation, from: [number, number], to: [number, number]) {
    const projection = geoOrthographic()
      .rotate([rotation[0], rotation[1], rotation[2]])
      .scale(400)
      .translate([600, 400]);
    const grabbed = projection.invert!(from)!;
    const target = projection.invert!(to)!;
    const delta = deltaQuaternion(
      cartesian([grabbed[0], grabbed[1]]),
      cartesian([target[0], target[1]]),
    );
    // Engine composition order: current rotation, then the drag delta.
    const next = multiply(quaternionFromRotation(rotation), delta);
    const rotated = geoOrthographic()
      .rotate([...rotationFromQuaternion(next)])
      .scale(400)
      .translate([600, 400]);
    return rotated([grabbed[0], grabbed[1]])!;
  }

  it("grabbed point lands on the pointer in every direction", () => {
    const center: [number, number] = [600, 400];
    const targets: [number, number][] = [
      [700, 400], // right
      [500, 400], // left
      [600, 300], // up
      [600, 500], // down
      [680, 320], // diagonal
      [520, 480],
    ];
    for (const rotation of [[100, -40, 0], [20, -18, 0], [-30, 25, 10]] as const) {
      for (const to of targets) {
        const landed = drag(rotation, center, to);
        expect(Math.hypot(landed[0] - to[0], landed[1] - to[1])).toBeLessThan(1);
      }
    }
  });

  it("off-center grabs track the pointer too", () => {
    const landed = drag([100, -40, 0], [500, 350], [620, 430]);
    expect(Math.hypot(landed[0] - 620, landed[1] - 430)).toBeLessThan(1);
  });
});
