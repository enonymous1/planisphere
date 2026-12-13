import type { Stage } from "./types";

/**
 * Deep-link state: ?view=globe|flat&country=<ISO numeric id>.
 * Idle is the absence of params. Updates use history.replaceState so
 * exploring the map never spams the back button.
 */
export interface UrlState {
  stage: Stage;
  countryId: string | null;
}

export function parseUrlState(search: string): UrlState {
  const params = new URLSearchParams(search);
  const view = params.get("view");
  const stage: Stage = view === "flat" ? "flat" : view === "globe" ? "globe" : "idle";
  const rawCountry = params.get("country");
  const countryId =
    rawCountry && /^[0-9]{1,3}$/.test(rawCountry) ? rawCountry.padStart(3, "0") : null;
  return { stage, countryId };
}

export function serializeUrlState(state: UrlState): string {
  const params = new URLSearchParams();
  if (state.stage !== "idle") params.set("view", state.stage);
  if (state.countryId) params.set("country", state.countryId);
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function replaceUrlState(state: UrlState): void {
  const next = `${window.location.pathname}${serializeUrlState(state)}${window.location.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(null, "", next);
  }
}
