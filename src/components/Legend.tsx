import { BIN_COUNT, RAMPS, binLabel, densityBin } from "../lib/scale";
import type { DensityDataset, ResolvedTheme } from "../lib/types";

/** Choropleth legend: log-spaced bins with country counts, plus no-data. */
export function Legend({
  dataset,
  theme,
  year,
}: {
  dataset: DensityDataset;
  theme: ResolvedTheme;
  year: number;
}) {
  // Counts come from the dataset itself, not whichever geometry tier is
  // currently drawn, so they never change when 50m detail loads.
  const counts = new Array<number>(BIN_COUNT).fill(0);
  for (const country of dataset.countries) {
    const bin = densityBin(country.density);
    if (bin >= 0) counts[bin] = (counts[bin] ?? 0) + 1;
  }
  const noData = dataset.noData.length;
  return (
    <section className="legend" aria-label={`Population density legend, ${year}`}>
      <h2>
        People per km² <span className="legend-year">({year})</span>
      </h2>
      <ul>
        {counts.map((count, bin) => (
          <li key={bin}>
            <span
              className="swatch"
              style={{ background: RAMPS[theme][bin] }}
              aria-hidden="true"
            />
            <span className="legend-label">{binLabel(bin)}</span>
            <span className="legend-count">{count}</span>
          </li>
        ))}
        <li>
          <span className="swatch swatch-nodata" aria-hidden="true" />
          <span className="legend-label">No data</span>
          <span className="legend-count">{noData}</span>
        </li>
      </ul>
    </section>
  );
}
