import { geoOrthographic } from "d3-geo";
import { describe, expect, it } from "vitest";
import {
  accumulateTwist,
  capInertiaDelta,
  clampPointToDisc,
  limitQuaternionStep,
  MAX_GLOBE_SPIN_RAD_PER_SEC,
  maxSpinStep,
  pinchGeometry,
  quaternionAngle,
  refillSpinBudget,
  rollQuaternion,
  TWIST_DEADBAND_RAD,
  twistAngleDelta,
} from "../src/lib/gestures";
import {
  conjugate,
  multiply,
  quaternionFromRotation,
  rotationFromQuaternion,
} from "../src/lib/versor";

/**
 * v0.3.4 gesture math: spin cap + two-finger twist. Justin's report
 * was the globe spinning far too fast when/after dragging beyond the
 * perimeter on touch — measured before the fix, the morph
 * projection's numeric inverse beyond the disc jumped the rotation
 * by hundreds of degrees per 16ms move step. These tests pin the
 * bounds so that cannot come back, and pin the twist sign against
 * D3 itself (clockwise fingers must roll the globe clockwise).
 */

describe("spin cap", () => {
  it("maxSpinStep is the cap times dt, floored/capped dt", () => {
    // One frame at the ceiling: 8 rad/s * 16.7ms.
    expect(maxSpinStep(16.7)).toBeCloseTo(
      (MAX_GLOBE_SPIN_RAD_PER_SEC * 16.7) / 1000,
      12,
    );
    // Sub-frame dt still gets a frame of allowance (single jump move).
    expect(maxSpinStep(0)).toBeCloseTo(maxSpinStep(16.7), 12);
    // A long hold cannot lurch: dt capped at 50ms.
    expect(maxSpinStep(5000)).toBeCloseTo(
      (MAX_GLOBE_SPIN_RAD_PER_SEC * 50) / 1000,
      12,
    );
    expect(maxSpinStep(33.4)).toBeCloseTo(2 * maxSpinStep(16.7), 12);
  });

  it("spin budget refills at the ceiling rate, capped at one frame", () => {
    const frame = maxSpinStep(16.7);
    // Spent budget refills by elapsed time only: 8ms at 120Hz touch
    // delivery earns half a frame, so the rate cannot double.
    expect(refillSpinBudget(0, 8)).toBeCloseTo(
      (MAX_GLOBE_SPIN_RAD_PER_SEC * 8) / 1000,
      12,
    );
    expect(refillSpinBudget(0, 16.7)).toBeCloseTo(frame, 12);
    // A long hold does not bank a lurch.
    expect(refillSpinBudget(frame, 5000)).toBeCloseTo(frame, 12);
    expect(refillSpinBudget(0.05, 0)).toBeCloseTo(0.05, 12);
  });

  it("limitQuaternionStep bounds the step angle, exact below cap", () => {
    const from = quaternionFromRotation([20, -18, 0]);
    const far = quaternionFromRotation([170, 40, 30]);
    const budget = maxSpinStep(16.7);
    const limited = limitQuaternionStep(from, far, budget);
    const step = quaternionAngle(multiply(conjugate(from), limited));
    expect(step).toBeCloseTo(budget, 9);
    // Below budget the target passes through untouched (exact
    // in-disc drag tracking is the v0.1.1 contract).
    const near = quaternionFromRotation([23, -17, 0]);
    expect(limitQuaternionStep(from, near, budget)).toBe(near);
  });

  it("capInertiaDelta bounds release speed to the same ceiling", () => {
    const wild = quaternionFromRotation([120, 0, 0]); // 120° per frame
    const capped = capInertiaDelta(wild);
    expect(quaternionAngle(capped)).toBeCloseTo(
      (MAX_GLOBE_SPIN_RAD_PER_SEC * 16.7) / 1000,
      9,
    );
    const gentle = quaternionFromRotation([2, 0, 0]);
    expect(capInertiaDelta(gentle)).toBe(gentle);
  });

  it("clampPointToDisc pulls beyond-limb points to the perimeter", () => {
    const center: [number, number] = [600, 400];
    // Inside: untouched.
    expect(clampPointToDisc([650, 420], center, 160)).toEqual([650, 420]);
    // Beyond right: on the limb, direction preserved.
    expect(clampPointToDisc([1100, 400], center, 160)).toEqual([760, 400]);
    // Diagonal beyond: scaled onto the circle.
    const [x, y] = clampPointToDisc([600 + 300, 400 + 400], center, 160);
    expect(Math.hypot(x - 600, y - 400)).toBeCloseTo(160, 9);
    expect((x - 600) / (y - 400)).toBeCloseTo(300 / 400, 9);
    // Center itself is safe.
    expect(clampPointToDisc([600, 400], center, 160)).toEqual([600, 400]);
  });
});

