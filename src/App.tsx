import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { DataTable, type DataTableRow } from "./components/DataTable";
import { DatasetPicker } from "./components/DatasetPicker";
import { DetailCard } from "./components/DetailCard";
import { Legend } from "./components/Legend";
import { RegionDetailCard } from "./components/RegionDetailCard";
import { SearchCombobox, type SearchItem } from "./components/SearchCombobox";
import { ThemePicker } from "./components/ThemePicker";
import { GlobeEngine } from "./engine/GlobeEngine";
import {
  fetchDataset,
  fetchGeometry,
  fetchRegionDataset,
  fetchRegionGeometry,
  fetchRegionContext,
  fetchRegionOverlay,
  joinCountries,
  joinRegions,
} from "./lib/data";
import { contextValue, DATASETS, datasetById, type DatasetId } from "./lib/datasets";
import {
  REGION_PACKS,
  regionContextText,
  regionContextValue,
  regionDatasetById,
  regionPackById,
  regionPackForCountry,
  type RegionDatasetId,
  type RegionPackDescriptor,
} from "./lib/regions";
import { initialState, reducer } from "./lib/state";
import { readStoredThemeMode, resolveTheme, storeThemeMode } from "./lib/theme";
import type {
  Country,
  CountryFeature,
  DatasetFile,
  Region,
  RegionDatasetFile,
  RegionGeometryFile,
  RegionContextFile,
  RegionOverlayFile,
  Stage,
  ThemeMode,
} from "./lib/types";
import { parseUrlState, replaceUrlState } from "./lib/urlState";

declare global {
  interface Window {
    /** Exposed for screenshot/verification tooling. */
    planisphere?: GlobeEngine;
  }
}

const HINTS: Record<Stage, string> = {
  idle: "Drag to rotate · click to expand · R resets view",
  globe: "Drag to rotate · click a country to center it · double-click to unroll",
  flat: "Drag to pan · scroll to zoom · click a country to center it",
  region: "Drag to pan · scroll to zoom · click a locality to center it · Esc for world",
};

