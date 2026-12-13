import { useMemo, useState } from "react";

export interface DataTableRow {
  id: string | null;
  name: string;
  /** Numeric value for sorting; null = explicit no-data. */
  value: number | null;
  valueText: string;
  contextText: readonly string[];
  /** Numeric key for the first context column sort, if any. */
  contextSort: number | null;
}

type SortKey = "name" | "value" | "context";

/**
 * The non-visual alternative to the choropleth: every place and its
 * value in a sortable table. Also the honest way to read exact values
 * that color bins only approximate. Rows/columns are generic — world
 * countries or drill-down pack localities.
 */
export function DataTable({
  title,
  nameLabel,
  valueLabel,
  contextLabels,
  rows: inputRows,
  selectedId,
  sourceNote,
  onSelect,
  onClose,
}: {
  title: string;
  nameLabel: string;
  valueLabel: string;
  contextLabels: readonly string[];
  rows: readonly DataTableRow[];
  selectedId: string | null;
  sourceNote: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("value");
  const [ascending, setAscending] = useState(false);

  const rows = useMemo(() => {
    const sorted = [...inputRows].sort((a, b) => {
      if (sortKey === "name") return a.name.localeCompare(b.name);
      const av = sortKey === "value" ? a.value : a.contextSort;
      const bv = sortKey === "value" ? b.value : b.contextSort;
      if (av == null && bv == null) return a.name.localeCompare(b.name);
      if (av == null) return 1;
      if (bv == null) return -1;
      return av - bv;
    });
    return ascending ? sorted : sorted.reverse();
  }, [inputRows, sortKey, ascending]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setAscending((v) => !v);
    else {
      setSortKey(key);
      setAscending(key === "name");
    }
  };

  const sortButton = (key: SortKey, label: string) => (
    <button
      type="button"
      className="sort-button"
      onClick={() => toggleSort(key)}
      aria-label={`Sort by ${label}${sortKey === key ? (ascending ? ", ascending" : ", descending") : ""}`}
    >
      {label}
      {sortKey === key ? (ascending ? " ↑" : " ↓") : ""}
    </button>
  );

  return (
    <section className="data-table-panel" aria-label={`${title} data table`}>
      <div className="data-table-header">
        <h2>{title}</h2>
        <button type="button" className="detail-close" onClick={onClose} aria-label="Close data table">
          ×
        </button>
      </div>
      <div className="data-table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{sortButton("name", nameLabel)}</th>
              <th scope="col">{sortButton("value", valueLabel)}</th>
              {contextLabels.map((label, i) => (
                <th key={label} scope="col">
                  {i === 0 ? sortButton("context", label) : label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id ?? row.name} className={row.id != null && row.id === selectedId ? "selected" : undefined}>
                <th scope="row">
                  {row.id ? (
                    <button type="button" className="table-country" onClick={() => onSelect(row.id!)}>
                      {row.name}
                    </button>
                  ) : (
                    row.name
                  )}
                </th>
                <td>{row.valueText}</td>
                {row.contextText.map((text, i) => (
                  <td key={contextLabels[i] ?? i}>{text}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="detail-source">{sourceNote}</p>
    </section>
  );
}
