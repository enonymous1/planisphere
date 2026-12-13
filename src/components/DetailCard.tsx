import { formatArea, formatDensity, formatPopulation } from "../lib/scale";
import type { Country } from "../lib/types";

export function DetailCard({
  country,
  year,
  onClose,
}: {
  country: Country;
  year: number;
  onClose: () => void;
}) {
  const datum = country.datum;
  return (
    <section className="detail-card" aria-label={`Details for ${country.name}`}>
      <button type="button" className="detail-close" onClick={onClose} aria-label="Close details">
        ×
      </button>
      <h2>{country.name}</h2>
      {datum ? (
        <dl>
          <div>
            <dt>Population density ({year})</dt>
            <dd>
              {formatDensity(datum.density)} <span className="unit">people/km²</span>
            </dd>
          </div>
          <div>
            <dt>Population</dt>
            <dd>{formatPopulation(datum.population)}</dd>
          </div>
          <div>
            <dt>Land area</dt>
            <dd>{formatArea(datum.landAreaKm2)}</dd>
          </div>
        </dl>
      ) : (
        <p className="detail-nodata">
          No {year} population-density value in the World Bank dataset for this
          territory. It is shown as no-data, never as zero.
        </p>
      )}
      <p className="detail-source">
        Source: World Bank, EN.POP.DNST (CC BY-4.0)
      </p>
    </section>
  );
}
