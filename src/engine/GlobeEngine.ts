import {
  geoBounds,
  geoContains,
  geoGraticule10,
  geoPath,
  type GeoProjection,
} from "d3-geo";
import { CONTINENT_LABELS, placeLabels, type LabelCandidate } from "../lib/labels";
import {
  createMorphProjection,
  easeInOutCubic,
  FLAT_HALF_WIDTH,
  interpolateLogScale,
} from "../lib/projection";
import { binColor, densityBin } from "../lib/scale";
import type { Country, LonLat, Quaternion, ResolvedTheme, Stage } from "../lib/types";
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
}

export interface EngineOptions {
  reducedMotion: boolean;
  theme: ResolvedTheme;
  initialStage: Stage;
  /** Lazy 50m geometry tier, fetched only when the unroll starts. */
  loadDetail: () => Promise<Country[]>;
}

interface ViewState {
  morph: number;
  quaternion: Quaternion;
  scale: number;
  translate: [number, number];
}

interface Tween {
  from: ViewState;
  to: ViewState;
  start: number;
  duration: number;
  onDone?: (() => void) | undefined;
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
    labelHalo: "rgba(0,0,0,0.65)",
    selected: "#f5b544",
    hover: "rgba(255,255,255,0.85)",
  },
  light: {
    background: "#ffffff",
    ocean: "#f4f6f8",
    land: "#14181d",
    border: "rgba(255,255,255,0.5)",
    graticule: "rgba(0,0,0,0.12)",
    sphereStroke: "rgba(0,0,0,0.32)",
    label: "#111111",
    labelHalo: "rgba(255,255,255,0.7)",
    selected: "#b45309",
    hover: "rgba(0,0,0,0.8)",
  },
};

