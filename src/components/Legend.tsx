import { BIN_COUNT, binColorFor, binLabel, valueBin } from "../lib/scale";
import type { ResolvedTheme } from "../lib/types";

/** Choropleth legend: bins with counts, plus explicit no-data. */
export function Legend({
  title,
  legendTitle,
  year,
  thresholds,
  binLabels,
  formatEdge,
  values,
  noDataCount,
  theme,
}: {
  title: string;
  legendTitle: string;
  year: number;
  thresholds: readonly number[];
  binLabels?: readonly string[] | undefined;
  formatEdge: (value: number) => string;
  values: readonly number[];
  noDataCount: number;
  theme: ResolvedTheme;
}) {
  const bins = Math.min(BIN_COUNT, thresholds.length + 1);
  const counts = new Array<number>(bins).fill(0);
  for (const value of values) {
    const bin = valueBin(value, thresholds);
    if (bin >= 0 && bin < bins) counts[bin] = (counts[bin] ?? 0) + 1;
  }
  return (
    <section className="legend" aria-label={`${title} legend, ${year}`}>
      <h2>
        {legendTitle} <span className="legend-year">({year})</span>
      </h2>
      <ul>
        {counts.map((count, bin) => (
          <li key={bin}>
            <span
              className="swatch"
              style={{ background: binColorFor(bin, thresholds, theme) }}
              aria-hidden="true"
            />
            <span className="legend-label">{binLabels?.[bin] ?? binLabel(bin, thresholds, formatEdge)}</span>
            <span className="legend-count">{count}</span>
          </li>
        ))}
        <li>
          <span className="swatch swatch-nodata" aria-hidden="true" />
          <span className="legend-label">No data</span>
          <span className="legend-count">{noDataCount}</span>
        </li>
      </ul>
    </section>
  );
}
