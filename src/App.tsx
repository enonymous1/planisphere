import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { DataTable } from "./components/DataTable";
import { DetailCard } from "./components/DetailCard";
import { Legend } from "./components/Legend";
import { SearchCombobox } from "./components/SearchCombobox";
import { ThemePicker } from "./components/ThemePicker";
import { GlobeEngine } from "./engine/GlobeEngine";
import { fetchDataset, fetchGeometry, joinCountries } from "./lib/data";
import { initialState, reducer } from "./lib/state";
import { readStoredThemeMode, resolveTheme, storeThemeMode } from "./lib/theme";
import type { Country, DensityDataset, Stage, ThemeMode } from "./lib/types";
import { parseUrlState, replaceUrlState } from "./lib/urlState";

declare global {
  interface Window {
    /** Exposed for screenshot/verification tooling. */
    planisphere?: GlobeEngine;
  }
}

const HINTS: Record<Stage, string> = {
  idle: "Click the globe",
  globe: "Drag to rotate · scroll to zoom · double-click to unroll",
  flat: "Drag to pan · scroll to zoom · click a country",
};

export function App() {
  const [initialUrl] = useState(() => parseUrlState(window.location.search));
  const [state, dispatch] = useReducer(
    reducer,
    undefined,
    () => initialState(readStoredThemeMode(window.localStorage), initialUrl.stage, initialUrl.countryId),
  );
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [countries, setCountries] = useState<Country[]>([]);
  const [dataset, setDataset] = useState<DensityDataset | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [engineReady, setEngineReady] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GlobeEngine | null>(null);
  const datasetRef = useRef<DensityDataset | null>(null);
  const countriesRef = useRef<Country[]>([]);
  const resolvedTheme = resolveTheme(state.themeMode, systemDark);
  const resolvedThemeRef = useRef(resolvedTheme);
  resolvedThemeRef.current = resolvedTheme;

  // System theme tracking for Auto mode.
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  // Apply theme to document + engine.
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.dataset.themeMode = state.themeMode;
    document.documentElement.style.colorScheme = resolvedTheme;
    engineRef.current?.setTheme(resolvedTheme);
  }, [resolvedTheme, state.themeMode]);

  const loadDetail = useCallback(async (): Promise<Country[]> => {
    const [features, data] = await Promise.all([
      fetchGeometry("50m"),
      datasetRef.current ? Promise.resolve(datasetRef.current) : fetchDataset(),
    ]);
    return joinCountries(features, data, countriesRef.current);
  }, []);

  // Engine lifecycle. StrictMode mounts, destroys, and remounts this
  // effect in dev; GlobeEngine mount/destroy are idempotent and
  // symmetric, so the second mount is a clean start.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new GlobeEngine(
      canvas,
      {
        onStageChange: (stage) => dispatch({ type: "stageChanged", stage }),
        onSelect: (id) => dispatch({ type: "select", id }),
        onHover: (id) => dispatch({ type: "hover", id }),
        onDetailLoaded: () => dispatch({ type: "detailLoaded" }),
      },
      {
        reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        theme: resolvedThemeRef.current,
        initialStage: initialUrl.stage,
        loadDetail,
      },
    );
    engineRef.current = engine;
    window.planisphere = engine;
    engine.mount();
    setEngineReady((n) => n + 1);
    return () => {
      engine.destroy();
      if (engineRef.current === engine) engineRef.current = null;
      if (window.planisphere === engine) delete window.planisphere;
    };
    // initialUrl/loadDetail are stable by construction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // First-load data: 110m geometry + density dataset, same-origin only.
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchGeometry("110m"), fetchDataset()])
      .then(([features, data]) => {
        if (cancelled) return;
        datasetRef.current = data;
        setDataset(data);
        const joined = joinCountries(features, data);
        countriesRef.current = joined;
        setCountries(joined);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : "Failed to load map data");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Push geometry into the engine; honor a deep-linked country once.
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (!engineRef.current || countries.length === 0) return;
    engineRef.current.setCountries(countries);
    if (initialUrl.countryId && !deepLinkApplied.current) {
      deepLinkApplied.current = true;
      engineRef.current.focusCountry(initialUrl.countryId, true);
    }
  }, [countries, engineReady, initialUrl.countryId]);

  // Selection highlight sync (search/table/detail close paths).
  useEffect(() => {
    engineRef.current?.setSelected(state.selectedId);
  }, [state.selectedId, engineReady]);

  // Deep-link URL, replaceState only.
  useEffect(() => {
    replaceUrlState({ stage: state.stage, countryId: state.selectedId });
  }, [state.stage, state.selectedId]);

  const selectedCountry = useMemo(
    () => countries.find((c) => c.id != null && c.id === state.selectedId) ?? null,
    [countries, state.selectedId],
  );
  const hoverCountry = useMemo(
    () => countries.find((c) => c.id != null && c.id === state.hoverId) ?? null,
    [countries, state.hoverId],
  );

  const selectAndFocus = useCallback((id: string) => {
    dispatch({ type: "select", id });
    engineRef.current?.focusCountry(id);
  }, []);

  const onThemeMode = useCallback((mode: ThemeMode) => {
    dispatch({ type: "themeMode", mode });
    storeThemeMode(window.localStorage, mode);
  }, []);

  const year = dataset?.metadata.year ?? 2023;
  const canvasLabel =
    state.stage === "idle"
      ? "Globe of the Earth. Press Enter to expand it, then unroll it into a population-density map."
      : state.stage === "globe"
        ? "Expanded globe. Arrow keys rotate, plus and minus zoom, Enter unrolls into a flat population-density map, Escape collapses."
        : `Flat world map of population density by country, ${year}. Arrow keys pan, plus and minus zoom, Escape rolls the map back into a globe. Use the country search or data table for exact values.`;

  return (
    <div className="app">
      <canvas
        ref={canvasRef}
        className="globe-canvas"
        tabIndex={0}
        role="img"
        aria-label={canvasLabel}
      />

      <header className="top-bar">
        <div className="wordmark">
          <span className="wordmark-name">planisphere</span>
          <span className="wordmark-sub">population density, unrolled</span>
        </div>
        <div className="top-bar-actions">
          {state.stage !== "idle" && countries.length > 0 && (
            <SearchCombobox countries={countries} onSelect={selectAndFocus} />
          )}
          <ThemePicker mode={state.themeMode} onChange={onThemeMode} />
        </div>
      </header>

      {loadError && (
        <div className="load-error" role="alert">
          Map data failed to load ({loadError}). Reload to retry.
        </div>
      )}

      {state.stage === "flat" && dataset && (
        <Legend dataset={dataset} theme={resolvedTheme} year={year} />
      )}

      {selectedCountry && state.stage !== "idle" && (
        <DetailCard
          country={selectedCountry}
          year={year}
          onClose={() => dispatch({ type: "select", id: null })}
        />
      )}

      {state.tableOpen && countries.length > 0 && (
        <DataTable
          countries={countries}
          year={year}
          selectedId={state.selectedId}
          onSelect={(id) => {
            selectAndFocus(id);
            dispatch({ type: "toggleTable", open: false });
          }}
          onClose={() => dispatch({ type: "toggleTable", open: false })}
        />
      )}

      <div className="bottom-bar">
        {hoverCountry && state.stage === "flat" && (
          <div className="hover-chip" aria-hidden="true">
            {hoverCountry.name}
            {hoverCountry.datum
              ? ` · ${hoverCountry.datum.density.toLocaleString("en-US", { maximumFractionDigits: 1 })}/km²`
              : " · no data"}
          </div>
        )}
        <p className="hint">{HINTS[state.stage]}</p>
        <nav className="controls" aria-label="Map controls">
          {state.stage === "idle" && (
            <button type="button" className="control primary" onClick={() => engineRef.current?.expand()}>
              Expand globe
            </button>
          )}
          {state.stage === "globe" && (
            <>
              <button type="button" className="control primary" onClick={() => engineRef.current?.unroll()}>
                Unroll map
              </button>
              <button type="button" className="control" onClick={() => engineRef.current?.collapse()}>
                Collapse
              </button>
            </>
          )}
          {state.stage === "flat" && (
            <button type="button" className="control primary" onClick={() => engineRef.current?.rollUp()}>
              Roll up
            </button>
          )}
          <button
            type="button"
            className="control"
            aria-expanded={state.tableOpen}
            onClick={() => dispatch({ type: "toggleTable" })}
          >
            Data table
          </button>
        </nav>
      </div>
    </div>
  );
}
