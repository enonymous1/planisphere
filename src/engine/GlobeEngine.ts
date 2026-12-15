import {
  geoBounds,
  geoConicEqualArea,
  geoContains,
  geoGraticule10,
  geoPath,
  type GeoProjection,
} from "d3-geo";
import {
  CONTINENT_LABELS,
  globeLabelCandidates,
  placeLabels,
  regionLabelCandidates,
  type LabelCandidate,
} from "../lib/labels";
import type { DatasetDescriptor, DatasetId } from "../lib/datasets";
import type {
  RegionDatasetDescriptor,
  RegionDatasetId,
  RegionPackDescriptor,
  RegionPackId,
} from "../lib/regions";
import {
  cameraPathPoint,
  createMorphProjection,
  easeInOutCubic,
  fadeWindow,
  fitScaleForUnitBounds,
  FLAT_HALF_WIDTH,
  interpolateLogScale,
  regionZoomFloor,
} from "../lib/projection";
import {
  accumulateTwist,
  capInertiaDelta,
  clampPointToDisc,
  limitQuaternionStep,
  maxSpinStep,
  pinchGeometry,
  refillSpinBudget,
  quaternionAngle,
  rollQuaternion,
  twistAngleDelta,
} from "../lib/gestures";
import { binColor, binColorFor, valueBin } from "../lib/scale";
import type {
  Country,
  LonLat,
  Quaternion,
  Region,
  RegionContextFile,
  RegionOverlayFile,
  ResolvedTheme,
  Stage,
} from "../lib/types";
import {
  cartesian,
  conjugate,
  deltaQuaternion,
  multiply,
  quaternionFromRotation,
  rotationFromQuaternion,
  slerp,
} from "../lib/versor";

/**
 * GlobeEngine — the imperative half of planisphere.
 *
 * React owns the shell (theme, stage, selection, legend, search, table);
 * this class owns everything continuous: the Canvas, the rAF loop, the
 * orthographic -> Equal Earth morph, versor rotation, pinch/wheel zoom,
 * inertia, labels, and picking. It reports only discrete events through
 * callbacks, so React never re-renders per frame.
 *
 * mount()/destroy() are idempotent and fully symmetric (listeners, rAF,
 * ResizeObserver), which makes React StrictMode double-effects safe.
 * That property is guard-tested in tests/engine.test.ts.
 */

export interface EngineCallbacks {
  onStageChange: (stage: Stage) => void;
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onDetailLoaded: () => void;
  onSelectLocality?: (slug: string | null) => void;
  onHoverLocality?: (slug: string | null) => void;
}

export interface EngineOptions {
  reducedMotion: boolean;
  theme: ResolvedTheme;
  initialStage: Stage;
  initialDataset: DatasetDescriptor;
  /** Lazy 50m geometry tier, fetched only when the unroll starts. */
  loadDetail: () => Promise<Country[]>;
}

interface ViewState {
  morph: number;
  /**
   * Choropleth color mix: 0 = monochrome land (idle), 1 = full dataset
   * colors (expanded globe and flat). Animated by the same tween as
   * scale/morph, so expanding crossfades color in, collapsing
   * crossfades it out, and unrolling is geometry-only.
   */
  colorMix: number;
  quaternion: Quaternion;
  scale: number;
  translate: [number, number];
  /** Drill-down mix: 0 = world view, 1 = region pack view. */
  regionMix: number;
  /**
   * Region layer camera, independent of the world camera above: the
   * pack projection's unit space differs from Equal Earth, so one
   * shared scale/translate cannot keep both layers centered on the
   * pack during the drill crossfade (v0.3.1). Settled in the region
   * stage these mirror scale/translate exactly.
   */
  regionScale: number;
  regionTranslate: [number, number];
}

interface Tween {
  from: ViewState;
  to: ViewState;
  start: number;
  duration: number;
  onDone?: (() => void) | undefined;
  /** Custom per-frame interpolation (drill camera path); eased t. */
  interpolate?: ((from: ViewState, to: ViewState, eased: number) => ViewState) | undefined;
}

interface Palette {
  background: string;
  ocean: string;
  land: string;
  border: string;
  graticule: string;
  sphereStroke: string;
  label: string;
  labelHalo: string;
  selected: string;
  hover: string;
  road: string;
  roadCasing: string;
  shieldBg: string;
  shieldBorder: string;
  shieldText: string;
  marker: string;
  contextFill: string;
  contextBorder: string;
  contextLabel: string;
}

const PALETTES: Record<ResolvedTheme, Palette> = {
  dark: {
    background: "#000000",
    ocean: "#0a0d10",
    land: "#e9edf1",
    border: "rgba(0,0,0,0.45)",
    graticule: "rgba(255,255,255,0.13)",
    sphereStroke: "rgba(255,255,255,0.38)",
    label: "#ffffff",
    labelHalo: "rgba(0,0,0,0.82)",
    selected: "#f5b544",
    hover: "rgba(255,255,255,0.85)",
    road: "rgba(255,255,255,0.30)",
    roadCasing: "rgba(0,0,0,0.38)",
    shieldBg: "rgba(18,24,32,0.92)",
    shieldBorder: "rgba(255,255,255,0.55)",
    shieldText: "#ffffff",
    marker: "#f5b544",
    contextFill: "#0e1319",
    contextBorder: "rgba(255,255,255,0.16)",
    contextLabel: "#7d8896",
  },
  light: {
    background: "#ffffff",
    ocean: "#f4f6f8",
    land: "#14181d",
    border: "rgba(255,255,255,0.5)",
    graticule: "rgba(0,0,0,0.12)",
    sphereStroke: "rgba(0,0,0,0.32)",
    label: "#111111",
    labelHalo: "rgba(255,255,255,0.88)",
    selected: "#b45309",
    hover: "rgba(0,0,0,0.8)",
    road: "rgba(0,0,0,0.32)",
    roadCasing: "rgba(255,255,255,0.55)",
    shieldBg: "rgba(255,255,255,0.94)",
    shieldBorder: "rgba(0,0,0,0.5)",
    shieldText: "#111111",
    marker: "#b45309",
    contextFill: "#f4f5f7",
    contextBorder: "rgba(0,0,0,0.14)",
    contextLabel: "#8a939e",
  },
};

const GRATICULE = geoGraticule10();
const UNROLL_ZOOM_THRESHOLD = 1.55;
const ROLLUP_ZOOM_THRESHOLD = 0.82;
/** Idle auto-rotation resumes this long after the last interaction. */
const AUTO_ROTATE_RESUME_MS = 3000;
/** Dataset-switch color crossfade duration. */
const COLOR_TRANSITION_MS = 600;
/** Default idle-globe orientation [lambda, phi, gamma]; reset target. */
export const DEFAULT_IDLE_ROTATION: [number, number, number] = [20, -18, 0];

/** Pure reset-state check: is the idle view already at its default? */
export function idleViewIsDefault(
  rotation: readonly [number, number, number],
  scale: number,
  idleScale: number,
): boolean {
  return (
    Math.abs(rotation[0] - DEFAULT_IDLE_ROTATION[0]) < 0.5 &&
    Math.abs(rotation[1] - DEFAULT_IDLE_ROTATION[1]) < 0.5 &&
    Math.abs(rotation[2] - DEFAULT_IDLE_ROTATION[2]) < 0.5 &&
    Math.abs(scale - idleScale) < 0.5
  );
}

