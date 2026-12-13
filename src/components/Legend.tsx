import type { DatasetDescriptor } from "../lib/datasets";
import { BIN_COUNT, RAMPS, binLabel, valueBin } from "../lib/scale";
import type { DatasetFile, ResolvedTheme } from "../lib/types";

/** Choropleth legend: log-spaced bins with country counts, plus no-data. */
export function Legend({
  descriptor,
  dataset,
  theme,
}: {
  descriptor: DatasetDescriptor;
  dataset: DatasetFile;
  theme: ResolvedTheme;
}) {
  // Counts come from the dataset itself, not whichever geometry tier is
  // currently drawn, so they never change when 50m detail loads.
  const counts = new Array<number>(BIN_COUNT).fill(0);
  for (const country of dataset.countries) {
    const bin = valueBin(country.value, descriptor.thresholds);
    if (bin >= 0) counts[bin] = (counts[bin] ?? 0) + 1;
  }
  const noData = dataset.noData.length;
  return (
    <section
      className="legend"
      aria-label={`${descriptor.title} legend, ${descriptor.year}`}
    >
      <h2>
        {descriptor.legendTitle} <span className="legend-year">({descriptor.year})</span>
      </h2>
      <ul>
        {counts.map((count, bin) => (
          <li key={bin}>
            <span
              className="swatch"
              style={{ background: RAMPS[theme][bin] }}
              aria-hidden="true"
            />
            <span className="legend-label">
              {binLabel(bin, descriptor.thresholds, descriptor.formatEdge)}
            </span>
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
