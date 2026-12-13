/**
 * Dataset selector: a segmented control over a registry (world or
 * region pack). Buttons with aria-pressed (not a tablist — switching
 * recolors the same view, it does not swap panels).
 */
export function DatasetPicker({
  options,
  activeId,
  onChange,
}: {
  options: readonly { id: string; shortLabel: string }[];
  activeId: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="dataset-picker" role="group" aria-label="Dataset">
      {options.map((dataset) => (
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
