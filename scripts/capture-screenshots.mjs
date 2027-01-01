#!/usr/bin/env node
/**
 * Screenshot + accessibility + transition verification.
 *
 * Serves the production build (dist/) locally under /planisphere/ on the
 * next available port, drives headless Chromium via playwright-core
 * (no browser download: uses CHROME_PATH, a Playwright-cache Chromium,
 * or a system Chrome), and writes:
 *   screenshots/desktop-{dark,light}.png   idle globe, 1440x900
 *   screenshots/mobile-{dark,light}.png    idle globe, 390x844
 *   screenshots/desktop-globe-dark.png     expanded colored globe
 *   screenshots/desktop-flat-dark.png      unrolled choropleth + detail
 *   screenshots/desktop-flat-gdp-dark.png  GDP dataset, unrolled
 *   screenshots/desktop-region-dark.png    Virginia drill-down + card
 *   screenshots/desktop-region-light.png   Virginia drill-down, light
 *   screenshots/mobile-region-dark.png     Virginia drill-down, mobile
 *   screenshots/desktop-region-broadband-{dark,light}.png  broadband metric + card
 *   screenshots/mobile-region-broadband-dark.png  broadband metric, mobile
 *   screenshots/desktop-region-provider-{dark,light}.png  top-provider metric + card
 *   screenshots/mobile-region-provider-dark.png  top-provider metric, mobile
 *   screenshots/desktop-region-territory-{dark,light}.png  electric-territory metric + card
 *   screenshots/mobile-region-territory-dark.png  electric-territory metric, mobile
 *   screenshots/desktop-region-context-dark.png  zoomed out to surrounding states
 *   screenshots/transition-mid.png         mid-unroll frame
 *   screenshots/manifest.json              shots (with label counts),
 *                                          commit, axe results,
 *                                          transition samples, checks
 *
 * Axe runs on idle and flat views in both themes and FAILS the script
 * on any violation. The unroll transition is sampled through
 * window.planisphere.getSnapshot() and must pass through intermediate
 * morph values monotonically — smoothness is verified, not assumed.
 *
 * Prerequisite: npm run build
 * Usage (single line, PowerShell-safe):
 *   npm run screenshots
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const SHOTS = join(ROOT, "screenshots");
const PREFERRED_PORT = 8773;

if (!existsSync(join(DIST, "index.html"))) {
  console.error("dist/index.html missing — run npm run build first.");
  process.exit(1);
}
mkdirSync(SHOTS, { recursive: true });

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".txt": "text/plain",
  ".xml": "application/xml",
};

function serveDist() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      let path = decodeURIComponent(url.pathname);
      if (!path.startsWith("/planisphere/") && path !== "/planisphere") {
        res.writeHead(404).end("not found");
        return;
      }
      path = path.replace(/^\/planisphere\/?/, "") || "index.html";
      const file = join(DIST, path);
      if (!file.startsWith(DIST) || !existsSync(file)) {
        res.writeHead(404).end("not found");
        return;
      }
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
    });
    const tryPort = (port) => {
      server.once("error", () => tryPort(port + 1));
      server.listen(port, "127.0.0.1", () => resolve({ server, port }));
    };
    tryPort(PREFERRED_PORT);
  });
}

function findChromium() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const cache = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(cache)) {
    for (const entry of readdirSync(cache).sort().reverse()) {
      const candidates = [
        join(cache, entry, "chrome-linux64", "chrome"),
        join(cache, entry, "chrome-linux", "chrome"),
        join(cache, entry, "chrome-headless-shell-linux64", "chrome-headless-shell"),
        join(cache, entry, "chrome-win", "chrome.exe"),
      ];
      for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  for (const name of ["google-chrome", "chromium", "chromium-browser", "chrome"]) {
    try {
      const found = execSync(
        process.platform === "win32" ? `where ${name}` : `command -v ${name}`,
        { encoding: "utf8" },
      ).trim().split("\n")[0];
      if (found) return found;
    } catch {
      // keep looking
    }
  }
  return null;
}

async function waitForGlobe(page) {
  await page.waitForFunction(() => Boolean(window.planisphere), null, { timeout: 15000 });
  // Countries loaded and painted: sample the canvas for non-background
  // pixels in the center region.
  await page.waitForFunction(
    () => {
      const canvas = document.querySelector("canvas");
      if (!canvas) return false;
      const ctx = canvas.getContext("2d");
      const { width, height } = canvas;
      const data = ctx.getImageData(width / 2 - 60, height / 2 - 60, 120, 120).data;
      let varied = 0;
      for (let i = 0; i < data.length; i += 16) {
        if (data[i] > 40 && data[i] < 215) varied += 1;
      }
      return varied > 20;
    },
    null,
    { timeout: 15000 },
  );
  await page.waitForTimeout(350);
}

/**
 * Angle between two D3 rotation triples [lambda, phi, gamma], via
 * R = Rx(gamma) * Ry(-phi) * Rz(lambda) and the trace formula.
 * Used by the gesture checks to measure actual spin speed.
 */
