import { describe, expect, it } from "vitest";
import { canTransition, initialState, reducer } from "../src/lib/state";

describe("stage state machine", () => {
  it("idle -> globe -> flat -> globe -> idle", () => {
    let state = initialState("auto", "idle", null, "density");
    state = reducer(state, { type: "expand" });
    expect(state.stage).toBe("globe");
    state = reducer(state, { type: "unroll" });
    expect(state.stage).toBe("flat");
    state = reducer(state, { type: "rollUp" });
    expect(state.stage).toBe("globe");
    state = reducer(state, { type: "collapse" });
    expect(state.stage).toBe("idle");
  });

  it("idle can unroll straight to flat, flat can collapse to idle", () => {
    let state = initialState("auto", "idle", null, "density");
    state = reducer(state, { type: "unroll" });
    expect(state.stage).toBe("flat");
    state = reducer(state, { type: "collapse" });
    expect(state.stage).toBe("idle");
  });

  it("invalid transitions are ignored, not thrown", () => {
    const idle = initialState("auto", "idle", null, "density");
    expect(reducer(idle, { type: "rollUp" })).toBe(idle);
    expect(reducer(idle, { type: "collapse" })).toBe(idle);
    const flat = initialState("auto", "flat", null, "density");
    expect(reducer(flat, { type: "expand" })).toBe(flat);
    expect(reducer(flat, { type: "unroll" })).toBe(flat);
  });

  it("canTransition mirrors the table", () => {
    expect(canTransition("idle", "expand")).toBe(true);
    expect(canTransition("idle", "rollUp")).toBe(false);
    expect(canTransition("flat", "rollUp")).toBe(true);
    expect(canTransition("globe", "unroll")).toBe(true);
  });

  it("engine stageChanged is authoritative", () => {
    const state = initialState("auto", "idle", null, "density");
    expect(reducer(state, { type: "stageChanged", stage: "flat" }).stage).toBe("flat");
    expect(reducer(state, { type: "stageChanged", stage: "idle" })).toBe(state);
  });

  it("selection/hover/theme/table actions", () => {
    let state = initialState("auto", "flat", null, "density");
    state = reducer(state, { type: "select", id: "840" });
    expect(state.selectedId).toBe("840");
    expect(reducer(state, { type: "select", id: "840" })).toBe(state);
    state = reducer(state, { type: "hover", id: "484" });
    expect(state.hoverId).toBe("484");
    state = reducer(state, { type: "themeMode", mode: "dark" });
    expect(state.themeMode).toBe("dark");
    state = reducer(state, { type: "toggleTable" });
    expect(state.tableOpen).toBe(true);
    state = reducer(state, { type: "toggleTable", open: false });
    expect(state.tableOpen).toBe(false);
    state = reducer(state, { type: "detailLoaded" });
    expect(state.detailLoaded).toBe(true);
    state = reducer(state, { type: "dataset", id: "gdp" });
    expect(state.datasetId).toBe("gdp");
    expect(reducer(state, { type: "dataset", id: "gdp" })).toBe(state);
  });
});
