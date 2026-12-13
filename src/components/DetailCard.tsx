import { contextValue, type DatasetDescriptor } from "../lib/datasets";
import type { Country } from "../lib/types";

export function DetailCard({
  descriptor,
  country,
  onClose,
}: {
  descriptor: DatasetDescriptor;
  country: Country;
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
            <dt>
              {descriptor.title} ({descriptor.year})
            </dt>
            <dd>
              {descriptor.formatValue(datum.value)}{" "}
              <span className="unit">{descriptor.unit}</span>
            </dd>
          </div>
          {descriptor.contextFields.map((field) => (
            <div key={field.key}>
              <dt>{field.label}</dt>
              <dd>{field.format(contextValue(datum, field))}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="detail-nodata">
          No {descriptor.year} {descriptor.title.toLowerCase()} value in the{" "}
          {descriptor.source.name} dataset for this territory. It is shown as
          no-data, never as zero.
        </p>
      )}
      <p className="detail-source">
        Source: {descriptor.source.name}, {descriptor.source.indicator} (
        {descriptor.source.license})
      </p>
    </section>
  );
}