export function App() {
  const [initialUrl] = useState(() => parseUrlState(window.location.search));
  const [state, dispatch] = useReducer(reducer, undefined, () =>
    initialState(
      readStoredThemeMode(window.localStorage),
      initialUrl.stage,
      initialUrl.countryId,
      initialUrl.datasetId,
      {
        regionId: initialUrl.regionId,
        regionDatasetId: initialUrl.regionDatasetId,
        selectedLocalitySlug: initialUrl.localitySlug,
      },
    ),
  );
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [countries, setCountries] = useState<Country[]>([]);
  const [dataset, setDataset] = useState<DatasetFile | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [engineReady, setEngineReady] = useState(0);
  const [regions, setRegions] = useState<Region[]>([]);
  const [regionDataset, setRegionDataset] = useState<RegionDatasetFile | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GlobeEngine | null>(null);
  const datasetFilesRef = useRef(new Map<DatasetId, DatasetFile>());
  const features110Ref = useRef<CountryFeature[]>([]);
  const features50Ref = useRef<CountryFeature[] | null>(null);
  const countriesRef = useRef<Country[]>([]);
  const datasetIdRef = useRef(state.datasetId);
  datasetIdRef.current = state.datasetId;
  const regionGeometryRef = useRef(new Map<string, RegionGeometryFile>());
  const regionDatasetFilesRef = useRef(new Map<string, RegionDatasetFile>());
  const regionOverlaysRef = useRef(new Map<string, RegionOverlayFile[]>());
  const regionContextRef = useRef(new Map<string, RegionContextFile | null>());
  const descriptor = datasetById(state.datasetId);
  const activePack = regionPackById(state.regionId);
  const regionDescriptor = activePack
    ? regionDatasetById(activePack, state.regionDatasetId)
    : null;
  const drillPack = regionPackForCountry(state.selectedId);
  const resolvedTheme = resolveTheme(state.themeMode, systemDark);
  const resolvedThemeRef = useRef(resolvedTheme);
  resolvedThemeRef.current = resolvedTheme;

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.dataset.themeMode = state.themeMode;
    document.documentElement.style.colorScheme = resolvedTheme;
    engineRef.current?.setTheme(resolvedTheme);
  }, [resolvedTheme, state.themeMode]);

  const loadDatasetFile = useCallback(async (id: DatasetId): Promise<DatasetFile> => {
    const cached = datasetFilesRef.current.get(id);
    if (cached) return cached;
    const file = await fetchDataset(datasetById(id));
    datasetFilesRef.current.set(id, file);
    return file;
  }, []);

  const loadDetail = useCallback(async (): Promise<Country[]> => {
    const [features, data] = await Promise.all([
      features50Ref.current
        ? Promise.resolve(features50Ref.current)
        : fetchGeometry("50m").then((loaded) => {
            features50Ref.current = loaded;
            return loaded;
          }),
      loadDatasetFile(datasetIdRef.current),
    ]);
    return joinCountries(features, data, countriesRef.current);
  }, [loadDatasetFile]);

  const loadRegionPack = useCallback(
    async (pack: RegionPackDescriptor, datasetId: RegionDatasetId) => {
      const descriptorForPack = regionDatasetById(pack, datasetId);
      let geometry = regionGeometryRef.current.get(pack.id);
      if (!geometry) {
        geometry = await fetchRegionGeometry(pack);
        regionGeometryRef.current.set(pack.id, geometry);
      }
      const key = `${pack.id}/${descriptorForPack.id}`;
      let file = regionDatasetFilesRef.current.get(key);
      if (!file) {
        file = await fetchRegionDataset(descriptorForPack);
        regionDatasetFilesRef.current.set(key, file);
      }
      let overlays = regionOverlaysRef.current.get(pack.id);
      if (!overlays) {
        overlays = await Promise.all(
          (pack.overlays ?? []).map((overlay) => fetchRegionOverlay(overlay)),
        );
        regionOverlaysRef.current.set(pack.id, overlays);
      }
      let context = regionContextRef.current.get(pack.id);
      if (context === undefined) {
        context = pack.context ? await fetchRegionContext(pack.context) : null;
        regionContextRef.current.set(pack.id, context);
      }
      return {
        geometry,
        file,
        descriptor: descriptorForPack,
        joined: joinRegions(geometry, file),
        overlays,
        context,
      };
    },
    [],
  );

  const enterPack = useCallback(
    async (
      pack: RegionPackDescriptor,
      datasetId: RegionDatasetId,
      localitySlug: string | null = null,
      instant = false,
    ) => {
      try {
        const loaded = await loadRegionPack(pack, datasetId);
        setRegions(loaded.joined);
        setRegionDataset(loaded.file);
        dispatch({ type: "enterRegion", packId: pack.id, datasetId });
        dispatch({ type: "select", id: pack.parentCountryId });
        dispatch({ type: "selectLocality", slug: localitySlug });
        engineRef.current?.enterRegion(
          pack,
          loaded.joined,
          loaded.descriptor,
          localitySlug,
          instant,
          loaded.overlays,
          loaded.context,
        );
      } catch (error: unknown) {
        setLoadError(error instanceof Error ? error.message : "Failed to load region pack");
      }
    },
    [loadRegionPack],
  );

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
        onSelectLocality: (slug) => dispatch({ type: "selectLocality", slug }),
        onHoverLocality: (slug) => dispatch({ type: "hoverLocality", slug }),
      },
      {
        reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        theme: resolvedThemeRef.current,
        initialStage: initialUrl.stage,
        initialDataset: datasetById(initialUrl.datasetId),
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchGeometry("110m"), loadDatasetFile(initialUrl.datasetId)])
      .then(([features, data]) => {
        if (cancelled) return;
        features110Ref.current = features;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (!engineRef.current || countries.length === 0) return;
    engineRef.current.setCountries(countries);
    if (initialUrl.regionId && !deepLinkApplied.current) {
      deepLinkApplied.current = true;
      const pack = regionPackById(initialUrl.regionId);
      if (pack) {
        void enterPack(pack, initialUrl.regionDatasetId, initialUrl.localitySlug, true);
      }
    } else if (initialUrl.countryId && !deepLinkApplied.current) {
      deepLinkApplied.current = true;
      engineRef.current.focusCountry(initialUrl.countryId, true);
    }
  }, [countries, engineReady, initialUrl, enterPack]);

  const appliedDatasetRef = useRef(initialUrl.datasetId);
  useEffect(() => {
    if (state.datasetId === appliedDatasetRef.current) return;
    if (features110Ref.current.length === 0) return;
    let cancelled = false;
    loadDatasetFile(state.datasetId)
      .then((data) => {
        if (cancelled) return;
        appliedDatasetRef.current = state.datasetId;
        setDataset(data);
        const joined110 = joinCountries(features110Ref.current, data, countriesRef.current);
        countriesRef.current = joined110;
        setCountries(joined110);
        const joined50 = features50Ref.current
          ? joinCountries(features50Ref.current, data, joined110)
          : null;
        engineRef.current?.setDataset(datasetById(state.datasetId), joined110, joined50);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : "Failed to load dataset");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [state.datasetId, countries.length, loadDatasetFile]);

  // Region metric switch: lazy-load the dataset file, re-join, crossfade.
  const appliedRegionDatasetRef = useRef<string | null>(null);
  useEffect(() => {
    if (state.stage !== "region" || !activePack || !regionDescriptor) return;
    const key = `${activePack.id}/${regionDescriptor.id}`;
    if (appliedRegionDatasetRef.current === key) return;
    if (regions.length === 0) {
      appliedRegionDatasetRef.current = key;
      return;
    }
    let cancelled = false;
    loadRegionPack(activePack, regionDescriptor.id)
      .then((loaded) => {
        if (cancelled) return;
        appliedRegionDatasetRef.current = key;
        setRegions(loaded.joined);
        setRegionDataset(loaded.file);
        engineRef.current?.setRegionDataset(loaded.descriptor, loaded.joined);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : "Failed to load region dataset");
        }
      });
    return () => {
      cancelled = true;
    };
    // regions.length gates first entry; identity changes are handled by key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.stage, state.regionDatasetId, activePack?.id, regions.length, loadRegionPack]);

  useEffect(() => {
    engineRef.current?.setSelected(state.selectedId);
  }, [state.selectedId, engineReady]);

  useEffect(() => {
    engineRef.current?.setSelectedLocality(state.selectedLocalitySlug);
  }, [state.selectedLocalitySlug, engineReady]);

  useEffect(() => {
    replaceUrlState({
      stage: state.stage,
      countryId: state.selectedId,
      datasetId: state.datasetId,
      regionId: state.regionId,
      localitySlug: state.selectedLocalitySlug,
      regionDatasetId: state.regionDatasetId,
    });
  }, [
    state.stage,
    state.selectedId,
    state.datasetId,
    state.regionId,
    state.selectedLocalitySlug,
    state.regionDatasetId,
  ]);

  const selectedCountry = useMemo(
    () => countries.find((c) => c.id != null && c.id === state.selectedId) ?? null,
    [countries, state.selectedId],
  );
  const hoverCountry = useMemo(
    () => countries.find((c) => c.id != null && c.id === state.hoverId) ?? null,
    [countries, state.hoverId],
  );
  const selectedRegion = useMemo(
    () => regions.find((r) => r.slug === state.selectedLocalitySlug) ?? null,
    [regions, state.selectedLocalitySlug],
  );
  const hoverRegion = useMemo(
    () => regions.find((r) => r.slug === state.hoverLocalitySlug) ?? null,
    [regions, state.hoverLocalitySlug],
  );

  const selectAndFocus = useCallback((id: string) => {
    dispatch({ type: "select", id });
    engineRef.current?.focusCountry(id);
  }, []);

  const onThemeMode = useCallback((mode: ThemeMode) => {
    dispatch({ type: "themeMode", mode });
    storeThemeMode(window.localStorage, mode);
  }, []);

  const inRegion = state.stage === "region" && activePack != null && regionDescriptor != null;

  const searchItems: SearchItem[] = useMemo(() => {
    if (inRegion && regionDescriptor) {
      return regions.map((region) => ({
        id: region.slug,
        name: region.name,
        sublabel: region.datum ? regionDescriptor.formatShort(region.datum.value) : "no data",
      }));
    }
    const countryItems = countries
      .filter((c) => c.id != null)
      .map((country) => ({
        id: country.id!,
        name: country.name,
        sublabel: country.datum ? descriptor.formatShort(country.datum.value) : "no data",
      }));
    const packItems = REGION_PACKS.map((pack) => ({
      id: `region:${pack.id}`,
      name: pack.label,
      sublabel: pack.drillLabel.toLowerCase(),
    }));
    return [...packItems, ...countryItems];
  }, [inRegion, regionDescriptor, regions, countries, descriptor]);

  const onSearchSelect = useCallback(
    (id: string) => {
      if (id.startsWith("region:")) {
        const pack = regionPackById(id.slice("region:".length));
        if (pack) void enterPack(pack, state.regionDatasetId);
        return;
      }
      if (state.stage === "region") {
        dispatch({ type: "selectLocality", slug: id });
        engineRef.current?.focusLocality(id);
        return;
      }
      selectAndFocus(id);
    },
    [enterPack, selectAndFocus, state.regionDatasetId, state.stage],
  );

  const tableRows: DataTableRow[] = useMemo(() => {
    if (inRegion && regionDescriptor) {
      return regions.map((region) => ({
        id: region.slug,
        name: region.name,
        value: region.datum?.value ?? null,
        valueText: region.datum ? regionDescriptor.formatValue(region.datum.value) : "No data",
        contextText: regionDescriptor.contextFields.map((field) =>
          region.datum ? regionContextText(region.datum, field) : "—",
        ),
        contextSort: region.datum
          ? regionContextValue(
              region.datum,
              regionDescriptor.contextFields.find((field) => field.kind !== "text") ??
                regionDescriptor.contextFields[0]!,
            )
          : null,
      }));
    }
    return countries.map((country) => ({
      id: country.id,
      name: country.name,
      value: country.datum?.value ?? null,
      valueText: country.datum ? descriptor.formatValue(country.datum.value) : "No data",
      contextText: descriptor.contextFields.map((field) =>
        field.format(country.datum ? contextValue(country.datum, field) : null),
      ),
      contextSort: country.datum?.population ?? null,
    }));
  }, [inRegion, regionDescriptor, regions, countries, descriptor]);

  const subtitle = inRegion && regionDescriptor ? regionDescriptor.subtitle : descriptor.subtitle;
  const markerNote =
    activePack?.markers && activePack.markers.length > 0
      ? ` Star markers show ${activePack.markers
          .map((m) => (m.kind === "capital" ? `${m.name}, the capital` : m.name))
          .join(" and ")} for orientation.`
      : "";
  const contextNote = activePack?.context
    ? " Surrounding areas are shown muted for context and carry no data; zooming out past the pack shows them in full before returning to the world."
    : "";
  const canvasLabel = inRegion && activePack && regionDescriptor
    ? `${activePack.label} locality map of ${regionDescriptor.title.toLowerCase()}, ${regionDescriptor.year}. Arrow keys pan, plus and minus zoom, Escape returns to the world map. Use the locality search or data table for exact values.${markerNote}${contextNote}`
    : state.stage === "idle"
      ? `Globe of the Earth showing ${descriptor.title.toLowerCase()} when expanded. Drag or use arrow keys to rotate it, two-finger twist rolls it, press R to reset the view, press Enter to expand it, then unroll it into a flat map.`
      : state.stage === "globe"
        ? `Expanded globe colored by ${descriptor.title.toLowerCase()}, ${descriptor.year}. Drag to rotate, two-finger twist rolls, arrow keys rotate, plus and minus zoom, Enter unrolls into a flat map, Escape collapses.`
        : `Flat world map of ${descriptor.title.toLowerCase()} by country, ${descriptor.year}. Arrow keys pan, plus and minus zoom, Escape rolls the map back into a globe. Use the country search or data table for exact values.`;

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
          <span className="wordmark-sub">{subtitle}</span>
        </div>
        <div className="top-bar-actions">
          {inRegion && activePack && regionDescriptor ? (
            <DatasetPicker
              options={activePack.datasets}
              activeId={regionDescriptor.id}
              onChange={(id) => dispatch({ type: "regionDataset", id: id as RegionDatasetId })}
            />
          ) : (
            <DatasetPicker
              options={DATASETS}
              activeId={state.datasetId}
              onChange={(id) => dispatch({ type: "dataset", id: id as DatasetId })}
            />
          )}
          {state.stage !== "idle" && (countries.length > 0 || regions.length > 0) && (
            <SearchCombobox
              label={inRegion ? "Search localities" : "Search countries and regions"}
              placeholder={inRegion ? "Search localities…" : "Search countries…"}
              items={searchItems}
              onSelect={onSearchSelect}
            />
          )}
          <ThemePicker mode={state.themeMode} onChange={onThemeMode} />
        </div>
      </header>

      {inRegion && activePack && (
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <button type="button" onClick={() => engineRef.current?.exitRegion()}>
            World
          </button>
          <span aria-hidden="true">›</span>
          <button type="button" onClick={() => engineRef.current?.exitRegion()}>
            {activePack.parentCountryLabel}
          </button>
          <span aria-hidden="true">›</span>
          <span aria-current="page">{activePack.label}</span>
        </nav>
      )}

      {loadError && (
        <div className="load-error" role="alert">
          Map data failed to load ({loadError}). Reload to retry.
        </div>
      )}

      {inRegion && regionDescriptor && regionDataset ? (
        <Legend
          title={regionDescriptor.title}
          legendTitle={regionDescriptor.legendTitle}
          year={regionDescriptor.year}
          thresholds={regionDescriptor.thresholds}
          binLabels={regionDescriptor.legendBinLabels}
          formatEdge={regionDescriptor.formatEdge}
          values={regionDataset.regions.map((r) => r.value)}
          noDataCount={regionDataset.noData.length}
          theme={resolvedTheme}
        />
      ) : (
        state.stage !== "idle" &&
        dataset && (
          <Legend
            title={descriptor.title}
            legendTitle={descriptor.legendTitle}
            year={descriptor.year}
            thresholds={descriptor.thresholds}
            formatEdge={descriptor.formatEdge}
            values={dataset.countries.map((c) => c.value)}
            noDataCount={dataset.noData.length}
            theme={resolvedTheme}
          />
        )
      )}

      {inRegion && activePack && regionDescriptor && selectedRegion ? (
        <RegionDetailCard
          pack={activePack}
          descriptor={regionDescriptor}
          region={selectedRegion}
          onClose={() => dispatch({ type: "selectLocality", slug: null })}
        />
      ) : (
        selectedCountry &&
        state.stage !== "idle" &&
        state.stage !== "region" && (
          <DetailCard
            descriptor={descriptor}
            country={selectedCountry}
            onClose={() => dispatch({ type: "select", id: null })}
          />
        )
      )}

      {state.tableOpen && (countries.length > 0 || regions.length > 0) && (
        <DataTable
          title={
            inRegion && activePack && regionDescriptor
              ? `${regionDescriptor.title} by locality (${regionDescriptor.year})`
              : `${descriptor.title} by country (${descriptor.year})`
          }
          nameLabel={inRegion ? "Locality" : "Country"}
          valueLabel={inRegion && regionDescriptor ? regionDescriptor.legendTitle : descriptor.legendTitle}
          contextLabels={
            inRegion && regionDescriptor
              ? regionDescriptor.contextFields.map((f) => f.label)
              : descriptor.contextFields.map((f) => f.label)
          }
          rows={tableRows}
          selectedId={inRegion ? state.selectedLocalitySlug : state.selectedId}
          sourceNote={
            inRegion && regionDescriptor ? regionDescriptor.tableSourceNote : descriptor.tableSourceNote
          }
          onSelect={(id) => {
            onSearchSelect(id);
            dispatch({ type: "toggleTable", open: false });
          }}
          onClose={() => dispatch({ type: "toggleTable", open: false })}
        />
      )}

      <div className="bottom-bar">
        {inRegion && hoverRegion && regionDescriptor ? (
          <div className="hover-chip" aria-hidden="true">
            {hoverRegion.name}
            {hoverRegion.datum
              ? ` · ${regionDescriptor.formatShort(hoverRegion.datum.value)}`
              : " · no data"}
          </div>
        ) : (
          hoverCountry &&
          state.stage !== "idle" && (
            <div className="hover-chip" aria-hidden="true">
              {hoverCountry.name}
              {hoverCountry.datum
                ? ` · ${descriptor.formatShort(hoverCountry.datum.value)}`
                : " · no data"}
            </div>
          )
        )}
        <p className="hint">{HINTS[state.stage]}</p>
        <nav className="controls" aria-label="Map controls">
          {state.stage === "idle" && (
            <>
              <button type="button" className="control primary" onClick={() => engineRef.current?.expand()}>
                Expand globe
              </button>
              <button type="button" className="control" onClick={() => engineRef.current?.resetView()}>
                Reset view
              </button>
            </>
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
          {state.stage === "region" && (
            <button type="button" className="control primary" onClick={() => engineRef.current?.exitRegion()}>
              Back to world
            </button>
          )}
          {(state.stage === "globe" || state.stage === "flat") && drillPack && (
            <button
              type="button"
              className="control"
              onClick={() => void enterPack(drillPack, state.regionDatasetId)}
            >
              {drillPack.drillLabel}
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
