import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");

interface Shot {
  file: string;
  device?: string;
  width: number;
  height: number;
  deviceScaleFactor?: number;
  isMobile?: boolean;
  hasTouch?: boolean;
  userAgent?: string;
}

/**
 * Screenshot form-factor guard: a mobile claim must come from mobile
 * device emulation (metrics, touch, mobile UA, DPR), never a narrow
 * desktop window. The capture script records the markers per shot in
 * screenshots/manifest.json; this guards the committed manifest.
 */
describe("screenshot manifest form factors", () => {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "screenshots/manifest.json"), "utf8"),
  ) as { shots: Shot[] };

  it("mobile shots carry device-emulation markers", () => {
    const mobile = manifest.shots.filter((s) => s.file.includes("mobile"));
    expect(mobile.length).toBeGreaterThan(0);
    for (const shot of mobile) {
      expect(shot.isMobile, shot.file).toBe(true);
      expect(shot.hasTouch, shot.file).toBe(true);
      expect(shot.deviceScaleFactor ?? 0, shot.file).toBeGreaterThan(1);
      expect(shot.userAgent ?? "", shot.file).toMatch(/Pixel|Mobile/);
      expect(shot.device ?? "", shot.file).toMatch(/emulated/);
    }
  });

  it("desktop shots are not marked mobile", () => {
    const desktop = manifest.shots.filter((s) => s.file.includes("desktop"));
    expect(desktop.length).toBeGreaterThan(0);
    for (const shot of desktop) {
      expect(shot.isMobile ?? false, shot.file).toBe(false);
    }
  });
});
