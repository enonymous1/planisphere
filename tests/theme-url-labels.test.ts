import { describe, expect, it } from "vitest";
import { placeLabels } from "../src/lib/labels";
import { readStoredThemeMode, resolveTheme, storeThemeMode } from "../src/lib/theme";
import { parseUrlState, serializeUrlState } from "../src/lib/urlState";

describe("theme mode", () => {
  it("defaults to auto and stores the mode, not the resolved theme", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(readStoredThemeMode(storage)).toBe("auto");
    storeThemeMode(storage, "dark");
    expect(readStoredThemeMode(storage)).toBe("dark");
    storeThemeMode(storage, "auto");
    expect(readStoredThemeMode(storage)).toBe("auto");
  });

  it("survives throwing storage and garbage values", () => {
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readStoredThemeMode(throwing)).toBe("auto");
    expect(() => storeThemeMode(throwing, "light")).not.toThrow();
    expect(readStoredThemeMode({ getItem: () => "purple" })).toBe("auto");
    expect(readStoredThemeMode(null)).toBe("auto");
  });

  it("auto follows the system, explicit modes win", () => {
    expect(resolveTheme("auto", true)).toBe("dark");
    expect(resolveTheme("auto", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("deep-link URL state", () => {
  it("parses view and country, padding numeric ids", () => {
    expect(parseUrlState("")).toEqual({ stage: "idle", countryId: null });
    expect(parseUrlState("?view=flat&country=840")).toEqual({
      stage: "flat",
      countryId: "840",
    });
    expect(parseUrlState("?view=globe&country=4")).toEqual({
      stage: "globe",
      countryId: "004",
    });
  });

  it("rejects garbage", () => {
    expect(parseUrlState("?view=sideways&country=USA")).toEqual({
      stage: "idle",
      countryId: null,
    });
    expect(parseUrlState("?country=1234").countryId).toBeNull();
  });

  it("serializes round-trip, idle is empty", () => {
    expect(serializeUrlState({ stage: "idle", countryId: null })).toBe("");
    const state = { stage: "flat" as const, countryId: "250" };
    expect(parseUrlState(serializeUrlState(state))).toEqual(state);
  });
});

describe("label placement", () => {
  const measure = (text: string, fontSize: number) => text.length * fontSize * 0.6;

  it("higher priority wins collisions", () => {
    const placed = placeLabels(
      [
        { text: "Small", x: 100, y: 100, priority: 1, fontSize: 11, alpha: 1 },
        { text: "Bigland", x: 104, y: 102, priority: 10, fontSize: 11, alpha: 1 },
        { text: "Faraway", x: 400, y: 300, priority: 1, fontSize: 11, alpha: 1 },
      ],
      measure,
    );
    expect(placed.map((p) => p.text)).toEqual(["Bigland", "Faraway"]);
  });

  it("respects the label cap", () => {
    const candidates = Array.from({ length: 100 }, (_, i) => ({
      text: `C${i}`,
      x: i * 100,
      y: 0,
      priority: 100 - i,
      fontSize: 11,
      alpha: 1,
    }));
    expect(placeLabels(candidates, measure, 10)).toHaveLength(10);
  });
});