describe("two-finger twist", () => {
  it("pinchGeometry reports distance, clockwise angle, centroid", () => {
    const g = pinchGeometry({ x: 500, y: 400 }, { x: 700, y: 400 });
    expect(g.distance).toBe(200);
    expect(g.angle).toBe(0);
    expect(g.centroid).toEqual([600, 400]);
    // b below a in screen coords (y down) is a clockwise quarter turn.
    const down = pinchGeometry({ x: 600, y: 300 }, { x: 600, y: 500 });
    expect(down.angle).toBeCloseTo(Math.PI / 2, 12);
  });

  it("twistAngleDelta unwraps across the +-pi seam", () => {
    const deg = Math.PI / 180;
    expect(twistAngleDelta(170 * deg, -170 * deg)).toBeCloseTo(20 * deg, 12);
    expect(twistAngleDelta(-170 * deg, 170 * deg)).toBeCloseTo(-20 * deg, 12);
    expect(twistAngleDelta(10 * deg, 40 * deg)).toBeCloseTo(30 * deg, 12);
  });

  it("deadband accumulates slow twist and cancels jitter", () => {
    let residual = 0;
    let applied = 0;
    for (let i = 0; i < 5; i += 1) {
      const result = accumulateTwist(residual, TWIST_DEADBAND_RAD / 2);
      residual = result.residual;
      applied += result.apply;
    }
    // 2.5 deadbands of slow twist: applied in chunks, none lost.
    expect(applied + residual).toBeCloseTo(2.5 * TWIST_DEADBAND_RAD, 12);
    expect(applied).toBeGreaterThan(0);
    // Jitter that reverses itself never applies.
    const jitter = accumulateTwist(
      accumulateTwist(0, TWIST_DEADBAND_RAD / 2).residual,
      -TWIST_DEADBAND_RAD / 2,
    );
    expect(jitter.apply).toBe(0);
    expect(jitter.residual).toBe(0);
  });

  it("clockwise twist decreases gamma; land rolls clockwise on screen", () => {
    const start = quaternionFromRotation([20, -18, 0]);
    const rolled = rollQuaternion(start, Math.PI / 6); // 30° clockwise
    const [lambda, phi, gamma] = rotationFromQuaternion(rolled);
    expect(lambda).toBeCloseTo(20, 6);
    expect(phi).toBeCloseTo(-18, 6);
    expect(gamma).toBeCloseTo(-30, 6);

    // Against D3 itself: a point east of center must move down
    // (clockwise) after a clockwise twist, north point moves right.
    const project = (rotation: [number, number, number], lonLat: [number, number]) =>
      geoOrthographic().rotate(rotation).scale(400).translate([600, 400])(lonLat)!;
    const center: [number, number] = [-20, 18];
    const east: [number, number] = [20, 18];
    const north: [number, number] = [-20, 58];
    const beforeEast = project([20, -18, 0], east);
    const afterEast = project([lambda, phi, gamma], east);
    const beforeNorth = project([20, -18, 0], north);
    const afterNorth = project([lambda, phi, gamma], north);
    expect(center).toEqual([-20, 18]);
    expect(afterEast[1]).toBeGreaterThan(beforeEast[1]); // moved down
    expect(afterNorth[0]).toBeGreaterThan(beforeNorth[0]); // moved right
  });
});
