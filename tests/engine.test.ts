import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_IDLE_ROTATION,
  GlobeEngine,
  idleViewIsDefault,
} from "../src/engine/GlobeEngine";
import { datasetById } from "../src/lib/datasets";
import {
  MAX_GLOBE_SPIN_RAD_PER_SEC,
  maxSpinStep,
  quaternionAngle,
} from "../src/lib/gestures";
import { createMorphProjection, FLAT_HALF_WIDTH } from "../src/lib/projection";
import {
  conjugate,
  multiply,
  quaternionFromRotation,
} from "../src/lib/versor";
import type { Country, Stage } from "../src/lib/types";

/**
 * StrictMode guard: mount/destroy must be idempotent and symmetric.
 * React 19 StrictMode double-invokes effects in dev, so a leaked
 * listener or rAF loop here would double every gesture in production
 * the moment anything remounts the canvas.
 */

function stubCanvas(width = 1200, height = 800) {
  const listeners = new Map<string, Set<unknown>>();
  const ctx = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === "measureText") return () => ({ width: 40 });
        return () => undefined;
      },
      set: () => true,
    },
  );
  const canvas = {
    width: 0,
    height: 0,
    clientWidth: width,
    clientHeight: height,
    style: {} as Record<string, string>,
    getContext: () => ctx,
    addEventListener: (type: string, fn: unknown) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: unknown) => {
      listeners.get(type)?.delete(fn);
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    setPointerCapture: () => undefined,
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, listeners };
}

