import { useMemo, useState } from "react";
import { formatArea, formatDensity, formatPopulation } from "../lib/scale";
import type { Country } from "../lib/types";

type SortKey = "name" | "density" | "population";

/**
 * The non-visual alternative to the choropleth: every country and its
 * density in a sortable table. Also the honest way to read exact values
 * that color bins only approximate.
 */
export function DataTable({
  countries,
  year,
  selectedId,
  onSelect,
  onClose,
}: {
  countries: Country[];
  year: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("density");
  const [ascending, setAscending] = useState(false);

  const rows = useMemo(() => {
    const sorted = [...countries].sort((a, b) => {
      if (sortKey === "name") return a.name.localeCompare(b.name);
      const av = sortKey === "density" ? a.datum?.density : a.datum?.population;
      const bv = sortKey === "density" ? b.datum?.density : b.datum?.population;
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
    <section className="data-table-panel" aria-label="Population density data table">
      <div className="data-table-header">
        <h2>Population density by country ({year})</h2>
        <button type="button" className="detail-close" onClick={onClose} aria-label="Close data table">
          ×
        </button>
      </div>
      <div className="data-table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{sortButton("name", "Country")}</th>
              <th scope="col">{sortButton("density", "People/km²")}</th>
              <th scope="col">{sortButton("population", "Population")}</th>
              <th scope="col">Land area</th>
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
                <td>{country.datum ? formatDensity(country.datum.density) : "No data"}</td>
                <td>{formatPopulation(country.datum?.population ?? null)}</td>
                <td>{formatArea(country.datum?.landAreaKm2 ?? null)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="detail-source">
        Source: World Bank EN.POP.DNST / SP.POP.TOTL / AG.LND.TOTL.K2, {year} (CC BY-4.0).
        Boundaries: Natural Earth via world-atlas.
      </p>
    </section>
  );
}
