import { DATASETS, type DatasetId } from "../lib/datasets";

/**
 * Dataset selector: a segmented control over the registry. Buttons with
 * aria-pressed (not a tablist — switching recolors the same view, it
 * does not swap panels).
 */
export function DatasetPicker({
  activeId,
  onChange,
}: {
  activeId: DatasetId;
  onChange: (id: DatasetId) => void;
}) {
  return (
    <div className="dataset-picker" role="group" aria-label="Dataset">
      {DATASETS.map((dataset) => (
        <button
          key={dataset.id}
          type="button"
          className={dataset.id === activeId ? "dataset-option active" : "dataset-option"}
          aria-pressed={dataset.id === activeId}
          onClick={() => onChange(dataset.id)}
        >
          {dataset.shortLabel}
        </button>
      ))}
    </div>
  );
}