export class GlobeEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: EngineCallbacks;
  private options: EngineOptions;

  private mounted = false;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private width = 800;
  private height = 600;
  private dpr = 1;

  private stage: Stage;
  private view: ViewState;
  private tween: Tween | null = null;
  private flatZoom = 1;
  private countries110: Country[] = [];
  private countries50: Country[] | null = null;
  private detailRequested = false;
  private boundsCache = new Map<string, [[number, number], [number, number]]>();
  private selectedId: string | null = null;
  private hoverId: string | null = null;
  private regionPack: RegionPackDescriptor | null = null;
  private regions: Region[] = [];
  private regionDataset: RegionDatasetDescriptor | null = null;
  private regionOverlays: RegionOverlayFile[] = [];
  private regionContext: RegionContextFile | null = null;
  private regionZoom = 1;
  private regionUnitBounds: [[number, number], [number, number]] | null = null;
  /** Projected unit bounds of the context zoom-out extent, if any. */
  private regionContextUnitBounds: [[number, number], [number, number]] | null = null;
  private selectedLocalitySlug: string | null = null;
  private hoverLocalitySlug: string | null = null;
  private theme: ResolvedTheme;
  private dataset: DatasetDescriptor;
  /** Previous dataset's bin per country id, during a switch crossfade. */
  private colorTransition: { fromBins: Map<string, number>; start: number } | null = null;
  private lastInteractionAt = -Infinity;
  private autoRotateTimer: ReturnType<typeof setTimeout> | null = null;
  private lastLabelCounts = { continent: 0, country: 0 };
  private lastMarkerCount = 0;
  private lastShieldCount = 0;
  private lastContextLabelCount = 0;
  private lastRegionLabelTiers = { within: 0, overflow: 0 };

  private pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; time: number; moved: boolean } | null = null;
  private lastDragPoint: LonLat | null = null;
  private lastDragQuaternion: Quaternion | null = null;
  private dragSamples: { time: number; quaternion: Quaternion }[] = [];
  /** Per-frame rotation step, decayed toward identity each frame. */
  private inertia: { delta: Quaternion; speed: number } | null = null;
  private pinchDistance: number | null = null;
  /** Two-pointer axis angle / centroid from the last move (twist+drag). */
  private pinchAngle: number | null = null;
  private pinchCentroid: [number, number] | null = null;
  /** Sub-deadband twist carried between move events. */
  private twistResidual = 0;
  /**
   * Pinch zoom factor accumulated through a 1% deadband. Touch
   * moves arrive one finger at a time, so a pure twist makes the
   * measured distance jitter down then up; without the deadband the
   * up-jitter reads as pinch-out and expands the idle globe.
   */
  private pinchZoomResidual = 1;
  /** performance.now() of the last drag/twist move; spin-cap dt base. */
  private lastGestureMoveTime = 0;
  /** Spin-cap token bucket, radians; refills at the ceiling rate. */
  private spinBudget = maxSpinStep(16.7);
  private lastFrameTime = 0;
  private dirty = true;

  constructor(canvas: HTMLCanvasElement, callbacks: EngineCallbacks, options: EngineOptions) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    this.ctx = ctx;
    this.callbacks = callbacks;
    this.options = options;
    this.theme = options.theme;
    this.dataset = options.initialDataset;
    this.stage = options.initialStage;
    this.view = {
      morph: options.initialStage === "flat" || options.initialStage === "region" ? 1 : 0,
      colorMix: options.initialStage === "idle" ? 0 : 1,
      quaternion: quaternionFromRotation(DEFAULT_IDLE_ROTATION),
      scale: 160,
      translate: [400, 300],
      regionMix: options.initialStage === "region" ? 1 : 0,
      regionScale: 160,
      regionTranslate: [400, 300],
    };
  }

  // ---------------------------------------------------------- lifecycle

  mount(): void {
    if (this.mounted) return;
    this.mounted = true;
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("pointerleave", this.onPointerLeave);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("dblclick", this.onDoubleClick);
    this.canvas.addEventListener("keydown", this.onKeyDown);
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas);
    }
    this.resize(true);
    if (this.stage === "flat") this.requestDetail();
    this.startLoop();
  }

  destroy(): void {
    if (!this.mounted) return;
    this.mounted = false;
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("dblclick", this.onDoubleClick);
    this.canvas.removeEventListener("keydown", this.onKeyDown);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.rafId != null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    if (this.autoRotateTimer != null) clearTimeout(this.autoRotateTimer);
    this.autoRotateTimer = null;
    this.tween = null;
    this.inertia = null;
    this.pointers.clear();
    this.pinchDistance = null;
    this.pinchAngle = null;
    this.pinchCentroid = null;
    this.twistResidual = 0;
    this.pinchZoomResidual = 1;
  }

  get isMounted(): boolean {
    return this.mounted;
  }

  getSnapshot(): {
    stage: Stage;
    morph: number;
    colorMix: number;
    scale: number;
    translate: [number, number];
    rotation: [number, number, number];
    detailLoaded: boolean;
    datasetId: DatasetId;
    labelCounts: { continent: number; country: number };
    regionId: RegionPackId | null;
    regionDatasetId: RegionDatasetId | null;
    regionMix: number;
    selectedLocalitySlug: string | null;
    regionCount: number;
    markerCount: number;
    shieldCount: number;
    contextCount: number;
    contextLabelCount: number;
    /** Region zoom relative to pack fit (1 = fit, <1 = zoom-out tier). */
    regionZoom: number;
    regionZoomFloor: number;
    regionLabelTiers: { within: number; overflow: number };
    /** Geographic center of the current camera (region layer when drilled). */
    viewCenter: [number, number] | null;
  } {
    const [lambda, phi, gamma] = rotationFromQuaternion(this.view.quaternion);
    return {
      stage: this.stage,
      morph: this.view.morph,
      colorMix: this.view.colorMix,
      scale: this.view.scale,
      translate: [...this.view.translate],
      rotation: [lambda, phi, gamma],
      detailLoaded: this.countries50 != null,
      datasetId: this.dataset.id,
      labelCounts: { ...this.lastLabelCounts },
      regionId: this.regionPack?.id ?? null,
      regionDatasetId: this.regionDataset?.id ?? null,
      regionMix: this.view.regionMix,
      selectedLocalitySlug: this.selectedLocalitySlug,
      regionCount: this.regions.length,
      markerCount: this.lastMarkerCount,
      shieldCount: this.lastShieldCount,
      contextCount: this.regionContext?.features.length ?? 0,
      contextLabelCount: this.lastContextLabelCount,
      regionZoom: this.regionZoom,
      regionZoomFloor: this.regionZoomFloorValue(),
      regionLabelTiers: { ...this.lastRegionLabelTiers },
      viewCenter: this.viewCenter(),
    };
  }

  private viewCenter(): [number, number] | null {
    const projection =
      this.view.regionMix > 0.5 && this.regionPack
        ? this.regionProjection(this.view)
        : this.projectionFor(this.view);
    const inverted = projection.invert?.([this.width / 2, this.height / 2]);
    if (!inverted || !Number.isFinite(inverted[0]) || !Number.isFinite(inverted[1])) return null;
    return [inverted[0], inverted[1]];
  }

  // ---------------------------------------------------------- inputs from React

  setTheme(theme: ResolvedTheme): void {
    this.theme = theme;
    this.dirty = true;
    this.startLoop();
  }

  setCountries(countries: Country[]): void {
    this.countries110 = countries;
    this.boundsCache.clear();
    this.dirty = true;
    this.startLoop();
  }

  /**
   * Switch the active dataset: swap joined countries (both geometry
   * tiers) and crossfade each country's fill from its old bin color to
   * its new one over COLOR_TRANSITION_MS. Instant under reduced motion
   * or while idle (colorMix 0 — nothing colored to crossfade).
   */
  setDataset(
    descriptor: DatasetDescriptor,
    countries110: Country[],
    countries50: Country[] | null,
  ): void {
    if (descriptor.id !== this.dataset.id && !this.options.reducedMotion && this.view.colorMix > 0) {
      const fromBins = new Map<string, number>();
      for (const country of this.countries110) {
        if (country.id) {
          fromBins.set(country.id, valueBin(country.datum?.value, this.dataset.thresholds));
        }
      }
      this.colorTransition = { fromBins, start: performance.now() };
    } else {
      this.colorTransition = null;
    }
    this.dataset = descriptor;
    this.countries110 = countries110;
    if (countries50) this.countries50 = countries50;
    this.boundsCache.clear();
    this.dirty = true;
    this.startLoop();
  }

  setSelected(id: string | null): void {
    this.selectedId = id;
    this.dirty = true;
    this.startLoop();
  }

  expand(focus?: LonLat): void {
    if (this.stage === "flat" || this.stage === "region") return;
    this.setStage("globe");
    const target = this.stageView("globe");
    if (focus) target.quaternion = quaternionFromRotation([-focus[0], -focus[1], 0]);
    this.animateTo(target, 900);
  }

  unroll(): void {
    if (this.stage === "flat" || this.stage === "region") return;
    // Double-click unroll: the first click starts homing to the
    // clicked country; snap that home complete so the morph starts
    // centered on it instead of wherever the slerp had reached.
    this.finishTween();
    this.setStage("flat");
    // A country selected before unrolling (click-home, search, deep
    // link) is where the map lands: morph straight into its flat
    // home view instead of fit-world (v0.2.3, Justin's ask). No
    // selection keeps the fit-world landing.
    const selected = this.selectedId
      ? (this.currentCountries().find((c) => c.id === this.selectedId) ??
        this.countries50?.find((c) => c.id === this.selectedId))
      : undefined;
    if (!selected) this.flatZoom = 1;
    const target = selected ? this.flatHomeView(selected) : this.stageView("flat");
    // Fetch the 50m tier when the morph lands, not when it starts:
    // parsing 756 KB of TopoJSON mid-transition would eat the first
    // frames. The map sharpens once settled — honest lazy loading.
    this.animateTo(target, 1500, () => this.requestDetail());
  }

  rollUp(): void {
    if (this.stage === "idle") return;
    if (this.stage === "region") {
      this.exitRegion();
      return;
    }
    const next: Stage = this.stage === "flat" ? "globe" : "idle";
    this.setStage(next);
    this.flatZoom = 1;
    this.animateTo(this.stageView(next), next === "globe" ? 1300 : 800);
  }

  collapse(): void {
    if (this.stage === "idle") return;
    this.setStage("idle");
    this.hoverLocalitySlug = null;
    this.flatZoom = 1;
    this.animateTo(this.stageView("idle"), 900);
  }

  /**
   * Reset the idle globe to its default orientation and scale
   * (v0.3.1), then resume auto-rotation. Idle stage only — other
   * stages already have explicit homes (collapse / roll up / back to
   * world), and a second reset semantic there would clutter them.
   * Gesture interrupts snap-complete via finishTween, exactly like
   * every other tween; reduced motion is instant via animateTo.
   */
  resetView(): void {
    if (this.stage !== "idle") return;
    this.finishTween();
    this.inertia = null;
    const target: ViewState = {
      ...this.stageView("idle"),
      quaternion: quaternionFromRotation(DEFAULT_IDLE_ROTATION),
    };
    this.animateTo(target, 800, () => {
      // Auto-rotation resumes promptly after the reset lands instead
      // of waiting out the usual interaction pause.
      this.lastInteractionAt = performance.now() - AUTO_ROTATE_RESUME_MS;
      this.dirty = true;
      this.startLoop();
    });
  }

  /**
   * Home to a country: select it and animate the view so its centroid
   * centers. The one implementation behind search selection, table
   * selection, deep links, and (v0.2.2) clicking a country at globe
   * or flat stage.
   */
  focusCountry(id: string, instant = false): void {
    if (this.stage === "region") return;
    const country = this.currentCountries().find((c) => c.id === id);
    if (!country) return;
    this.selectedId = id;
    if (this.stage === "flat") {
      this.animateTo(this.flatHomeView(country), instant ? 0 : 900);
    } else {
      const wasGlobe = this.stage === "globe";
      if (this.stage === "idle") this.setStage("globe");
      const target = this.stageView("globe");
      // Preserve the user's globe zoom when homing from the globe
      // stage; only raise it to the expanded default if they had
      // zoomed well below it, where a centered country is too small
      // to read. From idle, stageView already gives the default.
      if (wasGlobe) {
        target.scale = Math.max(this.view.scale, this.globeScale() * 0.9);
      }
      target.quaternion = quaternionFromRotation([
        -country.centroid[0],
        -country.centroid[1],
        0,
      ]);
      this.animateTo(target, instant ? 0 : 900);
    }
    this.dirty = true;
    this.startLoop();
  }

  /**
   * Flat-stage home view for a country: zoomForArea zoom, centroid
   * at viewport center. Shared by focusCountry (click/search/deep
   * link) and unroll-with-selection (v0.2.3) so the landing math
   * cannot diverge. Sets flatZoom as a side effect. Deliberately
   * not clampPan-bounded: centering a northern country at
   * zoomForArea zoom legitimately leaves empty space past the map's
   * top edge, and search-focus has always centered exactly.
   * clampTranslate's anchor rule keeps the first drag after homing
   * from snapping back inside the bounds.
   */
  private flatHomeView(country: Country): ViewState {
    this.flatZoom = zoomForArea(country.area);
    const target = this.stageView("flat");
    const projection = this.projectionFor({ ...target, translate: [0, 0] });
    const projected = projection([country.centroid[0], country.centroid[1]]);
    if (projected) {
      target.translate = [
        this.width / 2 - projected[0],
        this.height / 2 - projected[1],
      ];
    }
    return target;
  }

  // ---------------------------------------------------------- region packs

  /**
   * Flat home view for a pack's parent country with the rotation
   * centered on it (lambda = -centroid lon), so the drill camera path
   * can pan center-longitude continuously from parent to pack.
   */
  private parentHomeView(country: Country): ViewState {
    const target = this.flatHomeView(country);
    target.quaternion = quaternionFromRotation([-country.centroid[0], 0, 0]);
    const projection = this.projectionFor({ ...target, translate: [0, 0] });
    const projected = projection([country.centroid[0], country.centroid[1]]);
    if (projected) {
      target.translate = [this.width / 2 - projected[0], this.height / 2 - projected[1]];
    }
    target.regionMix = 0;
    return target;
  }

  /** World-layer translate that centers `center` at `scale` (flat). */
  private worldTranslateFor(center: LonLat, scale: number): [number, number] {
    const projection = createMorphProjection(1, 0.45);
    projection.rotate([-center[0], 0, 0]);
    projection.scale(scale);
    projection.translate([0, 0]);
    const projected = projection([center[0], center[1]]);
    return projected
      ? [this.width / 2 - projected[0], this.height / 2 - projected[1]]
      : [this.width / 2, this.height / 2];
  }

  /**
   * Enter a drill-down pack. Camera path (v0.3.1, Justin's report
   * that v0.3.0 "zooms to another continent first"): the old single
   * tween log-interpolated scale while linearly interpolating
   * translate and slerping rotation, so the pack center drifted
   * across the viewport and the world/region crossfade layers —
   * sharing one translate across two projections — never aligned.
   * Now: phase A (only when not already framed on the parent) homes
   * centered on the parent country; phase B pans the geographic
   * center parent -> pack while log-zooming, each layer's translate
   * derived from the center at the current scale, region layer
   * fading in over the back half. Gesture interrupts snap-complete
   * via finishTween; reduced motion is instant via animateTo.
   */
  enterRegion(
    pack: RegionPackDescriptor,
    regions: Region[],
    descriptor: RegionDatasetDescriptor,
    localitySlug: string | null = null,
    instant = false,
    overlays: RegionOverlayFile[] = [],
    context: RegionContextFile | null = null,
  ): void {
    this.finishTween();
    const fromCenter = this.viewCenter();
    const fromMorph = this.view.morph;
    const fromScale = this.view.scale;
    this.regionPack = pack;
    this.regions = regions;
    this.regionDataset = descriptor;
    this.regionOverlays = overlays;
    this.regionContext = context;
    this.regionUnitBounds = this.computeRegionUnitBounds();
    this.regionContextUnitBounds = this.computeContextUnitBounds();
    this.selectedLocalitySlug = localitySlug;
    this.setStage("region");
    const target = localitySlug
      ? (this.regionHomeView(localitySlug) ?? this.regionFitView())
      : this.regionFitView();
    const locality = localitySlug
      ? regions.find((r) => r.slug === localitySlug)
      : undefined;
    const packCenter: LonLat = locality
      ? locality.centroid
      : [pack.projection.centralMeridian, pack.projection.originLatitude];
    const parent =
      this.countries110.find((c) => c.id === pack.parentCountryId) ??
      this.countries50?.find((c) => c.id === pack.parentCountryId);
    const parentHome = parent ? this.parentHomeView(parent) : null;
    const parentCenter: LonLat = parent ? parent.centroid : packCenter;
    const startScale = parentHome ? parentHome.scale : fromScale;
    const regionUnitCenter: [number, number] = [
      (this.width / 2 - target.regionTranslate[0]) / target.regionScale,
      (this.height / 2 - target.regionTranslate[1]) / target.regionScale,
    ];
    const regionTranslateFor = (scale: number): [number, number] => [
      this.width / 2 - regionUnitCenter[0] * scale,
      this.height / 2 - regionUnitCenter[1] * scale,
    ];
    const alreadyFramed =
      parentHome != null &&
      fromMorph > 0.98 &&
      fromCenter != null &&
      angularDistance(fromCenter, parentCenter) < (12 * Math.PI) / 180 &&
      fromScale > parentHome.scale * 0.6 &&
      fromScale < parentHome.scale * 1.7;
    const needPhaseA = parentHome != null && !alreadyFramed;
    const interpolate: Tween["interpolate"] = (from, _to, eased) => {
      if (needPhaseA && parentHome && eased < 0.38) {
        const local = eased / 0.38;
        return {
          morph: from.morph + local * (1 - from.morph),
          colorMix: from.colorMix + local * (1 - from.colorMix),
          quaternion: slerp(from.quaternion, parentHome.quaternion, local),
          scale: interpolateLogScale(from.scale, parentHome.scale, local),
          translate: [
            from.translate[0] + local * (parentHome.translate[0] - from.translate[0]),
            from.translate[1] + local * (parentHome.translate[1] - from.translate[1]),
          ],
          regionMix: 0,
          regionScale: parentHome.scale,
          regionTranslate: regionTranslateFor(parentHome.scale),
        };
      }
      const local = needPhaseA ? (eased - 0.38) / 0.62 : eased;
      const cam = cameraPathPoint(
        { center: parentCenter, scale: startScale },
        { center: packCenter, scale: target.scale },
        local,
      );
      return {
        morph: 1,
        colorMix: 1,
        quaternion: quaternionFromRotation([-cam.center[0], 0, 0]),
        scale: cam.scale,
        translate: this.worldTranslateFor(cam.center, cam.scale),
        regionMix: fadeWindow(local, 0.45, 1),
        regionScale: cam.scale,
        regionTranslate: regionTranslateFor(cam.scale),
      };
    };
    this.animateTo(target, instant ? 0 : needPhaseA ? 1600 : 1150, undefined, interpolate);
    this.dirty = true;
    this.startLoop();
  }

  /**
   * Leave the pack along the reverse camera path (v0.3.1): zoom out
   * centered on the pack, pan the center back to the parent country,
   * land on the flat world with the parent selected. The region
   * layer fades out over the first half.
   */
  exitRegion(instant = false): void {
    if (this.stage !== "region") return;
    this.finishTween();
    const pack = this.regionPack;
    const fromCenter =
      this.viewCenter() ??
      (pack
        ? ([pack.projection.centralMeridian, pack.projection.originLatitude] as LonLat)
        : ([0, 0] as LonLat));
    const fromRegionScale = this.view.regionScale;
    const regionUnitCenter: [number, number] = [
      (this.width / 2 - this.view.regionTranslate[0]) / Math.max(1e-9, fromRegionScale),
      (this.height / 2 - this.view.regionTranslate[1]) / Math.max(1e-9, fromRegionScale),
    ];
    this.setStage("flat");
    this.hoverLocalitySlug = null;
    const parent = pack
      ? this.currentCountries().find((c) => c.id === pack.parentCountryId)
      : undefined;
    if (parent) {
      this.selectedId = parent.id;
      this.callbacks.onSelect(parent.id);
    }
    const target = parent ? this.parentHomeView(parent) : this.stageView("flat");
    target.regionMix = 0;
    target.regionScale = target.scale;
    target.regionTranslate = [
      this.width / 2 - regionUnitCenter[0] * target.scale,
      this.height / 2 - regionUnitCenter[1] * target.scale,
    ];
    const parentCenter: LonLat = parent ? parent.centroid : fromCenter;
    const interpolate: Tween["interpolate"] = (_from, _to, eased) => {
      const cam = cameraPathPoint(
        { center: fromCenter, scale: fromRegionScale },
        { center: parentCenter, scale: target.scale },
        eased,
      );
      return {
        morph: 1,
        colorMix: 1,
        quaternion: quaternionFromRotation([-cam.center[0], 0, 0]),
        scale: cam.scale,
        translate: this.worldTranslateFor(cam.center, cam.scale),
        regionMix: 1 - fadeWindow(eased, 0, 0.55),
        regionScale: cam.scale,
        regionTranslate: [
          this.width / 2 - regionUnitCenter[0] * cam.scale,
          this.height / 2 - regionUnitCenter[1] * cam.scale,
        ],
      };
    };
    this.animateTo(target, instant ? 0 : 1150, undefined, interpolate);
    this.dirty = true;
    this.startLoop();
  }

  /** Switch the pack metric: swap joined regions, crossfade fills. */
  setRegionDataset(descriptor: RegionDatasetDescriptor, regions: Region[]): void {
    if (
      this.regionDataset &&
      descriptor.id !== this.regionDataset.id &&
      !this.options.reducedMotion &&
      this.view.regionMix > 0
    ) {
      const fromBins = new Map<string, number>();
      for (const region of this.regions) {
        fromBins.set(region.slug, valueBin(region.datum?.value, this.regionDataset.thresholds));
      }
      this.colorTransition = { fromBins, start: performance.now() };
    } else {
      this.colorTransition = null;
    }
    this.regionDataset = descriptor;
    this.regions = regions;
    this.dirty = true;
    this.startLoop();
  }

  setSelectedLocality(slug: string | null): void {
    this.selectedLocalitySlug = slug;
    this.dirty = true;
    this.startLoop();
  }

  /** Home to a locality: select it, center it at a framing zoom. */
  focusLocality(slug: string, instant = false): void {
    const target = this.regionHomeView(slug);
    if (!target) return;
    this.selectedLocalitySlug = slug;
    this.animateTo(target, instant ? 0 : 800);
    this.dirty = true;
    this.startLoop();
  }

  private regionProjection(view: ViewState): GeoProjection {
    const pack = this.regionPack;
    const projection = geoConicEqualArea();
    if (pack) {
      projection
        .parallels([pack.projection.parallels[0], pack.projection.parallels[1]])
        .rotate([-pack.projection.centralMeridian, 0])
        .center([0, pack.projection.originLatitude]);
    }
    projection.precision(this.tween != null || this.pointers.size > 0 ? 1.4 : 0.45);
    projection.scale(view.regionScale);
    projection.translate(view.regionTranslate);
    return projection;
  }

  private computeRegionUnitBounds(): [[number, number], [number, number]] | null {
    if (this.regions.length === 0) return null;
    const projection = this.regionProjection({
      ...this.view,
      scale: 1,
      translate: [0, 0],
      regionMix: 1,
      regionScale: 1,
      regionTranslate: [0, 0],
    });
    const path = geoPath(projection);
    let bounds: [[number, number], [number, number]] | null = null;
    for (const region of this.regions) {
      const b = path.bounds(region.feature);
      if (!bounds) bounds = [[b[0][0], b[0][1]], [b[1][0], b[1][1]]];
      else {
        bounds[0][0] = Math.min(bounds[0][0], b[0][0]);
        bounds[0][1] = Math.min(bounds[0][1], b[0][1]);
        bounds[1][0] = Math.max(bounds[1][0], b[1][0]);
        bounds[1][1] = Math.max(bounds[1][1], b[1][1]);
      }
    }
    return bounds;
  }

  /**
   * Projected unit bounds of the context zoom-out extent rectangle.
   * Edges are sampled (the Albers top/bottom edges curve), not just
   * corners, so the fitted extent never clips its own frame.
   */
  private computeContextUnitBounds(): [[number, number], [number, number]] | null {
    const bounds = this.regionPack?.context?.zoomOutBounds;
    if (!bounds) return null;
    const [west, south, east, north] = bounds;
    const projection = this.regionProjection({
      ...this.view,
      scale: 1,
      translate: [0, 0],
      regionMix: 1,
      regionScale: 1,
      regionTranslate: [0, 0],
    });
    let unit: [[number, number], [number, number]] | null = null;
    const steps = 24;
    for (let i = 0; i <= steps; i += 1) {
      const lon = west + ((east - west) * i) / steps;
      const lat = south + ((north - south) * i) / steps;
      for (const point of [
        projection([lon, south]),
        projection([lon, north]),
        projection([west, lat]),
        projection([east, lat]),
      ]) {
        if (!point) continue;
        if (!unit) unit = [[point[0], point[1]], [point[0], point[1]]];
        else {
          unit[0][0] = Math.min(unit[0][0], point[0]);
          unit[0][1] = Math.min(unit[0][1], point[1]);
          unit[1][0] = Math.max(unit[1][0], point[0]);
          unit[1][1] = Math.max(unit[1][1], point[1]);
        }
      }
    }
    return unit;
  }

  private regionFitScale(): number {
    const bounds = this.regionUnitBounds;
    if (!bounds) return 1000;
    return fitScaleForUnitBounds(bounds, { width: this.width, height: this.height }, 0.92, 0.8);
  }

  /** Scale at which the context zoom-out extent fills the viewport. */
  private contextFitScale(): number | null {
    const bounds = this.regionContextUnitBounds;
    if (!bounds) return null;
    return fitScaleForUnitBounds(bounds, { width: this.width, height: this.height }, 0.94, 0.88);
  }

  /** Smallest regionZoom: the surrounding-states extent (v0.3.3). */
  private regionZoomFloorValue(): number {
    return regionZoomFloor(this.regionFitScale(), this.contextFitScale());
  }

  private regionFitView(): ViewState {
    this.regionZoom = 1;
    const scale = this.regionFitScale();
    const bounds = this.regionUnitBounds;
    const centerX = bounds ? (bounds[0][0] + bounds[1][0]) / 2 : 0;
    const centerY = bounds ? (bounds[0][1] + bounds[1][1]) / 2 : 0;
    return {
      morph: 1,
      colorMix: 1,
      quaternion: quaternionFromRotation([
        this.regionPack ? -this.regionPack.projection.centralMeridian : 0,
        0,
        0,
      ]),
      scale,
      translate: [this.width / 2 - centerX * scale, this.height / 2 - centerY * scale],
      regionMix: 1,
      regionScale: scale,
      regionTranslate: [this.width / 2 - centerX * scale, this.height / 2 - centerY * scale],
    };
  }

  private regionHomeView(slug: string): ViewState | null {
    const region = this.regions.find((r) => r.slug === slug);
    if (!region || !this.regionUnitBounds) return null;
    const fit = this.regionFitView();
    const unit = this.regionProjection({
      ...fit,
      scale: 1,
      translate: [0, 0],
      regionScale: 1,
      regionTranslate: [0, 0],
    });
    const bounds = geoPath(unit).bounds(region.feature);
    const unitWidth = Math.max(1e-9, bounds[1][0] - bounds[0][0]);
    const unitHeight = Math.max(1e-9, bounds[1][1] - bounds[0][1]);
    const framingScale = Math.min(
      (this.width * 0.3) / unitWidth,
      (this.height * 0.3) / unitHeight,
    );
    const scale = Math.max(fit.scale, Math.min(fit.scale * 6, framingScale));
    this.regionZoom = scale / fit.scale;
    const projected = unit([region.centroid[0], region.centroid[1]]);
    const translate: [number, number] = projected
      ? [this.width / 2 - projected[0] * scale, this.height / 2 - projected[1] * scale]
      : fit.translate;
    return { ...fit, scale, translate, regionScale: scale, regionTranslate: translate };
  }

  // ---------------------------------------------------------- view geometry

  private idleScale(): number {
    return Math.min(this.width, this.height) * 0.2;
  }

  private globeScale(): number {
    return Math.min(this.width, this.height) * 0.425;
  }

  private flatFitScale(): number {
    const byWidth = (this.width * 0.98) / (2 * FLAT_HALF_WIDTH);
    const byHeight = (this.height * 0.84) / 2;
    return Math.min(byWidth, byHeight);
  }

  private stageView(stage: Stage): ViewState {
    const center: [number, number] = [this.width / 2, this.height / 2];
    if (stage === "idle") {
      return {
        morph: 0,
        colorMix: 0,
        quaternion: this.view.quaternion,
        scale: this.idleScale(),
        translate: center,
        regionMix: 0,
        regionScale: this.view.regionScale,
        regionTranslate: this.view.regionTranslate,
      };
    }
    if (stage === "globe") {
      return {
        morph: 0,
        colorMix: 1,
        quaternion: this.view.quaternion,
        scale: this.globeScale(),
        translate: center,
        regionMix: 0,
        regionScale: this.view.regionScale,
        regionTranslate: this.view.regionTranslate,
      };
    }
    if (stage === "region" && this.regionPack) return this.regionFitView();
    // Flat: keep the current center longitude, level the poles.
    const [lambda] = rotationFromQuaternion(this.view.quaternion);
    return {
      morph: 1,
      colorMix: 1,
      quaternion: quaternionFromRotation([lambda, 0, 0]),
      scale: this.flatFitScale() * this.flatZoom,
      translate: center,
      regionMix: 0,
      regionScale: this.view.regionScale,
      regionTranslate: this.view.regionTranslate,
    };
  }

  private projectionFor(view: ViewState): GeoProjection {
    // Adaptive resampling: coarser while anything moves (the eye cannot
    // see it mid-gesture), finer when settled. Projection is the frame
    // budget on modest hardware.
    const moving = this.tween != null || this.inertia != null || this.pointers.size > 0;
    const projection = createMorphProjection(view.morph, moving ? 1.4 : 0.45);
    projection.rotate([...rotationFromQuaternion(view.quaternion)]);
    projection.scale(view.scale);
    projection.translate(view.translate);
    return projection;
  }

  private setStage(stage: Stage): void {
    if (stage === this.stage) return;
    this.stage = stage;
    this.callbacks.onStageChange(stage);
  }

  private animateTo(
    to: ViewState,
    duration: number,
    onDone?: () => void,
    interpolate?: Tween["interpolate"],
  ): void {
    if (this.options.reducedMotion || duration <= 0) {
      this.view = { ...to };
      this.tween = null;
      this.dirty = true;
      onDone?.();
      this.startLoop();
      return;
    }
    this.tween = {
      from: {
        ...this.view,
        translate: [...this.view.translate],
        regionTranslate: [...this.view.regionTranslate],
      },
      to,
      start: performance.now(),
      duration,
      onDone,
      interpolate,
    };
    this.inertia = null;
    this.startLoop();
  }

  /**
   * Snap-complete any in-flight tween. Gestures call this instead of
   * cancelling: v0.1.0 set tween = null on pointerdown/wheel, which
   * froze the unroll morph mid-flight while stage was already "flat" —
   * monochrome land, continent labels, and no choropleth, permanently.
   * Landing on the tween's target keeps stage, morph, scale, and the
   * onDone side effects (50m detail load) mutually consistent.
   */
  private finishTween(): void {
    if (!this.tween) return;
    const { to, onDone } = this.tween;
    this.tween = null;
    this.view = { ...to, translate: [...to.translate], regionTranslate: [...to.regionTranslate] };
    this.dirty = true;
    onDone?.();
    this.startLoop();
  }

  private requestDetail(): void {
    if (this.detailRequested) return;
    this.detailRequested = true;
    this.options
      .loadDetail()
      .then((countries) => {
        this.countries50 = countries;
        this.dirty = true;
        this.callbacks.onDetailLoaded();
        this.startLoop();
      })
      .catch(() => {
        // 110m remains fully functional flat; detail is an enhancement.
        this.detailRequested = false;
      });
  }

  private currentCountries(): Country[] {
    // Adaptive quality: 110m while anything is moving (rotation, inertia,
    // morph), 50m once settled in the flat view where detail is visible.
    const moving = this.tween != null || this.inertia != null || this.pointers.size > 0;
    if (this.stage === "flat" && !moving && this.countries50) return this.countries50;
    return this.countries110;
  }

  // ---------------------------------------------------------- render loop

  private startLoop(): void {
    if (!this.mounted || this.rafId != null) return;
    this.lastFrameTime = performance.now();
    const tick = (now: number) => {
      this.rafId = null;
      if (!this.mounted) return;
      const dt = Math.min(100, now - this.lastFrameTime);
      this.lastFrameTime = now;
      const active = this.step(now, dt);
      if (active || this.dirty) {
        this.render();
        this.dirty = false;
      }
      if (active) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  /** Advance animation state. Returns true while motion continues. */
  private step(now: number, dt: number): boolean {
    let active = false;
    if (this.tween) {
      const t = Math.min(1, (now - this.tween.start) / this.tween.duration);
      const eased = easeInOutCubic(t);
      const { from, to } = this.tween;
      this.view =
        t >= 1
          ? { ...to, translate: [...to.translate], regionTranslate: [...to.regionTranslate] }
          : this.tween.interpolate
            ? this.tween.interpolate(from, to, eased)
            : {
                morph: from.morph + eased * (to.morph - from.morph),
                colorMix: from.colorMix + eased * (to.colorMix - from.colorMix),
                quaternion: slerp(from.quaternion, to.quaternion, eased),
                scale: interpolateLogScale(from.scale, to.scale, eased),
                translate: [
                  from.translate[0] + eased * (to.translate[0] - from.translate[0]),
                  from.translate[1] + eased * (to.translate[1] - from.translate[1]),
                ],
                regionMix: from.regionMix + eased * (to.regionMix - from.regionMix),
                regionScale: interpolateLogScale(from.regionScale, to.regionScale, eased),
                regionTranslate: [
                  from.regionTranslate[0] +
                    eased * (to.regionTranslate[0] - from.regionTranslate[0]),
                  from.regionTranslate[1] +
                    eased * (to.regionTranslate[1] - from.regionTranslate[1]),
                ],
              };
      this.dirty = true;
      active = true;
      if (t >= 1) {
        const done = this.tween.onDone;
        this.tween = null;
        done?.();
      }
    } else if (this.inertia) {
      // Apply this frame's step, then decay the step itself toward
      // identity. (v0.1.0 decayed only a separate speed gate while
      // applying the full step every frame — a flick spun the globe
      // hundreds of degrees.) Total coast is ~10 frames of velocity.
      const scaled = slerp([1, 0, 0, 0], this.inertia.delta, dt / 16.7);
      this.view.quaternion = multiply(this.view.quaternion, scaled);
      const decay = Math.pow(0.9, dt / 16.7);
      this.inertia.delta = slerp([1, 0, 0, 0], this.inertia.delta, decay);
      this.inertia.speed = quaternionAngle(this.inertia.delta);
      if (this.inertia.speed < 0.0002) this.inertia = null;
      this.dirty = true;
      active = true;
    } else if (
      this.stage === "idle" &&
      !this.options.reducedMotion &&
      this.pointers.size === 0 &&
      now - this.lastInteractionAt >= AUTO_ROTATE_RESUME_MS &&
      (typeof document === "undefined" || !document.hidden)
    ) {
      // Slow idle rotation: one revolution in about two minutes.
      // Lambda increases, so land drifts right — the Earth-like
      // eastward spin (verified against geoOrthographic: a fixed
      // lon/lat projects further right as lambda grows). Roll
      // (gamma, e.g. left by a two-finger twist) eases back to
      // north-up over ~1.5s as the spin resumes; the expanded globe
      // keeps a deliberate roll, idle does not (v0.3.4).
      const degrees = (dt / 1000) * 3;
      const [lambda, phi, gamma] = rotationFromQuaternion(this.view.quaternion);
      const easedGamma = Math.abs(gamma) < 0.01 ? 0 : gamma * Math.exp(-dt / 1500);
      this.view.quaternion = quaternionFromRotation([lambda + degrees, phi, easedGamma]);
      this.dirty = true;
      active = true;
    }
    if (this.colorTransition) {
      if (now - this.colorTransition.start >= COLOR_TRANSITION_MS) {
        this.colorTransition = null;
      }
      this.dirty = true;
      active = true;
    }
    return active;
  }

  /** Note user interaction: pauses idle auto-rotation, arms its resume. */
  private noteInteraction(): void {
    this.lastInteractionAt = performance.now();
    if (this.autoRotateTimer != null) clearTimeout(this.autoRotateTimer);
    this.autoRotateTimer = null;
    if (this.stage === "idle" && !this.options.reducedMotion && this.mounted) {
      this.autoRotateTimer = setTimeout(() => {
        this.autoRotateTimer = null;
        this.dirty = true;
        this.startLoop();
      }, AUTO_ROTATE_RESUME_MS + 50);
    }
  }

  private resize(initial = false): void {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    this.dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    if (initial || !this.tween) {
      // Keep the current stage framed correctly after a resize.
      const target = this.stageView(this.stage);
      if (this.stage === "region" && this.regionPack && !initial) {
        const fitScale = this.regionFitScale();
        const nextScale = fitScale * this.regionZoom;
        const ratio = nextScale / this.view.scale;
        this.view.translate = [
          this.width / 2 + (this.view.translate[0] - this.width / 2) * ratio,
          this.height / 2 + (this.view.translate[1] - this.height / 2) * ratio,
        ];
        this.view.scale = nextScale;
        // Snap only at pack fit; the zoom-out tier (<1) keeps its
        // center through the resize ratio scaling above.
        if (Math.abs(this.regionZoom - 1) <= 0.01) this.view.translate = target.translate;
        this.view.regionScale = this.view.scale;
        this.view.regionTranslate = [...this.view.translate];
      } else if (this.stage === "flat" && this.flatZoom > 1 && !initial) {
        this.view.scale = target.scale;
      } else if (initial) {
        this.view = {
          ...target,
          quaternion: this.view.quaternion,
          morph: this.view.morph,
          colorMix: this.view.colorMix,
        };
      } else {
        this.view.scale = target.scale;
        this.view.translate = target.translate;
      }
    }
    this.dirty = true;
    this.startLoop();
  }

  private render(): void {
    const { ctx, width, height } = this;
    const palette = PALETTES[this.theme];
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, width, height);
    if (this.view.regionMix >= 0.99 && this.regionPack) {
      this.renderRegion(palette, 1);
      return;
    }

    const projection = this.projectionFor(this.view);
    const path = geoPath(projection, ctx);
    const morph = this.view.morph;

    // Ocean / sphere, fading out as the map flattens (the flat map's
    // ocean is the page background itself).
    if (morph < 0.98) {
      ctx.beginPath();
      path({ type: "Sphere" });
      ctx.globalAlpha = 1 - morph;
      ctx.fillStyle = palette.ocean;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Graticule, fading as the map flattens; skipped once mostly flat
    // (it is nearly invisible there and resampling it costs frames).
    if (morph < 0.6) {
      ctx.beginPath();
      path(GRATICULE);
      ctx.strokeStyle = palette.graticule;
      ctx.globalAlpha = 1 - morph * 0.45;
      ctx.lineWidth = 0.5;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Countries: monochrome land at idle, dataset choropleth once
    // expanded (colorMix), crossfading per-country on dataset switch.
    // Fill and border share one path pass — re-projecting every polygon
    // a second time for borders was the frame budget.
    const countries = this.currentCountries();
    const colorMix = this.view.colorMix;
    const switchT = this.colorTransition
      ? Math.min(1, (performance.now() - this.colorTransition.start) / COLOR_TRANSITION_MS)
      : 1;
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = morph > 0.5 ? 0.55 : 0.4;
    for (const country of countries) {
      ctx.beginPath();
      path(country.feature);
      const bin = valueBin(country.datum?.value, this.dataset.thresholds);
      let color = binColor(bin, this.theme);
      if (this.colorTransition && country.id) {
        const fromBin = this.colorTransition.fromBins.get(country.id);
        if (fromBin != null && fromBin !== bin) {
          color = mixHex(binColor(fromBin, this.theme), color, easeInOutCubic(switchT));
        }
      }
      ctx.fillStyle = mixHex(palette.land, color, colorMix);
      ctx.fill();
      // Hatch only once settled flat: path.bounds re-projects the
      // feature, and Antarctica's bounds span the whole map.
      if (bin < 0 && morph >= 0.98 && colorMix >= 0.98 && this.tween == null) {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle =
          this.theme === "dark" ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.22)";
        ctx.globalAlpha = colorMix;
        ctx.lineWidth = 0.7;
        hatch(ctx, path.bounds(country.feature));
        ctx.restore();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = morph > 0.5 ? 0.55 : 0.4;
        ctx.beginPath();
        path(country.feature);
      }
      ctx.stroke();
    }

    // Sphere rim while it is still a globe.
    if (morph < 0.98) {
      ctx.beginPath();
      path({ type: "Sphere" });
      ctx.strokeStyle = palette.sphereStroke;
      ctx.globalAlpha = 1 - morph;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Hover + selection outlines.
    const outline = (id: string | null, color: string, lineWidth: number) => {
      if (!id) return;
      const country = countries.find((c) => c.id === id);
      if (!country) return;
      ctx.beginPath();
      path(country.feature);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };
    outline(this.hoverId, palette.hover, 1.2);
    outline(this.selectedId, palette.selected, 2);

    this.renderLabels(projection, palette);

    if (this.view.regionMix > 0.01 && this.regionPack) {
      // Crossfade: world fades to background as the pack fades in,
      // while scale/translate zoom toward the pack framing.
      ctx.globalAlpha = this.view.regionMix;
      ctx.fillStyle = palette.background;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = 1;
      this.renderRegion(palette, this.view.regionMix);
    }
  }

  private renderRegion(palette: Palette, alpha: number): void {
    const { ctx } = this;
    const descriptor = this.regionDataset;
    if (!descriptor) return;
    const projection = this.regionProjection(this.view);
    const path = geoPath(projection, ctx);
    const switchT = this.colorTransition
      ? Math.min(1, (performance.now() - this.colorTransition.start) / COLOR_TRANSITION_MS)
      : 1;
    ctx.globalAlpha = alpha;
    // Neighboring-area context (v0.3.2): muted polygons below every
    // data layer. Fill sits visually below the lowest choropleth bin
    // in both themes (dark #0e1319 vs bin #16202a; light #f4f5f7 vs
    // bin #eef1f4) so context never reads as a data value.
    if (this.regionContext) {
      ctx.fillStyle = palette.contextFill;
      ctx.strokeStyle = palette.contextBorder;
      ctx.lineWidth = 0.8;
      for (const feature of this.regionContext.features) {
        ctx.beginPath();
        path(feature);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 0.55;
    for (const region of this.regions) {
      ctx.beginPath();
      path(region.feature);
      const bin = valueBin(region.datum?.value, descriptor.thresholds);
      let color = binColorFor(bin, descriptor.thresholds, this.theme);
      if (this.colorTransition) {
        const fromBin = this.colorTransition.fromBins.get(region.slug);
        if (fromBin != null && fromBin !== bin) {
          color = mixHex(
            binColorFor(fromBin, descriptor.thresholds, this.theme),
            color,
            easeInOutCubic(switchT),
          );
        }
      }
      ctx.fillStyle = color;
      ctx.fill();
      if (bin < 0 && this.tween == null) {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle =
          this.theme === "dark" ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.22)";
        ctx.lineWidth = 0.7;
        hatch(ctx, path.bounds(region.feature));
        ctx.restore();
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        path(region.feature);
      }
      ctx.stroke();
    }
    const outline = (slug: string | null, color: string, lineWidth: number) => {
      if (!slug) return;
      const region = this.regions.find((r) => r.slug === slug);
      if (!region) return;
      ctx.beginPath();
      path(region.feature);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };
    // Interstate overlay (v0.3.1): orientation lines above the fills,
    // below outlines/labels/stars. Casing pass then road pass, width
    // by zoom tier. Picking never sees them (pickRegion is geometry).
    const effectiveZoom = this.view.regionScale / Math.max(1e-9, this.regionFitScale());
    // Clip roads to the drawn geography (context + pack) so corridors
    // end at the context edge instead of wandering into background.
    ctx.save();
    ctx.beginPath();
    if (this.regionContext) {
      for (const feature of this.regionContext.features) path(feature);
    }
    for (const region of this.regions) path(region.feature);
    ctx.clip();
    for (const overlay of this.regionOverlays) {
      const roadWidth = effectiveZoom >= 4 ? 2.4 : effectiveZoom >= 2 ? 1.6 : 1.1;
      for (const [style, width] of [
        [palette.roadCasing, roadWidth + 1.4],
        [palette.road, roadWidth],
      ] as const) {
        ctx.beginPath();
        for (const route of overlay.routes) {
          for (const line of route.lines) {
            line.forEach(([lon, lat], index) => {
              const point = projection([lon, lat]);
              if (!point) return;
              if (index === 0) ctx.moveTo(point[0], point[1]);
              else ctx.lineTo(point[0], point[1]);
            });
          }
        }
        ctx.strokeStyle = style;
        ctx.lineWidth = width;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.stroke();
      }
    }
    ctx.restore();
    ctx.globalAlpha = alpha;
    outline(this.hoverLocalitySlug, palette.hover, 1.2);
    outline(this.selectedLocalitySlug, palette.selected, 2);

    // Labels: footprint-aware locality candidates (v0.3.1) plus
    // marker labels (top priority) and route shields (below locality
    // labels), all collision-arbitrated in one placement pass.
    const measure = (text: string, size: number, weight = 500) => {
      ctx.font = `${weight} ${size}px system-ui, sans-serif`;
      return ctx.measureText(text).width;
    };
    const forced = new Set<string>();
    if (this.selectedLocalitySlug) forced.add(this.selectedLocalitySlug);
    if (this.hoverLocalitySlug) forced.add(this.hoverLocalitySlug);
    const candidates: LabelCandidate[] = regionLabelCandidates(
      this.regions,
      (lonLat) => projection([lonLat[0], lonLat[1]]),
      {
        scale: this.view.regionScale,
        zoom: effectiveZoom,
        fontSize: effectiveZoom >= 3 ? 12 : 10.5,
        alpha,
        measure,
        viewport: { width: this.width, height: this.height },
        forcedSlugs: forced,
      },
    ).map((candidate) => ({ ...candidate, kind: "locality" as const }));

    // Star markers: capital filled, context hollow. The label is
    // forced beside the star; the star itself always draws.
    const markerPoints: { x: number; y: number; kind: "capital" | "context" }[] = [];
    for (const marker of this.regionPack?.markers ?? []) {
      const locality = marker.localitySlug
        ? this.regions.find((r) => r.slug === marker.localitySlug)
        : undefined;
      const lonLat: LonLat = locality ? locality.centroid : [marker.lon, marker.lat];
      const point = projection([lonLat[0], lonLat[1]]);
      if (!point) continue;
      if (point[0] < -60 || point[0] > this.width + 60) continue;
      if (point[1] < -30 || point[1] > this.height + 30) continue;
      markerPoints.push({ x: point[0], y: point[1], kind: marker.kind });
      // Flip the label to the star's left when it would clip the
      // viewport edge (the DC marker on a phone-width fit view).
      const labelWidth = measure(marker.name, 11.5, 600);
      const flip = point[0] + 10 + labelWidth > this.width - 8;
      candidates.push({
        text: marker.name,
        x: point[0] + (flip ? -10 : 10),
        y: point[1],
        priority: 1e8,
        fontSize: 11.5,
        alpha,
        anchor: flip ? "right" : "left",
        weight: 600,
        kind: "marker",
      });
    }

    // Context area names: muted, letter-spaced. Priority sits below
    // within-bounds locality labels (the v0.3.2 guarantee) but above
    // overflow locality labels and shields, so a state name in frame
    // is never suppressed by a spill-over county label (v0.3.3: NC/TN
    // were drawn but unlabeled at fit). Phone fit view skips them
    // (anchors near the frame edges); the zoom-out tier and zooming
    // in both show them.
    for (const label of this.regionPack?.context?.labels ?? []) {
      if (this.width < 560 && effectiveZoom >= 0.9 && effectiveZoom < 1.4) continue;
      const point = projection([label.lon, label.lat]);
      if (!point) continue;
      if (point[0] < 0 || point[0] > this.width) continue;
      if (point[1] < 0 || point[1] > this.height) continue;
      candidates.push({
        text: spaced(label.name),
        x: point[0],
        y: point[1],
        priority: 5e-4,
        fontSize: 11,
        alpha,
        weight: 600,
        kind: "context",
      });
    }

    // Route shields by tier: primaries at fit zoom, auxiliaries as
    // the view zooms in. Priority sits below locality labels.
    for (const overlay of this.regionOverlays) {
      for (const shield of overlay.shields) {
        const minZoom = shield.tier === 1 ? 0 : shield.tier === 2 ? 1.8 : 3.5;
        if (effectiveZoom < minZoom) continue;
        // Phone-width fit view: shields would outnumber locality
        // labels; they appear once the user zooms in.
        if (this.width < 560 && effectiveZoom < 1.4) continue;
        const point = projection([shield.lon, shield.lat]);
        if (!point) continue;
        if (point[0] < -30 || point[0] > this.width + 30) continue;
        if (point[1] < -20 || point[1] > this.height + 20) continue;
        candidates.push({
          text: `I-${shield.route}`,
          x: point[0],
          y: point[1],
          priority: shield.tier === 1 ? 6e-6 : shield.tier === 2 ? 4e-6 : 2e-6,
          fontSize: 8.5,
          alpha,
          weight: 600,
          kind: "shield",
        });
      }
    }

    const placed = placeLabels(candidates, measure, 96);
    ctx.textBaseline = "middle";
    let localityCount = 0;
    let markerCount = 0;
    let shieldCount = 0;
    let contextLabelCount = 0;
    const tierCounts = { within: 0, overflow: 0 };
    for (const label of placed) {
      ctx.font = `${label.weight ?? 500} ${label.fontSize}px system-ui, sans-serif`;
      ctx.globalAlpha = alpha * 0.95;
      if (label.kind === "shield") {
        shieldCount += 1;
        const w = label.width + 9;
        const h = 13;
        ctx.beginPath();
        ctx.roundRect(label.x - w / 2, label.y - h / 2, w, h, 4);
        ctx.fillStyle = palette.shieldBg;
        ctx.fill();
        ctx.strokeStyle = palette.shieldBorder;
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.fillStyle = palette.shieldText;
        ctx.fillText(label.text, label.x, label.y + 0.5);
        continue;
      }
      if (label.kind === "marker") markerCount += 1;
      else if (label.kind === "context") contextLabelCount += 1;
      else if (label.kind === "locality") {
        localityCount += 1;
        if (label.tier) tierCounts[label.tier] += 1;
      }
      ctx.textAlign = label.anchor === "left" || label.anchor === "right" ? label.anchor : "center";
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = palette.labelHalo;
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillStyle = label.kind === "context" ? palette.contextLabel : palette.label;
      ctx.fillText(label.text, label.x, label.y);
    }
    // Stars above labels so the glyph is never buried.
    for (const marker of markerPoints) {
      ctx.globalAlpha = alpha;
      drawStar(
        ctx,
        marker.x,
        marker.y,
        marker.kind === "capital" ? 6.5 : 5.5,
        palette.marker,
        palette.labelHalo,
        marker.kind === "capital",
      );
    }
    ctx.globalAlpha = 1;
    this.lastLabelCounts = { continent: 0, country: localityCount };
    this.lastMarkerCount = markerCount;
    this.lastShieldCount = shieldCount;
    this.lastContextLabelCount = contextLabelCount;
    this.lastRegionLabelTiers = tierCounts;
  }

  private renderLabels(projection: GeoProjection, palette: Palette): void {
    const { ctx } = this;
    const morph = this.view.morph;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    this.lastLabelCounts = { continent: 0, country: 0 };

    if (morph < 0.45) {
      // Globe labels. Continent names carry the idle globe (small,
      // subtle, fading at the limb as auto-rotation carries them) and
      // crossfade out as country labels fade in with expansion:
      // continent fade runs over scaleRatio 0.7->0.95, country fade
      // over 0.8->1.05, so the expanded globe (ratio 1) shows country
      // labels only. Both fades are scale-driven, so collapse
      // reverses them.
      const scaleRatio = this.view.scale / this.globeScale();
      const morphFade = 1 - morph / 0.45;
      const continentFade = (1 - clamp((scaleRatio - 0.7) / 0.25, 0, 1)) * morphFade;
      const countryFade = clamp((scaleRatio - 0.8) / 0.25, 0, 1) * morphFade;
      const [lambda, phi] = rotationFromQuaternion(this.view.quaternion);
      const center: LonLat = [-lambda, -phi];

      if (continentFade > 0.02) {
        const fontSize = clamp(this.view.scale / 20, 8.5, 11);
        const baseAlpha = 0.85 * continentFade;
        ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
        for (const label of CONTINENT_LABELS) {
          const facing = Math.cos(angularDistance(center, [label.lon, label.lat]));
          if (facing < 0.2) continue;
          const point = projection([label.lon, label.lat]);
          if (!point) continue;
          const alpha = baseAlpha * Math.min(1, (facing - 0.2) / 0.5);
          if (alpha < 0.03) continue;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 3;
          ctx.strokeStyle = palette.labelHalo;
          ctx.strokeText(spaced(label.name), point[0], point[1]);
          ctx.fillStyle = palette.label;
          ctx.fillText(spaced(label.name), point[0], point[1]);
          this.lastLabelCounts.continent += 1;
        }
        ctx.globalAlpha = 1;
      }

      if (countryFade > 0.02) {
        const minArea =
          scaleRatio >= 1.35 ? 0.0008 : scaleRatio >= 1.1 ? 0.0018 : scaleRatio >= 0.9 ? 0.0035 : 0.006;
        const fontSize = scaleRatio >= 1.35 ? 12 : 11;
        const measure = (text: string, size: number) => {
          ctx.font = `500 ${size}px system-ui, sans-serif`;
          return ctx.measureText(text).width;
        };
        const candidates = globeLabelCandidates(
          this.currentCountries(),
          center,
          (lonLat) => projection([lonLat[0], lonLat[1]]),
          {
            scale: this.view.scale,
            minArea,
            fontSize,
            fade: countryFade,
            measure,
            viewport: { width: this.width, height: this.height },
          },
        );
        // Adaptive quality: fewer labels while the globe is moving
        // fast (drag/inertia), full set when settled.
        const movingFast = this.inertia != null || this.pointers.size > 0;
        const placed = placeLabels(candidates, measure, movingFast ? 16 : 40);
        for (const label of placed) {
          ctx.font = `500 ${label.fontSize}px system-ui, sans-serif`;
          ctx.globalAlpha = label.alpha * 0.95;
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = palette.labelHalo;
          ctx.strokeText(label.text, label.x, label.y);
          ctx.fillStyle = palette.label;
          ctx.fillText(label.text, label.x, label.y);
        }
        ctx.globalAlpha = 1;
        this.lastLabelCounts.country = placed.length;
      }
      return;
    }

    if (morph > 0.8) {
      // Flat country labels by zoom tier, area-prioritized,
      // collision-skipped (unchanged from v0.1.x).
      const zoom = this.flatZoom;
      const minArea = zoom >= 4 ? 0.00002 : zoom >= 2 ? 0.0002 : zoom >= 1.3 ? 0.001 : 0.004;
      const fontSize = zoom >= 3 ? 12.5 : 11;
      const candidates: LabelCandidate[] = [];
      for (const country of this.currentCountries()) {
        if (country.area < minArea) continue;
        const point = projection([country.centroid[0], country.centroid[1]]);
        if (!point) continue;
        if (point[0] < -40 || point[0] > this.width + 40) continue;
        if (point[1] < -20 || point[1] > this.height + 20) continue;
        candidates.push({
          text: country.name,
          x: point[0],
          y: point[1],
          priority: country.area,
          fontSize,
          alpha: (morph - 0.8) / 0.2,
        });
      }
      const placed = placeLabels(candidates, (text, size) => {
        ctx.font = `500 ${size}px system-ui, sans-serif`;
        return ctx.measureText(text).width;
      });
      for (const label of placed) {
        ctx.font = `500 ${label.fontSize}px system-ui, sans-serif`;
        ctx.globalAlpha = label.alpha * 0.92;
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = palette.labelHalo;
        ctx.strokeText(label.text, label.x, label.y);
        ctx.fillStyle = palette.label;
        ctx.fillText(label.text, label.x, label.y);
      }
      ctx.globalAlpha = 1;
      this.lastLabelCounts.country = placed.length;
    }
  }

  // ---------------------------------------------------------- picking

  private pick(x: number, y: number): Country | null {
    const projection = this.projectionFor(this.view);
    if (this.view.morph < 0.98) {
      const dx = x - this.view.translate[0];
      const dy = y - this.view.translate[1];
      if (Math.hypot(dx, dy) > this.view.scale * 1.02) return null;
    }
    const inverted = projection.invert?.([x, y]);
    if (!inverted) return null;
    const [lon, lat] = inverted;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    for (const country of this.currentCountries()) {
      if (!this.withinBounds(country, lon, lat)) continue;
      if (geoContains(country.feature, [lon, lat])) return country;
    }
    return null;
  }

  private pickRegion(x: number, y: number): Region | null {
    const projection = this.regionProjection(this.view);
    const inverted = projection.invert?.([x, y]);
    if (!inverted) return null;
    const [lon, lat] = inverted;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    for (const region of this.regions) {
      if (geoContains(region.feature, [lon, lat])) return region;
    }
    return null;
  }

  private withinBounds(country: Country, lon: number, lat: number): boolean {
    const key = `${country.id ?? country.name}`;
    let bounds = this.boundsCache.get(key);
    if (!bounds) {
      bounds = geoBounds(country.feature);
      this.boundsCache.set(key, bounds);
    }
    const [[west, south], [east, north]] = bounds;
    if (lat < south || lat > north) return false;
    // Bounds crossing the antimeridian have west > east.
    return west <= east ? lon >= west && lon <= east : lon >= west || lon <= east;
  }

  // ---------------------------------------------------------- gestures

  private onPointerDown = (event: PointerEvent): void => {
    this.noteInteraction();
    this.canvas.setPointerCapture?.(event.pointerId);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.inertia = null;
    this.finishTween();
    this.lastGestureMoveTime = performance.now();
    this.spinBudget = maxSpinStep(16.7);
    if (this.pointers.size === 1) {
      this.dragSamples = [];
      this.dragStart = { x: event.clientX, y: event.clientY, time: performance.now(), moved: false };
      const projection = this.projectionFor(this.view);
      const inverted = projection.invert?.(this.discPoint(this.localPoint(event)));
      this.lastDragPoint = inverted ? [inverted[0], inverted[1]] : null;
      this.lastDragQuaternion = this.view.quaternion;
    } else if (this.pointers.size === 2) {
      // Second finger: pinch zoom + twist roll + centroid drag take
      // over from the one-finger versor drag. Samples restart so
      // release inertia reflects the two-finger motion only.
      const [a, b] = [...this.pointers.values()];
      if (a && b) {
        const geometry = pinchGeometry(a, b);
        this.pinchDistance = geometry.distance;
        this.pinchAngle = geometry.angle;
        this.pinchCentroid = geometry.centroid;
      }
      this.twistResidual = 0;
      this.pinchZoomResidual = 1;
      this.dragSamples = [];
      this.dragStart = null;
      this.lastDragPoint = null;
      this.lastDragQuaternion = null;
    } else {
      this.pinchDistance = null;
      this.pinchAngle = null;
      this.pinchCentroid = null;
      this.twistResidual = 0;
      this.pinchZoomResidual = 1;
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    const previous = this.pointers.get(event.pointerId);
    if (!previous) {
      // Hover picking (mouse only; touch has no hover).
      if (event.pointerType === "mouse" && this.stage === "region") {
        const [x, y] = this.localPoint(event);
        const region = this.pickRegion(x, y);
        const slug = region?.slug ?? null;
        if (slug !== this.hoverLocalitySlug) {
          this.hoverLocalitySlug = slug;
          this.canvas.style.cursor = slug ? "pointer" : "grab";
          this.callbacks.onHoverLocality?.(slug);
          this.dirty = true;
          this.startLoop();
        }
      } else if (event.pointerType === "mouse" && this.stage !== "idle") {
        const [x, y] = this.localPoint(event);
        const country = this.pick(x, y);
        const id = country?.id ?? null;
        if (id !== this.hoverId) {
          this.hoverId = id;
          this.canvas.style.cursor = id ? "pointer" : this.stage === "flat" ? "grab" : "grab";
          this.callbacks.onHover(id);
          this.dirty = true;
          this.startLoop();
        }
      }
      return;
    }
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.dragStart && Math.hypot(event.clientX - this.dragStart.x, event.clientY - this.dragStart.y) > 5) {
      this.dragStart.moved = true;
    }

    if (this.pointers.size === 2 && this.pinchDistance != null) {
      const [a, b] = [...this.pointers.values()];
      if (!a || !b) return;
      const geometry = pinchGeometry(a, b);
      const stageBefore = this.stage;
      if (geometry.distance > 0 && this.pinchDistance > 0) {
        this.pinchZoomResidual *= geometry.distance / this.pinchDistance;
        if (Math.abs(Math.log(this.pinchZoomResidual)) >= 0.01) {
          this.zoomBy(this.pinchZoomResidual);
          this.pinchZoomResidual = 1;
        }
      }
      // Twist roll + centroid versor drag, globe stages only. Flat
      // and region keep pinch zoom alone (twist ignored there — a
      // rolled flat map has no north-up to return to). If the pinch
      // just crossed a stage boundary (expand/collapse/unroll), skip
      // rotation this event; the next move applies it in the new
      // stage, so channels never fight a transition.
      if (
        (this.stage === "idle" || this.stage === "globe") &&
        this.stage === stageBefore &&
        this.pinchAngle != null &&
        this.pinchCentroid != null
      ) {
        const now = performance.now();
        let candidate = this.view.quaternion;
        // Centroid drag: incremental versor step between the clamped
        // previous and current centroids under the current view.
        const projection = this.projectionFor(this.view);
        const from = projection.invert?.(
          this.discPoint(this.clientToLocal(this.pinchCentroid[0], this.pinchCentroid[1])),
        );
        const to = projection.invert?.(
          this.discPoint(this.clientToLocal(geometry.centroid[0], geometry.centroid[1])),
        );
        if (from && to) {
          candidate = multiply(
            candidate,
            deltaQuaternion(cartesian([from[0], from[1]]), cartesian([to[0], to[1]])),
          );
        }
        // Twist: axis-angle delta through the deadband, rolled
        // around the view axis (clockwise fingers, clockwise globe).
        const twist = accumulateTwist(
          this.twistResidual,
          twistAngleDelta(this.pinchAngle, geometry.angle),
        );
        if (twist.apply !== 0) candidate = rollQuaternion(candidate, twist.apply);
        // One spin cap over the combined step; unapplied twist
        // carries over so a fast twist catches up instead of losing
        // angle to the cap.
        this.spinBudget = refillSpinBudget(
          this.spinBudget,
          now - this.lastGestureMoveTime,
        );
        const stepBudget = this.spinBudget;
        const limited = limitQuaternionStep(this.view.quaternion, candidate, stepBudget);
        this.spinBudget -= quaternionAngle(
          multiply(conjugate(this.view.quaternion), limited),
        );
        if (limited !== candidate && twist.apply !== 0) {
          const totalAngle = quaternionAngle(
            multiply(conjugate(this.view.quaternion), candidate),
          );
          const appliedFraction = totalAngle > 0 ? stepBudget / totalAngle : 1;
          this.twistResidual = twist.apply * (1 - appliedFraction);
        } else {
          this.twistResidual = twist.residual;
        }
        this.view.quaternion = limited;
        this.dragSamples.push({ time: now, quaternion: limited });
        this.dragSamples = this.dragSamples.filter((s) => now - s.time <= 150);
        this.lastGestureMoveTime = now;
      } else {
        this.twistResidual = 0;
        this.lastGestureMoveTime = performance.now();
      }
      this.pinchDistance = geometry.distance;
      this.pinchAngle = geometry.angle;
      this.pinchCentroid = geometry.centroid;
      this.dirty = true;
      this.startLoop();
      return;
    }
    if (this.pointers.size > 2) return;
    if (!this.dragStart?.moved) return;

    if (this.stage === "flat" || this.stage === "region") {
      const anchor: [number, number] = [...this.view.translate];
      this.view.translate = [anchor[0] + dx, anchor[1] + dy];
      this.clampPan(anchor);
    } else {
      // Versor rotation: rotate the sphere so the grabbed point follows
      // the pointer. This includes the idle globe: dragging rotates it
      // in place at idle scale without expanding (v0.2.0 — a click
      // without drag is what expands).
      const projection = this.projectionFor({
        ...this.view,
        quaternion: this.lastDragQuaternion ?? this.view.quaternion,
      });
      const inverted = projection.invert?.(this.discPoint(this.localPoint(event)));
      if (inverted && this.lastDragPoint && this.lastDragQuaternion) {
        const delta = deltaQuaternion(
          cartesian(this.lastDragPoint),
          cartesian([inverted[0], inverted[1]]),
        );
        const desired = multiply(this.lastDragQuaternion, delta);
        // Spin cap (v0.3.4): the absolute drag target is approached
        // at most MAX_GLOBE_SPIN_RAD_PER_SEC, so a beyond-limb flick
        // cannot whip the globe around; below the cap the grabbed
        // point still tracks the pointer exactly. The target stays
        // absolute, so a capped drag catches up as moves continue.
        const now = performance.now();
        this.spinBudget = refillSpinBudget(
          this.spinBudget,
          now - this.lastGestureMoveTime,
        );
        const next = limitQuaternionStep(
          this.view.quaternion,
          desired,
          this.spinBudget,
        );
        this.spinBudget -= quaternionAngle(
          multiply(conjugate(this.view.quaternion), next),
        );
        this.lastGestureMoveTime = now;
        this.view.quaternion = next;
        // Sample for release velocity (inertia), windowed at pointerup.
        this.dragSamples.push({ time: now, quaternion: next });
        this.dragSamples = this.dragSamples.filter((s) => now - s.time <= 150);
      }
    }
    this.dirty = true;
    this.startLoop();
  };

  private onPointerUp = (event: PointerEvent): void => {
    const wasDrag = this.dragStart?.moved;
    const start = this.dragStart;
    const wasPinching = this.pointers.size === 2 && this.pinchDistance != null;
    this.pointers.delete(event.pointerId);
    if (this.pointers.size === 2) {
      // Third finger lifted: resync pinch/twist state to the pair
      // that remains, so the next move has no angle/distance jump.
      const [a, b] = [...this.pointers.values()];
      if (a && b) {
        const geometry = pinchGeometry(a, b);
        this.pinchDistance = geometry.distance;
        this.pinchAngle = geometry.angle;
        this.pinchCentroid = geometry.centroid;
      }
      this.twistResidual = 0;
      this.pinchZoomResidual = 1;
      this.lastGestureMoveTime = performance.now();
      return;
    }
    if (this.pointers.size === 1 && wasPinching) {
      // One finger of a pinch/twist lifted: re-anchor the remaining
      // finger as a fresh drag at its current position, so one-finger
      // dragging continues with no jump and no click on release.
      // Samples carry over, so lifting the second finger right away
      // still flings with the two-finger velocity (capped).
      const [remaining] = [...this.pointers.values()];
      this.pinchDistance = null;
      this.pinchAngle = null;
      this.pinchCentroid = null;
      this.twistResidual = 0;
      this.pinchZoomResidual = 1;
      if (remaining) {
        const now = performance.now();
        this.dragStart = { x: remaining.x, y: remaining.y, time: now, moved: true };
        const projection = this.projectionFor(this.view);
        const inverted = projection.invert?.(
          this.discPoint(this.clientToLocal(remaining.x, remaining.y)),
        );
        this.lastDragPoint = inverted ? [inverted[0], inverted[1]] : null;
        this.lastDragQuaternion = this.view.quaternion;
        this.lastGestureMoveTime = now;
        this.dragSamples.push({ time: now, quaternion: this.view.quaternion });
      }
      this.noteInteraction();
      this.dirty = true;
      this.startLoop();
      return;
    }
    if (this.pointers.size < 2) {
      this.pinchDistance = null;
      this.pinchAngle = null;
      this.pinchCentroid = null;
      this.twistResidual = 0;
      this.pinchZoomResidual = 1;
    }
    this.dragStart = null;
    this.lastDragPoint = null;
    this.lastDragQuaternion = null;

    if (!wasDrag && start && performance.now() - start.time < 600) {
      this.inertia = null;
      const [x, y] = this.localPoint(event);
      if (this.stage === "region") {
        const region = this.pickRegion(x, y);
        if (region) {
          this.callbacks.onSelectLocality?.(region.slug);
          this.focusLocality(region.slug);
        } else {
          this.selectedLocalitySlug = null;
          this.callbacks.onSelectLocality?.(null);
          this.dirty = true;
          this.startLoop();
        }
        return;
      }
      const country = this.pick(x, y);
      if (this.stage === "idle") {
        this.expand(country?.centroid);
        if (country?.id) {
          this.selectedId = country.id;
          this.callbacks.onSelect(country.id);
        }
      } else if (country?.id) {
        // Click-to-home (v0.2.2): same behavior as the initial
        // click and as search selection — select and re-orient to
        // the country, via the shared focusCountry path.
        this.callbacks.onSelect(country.id);
        this.focusCountry(country.id);
      } else {
        // Ocean click: deselect only, never yank the view away.
        this.selectedId = null;
        this.callbacks.onSelect(null);
        this.dirty = true;
        this.startLoop();
      }
      return;
    }
    this.noteInteraction();
    this.inertia = this.releaseInertia();
    if (this.inertia) {
      this.startLoop();
    } else {
      this.dirty = true;
      this.startLoop();
    }
  };

  /**
   * Fling velocity from drag samples in the last ~120ms, as a
   * per-frame rotation step. No inertia under reduced motion, in the
   * flat view, or if the pointer was held still before release.
   */
  private releaseInertia(): { delta: Quaternion; speed: number } | null {
    if (this.stage === "flat" || this.stage === "region" || this.options.reducedMotion) return null;
    const now = performance.now();
    const samples = this.dragSamples.filter((s) => now - s.time <= 120);
    const first = samples[0];
    const last = samples[samples.length - 1];
    if (!first || !last || first === last) return null;
    if (now - last.time > 80) return null;
    const dt = last.time - first.time;
    if (dt < 16) return null;
    const total = multiply(conjugate(first.quaternion), last.quaternion);
    // Same spin ceiling as dragging (v0.3.4): a beyond-limb flick
    // releases at most MAX_GLOBE_SPIN_RAD_PER_SEC of coast.
    const delta = capInertiaDelta(slerp([1, 0, 0, 0], total, 16.7 / dt));
    const speed = quaternionAngle(delta);
    return speed > 0.0004 ? { delta, speed } : null;
  }

  private onPointerLeave = (): void => {
    if (this.hoverLocalitySlug) {
      this.hoverLocalitySlug = null;
      this.callbacks.onHoverLocality?.(null);
      this.dirty = true;
      this.startLoop();
    }
    if (this.hoverId) {
      this.hoverId = null;
      this.callbacks.onHover(null);
      this.dirty = true;
      this.startLoop();
    }
  };

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.noteInteraction();
    const factor = Math.exp(-event.deltaY * 0.0016);
    this.zoomBy(factor);
  };

  private onDoubleClick = (): void => {
    if (this.stage === "idle") this.expand();
    else if (this.stage === "globe") this.unroll();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    this.noteInteraction();
    const rotateStep = 8;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
      case "ArrowUp":
      case "ArrowDown": {
        event.preventDefault();
        // Snap any in-flight morph first, or the tween would overwrite
        // the pan/rotation on its next frame.
        this.finishTween();
        if (this.stage === "flat" || this.stage === "region") {
          // Standard map pan: the arrow moves the view, so content
          // shifts the opposite way (ArrowLeft reveals the left).
          const pan = 60;
          const dx = event.key === "ArrowLeft" ? pan : event.key === "ArrowRight" ? -pan : 0;
          const dy = event.key === "ArrowUp" ? pan : event.key === "ArrowDown" ? -pan : 0;
          const anchor: [number, number] = [...this.view.translate];
          this.view.translate = [anchor[0] + dx, anchor[1] + dy];
          this.clampPan(anchor);
        } else {
          // Globe arrows match drag feel: the land moves the way the
          // arrow points. ArrowRight -> lambda up (center moves west),
          // ArrowUp -> phi up (center moves south), as a drag would.
          // From idle they rotate the small globe in place, like an
          // idle drag; Enter/Space is what expands.
          const [lambda, phi, gamma] = rotationFromQuaternion(this.view.quaternion);
          const nextLambda =
            lambda +
            (event.key === "ArrowRight" ? rotateStep : event.key === "ArrowLeft" ? -rotateStep : 0);
          const nextPhi = clamp(
            phi +
              (event.key === "ArrowUp" ? rotateStep : event.key === "ArrowDown" ? -rotateStep : 0),
            -85,
            85,
          );
          this.animateTo(
            { ...this.view, quaternion: quaternionFromRotation([nextLambda, nextPhi, gamma]) },
            260,
          );
        }
        this.dirty = true;
        this.startLoop();
        break;
      }
      case "+":
      case "=":
        event.preventDefault();
        this.zoomBy(1.25);
        break;
      case "-":
      case "_":
        event.preventDefault();
        this.zoomBy(0.8);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (this.stage === "idle") this.expand();
        else if (this.stage === "globe") this.unroll();
        break;
      case "Escape":
        event.preventDefault();
        if (this.stage === "region") this.exitRegion();
        else this.rollUp();
        break;
      case "r":
      case "R":
      case "0":
        // Reset the idle globe (v0.3.1); no-op in other stages,
        // which have their own explicit homes.
        if (this.stage === "idle") {
          event.preventDefault();
          this.resetView();
        }
        break;
    }
  };

  private zoomBy(factor: number): void {
    if (this.stage === "idle") {
      if (factor > 1) this.expand();
      return;
    }
    this.finishTween();
    if (this.stage === "globe") {
      const next = this.view.scale * factor;
      if (next > this.globeScale() * UNROLL_ZOOM_THRESHOLD) {
        this.unroll();
        return;
      }
      this.view.scale = Math.max(this.idleScale() * 0.9, Math.min(this.globeScale() * 1.5, next));
      if (this.view.scale <= this.idleScale() * 1.05 && factor < 1) {
        this.collapse();
        return;
      }
    } else if (this.stage === "region") {
      // Zoom-out tier (v0.3.3): the floor is the surrounding-states
      // extent, not pack fit; zooming out past it by the same ratio
      // that used to exit from fit (ROLLUP_ZOOM_THRESHOLD) exits to
      // the world, so wheel/pinch/keyboard feel is unchanged.
      const floor = this.regionZoomFloorValue();
      this.regionZoom = Math.max(floor * 0.5, Math.min(14, this.regionZoom * factor));
      if (this.regionZoom < floor * ROLLUP_ZOOM_THRESHOLD) {
        this.exitRegion();
        return;
      }
      const center: [number, number] = [this.width / 2, this.height / 2];
      const anchor: [number, number] = [...this.view.translate];
      const nextScale = this.regionFitScale() * this.regionZoom;
      const ratio = nextScale / this.view.scale;
      this.view.translate = [
        center[0] + (anchor[0] - center[0]) * ratio,
        center[1] + (anchor[1] - center[1]) * ratio,
      ];
      this.view.scale = nextScale;
      this.clampPan(anchor);
    } else {
      this.flatZoom = Math.max(0.6, Math.min(14, this.flatZoom * factor));
      if (this.flatZoom < ROLLUP_ZOOM_THRESHOLD) {
        this.rollUp();
        return;
      }
      const center: [number, number] = [this.width / 2, this.height / 2];
      const anchor: [number, number] = [...this.view.translate];
      const ratio = (this.flatFitScale() * this.flatZoom) / this.view.scale;
      this.view.translate = [
        center[0] + (anchor[0] - center[0]) * ratio,
        center[1] + (anchor[1] - center[1]) * ratio,
      ];
      this.view.scale = this.flatFitScale() * this.flatZoom;
      this.clampPan(anchor);
    }
    this.dirty = true;
    this.startLoop();
  }

  private clampPan(anchor: [number, number]): void {
    if (this.stage === "region") {
      this.view.translate = this.clampRegionTranslate(
        this.view.translate,
        this.view.scale,
        anchor,
      );
      // Settled region stage: region camera mirrors the world camera.
      this.view.regionScale = this.view.scale;
      this.view.regionTranslate = [...this.view.translate];
      return;
    }
    if (this.stage !== "flat") return;
    this.view.translate = this.clampTranslate(
      this.view.translate,
      this.view.scale,
      anchor,
    );
  }

  /**
   * Region pan bounds: same deviation rule as the flat map, applied to
   * the pack's projected extent center instead of the projection
   * origin, with the same anchor rule so the first drag after homing
   * a locality never snaps.
   */
  private clampRegionTranslate(
    translate: [number, number],
    scale: number,
    anchor: [number, number],
  ): [number, number] {
    const packBounds = this.regionUnitBounds;
    if (!packBounds) return translate;
    // Pan extent blends pack -> context extent as zoom drops below
    // fit (v0.3.3): at/above fit the pack bounds rule (no loose
    // panning), at the zoom-out floor the full surrounding-states
    // extent rules, so neither tier shoots or snaps on first drag.
    const contextBounds = this.regionContextUnitBounds;
    const floor = this.regionZoomFloorValue();
    const blend =
      contextBounds && floor < 1
        ? clamp((1 - this.regionZoom) / (1 - floor), 0, 1)
        : 0;
    const bounds: [[number, number], [number, number]] = contextBounds
      ? [
          [
            packBounds[0][0] + blend * (contextBounds[0][0] - packBounds[0][0]),
            packBounds[0][1] + blend * (contextBounds[0][1] - packBounds[0][1]),
          ],
          [
            packBounds[1][0] + blend * (contextBounds[1][0] - packBounds[1][0]),
            packBounds[1][1] + blend * (contextBounds[1][1] - packBounds[1][1]),
          ],
        ]
      : packBounds;
    const margin = 80;
    const unitCenter: [number, number] = [
      (bounds[0][0] + bounds[1][0]) / 2,
      (bounds[0][1] + bounds[1][1]) / 2,
    ];
    const half: [number, number] = [
      ((bounds[1][0] - bounds[0][0]) / 2) * scale,
      ((bounds[1][1] - bounds[0][1]) / 2) * scale,
    ];
    const axis = (
      value: number,
      anchorValue: number,
      viewport: number,
      halfExtent: number,
      centerOffset: number,
    ): number => {
      const center = viewport / 2;
      const deviation = Math.max(margin, halfExtent + margin - center);
      const lo = center - deviation - centerOffset;
      const hi = center + deviation - centerOffset;
      if (anchorValue > hi) return clamp(value, lo, anchorValue);
      if (anchorValue < lo) return clamp(value, anchorValue, hi);
      return clamp(value, lo, hi);
    };
    return [
      axis(translate[0], anchor[0], this.width, half[0], unitCenter[0] * scale),
      axis(translate[1], anchor[1], this.height, half[1], unitCenter[1] * scale),
    ];
  }

  /**
   * Flat-map pan bounds for a translate at a given scale.
   *
   * Deviation-based (v0.2.3): per axis the translate may stray from
   * viewport center by max(margin, half + margin - viewport/2).
   * When the map exceeds the viewport this equals the old
   * [viewport-half-margin, half+margin] bounds exactly; when the
   * map is smaller than the viewport (fit scale on most screens,
   * vertically) the old bounds inverted (min > max), so clamp()
   * pinned the translate to one end on the first drag move — the
   * map shot sideways/down and then couldn't drag at all until
   * zoomed. Now a smaller-than-viewport axis gets margin-sized
   * give around center instead.
   *
   * Anchor rule: `anchor` is the translate before this gesture
   * step. Homing (flatHomeView) deliberately centers northern
   * countries outside these bounds; if the anchor sits outside,
   * the result may move back toward/inside the bounds but never
   * farther out than the anchor, so the first drag after homing
   * moves smoothly instead of snapping to the bound.
   */
  private clampTranslate(
    translate: [number, number],
    scale: number,
    anchor: [number, number],
  ): [number, number] {
    const margin = 80;
    const axis = (
      value: number,
      anchorValue: number,
      viewport: number,
      half: number,
    ): number => {
      const center = viewport / 2;
      const deviation = Math.max(margin, half + margin - center);
      const lo = center - deviation;
      const hi = center + deviation;
      if (anchorValue > hi) return clamp(value, lo, anchorValue);
      if (anchorValue < lo) return clamp(value, anchorValue, hi);
      return clamp(value, lo, hi);
    };
    return [
      axis(translate[0], anchor[0], this.width, FLAT_HALF_WIDTH * scale),
      axis(translate[1], anchor[1], this.height, scale),
    ];
  }

  private localPoint(event: PointerEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  private clientToLocal(x: number, y: number): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    return [x - rect.left, y - rect.top];
  }

  /**
   * Effective drag point clamped to the globe disc (v0.3.4): beyond
   * the limb the projection inverse blows up, so the pointer is
   * pulled back to the perimeter along its direction — dragging
   * outside the globe still rotates it, at limb rate.
   */
  private discPoint(point: [number, number]): [number, number] {
    return clampPointToDisc(point, this.view.translate, this.view.scale);
  }
}

// ------------------------------------------------------------ helpers

function zoomForArea(area: number): number {
  if (area > 0.05) return 1.5;
  if (area > 0.01) return 2.4;
  if (area > 0.001) return 4;
  if (area > 0.0001) return 7;
  return 10;
}

function angularDistance(a: LonLat, b: LonLat): number {
  const va = cartesian(a);
  const vb = cartesian(b);
  const dot = va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2];
  return Math.acos(Math.min(1, Math.max(-1, dot)));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Five-point star glyph, canvas-drawn (never a text character). */
function drawStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  fill: string,
  halo: string,
  filled: boolean,
): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? radius : radius * 0.45;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = x + r * Math.cos(angle);
    const py = y + r * Math.sin(angle);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.strokeStyle = halo;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  if (filled) {
    ctx.fillStyle = fill;
    ctx.fill();
  } else {
    ctx.strokeStyle = fill;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

function spaced(text: string): string {
  return text.split("").join("  ");
}

function hatch(
  ctx: CanvasRenderingContext2D,
  bounds: [[number, number], [number, number]],
): void {
  const [[x0, y0], [x1, y1]] = bounds;
  const step = 6;
  ctx.beginPath();
  for (let x = x0 - (y1 - y0); x < x1; x += step) {
    ctx.moveTo(x, y1);
    ctx.lineTo(x + (y1 - y0), y0);
  }
  ctx.stroke();
}

function mixHex(a: string, b: string, t: number): string {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const pa = parseHex(a);
  const pb = parseHex(b);
  const mix = pa.map((v, i) => Math.round(v + t * ((pb[i] ?? v) - v)));
  return `rgb(${mix[0]},${mix[1]},${mix[2]})`;
}

function parseHex(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}
