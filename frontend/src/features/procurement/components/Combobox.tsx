import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Loader2, Search, X } from "lucide-react";
import { cn } from "../../../lib/utils";
import { t } from "../i18n";

/**
 * ARIA 1.2 combobox with a listbox popup. Shared base for ItemPicker / SupplierPicker.
 * The parent owns searching; this component owns focus, keyboard and the popup.
 */
export function Combobox<T>({
  id, value, display, onSelect, onClear, search, onSearch, options, loading, getKey, renderOption,
  placeholder, disabled, invalid, describedBy, emptyText,
}: {
  id?: string;
  value: T | null | undefined;
  display: (v: T) => string;
  onSelect: (v: T) => void;
  onClear?: () => void;
  search: string;
  onSearch: (q: string) => void;
  options: T[];
  loading?: boolean;
  getKey: (v: T) => string;
  renderOption: (v: T) => ReactNode;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  emptyText?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => setActive(0), [options]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const choose = (v: T) => {
    onSelect(v);
    onSearch("");
    setOpen(false);
  };

  return (
    <div ref={rootRef} className={cn("proc-combobox", disabled && "is-disabled")}>
      <div className={cn("proc-input proc-combobox-control", invalid && "is-invalid")}>
        <Search size={14} aria-hidden="true" className="shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${getKey(options[active])}` : undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          disabled={disabled}
          placeholder={value ? display(value) : placeholder}
          value={open ? search : value ? display(value) : search}
          onFocus={() => setOpen(true)}
          onChange={(e) => { onSearch(e.target.value); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, options.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter" && open && options[active]) { e.preventDefault(); choose(options[active]); }
            else if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }
            else if (e.key === "Tab") setOpen(false);
          }}
        />
        {loading ? <Loader2 size={14} className="animate-spin text-muted-foreground" aria-hidden="true" /> :
          value && onClear && !disabled ? (
            <button type="button" className="proc-icon-btn" aria-label={t("common.clear")} onClick={() => { onClear(); inputRef.current?.focus(); }}><X size={14} /></button>
          ) : <ChevronDown size={14} aria-hidden="true" className="text-muted-foreground" />}
      </div>
      {open && !disabled && (
        <ul id={listId} role="listbox" className="proc-combobox-list">
          {options.length === 0 && !loading && <li className="proc-combobox-empty">{emptyText ?? t("common.noMatches")}</li>}
          {options.map((o, i) => (
            <li
              key={getKey(o)}
              id={`${listId}-${getKey(o)}`}
              role="option"
              aria-selected={i === active}
              className={cn("proc-combobox-option", i === active && "is-active")}
              onPointerDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(o)}
            >
              {renderOption(o)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Debounce a fast-changing value (search boxes). */
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}
