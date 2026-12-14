import {
  geoEqualEarthRaw,
  geoOrthographicRaw,
  geoProjection,
  type GeoProjection,
} from "d3-geo";

/**
 * The unroll: one projection whose raw form interpolates between
 * orthographic (the globe) and Equal Earth (the flat choropleth).
 *
 * Equal Earth is chosen over equirectangular/Mercator because it is
 * equal-area — country areas stay honest, which matters when the fill
 * encodes a per-area quantity (people per km²). The interpolation blends
 * the two raw projections point-by-point; both are normalized so the
 * orthographic sphere has radius 1 and the Equal Earth map has height 2
 * (its raw y-extent is ±1.310027…), so a single scale value stays
 * meaningful across the whole morph.
 *
 * Clipping follows the morph: clipAngle goes 90° (back hemisphere hidden,
 * a globe) to ~180° (whole sphere shown, cut at the antimeridian of the
 * current center longitude, a flat map).
 */

export const EQUAL_EARTH_Y_EXTENT = 1.310027087871718;
/** Half-width of the normalized Equal Earth map (x-extent / y-extent). */
export const FLAT_HALF_WIDTH = 2.7066299836960748 / EQUAL_EARTH_Y_EXTENT;

/** Raw blended projection. t=0 is orthographic, t=1 is Equal Earth. */
export function interpolatedRaw(
  t: number,
): (lambda: number, phi: number) => [number, number] {
  const clamped = Math.min(1, Math.max(0, t));
  return (lambda, phi) => {
    if (clamped === 0) return geoOrthographicRaw(lambda, phi);
    const [ex, ey] = geoEqualEarthRaw(lambda, phi);
    const flat: [number, number] = [ex / EQUAL_EARTH_Y_EXTENT, ey / EQUAL_EARTH_Y_EXTENT];
    if (clamped === 1) return flat;
    const [ox, oy] = geoOrthographicRaw(lambda, phi);
    return [ox + clamped * (flat[0] - ox), oy + clamped * (flat[1] - oy)];
  };
}

export function clipAngleForMorph(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 90 + clamped * 89.9;
}

/**
 * Above this morph value the preclip switches from a clip circle to
 * antimeridian cutting. A near-180° clip circle slices polar polygons
 * (Canada, Russia, Antarctica) and their rings close as long horizontal
 * streaks across the map; antimeridian cutting is what flat projections
 * use natively. Switching at 0.75 confines the pop to the map edges,
 * where the back hemisphere is emerging anyway.
 */
export const ANTIMERIDIAN_SWITCH = 0.75;

/**
 * Build a fresh D3 projection for morph value t. Callers that animate
 * rebuild per frame (cheap: a closure, no geometry work) or mutate via
 * {@link setMorph}.
 */
type RawProjection = ((lambda: number, phi: number) => [number, number]) & {
  invert?: (x: number, y: number) => [number, number];
};

/**
 * Numeric inverse of the blended raw projection (Newton iteration with a
 * numeric Jacobian, seeded from the nearer endpoint's analytic inverse).
 * D3 only exposes projection.invert when the raw function carries one,
 * and picking/versor dragging both need it at every morph value.
 */
export function interpolatedRawInvert(
  t: number,
): (x: number, y: number) => [number, number] {
  const raw = interpolatedRaw(t);
  return (x, y) => {
    let lambda: number;
    let phi: number;
    if (t < 0.5) {
      const seed = geoOrthographicRaw.invert?.(
        Math.max(-1, Math.min(1, x)),
        Math.max(-1, Math.min(1, y)),
      );
      lambda = seed?.[0] ?? 0;
      phi = seed?.[1] ?? 0;
    } else {
      const seed = geoEqualEarthRaw.invert?.(
        x * EQUAL_EARTH_Y_EXTENT,
        y * EQUAL_EARTH_Y_EXTENT,
      );
      lambda = seed?.[0] ?? 0;
      phi = seed?.[1] ?? 0;
    }
    for (let iteration = 0; iteration < 12; iteration += 1) {
      const [fx, fy] = raw(lambda, phi);
      const dx = fx - x;
      const dy = fy - y;
      if (Math.abs(dx) < 1e-10 && Math.abs(dy) < 1e-10) break;
      const eps = 1e-6;
      const [fxL, fyL] = raw(lambda + eps, phi);
      const [fxP, fyP] = raw(lambda, phi + eps);
      const j00 = (fxL - fx) / eps;
      const j10 = (fyL - fy) / eps;
      const j01 = (fxP - fx) / eps;
      const j11 = (fyP - fy) / eps;
      const determinant = j00 * j11 - j01 * j10;
      if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) break;
      lambda -= (dx * j11 - dy * j01) / determinant;
      phi -= (dy * j00 - dx * j10) / determinant;
      phi = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, phi));
    }
    return [lambda, phi];
  };
}

