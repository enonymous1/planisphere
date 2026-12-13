import type { ResolvedTheme, ThemeMode } from "./types";

export const THEME_STORAGE_KEY = "planisphere-theme-mode";

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark" || value === "auto";
}

/** Stored value is the mode, never the resolved theme. Default Auto. */
export function readStoredThemeMode(
  storage: Pick<Storage, "getItem"> | null | undefined,
): ThemeMode {
  try {
    const value = storage?.getItem(THEME_STORAGE_KEY);
    return isThemeMode(value) ? value : "auto";
  } catch {
    return "auto";
  }
}

export function storeThemeMode(
  storage: Pick<Storage, "setItem"> | null | undefined,
  mode: ThemeMode,
): void {
  try {
    storage?.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Private mode / sandboxed iframe: theme still applies for the session.
  }
}

export function resolveTheme(mode: ThemeMode, systemPrefersDark: boolean): ResolvedTheme {
  if (mode === "auto") return systemPrefersDark ? "dark" : "light";
  return mode;
}