describe("GlobeEngine lifecycle", () => {
  let rafCallbacks: Map<number, FrameRequestCallback>;
  let nextRafId: number;

  beforeEach(() => {
    rafCallbacks = new Map();
    nextRafId = 1;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      rafCallbacks.delete(id);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function makeEngine(reducedMotion = true, width = 1200, height = 800) {
    const { canvas, listeners } = stubCanvas(width, height);
    const stages: Stage[] = [];
    const selects: (string | null)[] = [];
    const loadDetail = vi.fn(async () => []);
    const engine = new GlobeEngine(
      canvas,
      {
        onStageChange: (stage) => stages.push(stage),
        onSelect: (id) => selects.push(id),
        onHover: () => undefined,
        onDetailLoaded: () => undefined,
      },
      { reducedMotion, theme: "dark", initialStage: "idle", initialDataset: datasetById("density"), loadDetail },
    );
    const dispatch = (type: string, event: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) {
        (fn as (e: Record<string, unknown>) => void)(event);
      }
    };
    return { engine, listeners, stages, selects, loadDetail, dispatch };
  }

  it("mount is idempotent: no duplicate listeners", () => {
    const { engine, listeners } = makeEngine();
    engine.mount();
    const countsAfterFirst = [...listeners.values()].map((s) => s.size);
    engine.mount();
    engine.mount();
    expect([...listeners.values()].map((s) => s.size)).toEqual(countsAfterFirst);
    expect(engine.isMounted).toBe(true);
    engine.destroy();
  });

  it("destroy removes every listener and cancels rAF; destroy is idempotent", () => {
    const { engine, listeners } = makeEngine();
    engine.mount();
    expect(rafCallbacks.size).toBeGreaterThan(0);
    engine.destroy();
    for (const set of listeners.values()) expect(set.size).toBe(0);
    expect(rafCallbacks.size).toBe(0);
    expect(engine.isMounted).toBe(false);
    expect(() => engine.destroy()).not.toThrow();
  });

  it("remount after destroy works (StrictMode cycle)", () => {
    const { engine, listeners } = makeEngine();
    engine.mount();
    engine.destroy();
    engine.mount();
    expect(engine.isMounted).toBe(true);
    expect([...listeners.values()].every((s) => s.size === 1)).toBe(true);
    engine.destroy();
    expect([...listeners.values()].every((s) => s.size === 0)).toBe(true);
  });

  it("stage flow emits discrete events; detail loads only on unroll", async () => {
    const { engine, stages, loadDetail } = makeEngine();
    engine.mount();
    expect(loadDetail).not.toHaveBeenCalled();
    expect(engine.getSnapshot().colorMix).toBe(0);
    engine.expand();
    expect(engine.getSnapshot().stage).toBe("globe");
    // Expanded globe is fully colored; idle was monochrome.
    expect(engine.getSnapshot().colorMix).toBe(1);
    expect(loadDetail).not.toHaveBeenCalled();
    engine.unroll();
    expect(engine.getSnapshot().stage).toBe("flat");
    expect(engine.getSnapshot().morph).toBe(1);
    expect(loadDetail).toHaveBeenCalledTimes(1);
    engine.rollUp();
    expect(engine.getSnapshot().stage).toBe("globe");
    expect(engine.getSnapshot().morph).toBe(0);
    engine.collapse();
    expect(engine.getSnapshot().stage).toBe("idle");
    expect(engine.getSnapshot().colorMix).toBe(0);
    expect(stages).toEqual(["globe", "flat", "globe", "idle"]);
    await Promise.resolve();
    engine.destroy();
  });

  it("reduced motion makes transitions instant", () => {
    const { engine } = makeEngine();
    engine.mount();
    engine.unroll();
    // No tween pending: morph already at the endpoint.
    expect(engine.getSnapshot().morph).toBe(1);
    engine.destroy();
  });

  /**
   * v0.1.0 bug: a gesture during the 1500ms unroll cancelled the tween
   * mid-flight (tween = null), freezing morph near 0 while stage was
   * already "flat" — monochrome land, continent labels, no choropleth,
   * ever. Interrupting a tween must snap-complete it instead.
   */
  it("pointerdown mid-unroll snap-completes the morph and loads detail", () => {
    const { engine, dispatch, loadDetail } = makeEngine(false);
    engine.mount();
    engine.expand();
    engine.unroll();
    expect(engine.getSnapshot().stage).toBe("flat");
    expect(engine.getSnapshot().morph).toBeLessThan(0.1);
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    expect(engine.getSnapshot().morph).toBe(1);
    expect(loadDetail).toHaveBeenCalledTimes(1);
    engine.destroy();
  });

  it("wheel mid-unroll snap-completes the morph, then zooms the flat map", () => {
    const { engine, dispatch, loadDetail } = makeEngine(false);
    engine.mount();
    engine.expand();
    engine.unroll();
    const fitScale = engine.getSnapshot().scale;
    dispatch("wheel", { deltaY: -240, preventDefault: () => undefined });
    expect(engine.getSnapshot().stage).toBe("flat");
    expect(engine.getSnapshot().morph).toBe(1);
    expect(engine.getSnapshot().scale).toBeGreaterThan(fitScale);
    expect(loadDetail).toHaveBeenCalledTimes(1);
    engine.destroy();
  });

  it("wheel mid-rollup snap-completes back to the globe", () => {
    const { engine, dispatch } = makeEngine(false);
    engine.mount();
    engine.expand();
    engine.unroll();
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    dispatch("pointerup", { pointerId: 1, clientX: 600, clientY: 400 });
    engine.rollUp();
    expect(engine.getSnapshot().stage).toBe("globe");
    dispatch("wheel", { deltaY: 60, preventDefault: () => undefined });
    expect(engine.getSnapshot().morph).toBe(0);
    expect(engine.getSnapshot().stage).toBe("globe");
    engine.destroy();
  });

  /**
   * Drag feel contract (v0.1.0 shipped it inverted vertically): the
   * land follows the pointer. Initial rotation is [20, -18, 0], so
   * dragging up must move the view center south (phi increases, as
   * panning a flat map up does) with lambda steady, and dragging
   * right must move it west (lambda increases) with phi steady —
   * no roll drift either way.
   */
  it("drag up moves land up; drag right moves land right", () => {
    const up = makeEngine();
    up.engine.mount();
    up.engine.expand();
    up.dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    up.dispatch("pointermove", {
      pointerId: 1,
      clientX: 600,
      clientY: 300,
      pointerType: "mouse",
    });
    const [lambdaUp, phiUp] = up.engine.getSnapshot().rotation;
    expect(phiUp).toBeGreaterThan(-11);
    expect(Math.abs(lambdaUp - 20)).toBeLessThan(1);
    up.engine.destroy();

    const right = makeEngine();
    right.engine.mount();
    right.engine.expand();
    right.dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    right.dispatch("pointermove", {
      pointerId: 1,
      clientX: 700,
      clientY: 400,
      pointerType: "mouse",
    });
    const [lambdaRight, phiRight] = right.engine.getSnapshot().rotation;
    expect(lambdaRight).toBeGreaterThan(27);
    expect(Math.abs(phiRight - -18)).toBeLessThan(1);
    right.engine.destroy();
  });

  /**
   * Inertia must coast a bounded amount and settle. v0.1.0 decayed
   * only a speed gate while applying the full per-move step every
   * frame, so a flick spun the globe hundreds of degrees (caught by
   * a headless-browser drag, invisible to unit tests that never
   * flushed rAF). This test flushes frames.
   */
  it("release inertia coasts bounded and settles", () => {
    let fakeNow = 0;
    vi.stubGlobal("performance", { now: () => fakeNow });
    const { engine, dispatch } = makeEngine(false);
    engine.mount();
    engine.expand();
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    fakeNow = 50;
    dispatch("pointermove", { pointerId: 1, clientX: 600, clientY: 340, pointerType: "mouse" });
    fakeNow = 100;
    dispatch("pointermove", { pointerId: 1, clientX: 600, clientY: 300, pointerType: "mouse" });
    fakeNow = 110;
    dispatch("pointerup", { pointerId: 1, clientX: 600, clientY: 300 });
    const phiAtRelease = engine.getSnapshot().rotation[1];

    const flushFrames = (count: number) => {
      for (let i = 0; i < count; i += 1) {
        fakeNow += 16.7;
        const callbacks = [...rafCallbacks.values()];
        rafCallbacks.clear();
        for (const cb of callbacks) cb(fakeNow);
      }
    };
    flushFrames(180); // ~3 seconds of frames
    const phiSettled = engine.getSnapshot().rotation[1];
    flushFrames(60);
    // Coasted further in the drag direction, but bounded (drag itself
    // moved phi ~17 degrees; coast must not add a spin), then settled.
    expect(phiSettled).toBeGreaterThan(phiAtRelease + 1);
    expect(phiSettled - phiAtRelease).toBeLessThan(35);
    expect(engine.getSnapshot().rotation[1]).toBeCloseTo(phiSettled, 9);
    expect(Math.abs(engine.getSnapshot().rotation[0] - 20)).toBeLessThan(2);
    engine.destroy();
  });

  /**
   * v0.3.4 spin cap (Justin's touch report): dragging/flicking
   * beyond the globe perimeter spun it far too fast — the morph
   * inverse beyond the disc jumped rotation by hundreds of degrees
   * per 16ms step. The drag point now clamps to the disc and every
   * move step is capped at MAX_GLOBE_SPIN_RAD_PER_SEC.
   */
  function rotationAngleBetween(
    a: [number, number, number],
    b: [number, number, number],
  ): number {
    return quaternionAngle(
      multiply(conjugate(quaternionFromRotation(a)), quaternionFromRotation(b)),
    );
  }

  it("beyond-limb flick is capped per move and on release", () => {
    let fakeNow = 0;
    vi.stubGlobal("performance", { now: () => fakeNow });
    const { engine, dispatch } = makeEngine(false);
    engine.mount(); // idle: scale 160, center [600, 400]
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400, pointerType: "touch" });
    let previous = engine.getSnapshot().rotation;
    const flushFrame = () => {
      const callbacks = [...rafCallbacks.values()];
      rafCallbacks.clear();
      for (const cb of callbacks) cb(fakeNow);
    };
    for (let i = 1; i <= 10; i += 1) {
      fakeNow = i * 16.7;
      dispatch("pointermove", {
        pointerId: 1,
        clientX: 600 + i * 50, // to x=1100, far beyond the limb at 760
        clientY: 400,
        pointerType: "touch",
      });
      flushFrame(); // frames run during a real drag; keep dt honest
      const rotation = engine.getSnapshot().rotation;
      const step = rotationAngleBetween(previous, rotation);
      expect(step).toBeLessThanOrEqual(maxSpinStep(16.7) + 1e-9);
      previous = rotation;
    }
    // Still rotated substantially in the drag direction (lambda up),
    // just bounded: 10 capped steps, no wild jumps.
    expect(previous[0]).toBeGreaterThan(40);
    fakeNow = 11 * 16.7;
    dispatch("pointerup", { pointerId: 1, clientX: 1100, clientY: 400, pointerType: "touch" });
    const atRelease = engine.getSnapshot().rotation;
    // First coast frame cannot exceed the same ceiling.
    fakeNow += 16.7;
    const callbacks = [...rafCallbacks.values()];
    rafCallbacks.clear();
    for (const cb of callbacks) cb(fakeNow);
    const coastStep = rotationAngleBetween(atRelease, engine.getSnapshot().rotation);
    expect(coastStep).toBeLessThanOrEqual(
      (MAX_GLOBE_SPIN_RAD_PER_SEC * 16.7) / 1000 + 1e-9,
    );
    engine.destroy();
  });

  /**
   * v0.3.4 two-finger twist: axis-angle delta rolls the globe around
   * the view axis, composed with pinch zoom and centroid drag.
   * Clockwise fingers = clockwise globe = gamma decreases.
   */
  function twistPointers(
    dispatch: (type: string, event: Record<string, unknown>) => void,
    setNow: (t: number) => void,
    startAt: number,
    totalDegrees: number,
    steps = 6,
  ): void {
    // Two fingers opposite each other around the globe center
    // [600, 400], radius 100, rotating clockwise in equal steps.
    // Centroid and distance stay constant: pure twist.
    for (let i = 1; i <= steps; i += 1) {
      setNow(startAt + i * 16.7);
      const angle = ((totalDegrees * i) / steps) * (Math.PI / 180);
      const dx = 100 * Math.cos(angle);
      const dy = 100 * Math.sin(angle);
      dispatch("pointermove", {
        pointerId: 1,
        clientX: 600 - dx,
        clientY: 400 - dy,
        pointerType: "touch",
      });
      dispatch("pointermove", {
        pointerId: 2,
        clientX: 600 + dx,
        clientY: 400 + dy,
        pointerType: "touch",
      });
    }
  }

  it("two-finger twist rolls the expanded globe and keeps the roll", () => {
    let fakeNow = 0;
    vi.stubGlobal("performance", { now: () => fakeNow });
    const { engine, dispatch } = makeEngine(false);
    engine.mount();
    engine.expand();
    // Snap-complete the expand tween via a first pointerdown.
    dispatch("pointerdown", { pointerId: 1, clientX: 500, clientY: 400, pointerType: "touch" });
    dispatch("pointerdown", { pointerId: 2, clientX: 700, clientY: 400, pointerType: "touch" });
    const scaleBefore = engine.getSnapshot().scale;
    twistPointers(dispatch, (t) => { fakeNow = t; }, 0, 30);
    const rotation = engine.getSnapshot().rotation;
    expect(rotation[2]).toBeLessThan(-25); // ~-30 gamma, capped steps still land
    expect(rotation[2]).toBeGreaterThan(-35);
    expect(Math.abs(rotation[0] - 20)).toBeLessThan(2);
    expect(engine.getSnapshot().scale).toBeCloseTo(scaleBefore, 6); // no pinch
    // Release both fingers; expanded globe keeps the deliberate roll
    // (no north-up ease outside idle), even after frames pass.
    fakeNow += 200;
    dispatch("pointerup", { pointerId: 1, clientX: 513, clientY: 350, pointerType: "touch" });
    dispatch("pointerup", { pointerId: 2, clientX: 687, clientY: 450, pointerType: "touch" });
    for (let i = 0; i < 120; i += 1) {
      fakeNow += 16.7;
      const callbacks = [...rafCallbacks.values()];
      rafCallbacks.clear();
      for (const cb of callbacks) cb(fakeNow);
    }
    expect(engine.getSnapshot().rotation[2]).toBeLessThan(-20);
    engine.destroy();
  });

  it("pinch still zooms and centroid drag still rotates (two fingers)", () => {
    let fakeNow = 0;
    vi.stubGlobal("performance", { now: () => fakeNow });
    const { engine, dispatch } = makeEngine(false);
    engine.mount();
    engine.expand();
    dispatch("pointerdown", { pointerId: 1, clientX: 500, clientY: 400, pointerType: "touch" });
    dispatch("pointerdown", { pointerId: 2, clientX: 700, clientY: 400, pointerType: "touch" });
    const scaleBefore = engine.getSnapshot().scale;
    // Spread fingers: distance 200 -> 260, centroid/angle constant.
    fakeNow = 16.7;
    dispatch("pointermove", { pointerId: 1, clientX: 470, clientY: 400, pointerType: "touch" });
    dispatch("pointermove", { pointerId: 2, clientX: 730, clientY: 400, pointerType: "touch" });
    expect(engine.getSnapshot().scale).toBeGreaterThan(scaleBefore * 1.15);
    expect(Math.abs(engine.getSnapshot().rotation[2])).toBeLessThan(1);
    // Both fingers move right together: centroid versor drag.
    const lambdaBefore = engine.getSnapshot().rotation[0];
    for (let i = 1; i <= 4; i += 1) {
      fakeNow += 16.7;
      dispatch("pointermove", { pointerId: 1, clientX: 470 + i * 15, clientY: 400, pointerType: "touch" });
      dispatch("pointermove", { pointerId: 2, clientX: 730 + i * 15, clientY: 400, pointerType: "touch" });
    }
    expect(engine.getSnapshot().rotation[0]).toBeGreaterThan(lambdaBefore + 3);
    engine.destroy();
  });

  it("idle twist roll eases back to north-up as auto-rotation resumes", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let fakeNow = 10000;
    vi.stubGlobal("performance", { now: () => fakeNow });
    try {
      const { engine, dispatch } = makeEngine(false);
      engine.mount();
      dispatch("pointerdown", { pointerId: 1, clientX: 500, clientY: 400, pointerType: "touch" });
      dispatch("pointerdown", { pointerId: 2, clientX: 700, clientY: 400, pointerType: "touch" });
      twistPointers(dispatch, (t) => { fakeNow = t; }, 10000, 30);
      expect(engine.getSnapshot().stage).toBe("idle"); // twist never expands
      expect(engine.getSnapshot().rotation[2]).toBeLessThan(-25);
      fakeNow += 200; // hold: no inertia
      dispatch("pointerup", { pointerId: 1, clientX: 513, clientY: 350, pointerType: "touch" });
      dispatch("pointerup", { pointerId: 2, clientX: 687, clientY: 450, pointerType: "touch" });
      const gammaAtRelease = engine.getSnapshot().rotation[2];
      // Resume timer fires; ~2s of auto-rotation eases gamma to ~0
      // while lambda keeps drifting east.
      vi.advanceTimersByTime(3200);
      fakeNow += 3200;
      const lambdaBefore = engine.getSnapshot().rotation[0];
      for (let i = 0; i < 120; i += 1) {
        fakeNow += 16.7;
        const callbacks = [...rafCallbacks.values()];
        rafCallbacks.clear();
        for (const cb of callbacks) cb(fakeNow);
      }
      expect(Math.abs(engine.getSnapshot().rotation[2])).toBeLessThan(
        Math.abs(gammaAtRelease) / 3,
      );
      expect(engine.getSnapshot().rotation[0]).toBeGreaterThan(lambdaBefore);
      engine.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("twist is ignored in the flat stage; pinch zoom still works there", () => {
    let fakeNow = 0;
    vi.stubGlobal("performance", { now: () => fakeNow });
    const { engine, dispatch } = makeEngine();
    engine.mount();
    engine.expand();
    engine.unroll();
    expect(engine.getSnapshot().stage).toBe("flat");
    dispatch("pointerdown", { pointerId: 1, clientX: 500, clientY: 400, pointerType: "touch" });
    dispatch("pointerdown", { pointerId: 2, clientX: 700, clientY: 400, pointerType: "touch" });
    twistPointers(dispatch, (t) => { fakeNow = t; }, 0, 30);
    expect(engine.getSnapshot().rotation[2]).toBeCloseTo(0, 9);
    const scaleBefore = engine.getSnapshot().scale;
    fakeNow += 16.7;
    dispatch("pointermove", { pointerId: 1, clientX: 470, clientY: 380, pointerType: "touch" });
    dispatch("pointermove", { pointerId: 2, clientX: 730, clientY: 420, pointerType: "touch" });
    expect(engine.getSnapshot().scale).toBeGreaterThan(scaleBefore);
    engine.destroy();
  });

  it("lifting one pinch finger re-anchors without jump or click", () => {
    let fakeNow = 0;
    vi.stubGlobal("performance", { now: () => fakeNow });
    const { engine, dispatch, stages, selects } = makeEngine(false);
    engine.mount();
    dispatch("pointerdown", { pointerId: 1, clientX: 500, clientY: 400, pointerType: "touch" });
    dispatch("pointerdown", { pointerId: 2, clientX: 700, clientY: 400, pointerType: "touch" });
    twistPointers(dispatch, (t) => { fakeNow = t; }, 0, 20);
    const beforeLift = engine.getSnapshot().rotation;
    fakeNow += 16.7;
    dispatch("pointerup", { pointerId: 1, clientX: 506, clientY: 366, pointerType: "touch" });
    // No jump, no expand-click, still idle.
    expect(rotationAngleBetween(beforeLift, engine.getSnapshot().rotation)).toBeLessThan(0.01);
    expect(engine.getSnapshot().stage).toBe("idle");
    expect(stages).toEqual([]);
    // Remaining finger drags on from where it is.
    fakeNow += 16.7;
    dispatch("pointermove", { pointerId: 2, clientX: 714, clientY: 434, pointerType: "touch" });
    fakeNow += 16.7;
    dispatch("pointermove", { pointerId: 2, clientX: 734, clientY: 434, pointerType: "touch" });
    expect(engine.getSnapshot().rotation).not.toEqual(beforeLift);
    fakeNow += 200;
    dispatch("pointerup", { pointerId: 2, clientX: 734, clientY: 434, pointerType: "touch" });
    expect(engine.getSnapshot().stage).toBe("idle"); // release is not a click
    expect(selects).toEqual([]);
    engine.destroy();
  });

  /**
   * v0.2.0: dragging the idle globe rotates it in place — it must not
   * force-expand. A click without drag still expands.
   */
  it("idle drag rotates in place; stage and scale unchanged", () => {
    const { engine, dispatch, stages } = makeEngine();
    engine.mount();
    const idleScale = engine.getSnapshot().scale;
    const rotationBefore = engine.getSnapshot().rotation;
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    dispatch("pointermove", { pointerId: 1, clientX: 660, clientY: 360, pointerType: "mouse" });
    dispatch("pointerup", { pointerId: 1, clientX: 660, clientY: 360 });
    expect(engine.getSnapshot().stage).toBe("idle");
    expect(engine.getSnapshot().scale).toBe(idleScale);
    expect(engine.getSnapshot().colorMix).toBe(0);
    expect(engine.getSnapshot().rotation).not.toEqual(rotationBefore);
    expect(stages).toEqual([]);
    engine.destroy();
  });

  it("idle click without drag expands", () => {
    const { engine, dispatch } = makeEngine();
    engine.mount();
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    dispatch("pointerup", { pointerId: 1, clientX: 602, clientY: 401 });
    expect(engine.getSnapshot().stage).toBe("globe");
    expect(engine.getSnapshot().colorMix).toBe(1);
    engine.destroy();
  });

  it("reset view returns the idle globe to default orientation and scale", () => {
    const { engine, dispatch } = makeEngine();
    engine.mount();
    const idleScale = engine.getSnapshot().scale;
    expect(idleViewIsDefault(engine.getSnapshot().rotation, idleScale, idleScale)).toBe(true);
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    dispatch("pointermove", { pointerId: 1, clientX: 700, clientY: 320, pointerType: "mouse" });
    dispatch("pointerup", { pointerId: 1, clientX: 700, clientY: 320 });
    expect(idleViewIsDefault(engine.getSnapshot().rotation, idleScale, idleScale)).toBe(false);
    engine.resetView();
    const snap = engine.getSnapshot();
    expect(snap.stage).toBe("idle");
    expect(snap.rotation[0]).toBeCloseTo(DEFAULT_IDLE_ROTATION[0], 6);
    expect(snap.rotation[1]).toBeCloseTo(DEFAULT_IDLE_ROTATION[1], 6);
    expect(snap.scale).toBe(idleScale);
    // R key resets too; reset is a no-op outside idle.
    dispatch("keydown", { key: "ArrowRight", preventDefault: () => undefined });
    expect(engine.getSnapshot().rotation[0]).toBeCloseTo(28, 6);
    dispatch("keydown", { key: "r", preventDefault: () => undefined });
    expect(engine.getSnapshot().rotation[0]).toBeCloseTo(DEFAULT_IDLE_ROTATION[0], 6);
    engine.expand();
    const globeRotation = engine.getSnapshot().rotation;
    engine.resetView();
    expect(engine.getSnapshot().stage).toBe("globe");
    expect(engine.getSnapshot().rotation).toEqual(globeRotation);
    engine.destroy();
  });

  it("gesture mid-reset snap-completes to the default view", () => {
    const { engine, dispatch } = makeEngine(false);
    engine.mount();
    dispatch("keydown", { key: "ArrowRight", preventDefault: () => undefined });
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    dispatch("pointermove", { pointerId: 1, clientX: 660, clientY: 400, pointerType: "mouse" });
    dispatch("pointerup", { pointerId: 1, clientX: 660, clientY: 400 });
    engine.resetView();
    dispatch("pointerdown", { pointerId: 2, clientX: 600, clientY: 400 });
    expect(engine.getSnapshot().rotation[0]).toBeCloseTo(DEFAULT_IDLE_ROTATION[0], 6);
    expect(engine.getSnapshot().rotation[1]).toBeCloseTo(DEFAULT_IDLE_ROTATION[1], 6);
    engine.destroy();
  });

  it("arrow keys from idle rotate in place; Enter expands", () => {
    const { engine, dispatch } = makeEngine();
    engine.mount();
    dispatch("keydown", { key: "ArrowRight", preventDefault: () => undefined });
    expect(engine.getSnapshot().stage).toBe("idle");
    expect(engine.getSnapshot().rotation[0]).toBeCloseTo(28, 6);
    dispatch("keydown", { key: "Enter", preventDefault: () => undefined });
    expect(engine.getSnapshot().stage).toBe("globe");
    engine.destroy();
  });

  it("gesture mid-expand snap-completes colorMix with the scale", () => {
    const { engine, dispatch } = makeEngine(false);
    engine.mount();
    engine.expand();
    expect(engine.getSnapshot().colorMix).toBeLessThan(0.1);
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    expect(engine.getSnapshot().colorMix).toBe(1);
    expect(engine.getSnapshot().stage).toBe("globe");
    engine.destroy();
  });

  it("dataset switch updates snapshot and keeps stage/colorMix", () => {
    const { engine } = makeEngine();
    engine.mount();
    engine.expand();
    engine.setDataset(datasetById("gdp"), [], null);
    expect(engine.getSnapshot().datasetId).toBe("gdp");
    expect(engine.getSnapshot().stage).toBe("globe");
    expect(engine.getSnapshot().colorMix).toBe(1);
    engine.destroy();
  });

  /**
   * Idle auto-rotation pauses on interaction and resumes ~3s later.
   * Fake performance clock + flushed rAF frames; the resume timer is
   * real setTimeout, so fake timers drive it.
   */
  it("auto-rotation pauses after interaction and resumes after ~3s", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let fakeNow = 10000;
    vi.stubGlobal("performance", { now: () => fakeNow });
    try {
      const { engine, dispatch } = makeEngine(false);
      engine.mount();
      const flushFrames = (count: number) => {
        for (let i = 0; i < count; i += 1) {
          fakeNow += 16.7;
          const callbacks = [...rafCallbacks.values()];
          rafCallbacks.clear();
          for (const cb of callbacks) cb(fakeNow);
        }
      };
      flushFrames(30);
      const lambdaSpinning = engine.getSnapshot().rotation[0];
      expect(lambdaSpinning).toBeGreaterThan(20); // auto-rotating

      // Interaction: drag the idle globe, then release.
      dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
      fakeNow += 50;
      dispatch("pointermove", { pointerId: 1, clientX: 640, clientY: 400, pointerType: "mouse" });
      fakeNow += 200; // hold still: no inertia on release
      dispatch("pointerup", { pointerId: 1, clientX: 640, clientY: 400 });
      const lambdaAfterDrag = engine.getSnapshot().rotation[0];

      flushFrames(60); // ~1s: still paused
      expect(engine.getSnapshot().rotation[0]).toBeCloseTo(lambdaAfterDrag, 6);

      vi.advanceTimersByTime(3200); // resume timer fires
      fakeNow += 3200;
      flushFrames(60); // ~1s of resumed spin
      expect(engine.getSnapshot().rotation[0]).toBeGreaterThan(lambdaAfterDrag + 1);
      engine.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("arrow keys move the land the way the arrow points", () => {
    const { engine, dispatch } = makeEngine();
    engine.mount();
    engine.expand();
    dispatch("keydown", { key: "ArrowRight", preventDefault: () => undefined });
    expect(engine.getSnapshot().rotation[0]).toBeCloseTo(28, 6);
    dispatch("keydown", { key: "ArrowUp", preventDefault: () => undefined });
    expect(engine.getSnapshot().rotation[1]).toBeCloseTo(-10, 6);
    engine.destroy();
  });

  /**
   * Click-to-home (v0.2.2): clicking a country at globe or flat
   * stage selects it and re-orients to its centroid, like the
   * initial click and search selection. Ocean clicks only deselect;
   * drags never home.
   */
  function boxCountry(
    id: string,
    centroid: [number, number],
    area: number,
  ): Country {
    const [lon, lat] = centroid;
    // Ring winding matters: geoContains reads the interior on the
    // right of travel, so this order makes the box the interior
    // (the reverse would contain everything except the box).
    const ring: [number, number][] = [
      [lon - 10, lat - 10],
      [lon - 10, lat + 10],
      [lon + 10, lat + 10],
      [lon + 10, lat - 10],
      [lon - 10, lat - 10],
    ];
    return {
      id,
      name: `Country ${id}`,
      feature: {
        type: "Feature",
        id,
        properties: { name: `Country ${id}` },
        geometry: { type: "Polygon", coordinates: [ring] },
      },
      datum: null,
      centroid,
      area,
    };
  }

  const countryA = () => boxCountry("001", [-20, 18], 0.02);
  const countryB = () => boxCountry("002", [30, 40], 0.02);

  function projectAt(
    morph: number,
    scale: number,
    rotation: [number, number, number],
    translate: [number, number],
    lonLat: [number, number],
  ): [number, number] {
    const projection = createMorphProjection(morph);
    projection.rotate(rotation);
    projection.scale(scale);
    projection.translate(translate);
    const point = projection(lonLat);
    if (!point) throw new Error("projection returned null");
    return [point[0], point[1]];
  }

  function clickAt(
    dispatch: (type: string, event: Record<string, unknown>) => void,
    [x, y]: [number, number],
  ) {
    dispatch("pointerdown", { pointerId: 1, clientX: x, clientY: y });
    dispatch("pointerup", { pointerId: 1, clientX: x, clientY: y });
  }

  it("globe click homes to the country, preserving user zoom", () => {
    const { engine, dispatch, selects } = makeEngine();
    engine.mount();
    engine.setCountries([countryA(), countryB()]);
    engine.expand();
    // Zoom in first: homing must not reset the user's scale.
    dispatch("wheel", { deltaY: -120, preventDefault: () => undefined });
    const zoomedScale = engine.getSnapshot().scale;
    expect(zoomedScale).toBeGreaterThan(340);
    const point = projectAt(
      0,
      zoomedScale,
      [20, -18, 0],
      [600, 400],
      [30, 40],
    );
    clickAt(dispatch, point);
    expect(selects).toEqual(["002"]);
    // Centroid centered: rotation is [-lon, -lat, 0].
    expect(engine.getSnapshot().rotation[0]).toBeCloseTo(-30, 6);
    expect(engine.getSnapshot().rotation[1]).toBeCloseTo(-40, 6);
    expect(engine.getSnapshot().scale).toBeCloseTo(zoomedScale, 6);
    // Re-clicking the centered country is idempotent (no drift).
    clickAt(dispatch, [600, 400]);
    expect(engine.getSnapshot().rotation[0]).toBeCloseTo(-30, 6);
    expect(engine.getSnapshot().rotation[1]).toBeCloseTo(-40, 6);
    expect(engine.getSnapshot().scale).toBeCloseTo(zoomedScale, 6);
    engine.destroy();
  });

  it("flat click homes: centroid centered at zoomForArea zoom", () => {
    const { engine, dispatch, selects } = makeEngine();
    engine.mount();
    engine.setCountries([countryA(), countryB()]);
    engine.expand();
    engine.unroll();
    const fitScale = engine.getSnapshot().scale;
    const point = projectAt(1, fitScale, [20, 0, 0], [600, 400], [30, 40]);
    clickAt(dispatch, point);
    expect(selects).toEqual(["002"]);
    const snap = engine.getSnapshot();
    // area 0.02 -> zoomForArea 2.4
    expect(snap.scale / fitScale).toBeCloseTo(2.4, 6);
    const centered = projectAt(
      1,
      snap.scale,
      [snap.rotation[0], 0, 0],
      snap.translate,
      [30, 40],
    );
    expect(centered[0]).toBeCloseTo(600, 4);
    expect(centered[1]).toBeCloseTo(400, 4);
    engine.destroy();
  });

  it("ocean click deselects without moving the view", () => {
    const { engine, dispatch, selects } = makeEngine();
    engine.mount();
    engine.setCountries([countryA(), countryB()]);
    engine.expand();
    engine.focusCountry("002");
    const before = engine.getSnapshot();
    // Open ocean south-west of the centered country.
    const point = projectAt(
      0,
      before.scale,
      [before.rotation[0], before.rotation[1], 0],
      [600, 400],
      [-40, -20],
    );
    clickAt(dispatch, point);
    expect(selects).toEqual([null]);
    expect(engine.getSnapshot().rotation).toEqual(before.rotation);
    expect(engine.getSnapshot().scale).toBe(before.scale);
    engine.destroy();
  });

  it("drag starting on a country rotates, never homes", () => {
    const { engine, dispatch, selects } = makeEngine();
    engine.mount();
    engine.setCountries([countryA(), countryB()]);
    engine.expand();
    const point = projectAt(0, 340, [20, -18, 0], [600, 400], [30, 40]);
    dispatch("pointerdown", { pointerId: 1, clientX: point[0], clientY: point[1] });
    dispatch("pointermove", {
      pointerId: 1,
      clientX: point[0] + 80,
      clientY: point[1] + 40,
      pointerType: "mouse",
    });
    dispatch("pointerup", {
      pointerId: 1,
      clientX: point[0] + 80,
      clientY: point[1] + 40,
    });
    expect(selects).toEqual([]);
    // Not homed: rotation is not B's centroid rotation.
    expect(engine.getSnapshot().rotation[0]).not.toBeCloseTo(-30, 1);
    engine.destroy();
  });

  it("double-click unrolls centered on the clicked country", () => {
    const { engine, dispatch } = makeEngine(false);
    engine.mount();
    engine.setCountries([countryA(), countryB()]);
    engine.expand();
    // Snap-complete the expand tween so geometry is settled.
    dispatch("wheel", { deltaY: 0, preventDefault: () => undefined });
    const point = projectAt(0, 340, [20, -18, 0], [600, 400], [30, 40]);
    clickAt(dispatch, point);
    // Homing tween is running; double-click must snap it complete
    // and unroll centered there, not mid-slerp.
    dispatch("dblclick", {});
    expect(engine.getSnapshot().stage).toBe("flat");
    expect(engine.getSnapshot().rotation[0]).toBeCloseTo(-30, 6);
    // Snap-complete the unroll morph: it lands homed on the clicked
    // country (v0.2.3), centroid centered at zoomForArea zoom.
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    const snap = engine.getSnapshot();
    expect(snap.morph).toBe(1);
    const centered = projectAt(
      1,
      snap.scale,
      [snap.rotation[0], 0, 0],
      snap.translate,
      [30, 40],
    );
    expect(centered[0]).toBeCloseTo(600, 4);
    expect(centered[1]).toBeCloseTo(400, 4);
    engine.destroy();
  });

  /**
   * Unroll-with-selection homes flat (v0.2.3): a country selected
   * before unrolling is the landing view, via every trigger.
   * Without a selection the fit-world landing is unchanged.
   */
  it("unroll with a selection lands homed; without, lands fit", () => {
    const homed = makeEngine();
    homed.engine.mount();
    homed.engine.setCountries([countryA(), countryB()]);
    homed.engine.expand();
    homed.engine.focusCountry("002");
    homed.engine.unroll();
    const snap = homed.engine.getSnapshot();
    expect(snap.stage).toBe("flat");
    expect(snap.morph).toBe(1);
    const centered = projectAt(
      1,
      snap.scale,
      [snap.rotation[0], 0, 0],
      snap.translate,
      [30, 40],
    );
    expect(centered[0]).toBeCloseTo(600, 4);
    expect(centered[1]).toBeCloseTo(400, 4);
    homed.engine.destroy();

    const fit = makeEngine();
    fit.engine.mount();
    fit.engine.setCountries([countryA(), countryB()]);
    fit.engine.expand();
    fit.engine.unroll();
    // Fit landing: translate is viewport center, scale is fit scale
    // (homed scale above is zoomForArea 2.4x this).
    expect(fit.engine.getSnapshot().translate).toEqual([600, 400]);
    expect(snap.scale / fit.engine.getSnapshot().scale).toBeCloseTo(2.4, 6);
    fit.engine.destroy();
  });

  it("wheel past the unroll threshold also lands homed", () => {
    const { engine, dispatch } = makeEngine();
    engine.mount();
    engine.setCountries([countryA(), countryB()]);
    engine.expand();
    engine.focusCountry("002");
    dispatch("wheel", { deltaY: -300, preventDefault: () => undefined });
    const snap = engine.getSnapshot();
    expect(snap.stage).toBe("flat");
    const centered = projectAt(
      1,
      snap.scale,
      [snap.rotation[0], 0, 0],
      snap.translate,
      [30, 40],
    );
    expect(centered[0]).toBeCloseTo(600, 4);
    expect(centered[1]).toBeCloseTo(400, 4);
    engine.destroy();
  });

  /**
   * Flat drag at fit scale (v0.2.3 bug): the map is smaller than
   * the viewport vertically, so the old pan bounds inverted and
   * the first drag move pinned the translate to one end — the map
   * shot down and then wouldn't drag until zoomed. Now the first
   * drag moves exactly by the drag delta, with margin give.
   */
  it("first flat drag at fit scale moves by the drag delta, no shoot", () => {
    const { engine, dispatch } = makeEngine();
    engine.mount();
    engine.setCountries([countryA(), countryB()]);
    engine.expand();
    engine.unroll();
    expect(engine.getSnapshot().translate).toEqual([600, 400]);
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    dispatch("pointermove", {
      pointerId: 1,
      clientX: 640,
      clientY: 430,
      pointerType: "mouse",
    });
    expect(engine.getSnapshot().translate).toEqual([640, 430]);
    // Dragging far stops at center + margin on both axes (fit map
    // is smaller than the viewport on both at 1200x800).
    dispatch("pointermove", {
      pointerId: 1,
      clientX: 2000,
      clientY: 2000,
      pointerType: "mouse",
    });
    expect(engine.getSnapshot().translate).toEqual([680, 480]);
    // And it drags back freely — not stuck at the bound.
    dispatch("pointermove", {
      pointerId: 1,
      clientX: 1900,
      clientY: 1900,
      pointerType: "mouse",
    });
    expect(engine.getSnapshot().translate).toEqual([580, 380]);
    dispatch("pointerup", { pointerId: 1, clientX: 1900, clientY: 1900 });
    engine.destroy();
  });

  it("first flat drag on a tall viewport does not shoot", () => {
    const { engine, dispatch } = makeEngine(true, 800, 1400);
    engine.mount();
    engine.expand();
    engine.unroll();
    expect(engine.getSnapshot().translate).toEqual([400, 700]);
    dispatch("pointerdown", { pointerId: 1, clientX: 400, clientY: 700 });
    dispatch("pointermove", {
      pointerId: 1,
      clientX: 430,
      clientY: 730,
      pointerType: "mouse",
    });
    expect(engine.getSnapshot().translate).toEqual([430, 730]);
    dispatch("pointerup", { pointerId: 1, clientX: 430, clientY: 730 });
    engine.destroy();
  });

  it("zoomed flat drag bounds match the pre-v0.2.3 formula", () => {
    const { engine, dispatch } = makeEngine();
    engine.mount();
    engine.expand();
    engine.unroll();
    // Zoom well in: map exceeds the viewport on both axes.
    dispatch("wheel", { deltaY: -600, preventDefault: () => undefined });
    const { scale } = engine.getSnapshot();
    const halfW = FLAT_HALF_WIDTH * scale;
    expect(halfW).toBeGreaterThan(600);
    expect(scale).toBeGreaterThan(400);
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    dispatch("pointermove", {
      pointerId: 1,
      clientX: 5000,
      clientY: 5000,
      pointerType: "mouse",
    });
    const translate = engine.getSnapshot().translate;
    expect(translate[0]).toBeCloseTo(halfW + 80, 6);
    expect(translate[1]).toBeCloseTo(scale + 80, 6);
    dispatch("pointerup", { pointerId: 1, clientX: 5000, clientY: 5000 });
    engine.destroy();
  });

  /**
   * Homing a northern country centers it outside the pan bounds
   * deliberately; the first drag after must move smoothly from
   * there, not snap back inside the bounds (anchor rule).
   */
  it("first drag after homing a northern country does not snap", () => {
    const { engine, dispatch } = makeEngine();
    engine.mount();
    engine.setCountries([boxCountry("003", [0, 65], 0.02)]);
    engine.expand();
    engine.unroll();
    engine.focusCountry("003");
    const homed = engine.getSnapshot().translate;
    // Sanity: homed translate really is outside the y bound
    // (center 400 + deviation), or this test proves nothing.
    const { scale } = engine.getSnapshot();
    expect(homed[1]).toBeGreaterThan(400 + (scale + 80 - 400));
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    // Dragging further out: no movement, and crucially no snap.
    dispatch("pointermove", {
      pointerId: 1,
      clientX: 600,
      clientY: 430,
      pointerType: "mouse",
    });
    expect(engine.getSnapshot().translate[1]).toBeCloseTo(homed[1], 6);
    // Dragging back in: moves by exactly the drag delta.
    dispatch("pointermove", {
      pointerId: 1,
      clientX: 600,
      clientY: 380,
      pointerType: "mouse",
    });
    expect(engine.getSnapshot().translate[1]).toBeCloseTo(homed[1] - 50, 6);
    dispatch("pointerup", { pointerId: 1, clientX: 600, clientY: 380 });
    engine.destroy();
  });
});

describe("GlobeEngine region pack", () => {
  beforeEach(() => {
    let nextId = 1;
    const callbacks = new Map<number, FrameRequestCallback>();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      callbacks.delete(id);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  function makeRegionEngine(reducedMotion = true) {
    const { canvas, listeners } = stubCanvas(1200, 800);
    const stages: Stage[] = [];
    const localitySelects: (string | null)[] = [];
    const engine = new GlobeEngine(
      canvas,
      {
        onStageChange: (stage) => stages.push(stage),
        onSelect: () => undefined,
        onHover: () => undefined,
        onDetailLoaded: () => undefined,
        onSelectLocality: (slug) => localitySelects.push(slug),
      },
      {
        reducedMotion,
        theme: "dark",
        initialStage: "flat",
        initialDataset: datasetById("density"),
        loadDetail: async () => [],
      },
    );
    const dispatch = (type: string, event: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) {
        (fn as (e: Record<string, unknown>) => void)(event);
      }
    };
    return { engine, stages, localitySelects, dispatch };
  }

  function fakePack() {
    const feature = (id: string, slug: string, name: string, lon: number, lat: number) => ({
      type: "Feature" as const,
      properties: { id, slug, name },
      geometry: {
        type: "Polygon" as const,
        coordinates: [
          [
            [lon, lat],
            [lon + 1, lat],
            [lon + 1, lat + 1],
            [lon, lat + 1],
            [lon, lat],
          ],
        ],
      },
    });
    const regions = [
      {
        id: "51001",
        slug: "alpha-county",
        name: "Alpha County",
        feature: feature("51001", "alpha-county", "Alpha County", -79, 37),
        datum: { id: "51001", slug: "alpha-county", name: "Alpha County", value: 5.3, context: {} },
        centroid: [-78.5, 37.5] as const,
        area: 0.0002,
      },
      {
        id: "51003",
        slug: "beta-county",
        name: "Beta County",
        feature: feature("51003", "beta-county", "Beta County", -78, 37),
        datum: { id: "51003", slug: "beta-county", name: "Beta County", value: 6.0, context: {} },
        centroid: [-77.5, 37.5] as const,
        area: 0.0002,
      },
    ];
    return regions;
  }

  it("enter/exit region transitions stage and regionMix; exit restores flat", async () => {
    const { REGION_PACKS, regionDatasetById } = await import("../src/lib/regions");
    const pack = REGION_PACKS[0]!;
    const { engine, stages } = makeRegionEngine();
    engine.mount();
    engine.enterRegion(pack, fakePack() as never, regionDatasetById(pack, "sales-tax"));
    let snap = engine.getSnapshot();
    expect(snap.stage).toBe("region");
    expect(snap.regionMix).toBe(1);
    expect(snap.regionId).toBe("virginia");
    expect(snap.regionCount).toBe(2);
    expect(snap.scale).toBeGreaterThan(100);
    engine.exitRegion();
    snap = engine.getSnapshot();
    expect(snap.stage).toBe("flat");
    expect(snap.regionMix).toBe(0);
    expect(stages).toEqual(["region", "flat"]);
    engine.destroy();
  });

  it("region drag pans by delta with bounds; click homes; Esc exits", async () => {
    const { REGION_PACKS, regionDatasetById } = await import("../src/lib/regions");
    const pack = REGION_PACKS[0]!;
    const { engine, dispatch, localitySelects } = makeRegionEngine();
    engine.mount();
    engine.enterRegion(pack, fakePack() as never, regionDatasetById(pack, "sales-tax"));
    const before = engine.getSnapshot().translate;
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    dispatch("pointermove", { pointerId: 1, clientX: 640, clientY: 430 });
    dispatch("pointerup", { pointerId: 1, clientX: 640, clientY: 430 });
    const after = engine.getSnapshot().translate;
    expect(after[0] - before[0]).toBeCloseTo(40, 0);
    expect(after[1] - before[1]).toBeCloseTo(30, 0);
    expect(localitySelects).toEqual([]);
    // Click center of the fitted two-county pack selects a locality.
    engine.enterRegion(pack, fakePack() as never, regionDatasetById(pack, "sales-tax"), null, true);
    dispatch("pointerdown", { pointerId: 2, clientX: 450, clientY: 400 });
    dispatch("pointerup", { pointerId: 2, clientX: 450, clientY: 400 });
    expect(localitySelects.length).toBe(1);
    expect(engine.getSnapshot().selectedLocalitySlug).not.toBeNull();
    dispatch("keydown", { key: "Escape", preventDefault: () => undefined });
    expect(engine.getSnapshot().stage).toBe("flat");
    engine.destroy();
  });

  it("gesture mid-enter snap-completes regionMix", async () => {
    const { REGION_PACKS, regionDatasetById } = await import("../src/lib/regions");
    const pack = REGION_PACKS[0]!;
    const { engine, dispatch } = makeRegionEngine(false);
    engine.mount();
    engine.enterRegion(pack, fakePack() as never, regionDatasetById(pack, "sales-tax"));
    expect(engine.getSnapshot().regionMix).toBeLessThan(0.1);
    dispatch("pointerdown", { pointerId: 1, clientX: 600, clientY: 400 });
    expect(engine.getSnapshot().regionMix).toBe(1);
    expect(engine.getSnapshot().stage).toBe("region");
    engine.destroy();
  });
});
