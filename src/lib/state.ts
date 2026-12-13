import type { DatasetId } from "./datasets";
import type { RegionDatasetId, RegionPackId } from "./regions";
import type { Stage, ThemeMode } from "./types";

/**
 * App-level state machine. React owns this; the GlobeEngine owns the
 * continuous view (rotation, morph, zoom) and reports only discrete
 * stage/selection changes back through these actions.
 *
 * Stages: idle (small globe) -> globe (expanded, rotatable) -> flat
 * (unrolled choropleth) -> region (drill-down pack, v0.3.0). Every
 * transition is reversible; invalid
 * transitions are ignored rather than throwing, so a stray engine event
 * can never wedge the UI.
 */
export interface AppState {
  stage: Stage;
  selectedId: string | null;
  hoverId: string | null;
  themeMode: ThemeMode;
  datasetId: DatasetId;
  tableOpen: boolean;
  /** True once the 50m geometry tier has loaded (flat detail). */
  detailLoaded: boolean;
  /** Active drill-down pack while stage === "region" (kept for return). */
  regionId: RegionPackId | null;
  regionDatasetId: RegionDatasetId;
  selectedLocalitySlug: string | null;
  hoverLocalitySlug: string | null;
}

export type AppAction =
  | { type: "expand" }
  | { type: "unroll" }
  | { type: "rollUp" }
  | { type: "collapse" }
  | { type: "stageChanged"; stage: Stage }
  | { type: "select"; id: string | null }
  | { type: "hover"; id: string | null }
  | { type: "themeMode"; mode: ThemeMode }
  | { type: "dataset"; id: DatasetId }
  | { type: "toggleTable"; open?: boolean }
  | { type: "detailLoaded" }
  | { type: "enterRegion"; packId: RegionPackId; datasetId?: RegionDatasetId }
  | { type: "exitRegion" }
  | { type: "regionDataset"; id: RegionDatasetId }
  | { type: "selectLocality"; slug: string | null }
  | { type: "hoverLocality"; slug: string | null };

const TRANSITIONS: Record<Stage, Partial<Record<AppAction["type"], Stage>>> = {
  idle: { expand: "globe", unroll: "flat" },
  globe: { unroll: "flat", collapse: "idle", rollUp: "idle", enterRegion: "region" },
  flat: { rollUp: "globe", collapse: "idle", enterRegion: "region" },
  region: { exitRegion: "flat", rollUp: "flat", collapse: "idle" },
};

export function canTransition(stage: Stage, actionType: AppAction["type"]): boolean {
  return TRANSITIONS[stage][actionType] !== undefined;
}

export function reducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "expand":
    case "unroll":
    case "rollUp":
    case "collapse": {
      const next = TRANSITIONS[state.stage][action.type];
      if (!next || next === state.stage) return state;
      return { ...state, stage: next };
    }
    case "stageChanged":
      // Engine is the source of truth for where a gesture landed.
      return action.stage === state.stage
        ? state
        : {
            ...state,
            stage: action.stage,
            hoverLocalitySlug: action.stage === "region" ? state.hoverLocalitySlug : null,
          };
    case "select":
      return action.id === state.selectedId ? state : { ...state, selectedId: action.id };
    case "hover":
      return action.id === state.hoverId ? state : { ...state, hoverId: action.id };
    case "themeMode":
      return action.mode === state.themeMode ? state : { ...state, themeMode: action.mode };
    case "dataset":
      return action.id === state.datasetId ? state : { ...state, datasetId: action.id };
    case "toggleTable": {
      const open = action.open ?? !state.tableOpen;
      return open === state.tableOpen ? state : { ...state, tableOpen: open };
    }
    case "detailLoaded":
      return state.detailLoaded ? state : { ...state, detailLoaded: true };
    case "enterRegion": {
      if (!TRANSITIONS[state.stage].enterRegion && state.stage !== "region") return state;
      return {
        ...state,
        stage: "region",
        regionId: action.packId,
        regionDatasetId: action.datasetId ?? state.regionDatasetId,
      };
    }
    case "exitRegion":
      return state.stage === "region"
        ? { ...state, stage: "flat", hoverLocalitySlug: null }
        : state;
    case "regionDataset":
      return action.id === state.regionDatasetId
        ? state
        : { ...state, regionDatasetId: action.id };
    case "selectLocality":
      return action.slug === state.selectedLocalitySlug
        ? state
        : { ...state, selectedLocalitySlug: action.slug };
    case "hoverLocality":
      return action.slug === state.hoverLocalitySlug
        ? state
        : { ...state, hoverLocalitySlug: action.slug };
    default:
      return state;
  }
}

export function initialState(
  themeMode: ThemeMode,
  stage: Stage,
  selectedId: string | null,
  datasetId: DatasetId,
  region?: {
    regionId: RegionPackId | null;
    regionDatasetId: RegionDatasetId;
    selectedLocalitySlug: string | null;
  },
): AppState {
  return {
    stage,
    selectedId,
    hoverId: null,
    themeMode,
    datasetId,
    tableOpen: false,
    detailLoaded: false,
    regionId: region?.regionId ?? null,
    regionDatasetId: region?.regionDatasetId ?? "sales-tax",
    selectedLocalitySlug: region?.selectedLocalitySlug ?? null,
    hoverLocalitySlug: null,
  };
}
