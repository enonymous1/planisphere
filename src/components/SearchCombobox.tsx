import { useMemo, useRef, useState } from "react";
import type { DatasetDescriptor } from "../lib/datasets";
import type { Country } from "../lib/types";

/**
 * Country search: the keyboard/screen-reader path to selection that the
 * Canvas alone cannot provide. Simple combobox with listbox semantics,
 * arrow-key navigation, Enter to select, Escape to close.
 */
export function SearchCombobox({
  descriptor,
  countries,
  onSelect,
}: {
  descriptor: DatasetDescriptor;
  countries: Country[];
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = countries.filter((c) => c.id != null);
    if (!q) return [];
    return pool
      .filter((c) => c.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
        return aStarts - bStarts || a.name.localeCompare(b.name);
      })
      .slice(0, 8);
  }, [countries, query]);

  const choose = (country: Country) => {
    if (!country.id) return;
    onSelect(country.id);
    setQuery(country.name);
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setHighlight((h) => Math.min(results.length - 1, h + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((h) => Math.max(0, h - 1));
    } else if (event.key === "Enter" && open && results[highlight]) {
      event.preventDefault();
      choose(results[highlight]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className="search">
      <label className="visually-hidden" htmlFor="country-search">
        Search countries
      </label>
      <input
        ref={inputRef}
        id="country-search"
        type="text"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls="country-search-list"
        aria-activedescendant={
          open && results[highlight] ? `country-option-${results[highlight].id}` : undefined
        }
        autoComplete="off"
        placeholder="Search countries…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setHighlight(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
      />
      {open && results.length > 0 && (
        <ul className="search-list" role="listbox" id="country-search-list">
          {results.map((country, i) => (
            <li
              key={country.id}
              id={`country-option-${country.id}`}
              role="option"
              aria-selected={i === highlight}
              className={i === highlight ? "search-option highlighted" : "search-option"}
              onMouseDown={(event) => {
                event.preventDefault();
                choose(country);
              }}
              onMouseEnter={() => setHighlight(i)}
            >
              <span>{country.name}</span>
              <span className="search-density">
                {country.datum ? descriptor.formatShort(country.datum.value) : "no data"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
