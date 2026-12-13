import type { DatasetId } from "./datasets";
import type { Stage, ThemeMode } from "./types";

/**
 * App-level state machine. React owns this; the GlobeEngine owns the
 * continuous view (rotation, morph, zoom) and reports only discrete
 * stage/selection changes back through these actions.
 *
 * Stages: idle (small globe) -> globe (expanded, rotatable) -> flat
 * (unrolled choropleth). Every transition is reversible; invalid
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
  | { type: "detailLoaded" };

const TRANSITIONS: Record<Stage, Partial<Record<AppAction["type"], Stage>>> = {
  idle: { expand: "globe", unroll: "flat" },
  globe: { unroll: "flat", collapse: "idle", rollUp: "idle" },
  flat: { rollUp: "globe", collapse: "idle" },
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
      return action.stage === state.stage ? state : { ...state, stage: action.stage };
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
    default:
      return state;
  }
}

export function initialState(
  themeMode: ThemeMode,
  stage: Stage,
  selectedId: string | null,
  datasetId: DatasetId,
): AppState {
  return {
    stage,
    selectedId,
    hoverId: null,
    themeMode,
    datasetId,
    tableOpen: false,
    detailLoaded: false,
  };
}
