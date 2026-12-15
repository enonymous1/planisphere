import type { Quaternion } from "./types";
import { multiply, quaternionFromRotation, slerp } from "./versor";

/**
 * Pure gesture math for the globe stages: spin-speed cap and
 * two-finger twist (v0.3.4). Kept out of the engine so the cap, the
 * disc clamp, and the twist sign convention are unit-testable without
 * a canvas — the sign convention especially, since a wrong roll sign
 * is exactly the class of bug that shipped in v0.1.0's drag.
 *
 * Why the cap exists: versor dragging inverts the pointer through the
 * orthographic projection. Inside the disc that mapping is exact, but
 * near and past the limb its derivative blows up (and the morph
 * projection's numeric inverse diverges outright beyond the disc —
 * measured rotation jumps of hundreds of degrees per 16ms step when
 * flicking past the perimeter on touch). Two bounds fix it: the
 * effective drag point is clamped to the disc, so beyond-limb
 * dragging rotates at limb rate with direction preserved, and the
 * angular step per move event is capped, so neither a fast flick nor
 * the release inertia can spin the globe faster than the ceiling.
 */

/**
 * Maximum globe spin, radians per second (~458°/s, about 1.27 rev/s).
 * Chosen against normal drag speeds: at the expanded-globe scale a
 * 1000px/s pointer at disc center is ~2.9 rad/s, at the small idle
 * scale ~6.3 rad/s, so ordinary in-disc dragging never reaches the
 * cap; only limb-crossing flicks do. Release inertia shares the
 * ceiling, so a hard flick coasts at most ~80° total.
 */
export const MAX_GLOBE_SPIN_RAD_PER_SEC = 8;

/** Twist angles smaller than this accumulate instead of applying. */
export const TWIST_DEADBAND_RAD = 0.01;

const FRAME_MS = 16.7;

/**
 * Largest rotation step allowed for a move event `dtMs` after the
 * previous one. dt is floored at one frame: browsers coalesce pointer
 * moves to roughly frame rate, and a single synthetic jump (grab,
 * then one far move) should still track the pointer most of the way.
 * It is capped at 50ms so returning after a hold cannot lurch.
 */
export function maxSpinStep(dtMs: number): number {
  const clamped = Math.min(50, Math.max(FRAME_MS, dtMs));
  return (MAX_GLOBE_SPIN_RAD_PER_SEC * clamped) / 1000;
}

/**
 * Token bucket for the spin cap: budget refills at the ceiling rate
 * and is spent by actual rotation steps, capped at one frame's
 * allowance. A per-event dt floor alone would let 120Hz touch
 * delivery spin twice the ceiling; the bucket holds the rate at any
 * event frequency, while a fresh grab still gets one frame of
 * allowance so a single jump move tracks the pointer.
 */
export function refillSpinBudget(budget: number, dtMs: number): number {
  const refill = (MAX_GLOBE_SPIN_RAD_PER_SEC * Math.max(0, dtMs)) / 1000;
  return Math.min(maxSpinStep(FRAME_MS), budget + refill);
}

/** Rotation angle of a quaternion, radians in [0, pi]. */
export function quaternionAngle(q: Quaternion): number {
  return 2 * Math.acos(Math.min(1, Math.abs(q[0])));
}

/**
 * Move from `from` toward `to` by at most `maxAngle` radians along
 * the slerp path. Returns `to` unchanged when already within budget,
 * so in-disc drag tracking stays exact below the cap.
 */
export function limitQuaternionStep(
  from: Quaternion,
  to: Quaternion,
  maxAngle: number,
): Quaternion {
  const delta = multiply(
    [from[0], -from[1], -from[2], -from[3]],
    to,
  );
  const angle = quaternionAngle(delta);
  if (angle <= maxAngle || angle === 0) return to;
  return slerp(from, to, maxAngle / angle);
}

/**
 * Cap a per-frame inertia step at the same spin ceiling. The inertia
 * delta is one frame's rotation, so its angle budget is the cap
 * times one frame.
 */
export function capInertiaDelta(delta: Quaternion): Quaternion {
  const maxAngle = (MAX_GLOBE_SPIN_RAD_PER_SEC * FRAME_MS) / 1000;
  const angle = quaternionAngle(delta);
  if (angle <= maxAngle || angle === 0) return delta;
  return slerp([1, 0, 0, 0], delta, maxAngle / angle);
}

/**
 * Clamp a screen point to the globe disc: points beyond the limb are
 * pulled back along their direction from center, so dragging outside
 * the perimeter keeps rotating the globe the way the pointer points,
 * at limb rate instead of the projection inverse's blow-up rate.
 */
export function clampPointToDisc(
  point: readonly [number, number],
  center: readonly [number, number],
  radius: number,
): [number, number] {
  const dx = point[0] - center[0];
  const dy = point[1] - center[1];
  const distance = Math.hypot(dx, dy);
  if (distance <= radius || distance === 0) return [point[0], point[1]];
  const scale = radius / distance;
  return [center[0] + dx * scale, center[1] + dy * scale];
}

export interface PinchGeometry {
  distance: number;
  /** Angle of the a->b axis in screen coords (y down): increases clockwise. */
  angle: number;
  centroid: [number, number];
}

export function pinchGeometry(
  a: { x: number; y: number },
  b: { x: number; y: number },
): PinchGeometry {
  return {
    distance: Math.hypot(b.x - a.x, b.y - a.y),
    angle: Math.atan2(b.y - a.y, b.x - a.x),
    centroid: [(a.x + b.x) / 2, (a.y + b.y) / 2],
  };
}

/** Smallest signed angle from `previous` to `next`, in [-pi, pi]. */
export function twistAngleDelta(previous: number, next: number): number {
  let delta = next - previous;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  return delta;
}

/**
 * Accumulate twist through the deadband: sub-deadband deltas carry
 * over in `residual` so a slow deliberate twist still registers,
 * while finger jitter that reverses itself cancels out.
 */
export function accumulateTwist(
  residual: number,
  delta: number,
): { apply: number; residual: number } {
  const total = residual + delta;
  if (Math.abs(total) < TWIST_DEADBAND_RAD) return { apply: 0, residual: total };
  return { apply: total, residual: 0 };
}

/**
 * Roll the globe around the view axis by a screen-clockwise twist.
 * D3's gamma is counterclockwise-positive on screen (verified
 * against geoOrthographic: gamma +10 moves a point north of center
 * left), so a clockwise finger twist decreases gamma. Premultiplying
 * qx(-twist) is exactly gamma -= twist in the rotation triple.
 */
export function rollQuaternion(q: Quaternion, twistRadClockwise: number): Quaternion {
  const degrees = (twistRadClockwise * 180) / Math.PI;
  return multiply(quaternionFromRotation([0, 0, -degrees]), q);
}