function rotationAngleBetween(a, b) {
  const matrix = ([lambda, phi, gamma]) => {
    const l = (lambda * Math.PI) / 180;
    const p = (-phi * Math.PI) / 180;
    const g = (gamma * Math.PI) / 180;
    const rz = [
      [Math.cos(l), -Math.sin(l), 0],
      [Math.sin(l), Math.cos(l), 0],
      [0, 0, 1],
    ];
    const ry = [
      [Math.cos(p), 0, Math.sin(p)],
      [0, 1, 0],
      [-Math.sin(p), 0, Math.cos(p)],
    ];
    const rx = [
      [1, 0, 0],
      [0, Math.cos(g), -Math.sin(g)],
      [0, Math.sin(g), Math.cos(g)],
    ];
    const mul = (x, y) =>
      x.map((row, i) => row.map((_, j) => x[i][0] * y[0][j] + x[i][1] * y[1][j] + x[i][2] * y[2][j]));
    return mul(rx, mul(ry, rz));
  };
  const ra = matrix(a);
  const rb = matrix(b);
  let trace = 0;
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) trace += ra[j][i] * rb[j][i];
  }
  return Math.acos(Math.min(1, Math.max(-1, (trace - 1) / 2)));
}

async function runAxe(page, label, results) {
  const axeSource = readFileSync(join(ROOT, "node_modules/axe-core/axe.min.js"), "utf8");
  await page.evaluate(axeSource);
  const report = await page.evaluate(async () => {
    const result = await window.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    return result.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
  });
  results.push({ label, violations: report });
  console.log(`axe ${label}: ${report.length} violations`);
  return report.length;
}

