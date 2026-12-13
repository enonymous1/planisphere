#!/usr/bin/env node
/**
 * Next-available-port serve wrapper (standing rule): the configured
 * port is a preference, not a demand. Probe-bind upward from it, start
 * Vite on the first free port, log the actual URL loudly when it
 * differs. Never kill whatever holds the preferred port.
 *
 * Usage (single line, PowerShell-safe):
 *   npm run dev
 *   npm run preview
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.argv[2] === "preview" ? "preview" : "dev";
const preferred = mode === "preview" ? 4173 : 5173;

function probe(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

async function findAvailablePort(start, attempts = 20) {
  for (let port = start; port < start + attempts; port += 1) {
    if (await probe(port)) return port;
  }
  throw new Error(`No free port in ${start}..${start + attempts - 1}`);
}

const port = await findAvailablePort(preferred);
if (port !== preferred) {
  console.log(`Port ${preferred} is in use; using ${port} instead.`);
}
console.log(`planisphere ${mode}: http://127.0.0.1:${port}/planisphere/`);

const viteBin = join(ROOT, "node_modules", "vite", "bin", "vite.js");
const args = mode === "preview" ? ["preview", "--port", String(port), "--strictPort"] : ["--port", String(port), "--strictPort"];
const child = spawn(process.execPath, [viteBin, ...args], {
  cwd: ROOT,
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
