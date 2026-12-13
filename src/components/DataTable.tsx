import { useMemo, useState } from "react";
import { contextValue, type DatasetDescriptor } from "../lib/datasets";
import type { Country } from "../lib/types";

type SortKey = "name" | "value" | "population";

/**
 * The non-visual alternative to the choropleth: every country and its
 * value in a sortable table. Also the honest way to read exact values
 * that color bins only approximate. Columns follow the active dataset.
 */
export function DataTable({
  descriptor,
  countries,
  selectedId,
  onSelect,
  onClose,
}: {
  descriptor: DatasetDescriptor;
  countries: Country[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("value");
  const [ascending, setAscending] = useState(false);

  const rows = useMemo(() => {
    const sorted = [...countries].sort((a, b) => {
      if (sortKey === "name") return a.name.localeCompare(b.name);
      const av = sortKey === "value" ? a.datum?.value : a.datum?.population;
      const bv = sortKey === "value" ? b.datum?.value : b.datum?.population;
      if (av == null && bv == null) return a.name.localeCompare(b.name);
      if (av == null) return 1;
      if (bv == null) return -1;
      return av - bv;
    });
    return ascending ? sorted : sorted.reverse();
  }, [countries, sortKey, ascending]);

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
    <section className="data-table-panel" aria-label={`${descriptor.title} data table`}>
      <div className="data-table-header">
        <h2>{descriptor.title} by country ({descriptor.year})</h2>
        <button type="button" className="detail-close" onClick={onClose} aria-label="Close data table">
          ×
        </button>
      </div>
      <div className="data-table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{sortButton("name", "Country")}</th>
              <th scope="col">{sortButton("value", descriptor.legendTitle)}</th>
              {descriptor.contextFields.map((field) => (
                <th key={field.key} scope="col">
                  {field.key === "population" ? sortButton("population", field.label) : field.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((country) => (
              <tr key={country.id ?? country.name} className={country.id === selectedId ? "selected" : undefined}>
                <th scope="row">
                  {country.id ? (
                    <button type="button" className="table-country" onClick={() => onSelect(country.id!)}>
                      {country.name}
                    </button>
                  ) : (
                    country.name
                  )}
                </th>
                <td>{country.datum ? descriptor.formatValue(country.datum.value) : "No data"}</td>
                {descriptor.contextFields.map((field) => (
                  <td key={field.key}>
                    {field.format(country.datum ? contextValue(country.datum, field) : null)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="detail-source">{descriptor.tableSourceNote}</p>
    </section>
  );
}
