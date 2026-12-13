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
 *   screenshots/desktop-flat-dark.png      unrolled choropleth + detail
 *   screenshots/transition-mid.png         mid-unroll frame
 *   screenshots/manifest.json              shots, commit, axe results,
 *                                          transition samples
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
  };
  let failures = 0;

  try {
    const shotSpecs = [
      { name: "desktop-dark", width: 1440, height: 900, scheme: "dark", url: base },
      { name: "desktop-light", width: 1440, height: 900, scheme: "light", url: base },
      { name: "mobile-dark", width: 390, height: 844, scheme: "dark", url: base },
      { name: "mobile-light", width: 390, height: 844, scheme: "light", url: base },
      {
        name: "desktop-flat-dark",
        width: 1440,
        height: 900,
        scheme: "dark",
        url: `${base}?view=flat&country=840`,
      },
    ];
    for (const spec of shotSpecs) {
      const context = await browser.newContext({
        viewport: { width: spec.width, height: spec.height },
        colorScheme: spec.scheme,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      await page.goto(spec.url, { waitUntil: "networkidle" });
      await waitForGlobe(page);
      if (spec.name.includes("flat")) {
        await page.waitForFunction(
          () => window.planisphere?.getSnapshot().detailLoaded,
          null,
          { timeout: 15000 },
        );
        await page.waitForTimeout(400);
      }
      const file = `screenshots/${spec.name}.png`;
      await page.screenshot({ path: join(ROOT, file) });
      manifest.shots.push({ file, width: spec.width, height: spec.height, theme: spec.scheme });
      console.log(`shot ${file}`);
      if (spec.name.startsWith("desktop")) {
        failures += await runAxe(page, spec.name, manifest.axe);
      }
      await context.close();
    }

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