const GRATICULE = geoGraticule10();
const UNROLL_ZOOM_THRESHOLD = 1.55;
const ROLLUP_ZOOM_THRESHOLD = 0.82;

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
  private theme: ResolvedTheme;

  private pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; time: number; moved: boolean } | null = null;
  private lastDragPoint: LonLat | null = null;
  private lastDragQuaternion: Quaternion | null = null;
  private dragSamples: { time: number; quaternion: Quaternion }[] = [];
  /** Per-frame rotation step, decayed toward identity each frame. */
  private inertia: { delta: Quaternion; speed: number } | null = null;
  private pinchDistance: number | null = null;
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
    this.stage = options.initialStage;
    this.view = {
      morph: options.initialStage === "flat" ? 1 : 0,
      quaternion: quaternionFromRotation([20, -18, 0]),
      scale: 160,
      translate: [400, 300],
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
    this.tween = null;
    this.inertia = null;
    this.pointers.clear();
  }

  get isMounted(): boolean {
    return this.mounted;
  }

  getSnapshot(): {
    stage: Stage;
    morph: number;
    scale: number;
    rotation: [number, number, number];
    detailLoaded: boolean;
  } {
    const [lambda, phi, gamma] = rotationFromQuaternion(this.view.quaternion);
    return {
      stage: this.stage,
      morph: this.view.morph,
      scale: this.view.scale,
      rotation: [lambda, phi, gamma],
      detailLoaded: this.countries50 != null,
    };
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

  setSelected(id: string | null): void {
    this.selectedId = id;
    this.dirty = true;
    this.startLoop();
  }

  expand(focus?: LonLat): void {
    if (this.stage === "flat") return;
    this.setStage("globe");
    const target = this.stageView("globe");
    if (focus) target.quaternion = quaternionFromRotation([-focus[0], -focus[1], 0]);
    this.animateTo(target, 900);
  }

  unroll(): void {
    if (this.stage === "flat") return;
    this.setStage("flat");
    this.flatZoom = 1;
    // Fetch the 50m tier when the morph lands, not when it starts:
    // parsing 756 KB of TopoJSON mid-transition would eat the first
    // frames. The map sharpens once settled — honest lazy loading.
    this.animateTo(this.stageView("flat"), 1500, () => this.requestDetail());
  }

  rollUp(): void {
    if (this.stage === "idle") return;
    const next: Stage = this.stage === "flat" ? "globe" : "idle";
    this.setStage(next);
    this.flatZoom = 1;
    this.animateTo(this.stageView(next), next === "globe" ? 1300 : 800);
  }

  collapse(): void {
    if (this.stage === "idle") return;
    this.setStage("idle");
    this.flatZoom = 1;
    this.animateTo(this.stageView("idle"), 900);
  }

  focusCountry(id: string, instant = false): void {
    const country = this.currentCountries().find((c) => c.id === id);
    if (!country) return;
    this.selectedId = id;
    if (this.stage === "flat") {
      const zoom = zoomForArea(country.area);
      this.flatZoom = zoom;
      const target = this.stageView("flat");
      // Pan so the centroid lands at viewport center.
      const projection = this.projectionFor({ ...target, translate: [0, 0] });
      const projected = projection([country.centroid[0], country.centroid[1]]);
      if (projected) {
        target.translate = [
          this.width / 2 - projected[0],
          this.height / 2 - projected[1],
        ];
      }
      this.animateTo(target, instant ? 0 : 900);
    } else {
      if (this.stage === "idle") this.setStage("globe");
      const target = this.stageView("globe");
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
      return { morph: 0, quaternion: this.view.quaternion, scale: this.idleScale(), translate: center };
    }
    if (stage === "globe") {
      return { morph: 0, quaternion: this.view.quaternion, scale: this.globeScale(), translate: center };
    }
    // Flat: keep the current center longitude, level the poles.
    const [lambda] = rotationFromQuaternion(this.view.quaternion);
    return {
      morph: 1,
      quaternion: quaternionFromRotation([lambda, 0, 0]),
      scale: this.flatFitScale() * this.flatZoom,
      translate: center,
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

  private animateTo(to: ViewState, duration: number, onDone?: () => void): void {
    if (this.options.reducedMotion || duration <= 0) {
      this.view = { ...to };
      this.tween = null;
      this.dirty = true;
      onDone?.();
      this.startLoop();
      return;
    }
    this.tween = {
      from: { ...this.view, translate: [...this.view.translate] },
      to,
      start: performance.now(),
      duration,
      onDone,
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
    this.view = { ...to, translate: [...to.translate] };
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
      this.view = {
        morph: from.morph + eased * (to.morph - from.morph),
        quaternion: slerp(from.quaternion, to.quaternion, eased),
        scale: interpolateLogScale(from.scale, to.scale, eased),
        translate: [
          from.translate[0] + eased * (to.translate[0] - from.translate[0]),
          from.translate[1] + eased * (to.translate[1] - from.translate[1]),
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
      (typeof document === "undefined" || !document.hidden)
    ) {
      // Slow idle rotation: one revolution in about two minutes.
      // Lambda increases, so land drifts right — the Earth-like
      // eastward spin (verified against geoOrthographic: a fixed
      // lon/lat projects further right as lambda grows).
      const degrees = (dt / 1000) * 3;
      this.view.quaternion = multiply(
        this.view.quaternion,
        quaternionFromRotation([degrees, 0, 0]),
      );
      this.dirty = true;
      active = true;
    }
    return active;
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
      if (this.stage === "flat" && this.flatZoom > 1 && !initial) {
        this.view.scale = target.scale;
      } else if (initial) {
        this.view = { ...target, quaternion: this.view.quaternion, morph: this.view.morph };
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

    // Countries: monochrome land cross-fading into the choropleth.
    // Fill and border share one path pass — re-projecting every polygon
    // a second time for borders was the frame budget.
    const countries = this.currentCountries();
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = morph > 0.5 ? 0.55 : 0.4;
    for (const country of countries) {
      ctx.beginPath();
      path(country.feature);
      const bin = densityBin(country.datum?.density);
      // Color leads the geometry slightly (morph^0.75): the legend
      // switches to flat at unroll start, so density should read
      // early in the morph rather than only at the end.
      ctx.fillStyle = mixHex(palette.land, binColor(bin, this.theme), Math.pow(morph, 0.75));
      ctx.fill();
      // Hatch only once settled flat: path.bounds re-projects the
      // feature, and Antarctica's bounds span the whole map.
      if (bin < 0 && morph >= 0.98 && this.tween == null) {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle =
          this.theme === "dark" ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.22)";
        ctx.globalAlpha = morph;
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
  }

  private renderLabels(projection: GeoProjection, palette: Palette): void {
    const { ctx } = this;
    const morph = this.view.morph;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (morph < 0.45 && this.stage !== "idle") {
      // Continent labels on the expanded globe, fading toward the limb.
      const [lambda, phi] = rotationFromQuaternion(this.view.quaternion);
      const center: LonLat = [-lambda, -phi];
      const alpha = Math.min(1, this.view.scale / this.globeScale()) * (1 - morph / 0.45);
      ctx.font = "600 11px system-ui, sans-serif";
      for (const label of CONTINENT_LABELS) {
        const facing = Math.cos(angularDistance(center, [label.lon, label.lat]));
        if (facing < 0.25) continue;
        const point = projection([label.lon, label.lat]);
        if (!point) continue;
        ctx.globalAlpha = alpha * Math.min(1, (facing - 0.25) / 0.45) * 0.85;
        ctx.lineWidth = 3;
        ctx.strokeStyle = palette.labelHalo;
        ctx.strokeText(spaced(label.name), point[0], point[1]);
        ctx.fillStyle = palette.label;
        ctx.fillText(spaced(label.name), point[0], point[1]);
      }
      ctx.globalAlpha = 1;
      return;
    }

    if (morph > 0.8) {
      // Country labels by zoom tier, area-prioritized, collision-skipped.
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
        ctx.lineWidth = 3;
        ctx.strokeStyle = palette.labelHalo;
        ctx.strokeText(label.text, label.x, label.y);
        ctx.fillStyle = palette.label;
        ctx.fillText(label.text, label.x, label.y);
      }
      ctx.globalAlpha = 1;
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
    this.canvas.setPointerCapture?.(event.pointerId);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.inertia = null;
    this.finishTween();
    if (this.pointers.size === 1) {
      this.dragSamples = [];
      this.dragStart = { x: event.clientX, y: event.clientY, time: performance.now(), moved: false };
      const projection = this.projectionFor(this.view);
      const inverted = projection.invert?.(this.localPoint(event));
      this.lastDragPoint = inverted ? [inverted[0], inverted[1]] : null;
      this.lastDragQuaternion = this.view.quaternion;
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchDistance = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null;
      this.dragStart = null;
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    const previous = this.pointers.get(event.pointerId);
    if (!previous) {
      // Hover picking (mouse only; touch has no hover).
      if (event.pointerType === "mouse" && this.stage !== "idle") {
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

    if (this.pointers.size === 2 && this.pinchDistance) {
      const [a, b] = [...this.pointers.values()];
      const distance = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
      if (distance > 0) this.zoomBy(distance / this.pinchDistance);
      this.pinchDistance = distance;
      return;
    }
    if (!this.dragStart?.moved) return;

    if (this.stage === "flat") {
      this.view.translate = [this.view.translate[0] + dx, this.view.translate[1] + dy];
      this.clampPan();
    } else {
      // Versor rotation: rotate the sphere so the grabbed point follows
      // the pointer. Idle drag also expands — grabbing the globe is
      // intent. Snap the expand and re-grab at the new scale, or the
      // expand tween would fight the drag for its whole duration and
      // the grabbed point would be computed at the idle scale.
      if (this.stage === "idle") {
        this.expand();
        this.finishTween();
        const projection = this.projectionFor(this.view);
        const inverted = projection.invert?.(this.localPoint(event));
        this.lastDragPoint = inverted ? [inverted[0], inverted[1]] : null;
        this.lastDragQuaternion = this.view.quaternion;
        this.dirty = true;
        this.startLoop();
        return;
      }
      const projection = this.projectionFor({
        ...this.view,
        quaternion: this.lastDragQuaternion ?? this.view.quaternion,
      });
      const inverted = projection.invert?.(this.localPoint(event));
      if (inverted && this.lastDragPoint && this.lastDragQuaternion) {
        const delta = deltaQuaternion(
          cartesian(this.lastDragPoint),
          cartesian([inverted[0], inverted[1]]),
        );
        const next = multiply(this.lastDragQuaternion, delta);
        this.view.quaternion = next;
        // Sample for release velocity (inertia), windowed at pointerup.
        const now = performance.now();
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
    this.pointers.delete(event.pointerId);
    if (this.pointers.size < 2) this.pinchDistance = null;
    this.dragStart = null;
    this.lastDragPoint = null;
    this.lastDragQuaternion = null;

    if (!wasDrag && start && performance.now() - start.time < 600) {
      this.inertia = null;
      const [x, y] = this.localPoint(event);
      const country = this.pick(x, y);
      if (this.stage === "idle") {
        this.expand(country?.centroid);
        if (country?.id) {
          this.selectedId = country.id;
          this.callbacks.onSelect(country.id);
        }
      } else {
        this.selectedId = country?.id ?? null;
        this.callbacks.onSelect(this.selectedId);
        this.dirty = true;
        this.startLoop();
      }
      return;
    }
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
    if (this.stage === "flat" || this.options.reducedMotion) return null;
    const now = performance.now();
    const samples = this.dragSamples.filter((s) => now - s.time <= 120);
    const first = samples[0];
    const last = samples[samples.length - 1];
    if (!first || !last || first === last) return null;
    if (now - last.time > 80) return null;
    const dt = last.time - first.time;
    if (dt < 16) return null;
    const total = multiply(conjugate(first.quaternion), last.quaternion);
    const delta = slerp([1, 0, 0, 0], total, 16.7 / dt);
    const speed = quaternionAngle(delta);
    return speed > 0.0004 ? { delta, speed } : null;
  }

  private onPointerLeave = (): void => {
    if (this.hoverId) {
      this.hoverId = null;
      this.callbacks.onHover(null);
      this.dirty = true;
      this.startLoop();
    }
  };

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * 0.0016);
    this.zoomBy(factor);
  };

  private onDoubleClick = (): void => {
    if (this.stage === "idle") this.expand();
    else if (this.stage === "globe") this.unroll();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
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
        if (this.stage === "flat") {
          // Standard map pan: the arrow moves the view, so content
          // shifts the opposite way (ArrowLeft reveals the left).
          const pan = 60;
          const dx = event.key === "ArrowLeft" ? pan : event.key === "ArrowRight" ? -pan : 0;
          const dy = event.key === "ArrowUp" ? pan : event.key === "ArrowDown" ? -pan : 0;
          this.view.translate = [this.view.translate[0] + dx, this.view.translate[1] + dy];
          this.clampPan();
        } else {
          // Globe arrows match drag feel: the land moves the way the
          // arrow points. ArrowRight -> lambda up (center moves west),
          // ArrowUp -> phi up (center moves south), as a drag would.
          const wasIdle = this.stage === "idle";
          if (wasIdle) this.setStage("globe");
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
          const base = wasIdle ? this.stageView("globe") : this.view;
          this.animateTo(
            { ...base, quaternion: quaternionFromRotation([nextLambda, nextPhi, gamma]) },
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
        this.rollUp();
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
    } else {
      this.flatZoom = Math.max(0.6, Math.min(14, this.flatZoom * factor));
      if (this.flatZoom < ROLLUP_ZOOM_THRESHOLD) {
        this.rollUp();
        return;
      }
      const center: [number, number] = [this.width / 2, this.height / 2];
      const ratio = (this.flatFitScale() * this.flatZoom) / this.view.scale;
      this.view.translate = [
        center[0] + (this.view.translate[0] - center[0]) * ratio,
        center[1] + (this.view.translate[1] - center[1]) * ratio,
      ];
      this.view.scale = this.flatFitScale() * this.flatZoom;
      this.clampPan();
    }
    this.dirty = true;
    this.startLoop();
  }

  private clampPan(): void {
    if (this.stage !== "flat") return;
    const halfW = FLAT_HALF_WIDTH * this.view.scale;
    const halfH = this.view.scale;
    const margin = 80;
    this.view.translate = [
      clamp(this.view.translate[0], this.width - halfW - margin, halfW + margin),
      clamp(this.view.translate[1], this.height - halfH - margin, halfH + margin),
    ];
  }

  private localPoint(event: PointerEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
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

function quaternionAngle(q: Quaternion): number {
  return 2 * Math.acos(Math.min(1, Math.abs(q[0])));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
