import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobeEngine } from "../src/engine/GlobeEngine";
import { datasetById } from "../src/lib/datasets";
import type { Stage } from "../src/lib/types";

/**
 * StrictMode guard: mount/destroy must be idempotent and symmetric.
 * React 19 StrictMode double-invokes effects in dev, so a leaked
 * listener or rAF loop here would double every gesture in production
 * the moment anything remounts the canvas.
 */

function stubCanvas() {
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
    clientWidth: 1200,
    clientHeight: 800,
    style: {} as Record<string, string>,
    getContext: () => ctx,
    addEventListener: (type: string, fn: unknown) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: unknown) => {
      listeners.get(type)?.delete(fn);
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }),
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

  function makeEngine(reducedMotion = true) {
    const { canvas, listeners } = stubCanvas();
    const stages: Stage[] = [];
    const loadDetail = vi.fn(async () => []);
    const engine = new GlobeEngine(
      canvas,
      {
        onStageChange: (stage) => stages.push(stage),
        onSelect: () => undefined,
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
    return { engine, listeners, stages, loadDetail, dispatch };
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
});
