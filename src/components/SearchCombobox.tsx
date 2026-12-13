import { useMemo, useRef, useState } from "react";

export interface SearchItem {
  id: string;
  name: string;
  sublabel: string;
}

/**
 * Search combobox: the keyboard/screen-reader path to selection that
 * the Canvas alone cannot provide. Listbox semantics, arrow-key
 * navigation, Enter to select, Escape to close. Items are generic —
 * countries (plus drill-down packs) or pack localities.
 */
export function SearchCombobox({
  label,
  placeholder,
  items,
  onSelect,
}: {
  label: string;
  placeholder: string;
  items: readonly SearchItem[];
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return items
      .filter((item) => item.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
        return aStarts - bStarts || a.name.localeCompare(b.name);
      })
      .slice(0, 8);
  }, [items, query]);

  const choose = (item: SearchItem) => {
    onSelect(item.id);
    setQuery(item.name);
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
      <label className="visually-hidden" htmlFor="map-search">
        {label}
      </label>
      <input
        ref={inputRef}
        id="map-search"
        type="text"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls="map-search-list"
        aria-activedescendant={
          open && results[highlight] ? `search-option-${results[highlight].id}` : undefined
        }
        autoComplete="off"
        placeholder={placeholder}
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
        <ul className="search-list" role="listbox" id="map-search-list">
          {results.map((item, i) => (
            <li
              key={item.id}
              id={`search-option-${item.id}`}
              role="option"
              aria-selected={i === highlight}
              className={i === highlight ? "search-option highlighted" : "search-option"}
              onMouseDown={(event) => {
                event.preventDefault();
                choose(item);
              }}
              onMouseEnter={() => setHighlight(i)}
            >
              <span>{item.name}</span>
              <span className="search-density">{item.sublabel}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
