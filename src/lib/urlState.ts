import { DEFAULT_DATASET_ID, isDatasetId, type DatasetId } from "./datasets";
import {
  isRegionDatasetId,
  regionPackById,
  type RegionDatasetId,
  type RegionPackId,
} from "./regions";
import type { Stage } from "./types";

/**
 * Deep-link state: ?data=density|gdp&view=globe|flat&country=<ISO
 * numeric id>, plus drill-down ?region=<pack>&locality=<slug>
 * &rdata=<region dataset>. Idle/defaults are the absence of params.
 * Updates use history.replaceState so exploring the map never spams
 * the back button.
 */
export interface UrlState {
  stage: Stage;
  countryId: string | null;
  datasetId: DatasetId;
  regionId: RegionPackId | null;
  localitySlug: string | null;
  regionDatasetId: RegionDatasetId;
}

export function parseUrlState(search: string): UrlState {
  const params = new URLSearchParams(search);
  const view = params.get("view");
  const stage: Stage = view === "flat" ? "flat" : view === "globe" ? "globe" : "idle";
  const rawCountry = params.get("country");
  const countryId =
    rawCountry && /^[0-9]{1,3}$/.test(rawCountry) ? rawCountry.padStart(3, "0") : null;
  const rawData = params.get("data");
  const datasetId = isDatasetId(rawData) ? rawData : DEFAULT_DATASET_ID;
  const pack = regionPackById(params.get("region"));
  const rawLocality = params.get("locality");
  const localitySlug =
    pack && rawLocality && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rawLocality)
      ? rawLocality
      : null;
  const rawRegionData = params.get("rdata");
  const regionDatasetId: RegionDatasetId =
    pack && isRegionDatasetId(pack, rawRegionData) ? rawRegionData : "sales-tax";
  if (pack) {
    return {
      stage: "region",
      countryId: pack.parentCountryId,
      datasetId,
      regionId: pack.id,
      localitySlug,
      regionDatasetId,
    };
  }
  return { stage, countryId, datasetId, regionId: null, localitySlug: null, regionDatasetId };
}

export function serializeUrlState(state: UrlState): string {
  const params = new URLSearchParams();
  if (state.datasetId !== DEFAULT_DATASET_ID) params.set("data", state.datasetId);
  if (state.stage === "region" && state.regionId) {
    params.set("region", state.regionId);
    if (state.localitySlug) params.set("locality", state.localitySlug);
    if (state.regionDatasetId !== "sales-tax") params.set("rdata", state.regionDatasetId);
  } else {
    if (state.stage !== "idle") params.set("view", state.stage);
    if (state.countryId) params.set("country", state.countryId);
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function replaceUrlState(state: UrlState): void {
  const next = `${window.location.pathname}${serializeUrlState(state)}${window.location.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(null, "", next);
  }
}
