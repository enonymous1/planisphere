import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobeEngine } from "../src/engine/GlobeEngine";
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

  function makeEngine() {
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
      { reducedMotion: true, theme: "dark", initialStage: "idle", loadDetail },
    );
    return { engine, listeners, stages, loadDetail };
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
    engine.expand();
    expect(engine.getSnapshot().stage).toBe("globe");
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
});