async function main() {
  const executablePath = findChromium();
  if (!executablePath) {
    console.error("No Chromium found. Set CHROME_PATH to a Chrome/Chromium binary.");
    process.exit(1);
  }
  const { server, port } = await serveDist();
  const base = `http://127.0.0.1:${port}/planisphere/`;
  console.log(`Serving dist at ${base} (browser: ${executablePath})`);
  const browser = await chromium.launch({ executablePath });
  const manifest = {
    generated: new Date().toISOString(),
    commit: gitCommit(),
    shots: [],
    axe: [],
    transition: null,
    checks: {},
  };
  let failures = 0;

  try {
    const shotSpecs = [
      { name: "desktop-dark", width: 1440, height: 900, scheme: "dark", url: base },
      { name: "desktop-light", width: 1440, height: 900, scheme: "light", url: base },
      { name: "mobile-dark", width: 390, height: 844, scheme: "dark", url: base, mobile: true },
      { name: "mobile-light", width: 390, height: 844, scheme: "light", url: base, mobile: true },
      {
        name: "desktop-globe-dark",
        width: 1440,
        height: 900,
        scheme: "dark",
        url: `${base}?view=globe&country=840`,
      },
      {
        name: "desktop-flat-dark",
        width: 1440,
        height: 900,
        scheme: "dark",
        url: `${base}?view=flat&country=840`,
      },
      {
        name: "desktop-flat-gdp-dark",
        width: 1440,
        height: 900,
        scheme: "dark",
        url: `${base}?data=gdp&view=flat&country=840`,
      },
      {
        name: "desktop-region-dark",
        width: 1440,
        height: 900,
        scheme: "dark",
        url: `${base}?region=virginia&locality=spotsylvania-county`,
      },
      {
        name: "desktop-region-light",
        width: 1440,
        height: 900,
        scheme: "light",
        url: `${base}?region=virginia`,
      },
      {
        name: "mobile-region-dark",
        width: 390,
        height: 844,
        scheme: "dark",
        url: `${base}?region=virginia&rdata=make-it`,
        mobile: true,
      },
      {
        name: "desktop-region-broadband-dark",
        width: 1440,
        height: 900,
        scheme: "dark",
        url: `${base}?region=virginia&locality=spotsylvania-county&rdata=broadband`,
      },
      {
        name: "desktop-region-broadband-light",
        width: 1440,
        height: 900,
        scheme: "light",
        url: `${base}?region=virginia&locality=craig-county&rdata=broadband`,
      },
      {
        name: "mobile-region-broadband-dark",
        width: 390,
        height: 844,
        scheme: "dark",
        url: `${base}?region=virginia&rdata=broadband`,
        mobile: true,
      },
      {
        name: "desktop-region-provider-dark",
        width: 1440,
        height: 900,
        scheme: "dark",
        url: `${base}?region=virginia&locality=spotsylvania-county&rdata=dominant-provider`,
      },
      {
        name: "desktop-region-provider-light",
        width: 1440,
        height: 900,
        scheme: "light",
        url: `${base}?region=virginia&locality=craig-county&rdata=dominant-provider`,
      },
      {
        name: "mobile-region-provider-dark",
        width: 390,
        height: 844,
        scheme: "dark",
        url: `${base}?region=virginia&rdata=dominant-provider`,
        mobile: true,
      },
      {
        name: "desktop-region-territory-dark",
        width: 1440,
        height: 900,
        scheme: "dark",
        url: `${base}?region=virginia&locality=spotsylvania-county&rdata=electric-territory`,
      },
      {
        name: "desktop-region-territory-light",
        width: 1440,
        height: 900,
        scheme: "light",
        url: `${base}?region=virginia&locality=craig-county&rdata=electric-territory`,
      },
      {
        name: "mobile-region-territory-dark",
        width: 390,
        height: 844,
        scheme: "dark",
        url: `${base}?region=virginia&rdata=electric-territory`,
        mobile: true,
      },
      {
        name: "desktop-region-context-dark",
        width: 1440,
        height: 900,
        scheme: "dark",
        url: `${base}?region=virginia`,
        zoomOutToContext: true,
      },
    ];
    for (const spec of shotSpecs) {
      // Mobile shots use real device emulation (metrics, touch,
      // mobile UA, overlay scrollbars), never a narrow desktop
      // window; the manifest records the markers per shot.
      const context = await browser.newContext({
        viewport: { width: spec.width, height: spec.height },
        colorScheme: spec.scheme,
        reducedMotion: "reduce",
        ...(spec.mobile
          ? {
              deviceScaleFactor: 3,
              isMobile: true,
              hasTouch: true,
              userAgent:
                "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
            }
          : { deviceScaleFactor: 1, isMobile: false, hasTouch: false }),
      });
      const page = await context.newPage();
      await page.goto(spec.url, { waitUntil: "networkidle" });
      await waitForGlobe(page);
      if (spec.name.includes("region")) {
        await page.waitForFunction(
          () => window.planisphere?.getSnapshot().stage === "region" &&
            window.planisphere?.getSnapshot().regionCount === 133,
          null,
          { timeout: 15000 },
        );
        await page.waitForTimeout(400);
      }
      if (spec.zoomOutToContext) {
        // Zoom out with the keyboard to the surrounding-states floor
        // (v0.3.3), stopping at the floor instead of exiting.
        await page.locator("canvas").focus();
        for (let i = 0; i < 12; i += 1) {
          const snap = await page.evaluate(() => window.planisphere.getSnapshot());
          if (snap.regionZoom <= snap.regionZoomFloor * 1.05) break;
          await page.keyboard.press("-");
          await page.waitForTimeout(120);
        }
        await page.waitForTimeout(400);
      }
      if (spec.name.includes("flat")) {
        await page.waitForFunction(
          () => window.planisphere?.getSnapshot().detailLoaded,
          null,
          { timeout: 15000 },
        );
        await page.waitForTimeout(400);
      }
      if (spec.name.includes("region")) {
        // Six-metric selector must fit without clipping the active
        // option or widening the page (measured, not eyeballed).
        const picker = await page.evaluate(() => {
          const el = document.querySelector(".dataset-picker");
          const active = el?.querySelector(".dataset-option.active");
          const rect = el?.getBoundingClientRect();
          const activeRect = active?.getBoundingClientRect();
          return {
            options: el?.querySelectorAll(".dataset-option").length ?? 0,
            pickerLeft: rect ? Math.round(rect.left) : null,
            pickerRight: rect ? Math.round(rect.right) : null,
            activeLeft: activeRect ? Math.round(activeRect.left) : null,
            activeRight: activeRect ? Math.round(activeRect.right) : null,
            viewportWidth: window.innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
          };
        });
        manifest.checks[`picker:${spec.name}`] = picker;
        console.log(`picker check ${spec.name}: ${JSON.stringify(picker)}`);
        if (
          picker.options !== 6 ||
          picker.pickerLeft < 0 ||
          picker.pickerRight > picker.viewportWidth ||
          picker.activeLeft < 0 ||
          picker.activeRight > picker.viewportWidth ||
          picker.scrollWidth > picker.viewportWidth
        ) {
          console.error(`FAIL dataset picker clips or overflows in ${spec.name}`);
          failures += 1;
        }
      }
      // Header composition: subtitle, picker, search, theme, and
      // breadcrumb must not overlap or leave the viewport, and the
      // search placeholder must fit its input (measured text width
      // vs content box). The broadband subtitle ran under the
      // picker in a wider system font and the mobile placeholder
      // clipped; rendering alone did not catch either.
      const header = await page.evaluate(() => {
        const rect = (sel) => {
          const el = document.querySelector(sel);
          if (!el || getComputedStyle(el).display === "none") return null;
          const b = el.getBoundingClientRect();
          return {
            left: Math.round(b.left),
            right: Math.round(b.right),
            top: Math.round(b.top),
            bottom: Math.round(b.bottom),
          };
        };
        const overlaps = (a, b) =>
          Boolean(a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom);
        const sub = rect(".wordmark-sub");
        const picker = rect(".dataset-picker");
        const search = rect(".search input");
        const theme = rect(".theme-picker");
        const crumb = rect(".breadcrumb");
        const input = document.querySelector(".search input");
        let placeholder = null;
        if (input) {
          const cs = getComputedStyle(input);
          const ctx = document.createElement("canvas").getContext("2d");
          ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const textWidth = Math.round(ctx.measureText(input.placeholder).width);
          const available = Math.round(
            input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
          );
          placeholder = { text: input.placeholder, textWidth, available, fits: textWidth <= available };
        }
        const named = { sub, picker, search, theme, crumb };
        const pairs = [
          ["sub", "picker"],
          ["sub", "search"],
          ["sub", "theme"],
          ["sub", "crumb"],
          ["picker", "crumb"],
          ["search", "crumb"],
          ["theme", "crumb"],
        ];
        return {
          ...named,
          placeholder,
          overlaps: pairs.filter(([a, b]) => overlaps(named[a], named[b])).map(([a, b]) => `${a}/${b}`),
          viewportWidth: window.innerWidth,
        };
      });
      manifest.checks[`header:${spec.name}`] = header;
      console.log(`header check ${spec.name}: ${JSON.stringify(header)}`);
      const headerEls = [header.sub, header.picker, header.search, header.theme, header.crumb].filter(Boolean);
      if (
        header.overlaps.length > 0 ||
        headerEls.some((r) => r.left < 0 || r.right > header.viewportWidth) ||
        (header.placeholder && !header.placeholder.fits)
      ) {
        console.error(`FAIL header overlaps, clips, or leaves viewport in ${spec.name}`);
        failures += 1;
      }
      const file = `screenshots/${spec.name}.png`;
      await page.screenshot({ path: join(ROOT, file) });
      const snapshot = await page.evaluate(() => window.planisphere.getSnapshot());
      manifest.shots.push({
        file,
        device: spec.mobile ? "Pixel 7 (emulated)" : "Desktop Chrome (emulated)",
        width: spec.width,
        height: spec.height,
        deviceScaleFactor: spec.mobile ? 3 : 1,
        isMobile: Boolean(spec.mobile),
        hasTouch: Boolean(spec.mobile),
        userAgent: spec.mobile ? "Pixel 7 / Chrome Mobile" : "Desktop Chrome",
        theme: spec.scheme,
        stage: snapshot.stage,
        datasetId: snapshot.datasetId,
        regionId: snapshot.regionId,
        regionDatasetId: snapshot.regionDatasetId,
        colorMix: snapshot.colorMix,
        labelCounts: snapshot.labelCounts,
        markerCount: snapshot.markerCount,
        shieldCount: snapshot.shieldCount,
        contextCount: snapshot.contextCount,
        contextLabelCount: snapshot.contextLabelCount,
        regionZoom: Number(snapshot.regionZoom.toFixed(3)),
        regionZoomFloor: Number(snapshot.regionZoomFloor.toFixed(3)),
      });
      console.log(
        `shot ${file} stage=${snapshot.stage} data=${snapshot.datasetId} ` +
          `labels continent=${snapshot.labelCounts.continent} country=${snapshot.labelCounts.country}`,
      );
      if (spec.name.startsWith("desktop")) {
        failures += await runAxe(page, spec.name, manifest.axe);
      }
      await context.close();
    }

    // Header matrix: every Virginia metric at desktop, intermediate,
    // and mobile widths in both themes. Six picker options changed
    // the header geometry, so composition is measured for all 48
    // combinations, including card and legend bounds where a locality
    // is selected.
    const regionMetricIds = [
      "sales-tax",
      "make-it",
      "wages",
      "broadband",
      "dominant-provider",
      "electric-territory",
    ];
    const headerMatrix = [];
    for (const width of [1440, 1024, 768, 390]) {
      for (const scheme of ["dark", "light"]) {
        const context = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          colorScheme: scheme,
          reducedMotion: "reduce",
          ...(width === 390
            ? {
                deviceScaleFactor: 3,
                isMobile: true,
                hasTouch: true,
                userAgent:
                  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
              }
            : { deviceScaleFactor: 1, isMobile: false, hasTouch: false }),
        });
        const page = await context.newPage();
        for (const metric of regionMetricIds) {
          const locality = width === 390 ? "" : "&locality=spotsylvania-county";
          await page.goto(`${base}?region=virginia${locality}&rdata=${metric}`, {
            waitUntil: "networkidle",
          });
          await page.waitForFunction(
            (expected) =>
              window.planisphere?.getSnapshot().stage === "region" &&
              window.planisphere?.getSnapshot().regionCount === 133 &&
              window.planisphere?.getSnapshot().regionDatasetId === expected,
            metric,
            { timeout: 15000 },
          );
          await page.waitForTimeout(150);
          const measured = await page.evaluate(() => {
            const rect = (sel) => {
              const el = document.querySelector(sel);
              if (!el || getComputedStyle(el).display === "none") return null;
              const b = el.getBoundingClientRect();
              return {
                left: Math.round(b.left),
                right: Math.round(b.right),
                top: Math.round(b.top),
                bottom: Math.round(b.bottom),
              };
            };
            const overlaps = (a, b) =>
              Boolean(a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom);
            const named = {
              sub: rect(".wordmark-sub"),
              picker: rect(".dataset-picker"),
              search: rect(".search input"),
              theme: rect(".theme-picker"),
              crumb: rect(".breadcrumb"),
              card: rect(".detail-card"),
              legend: rect(".legend"),
            };
            const pairs = [
              ["sub", "picker"],
              ["sub", "search"],
              ["sub", "theme"],
              ["sub", "crumb"],
              ["picker", "crumb"],
              ["search", "crumb"],
              ["theme", "crumb"],
              ["card", "legend"],
              ["card", "crumb"],
            ];
            const pickerEl = document.querySelector(".dataset-picker");
            const active = pickerEl?.querySelector(".dataset-option.active")?.getBoundingClientRect();
            const input = document.querySelector(".search input");
            let placeholderFits = true;
            if (input) {
              const cs = getComputedStyle(input);
              const ctx = document.createElement("canvas").getContext("2d");
              ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
              placeholderFits =
                ctx.measureText(input.placeholder).width <=
                input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
            }
            return {
              ...named,
              options: pickerEl?.querySelectorAll(".dataset-option").length ?? 0,
              activeLeft: active ? Math.round(active.left) : null,
              activeRight: active ? Math.round(active.right) : null,
              placeholderFits,
              overlaps: pairs
                .filter(([a, b]) => overlaps(named[a], named[b]))
                .map(([a, b]) => `${a}/${b}`),
              viewportWidth: window.innerWidth,
              viewportHeight: window.innerHeight,
              scrollWidth: document.documentElement.scrollWidth,
            };
          });
          const entry = { width, scheme, metric, ...measured };
          headerMatrix.push(entry);
          const els = [measured.sub, measured.picker, measured.search, measured.theme, measured.crumb, measured.card, measured.legend].filter(Boolean);
          if (
            measured.options !== 6 ||
            measured.overlaps.length > 0 ||
            !measured.placeholderFits ||
            measured.activeLeft < 0 ||
            measured.activeRight > measured.viewportWidth ||
            measured.scrollWidth > measured.viewportWidth ||
            els.some((r) => r.left < 0 || r.right > measured.viewportWidth || r.top < 0 || r.bottom > measured.viewportHeight)
          ) {
            console.error(`FAIL header matrix ${width}/${scheme}/${metric}: ${JSON.stringify(measured)}`);
            failures += 1;
          }
        }
        await context.close();
      }
    }
    manifest.checks.headerMatrix = headerMatrix;
    console.log(`header matrix check: ${headerMatrix.length} combinations measured`);


    // Transition smoothness: expand, then unroll while sampling morph.
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "dark",
      reducedMotion: "no-preference",
    });
    const page = await context.newPage();
    await page.goto(base, { waitUntil: "networkidle" });
    await waitForGlobe(page);
    await page.getByRole("button", { name: "Expand globe" }).click();
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: "Unroll map" }).click();
    const samples = [];
    let midShotTaken = false;
    for (let i = 0; i < 120; i += 1) {
      const morph = await page.evaluate(() => window.planisphere.getSnapshot().morph);
      samples.push(Number(morph.toFixed(3)));
      if (!midShotTaken && morph > 0.35 && morph < 0.75) {
        await page.screenshot({ path: join(SHOTS, "transition-mid.png") });
        manifest.shots.push({ file: "screenshots/transition-mid.png", width: 1440, height: 900, theme: "dark" });
        midShotTaken = true;
        console.log("shot screenshots/transition-mid.png");
      }
      if (morph >= 1) break;
      await page.waitForTimeout(30);
    }
    const intermediate = samples.filter((m) => m > 0.02 && m < 0.98);
    const monotonic = samples.every((m, i) => i === 0 || m >= samples[i - 1] - 0.001);
    manifest.transition = { samples, intermediateCount: intermediate.length, monotonic };
    console.log(
      `transition: ${samples.length} samples, ${intermediate.length} intermediate, monotonic=${monotonic}`,
    );
    if (intermediate.length < 4 || !monotonic) {
      console.error("FAIL transition did not animate smoothly through intermediate morph values");
      failures += 1;
    }
    // Roll back up and confirm we land on the globe.
    await page.getByRole("button", { name: "Roll up" }).click();
    await page.waitForFunction(
      () => window.planisphere.getSnapshot().morph === 0,
      null,
      { timeout: 5000 },
    );
    console.log("roll-up returned morph to 0");

    // Idle drag rotates in place without expanding (v0.2.0).
    await page.getByRole("button", { name: "Collapse" }).click();
    await page.waitForFunction(
      () => window.planisphere.getSnapshot().stage === "idle",
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(1100);
    const beforeDrag = await page.evaluate(() => window.planisphere.getSnapshot());
    await page.mouse.move(720, 450);
    await page.mouse.down();
    await page.mouse.move(800, 410, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const afterDrag = await page.evaluate(() => window.planisphere.getSnapshot());
    manifest.checks.idleDrag = {
      stageBefore: beforeDrag.stage,
      stageAfter: afterDrag.stage,
      scaleBefore: beforeDrag.scale,
      scaleAfter: afterDrag.scale,
      rotationChanged:
        Math.abs(afterDrag.rotation[0] - beforeDrag.rotation[0]) > 1 ||
        Math.abs(afterDrag.rotation[1] - beforeDrag.rotation[1]) > 1,
    };
    console.log(`idle drag check: ${JSON.stringify(manifest.checks.idleDrag)}`);
    if (
      afterDrag.stage !== "idle" ||
      Math.abs(afterDrag.scale - beforeDrag.scale) > 0.01 ||
      !manifest.checks.idleDrag.rotationChanged
    ) {
      console.error("FAIL idle drag expanded or did not rotate");
      failures += 1;
    }

    // Reset view (v0.3.1): drag the idle globe away, reset, land on
    // the default orientation/scale; auto-rotation then resumes.
    await page.getByRole("button", { name: "Reset view" }).click();
    await page.waitForTimeout(1100);
    const afterReset = await page.evaluate(() => window.planisphere.getSnapshot());
    manifest.checks.resetView = {
      stage: afterReset.stage,
      rotation: afterReset.rotation.map((v) => Number(v.toFixed(1))),
      scale: Number(afterReset.scale.toFixed(1)),
    };
    console.log(`reset view check: ${JSON.stringify(manifest.checks.resetView)}`);
    if (
      afterReset.stage !== "idle" ||
      Math.abs(afterReset.rotation[0] - 20) > 4 ||
      Math.abs(afterReset.rotation[1] - -18) > 1
    ) {
      console.error("FAIL reset view did not return to the default orientation");
      failures += 1;
    }

    // Gestures (v0.3.4): beyond-limb flick spin cap + two-finger
    // twist/pinch, driven with synthetic PointerEvents. Synthetic
    // pointer ids are not active pointers, so setPointerCapture is
    // stubbed; everything else is the real engine path.
    await page.evaluate(() => {
      document.querySelector("canvas").setPointerCapture = () => undefined;
    });
    const dispatchPointer = (type, pointerId, x, y) =>
      page.evaluate(
        ([t, id, cx, cy]) => {
          document.querySelector("canvas").dispatchEvent(
            new PointerEvent(t, {
              pointerId: id,
              clientX: cx,
              clientY: cy,
              pointerType: "touch",
              bubbles: true,
            }),
          );
        },
        [type, pointerId, x, y],
      );
    const rotationNow = async () =>
      (await page.evaluate(() => window.planisphere.getSnapshot())).rotation;
    // Flick from center far past the limb (idle radius ~180px here).
    await dispatchPointer("pointerdown", 11, 720, 450);
    let previousRotation = await rotationNow();
    let maxStepRadPerSec = 0;
    for (let i = 1; i <= 10; i += 1) {
      await page.waitForTimeout(20);
      await dispatchPointer("pointermove", 11, 720 + i * 60, 450);
      const rotation = await rotationNow();
      const speed = rotationAngleBetween(previousRotation, rotation) / 0.02;
      maxStepRadPerSec = Math.max(maxStepRadPerSec, speed);
      previousRotation = rotation;
    }
    await dispatchPointer("pointerup", 11, 1320, 450);
    const releaseRotation = await rotationNow();
    await page.waitForTimeout(120);
    const coastRotation = await rotationNow();
    const coastRadPerSec = rotationAngleBetween(releaseRotation, coastRotation) / 0.12;
    await page.waitForTimeout(900); // let inertia settle
    // Two-finger twist, 30 degrees clockwise around the center.
    await page.getByRole("button", { name: "Reset view" }).click();
    await page.waitForTimeout(1100);
    await dispatchPointer("pointerdown", 21, 600, 450);
    await dispatchPointer("pointerdown", 22, 840, 450);
    for (let i = 1; i <= 6; i += 1) {
      await page.waitForTimeout(20);
      const angle = ((30 * i) / 6) * (Math.PI / 180);
      const dx = 120 * Math.cos(angle);
      const dy = 120 * Math.sin(angle);
      await dispatchPointer("pointermove", 21, 720 - dx, 450 - dy);
      await dispatchPointer("pointermove", 22, 720 + dx, 450 + dy);
    }
    const afterTwist = await page.evaluate(() => window.planisphere.getSnapshot());
    // Pinch out from the twisted position: expands the idle globe.
    // +40% total: past expand, short of the unroll threshold.
    for (let i = 1; i <= 4; i += 1) {
      await page.waitForTimeout(20);
      const radius = 120 + i * 12;
      const angle = (30 * Math.PI) / 180;
      const dx = radius * Math.cos(angle);
      const dy = radius * Math.sin(angle);
      await dispatchPointer("pointermove", 21, 720 - dx, 450 - dy);
      await dispatchPointer("pointermove", 22, 720 + dx, 450 + dy);
    }
    await dispatchPointer("pointerup", 21, 720 - 146, 450 - 84);
    await dispatchPointer("pointerup", 22, 720 + 146, 450 + 84);
    await page.waitForTimeout(1200);
    const afterPinch = await page.evaluate(() => window.planisphere.getSnapshot());
    manifest.checks.gestures = {
      maxFlickStepRadPerSec: Number(maxStepRadPerSec.toFixed(2)),
      coastRadPerSec: Number(coastRadPerSec.toFixed(2)),
      twistStage: afterTwist.stage,
      twistGamma: Number(afterTwist.rotation[2].toFixed(1)),
      pinchStage: afterPinch.stage,
      pinchScale: Number(afterPinch.scale.toFixed(1)),
    };
    console.log(`gesture check: ${JSON.stringify(manifest.checks.gestures)}`);
    if (
      // Cap is 8 rad/s; allow frame-allowance slack on the first step
      // and timer jitter in the harness waits.
      maxStepRadPerSec > 11 ||
      coastRadPerSec > 8.5 ||
      afterTwist.stage !== "idle" ||
      afterTwist.rotation[2] > -18 ||
      afterTwist.rotation[2] < -42 ||
      afterPinch.stage !== "globe"
    ) {
      console.error("FAIL gesture cap/twist/pinch check");
      failures += 1;
    }
    await page.getByRole("button", { name: "Collapse" }).click();
    await page.waitForFunction(
      () => window.planisphere.getSnapshot().stage === "idle",
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(1100);

    // Dataset switch on the expanded globe: colors, legend, URL.
    await page.getByRole("button", { name: "Expand globe" }).click();
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: "GDP / capita" }).click();
    await page.waitForTimeout(900);
    const switched = await page.evaluate(() => ({
      snapshot: window.planisphere.getSnapshot(),
      legend: document.querySelector(".legend h2")?.textContent ?? "",
      url: window.location.search,
      subtitle: document.querySelector(".wordmark-sub")?.textContent ?? "",
    }));
    manifest.checks.datasetSwitch = {
      datasetId: switched.snapshot.datasetId,
      stage: switched.snapshot.stage,
      colorMix: switched.snapshot.colorMix,
      legend: switched.legend.trim(),
      url: switched.url,
      subtitle: switched.subtitle,
    };
    console.log(`dataset switch check: ${JSON.stringify(manifest.checks.datasetSwitch)}`);
    if (
      switched.snapshot.datasetId !== "gdp" ||
      !switched.legend.includes("GDP per capita") ||
      !switched.url.includes("data=gdp")
    ) {
      console.error("FAIL dataset switch did not update legend/URL");
      failures += 1;
    }
    // Drill-down: search Virginia, switch metric, Esc back to world.
    await page.goto(`${base}?view=flat&country=840`, { waitUntil: "networkidle" });
    await waitForGlobe(page);
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Drill into Virginia" }).click();
    // Camera path (v0.3.1): sample center/scale through the drill;
    // the center must stay in the parent->pack corridor and the zoom
    // must be monotonic (no swing toward another continent).
    const drillSamples = [];
    for (let i = 0; i < 40; i += 1) {
      const snap = await page.evaluate(() => window.planisphere.getSnapshot());
      drillSamples.push({
        regionMix: Number(snap.regionMix.toFixed(2)),
        scale: Math.round(snap.scale),
        center: snap.viewCenter?.map((v) => Number(v.toFixed(1))) ?? null,
      });
      if (snap.regionMix === 1) break;
      await page.waitForTimeout(60);
    }
    const inCorridor = drillSamples.every(
      (sample) =>
        sample.center &&
        sample.center[0] >= -106 &&
        sample.center[0] <= -72 &&
        sample.center[1] >= 28 &&
        sample.center[1] <= 48,
    );
    const monotonicZoom = drillSamples.every(
      (sample, i) => i === 0 || sample.scale >= drillSamples[i - 1].scale - 1,
    );
    manifest.checks.drillCamera = { samples: drillSamples, inCorridor, monotonicZoom };
    console.log(
      `drill camera check: ${drillSamples.length} samples corridor=${inCorridor} monotonic=${monotonicZoom}`,
    );
    if (!inCorridor || !monotonicZoom) {
      console.error("FAIL drill camera left the parent->pack corridor or zoomed non-monotonically");
      failures += 1;
    }
    await page.waitForFunction(
      () => window.planisphere.getSnapshot().stage === "region" &&
        window.planisphere.getSnapshot().regionMix === 1,
      null,
      { timeout: 8000 },
    );
    await page.getByRole("button", { name: "Make-it" }).click();
    await page.waitForTimeout(900);
    const drilled = await page.evaluate(() => ({
      snapshot: window.planisphere.getSnapshot(),
      legend: document.querySelector(".legend h2")?.textContent ?? "",
      url: window.location.search,
      breadcrumb: document.querySelector(".breadcrumb")?.textContent ?? "",
    }));
    manifest.checks.drillDown = {
      stage: drilled.snapshot.stage,
      regionId: drilled.snapshot.regionId,
      regionDatasetId: drilled.snapshot.regionDatasetId,
      regionCount: drilled.snapshot.regionCount,
      legend: drilled.legend.trim(),
      url: drilled.url,
      breadcrumb: drilled.breadcrumb.replace(/\s+/g, " ").trim(),
    };
    console.log(`drill-down check: ${JSON.stringify(manifest.checks.drillDown)}`);
    if (
      drilled.snapshot.regionDatasetId !== "make-it" ||
      drilled.snapshot.regionCount !== 133 ||
      !drilled.url.includes("region=virginia") ||
      !drilled.url.includes("rdata=make-it")
    ) {
      console.error("FAIL drill-down did not enter Virginia/make-it");
      failures += 1;
    }
    await page.getByRole("button", { name: "Broadband" }).click();
    await page.waitForTimeout(900);
    const broadband = await page.evaluate(() => ({
      snapshot: window.planisphere.getSnapshot(),
      legend: document.querySelector(".legend h2")?.textContent ?? "",
      url: window.location.search,
    }));
    manifest.checks.broadbandSwitch = {
      regionDatasetId: broadband.snapshot.regionDatasetId,
      regionCount: broadband.snapshot.regionCount,
      legend: broadband.legend.trim(),
      url: broadband.url,
    };
    console.log(`broadband switch check: ${JSON.stringify(manifest.checks.broadbandSwitch)}`);
    if (
      broadband.snapshot.regionDatasetId !== "broadband" ||
      broadband.snapshot.regionCount !== 133 ||
      !broadband.legend.includes("100/20") ||
      !broadband.url.includes("rdata=broadband")
    ) {
      console.error("FAIL broadband switch did not update legend/URL");
      failures += 1;
    }
    // Zoom-out tier (v0.3.3): minus zooms to the surrounding-states
    // floor without exiting; one more step past it exits to world.
    await page.locator("canvas").focus();
    for (let i = 0; i < 12; i += 1) {
      const snap = await page.evaluate(() => window.planisphere.getSnapshot());
      if (snap.regionZoom <= snap.regionZoomFloor * 1.05) break;
      await page.keyboard.press("-");
      await page.waitForTimeout(120);
    }
    const zoomedOut = await page.evaluate(() => window.planisphere.getSnapshot());
    manifest.checks.regionZoomOut = {
      stage: zoomedOut.stage,
      regionZoom: Number(zoomedOut.regionZoom.toFixed(3)),
      regionZoomFloor: Number(zoomedOut.regionZoomFloor.toFixed(3)),
      contextCount: zoomedOut.contextCount,
      contextLabelCount: zoomedOut.contextLabelCount,
    };
    console.log(`region zoom-out check: ${JSON.stringify(manifest.checks.regionZoomOut)}`);
    if (
      zoomedOut.stage !== "region" ||
      zoomedOut.regionZoom > zoomedOut.regionZoomFloor * 1.1 ||
      zoomedOut.regionZoom < zoomedOut.regionZoomFloor * 0.8 ||
      zoomedOut.contextCount !== 15 ||
      zoomedOut.contextLabelCount < 8
    ) {
      console.error("FAIL region zoom-out did not land on the surrounding-states floor");
      failures += 1;
    }
    await page.keyboard.press("-");
    await page.waitForTimeout(200);
    await page.keyboard.press("-");
    await page.waitForFunction(
      () => window.planisphere.getSnapshot().stage === "flat",
      null,
      { timeout: 8000 },
    );
    console.log("zooming out past the context floor exited to flat world");
    // Re-enter for the Esc check below.
    await page.getByRole("button", { name: "Drill into Virginia" }).click();
    await page.waitForFunction(
      () => window.planisphere.getSnapshot().stage === "region" &&
        window.planisphere.getSnapshot().regionMix === 1,
      null,
      { timeout: 8000 },
    );
    await page.keyboard.press("Escape");
    // Canvas must hold focus for the engine key handler.
    await page.locator("canvas").focus();
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () => window.planisphere.getSnapshot().stage === "flat",
      null,
      { timeout: 8000 },
    );
    console.log("Esc returned from region to flat world");
    await context.close();
  } finally {
    await browser.close();
    server.close();
  }

  writeFileSync(join(SHOTS, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  if (failures > 0) {
    console.error(`FAIL ${failures} axe violation(s)/transition failure(s)`);
    process.exit(1);
  }
  console.log("OK screenshots + axe (0 violations) + transition");
}

function gitCommit() {
  try {
    return execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "uncommitted";
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
