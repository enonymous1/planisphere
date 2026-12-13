import { describe, expect, it } from "vitest";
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
    for (const rotation of [[0, 0, 0], [20, -18, 0], [-100, 40, 0], [170, -60, 0]] as const) {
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
