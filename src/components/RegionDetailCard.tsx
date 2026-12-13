import {
  regionContextValue,
  type RegionDatasetDescriptor,
  type RegionPackDescriptor,
} from "../lib/regions";
import type { Region } from "../lib/types";

export function RegionDetailCard({
  pack,
  descriptor,
  region,
  onClose,
}: {
  pack: RegionPackDescriptor;
  descriptor: RegionDatasetDescriptor;
  region: Region;
  onClose: () => void;
}) {
  const datum = region.datum;
  return (
    <section className="detail-card" aria-label={`Details for ${region.name}, ${pack.label}`}>
      <button type="button" className="detail-close" onClick={onClose} aria-label="Close details">
        ×
      </button>
      <h2>{region.name}</h2>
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
              <dd>{field.format(regionContextValue(datum, field))}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="detail-nodata">
          No {descriptor.year} {descriptor.title.toLowerCase()} value in the{" "}
          {descriptor.source.name} dataset for this locality. It is shown as
          no-data, never as zero.
        </p>
      )}
      <p className="detail-source">
        Source:{" "}
        <a href={descriptor.source.url} target="_blank" rel="noreferrer">
          {descriptor.source.name}
        </a>
        , {descriptor.source.indicator} ({descriptor.source.license})
      </p>
      <p className="detail-source">
        <a href={descriptor.companion.url} target="_blank" rel="noreferrer">
          {descriptor.companion.label}
        </a>
      </p>
    </section>
  );
}
