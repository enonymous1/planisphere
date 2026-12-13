import { useEffect, useRef, useState } from "react";
import type { ThemeMode } from "../lib/types";

const OPTIONS: { mode: ThemeMode; label: string }[] = [
  { mode: "light", label: "Light" },
  { mode: "dark", label: "Dark" },
  { mode: "auto", label: "Auto" },
];

function ModeIcon({ mode }: { mode: ThemeMode }) {
  if (mode === "light") {
    return (
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  }
  if (mode === "dark") {
    return (
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * Justin's standard theme control: one top-bar icon button (sun/moon/
 * half-circle, no visible text) opening a dropdown with icon + label,
 * checkmark and highlight on the active mode. Auto is the default and
 * follows the OS live; the stored value is the mode.
 */
export function ThemePicker({
  mode,
  onChange,
}: {
  mode: ThemeMode;
  onChange: (mode: ThemeMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open ]);

  const pick = (next: ThemeMode) => {
    onChange(next);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    const index = OPTIONS.findIndex((o) => o.mode === mode);
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown") nextIndex = (index + 1) % OPTIONS.length;
    if (event.key === "ArrowUp") nextIndex = (index + OPTIONS.length - 1) % OPTIONS.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = OPTIONS.length - 1;
    if (event.key === "Escape") {
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (nextIndex != null) {
      event.preventDefault();
      const next = OPTIONS[nextIndex];
      if (next) onChange(next.mode);
      itemRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div className="theme-picker" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="icon-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Theme: ${mode}. Change theme`}
        title={`Theme: ${mode}`}
        onClick={() => setOpen((v) => !v)}
      >
        <ModeIcon mode={mode} />
      </button>
      {open && (
        <div className="theme-menu" role="menu" aria-label="Theme" onKeyDown={onMenuKeyDown}>
          {OPTIONS.map((option, i) => (
            <button
              key={option.mode}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={mode === option.mode}
              className={mode === option.mode ? "theme-item active" : "theme-item"}
              onClick={() => pick(option.mode)}
            >
              <ModeIcon mode={option.mode} />
              <span>{option.label}</span>
              {mode === option.mode && (
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="theme-check">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