export function createMorphProjection(t: number, precision = 0.45): GeoProjection {
  const raw: RawProjection = interpolatedRaw(t);
  raw.invert = interpolatedRawInvert(t);
  const projection = geoProjection(raw);
  if (t >= ANTIMERIDIAN_SWITCH) {
    projection.clipAngle(null);
  } else {
    projection.clipAngle(clipAngleForMorph(t));
  }
  projection.precision(precision);
  return projection;
}

/**
 * Mutate an existing projection to morph value t. D3 projections capture
 * their raw function at construction, so this swaps the internal raw via
 * a fresh projection's stream pipeline — implemented by returning a new
 * projection that carries over rotate/scale/translate. Prefer this over
 * hand-rolling stream plumbing.
 */
export function withMorph(previous: GeoProjection, t: number): GeoProjection {
  const next = createMorphProjection(t);
  next.rotate(previous.rotate());
  next.scale(previous.scale());
  next.translate(previous.translate());
  next.center(previous.center());
  return next;
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Interpolate a scale in log space so zoom feels uniform. */
export function interpolateLogScale(a: number, b: number, t: number): number {
  return Math.exp(Math.log(a) + t * (Math.log(b) - Math.log(a)));
}

/**
 * Camera path for drill-in/out transitions (v0.3.1): interpolate the
 * geographic center (shortest longitude arc) and log-scale together,
 * so the camera pans from the parent country to the pack while it
 * zooms — never swinging through an unrelated framing. Callers derive
 * each layer's translate from the center at the current scale; linearly
 * interpolating translate against a log-interpolated scale (the old
 * single-tween behavior) makes the target drift across the viewport
 * mid-transition, which read as zooming toward another continent.
 */
export function cameraPathPoint(
  from: { center: readonly [number, number]; scale: number },
  to: { center: readonly [number, number]; scale: number },
  t: number,
): { center: [number, number]; scale: number } {
  const clamped = Math.min(1, Math.max(0, t));
  let dLon = to.center[0] - from.center[0];
  dLon = ((dLon + 540) % 360) - 180;
  return {
    center: [
      from.center[0] + dLon * clamped,
      from.center[1] + (to.center[1] - from.center[1]) * clamped,
    ],
    scale: interpolateLogScale(from.scale, to.scale, clamped),
  };
}

/** Smooth 0->1 ramp of t across [start, end]; 0 before, 1 after. */
export function fadeWindow(t: number, start: number, end: number): number {
  const clamped = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return clamped * clamped * (3 - 2 * clamped);
}

/**
 * Fit scale for a projected unit-space bounds box inside a viewport,
 * keeping the given fraction of each axis (padding for shell chrome).
 * Pure; the region pack fit and its context zoom-out tier share it.
 */
export function fitScaleForUnitBounds(
  bounds: readonly [readonly [number, number], readonly [number, number]],
  viewport: { width: number; height: number },
  widthFraction: number,
  heightFraction: number,
): number {
  const unitWidth = Math.max(1e-9, bounds[1][0] - bounds[0][0]);
  const unitHeight = Math.max(1e-9, bounds[1][1] - bounds[0][1]);
  return Math.min(
    (viewport.width * widthFraction) / unitWidth,
    (viewport.height * heightFraction) / unitHeight,
  );
}

/**
 * Region zoom floor (v0.3.3): the smallest regionZoom (relative to
 * pack fit = 1) the view may reach — the scale at which the context
 * zoom-out extent fills the viewport, as a ratio of pack fit scale.
 * Never above 1 (a pack without a wider context keeps the old floor
 * behavior via the exit threshold) and never degenerate.
 */
export function regionZoomFloor(packFitScale: number, contextFitScale: number | null): number {
  if (!contextFitScale || !Number.isFinite(contextFitScale) || packFitScale <= 0) return 1;
  return Math.min(1, Math.max(0.05, contextFitScale / packFitScale));
}
