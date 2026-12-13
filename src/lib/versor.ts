import type { LonLat, Quaternion, Rotation } from "./types";

/**
 * Versor dragging math, hand-rolled in TypeScript.
 *
 * The `versor` npm package is a tiny untyped helper; the math is ~60 lines
 * and is core to this app's feel, so it lives here where it is typed and
 * unit-tested instead of being an untyped dependency. The algorithm is the
 * standard one from Mike Bostock's versor-dragging notebook: convert the
 * drag start/end points to unit vectors, take the quaternion rotating one
 * to the other, and compose it with the current rotation quaternion. The
 * sphere then moves as one rigid body — no pole flip, no gimbal weirdness.
 *
 * Frame convention (v0.1.1 — v0.1.0 used a permuted axis convention and
 * the engine composed the drag delta on the wrong side, so dragging up
 * moved the land down): cartesian vectors live in the frame
 * x = lon 0 / lat 0, y = lon 90E, z = north pole, and a D3 rotation
 * [lambda, phi, gamma] is the matrix R = Rx(gamma) * Ry(-phi) * Rz(lambda)
 * in that frame (verified against d3-geo's geoRotation basis vectors).
 * Quaternions are Hamilton [w, x, y, z]; multiply(a, b) applies b first,
 * then a, matching matrix product Ra * Rb. A drag therefore composes as
 * multiply(current, delta). tests/versor.test.ts simulates real drags
 * against geoOrthographic so this convention cannot drift again.
 */

const DEG = Math.PI / 180;

export function cartesian([lon, lat]: LonLat): [number, number, number] {
  const lambda = lon * DEG;
  const phi = lat * DEG;
  const cosPhi = Math.cos(phi);
  return [cosPhi * Math.cos(lambda), cosPhi * Math.sin(lambda), Math.sin(phi)];
}

function axisQuaternion(axis: 0 | 1 | 2, degrees: number): Quaternion {
  const half = (degrees / 2) * DEG;
  const q: [number, number, number, number] = [Math.cos(half), 0, 0, 0];
  q[axis + 1] = Math.sin(half);
  return q;
}

/** Quaternion for a D3 rotation triple [lambda, phi, gamma] in degrees. */
export function quaternionFromRotation([lambda, phi, gamma]: Rotation): Quaternion {
  // q = qx(gamma) * qy(-phi) * qz(lambda), mirroring R above.
  return multiply(
    multiply(axisQuaternion(0, gamma), axisQuaternion(1, -phi)),
    axisQuaternion(2, lambda),
  );
}

/** D3 rotation triple for a quaternion. */
export function rotationFromQuaternion(q: Quaternion): Rotation {
  const [w, x, y, z] = normalize(q);
  // Elements of R(q) needed to invert R = Rx(gamma) * Ry(-phi) * Rz(lambda):
  // lambda = atan2(-R01, R00), phi = asin(-R02), gamma = atan2(-R12, R22).
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - w * z);
  const r02 = 2 * (x * z + w * y);
  const r12 = 2 * (y * z - w * x);
  const r22 = 1 - 2 * (x * x + y * y);
  return [
    cleanZero(Math.atan2(-r01, r00) / DEG),
    cleanZero(Math.asin(clamp(-r02, -1, 1)) / DEG),
    cleanZero(Math.atan2(-r12, r22) / DEG),
  ];
}

export function multiply(a: Quaternion, b: Quaternion): Quaternion {
  const [aw, ax, ay, az] = a;
  const [bw, bx, by, bz] = b;
  return normalize([
    aw * bw - ax * bx - ay * by - az * bz,
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
  ]);
}

export function conjugate(q: Quaternion): Quaternion {
  return [q[0], -q[1], -q[2], -q[3]];
}

/** Quaternion rotating unit vector `a` to unit vector `b` (shortest arc). */
export function deltaQuaternion(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): Quaternion {
  const cross: [number, number, number] = [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const length = Math.hypot(cross[0], cross[1], cross[2]);
  if (length === 0) return [1, 0, 0, 0];
  const halfAngle = Math.acos(clamp(dot, -1, 1)) / 2;
  const s = Math.sin(halfAngle) / length;
  return normalize([Math.cos(halfAngle), cross[0] * s, cross[1] * s, cross[2] * s]);
}

/** Spherical linear interpolation between two rotation quaternions. */
export function slerp(a: Quaternion, b: Quaternion, t: number): Quaternion {
  const qa = normalize(a);
  let qb = normalize(b);
  let dot = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3];
  if (dot < 0) {
    qb = [-qb[0], -qb[1], -qb[2], -qb[3]];
    dot = -dot;
  }
  if (dot > 0.9995) {
    return normalize([
      qa[0] + t * (qb[0] - qa[0]),
      qa[1] + t * (qb[1] - qa[1]),
      qa[2] + t * (qb[2] - qa[2]),
      qa[3] + t * (qb[3] - qa[3]),
    ]);
  }
  const theta = Math.acos(clamp(dot, -1, 1));
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return [
    wa * qa[0] + wb * qb[0],
    wa * qa[1] + wb * qb[1],
    wa * qa[2] + wb * qb[2],
    wa * qa[3] + wb * qb[3],
  ];
}

export function normalize(q: Quaternion): Quaternion {
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  if (length === 0) return [1, 0, 0, 0];
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}
