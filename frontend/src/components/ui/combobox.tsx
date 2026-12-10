import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { cn } from "../../lib/utils";

interface ComboboxProps<T> {
  id: string;
  items: T[];
  value: string | null;
  getKey: (item: T) => string;
  getLabel: (item: T) => string;
  getSearchText?: (item: T) => string;
  renderItem?: (item: T) => ReactNode;
  onChange: (item: T) => void;
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
  className?: string;
  label?: string;
  disabled?: boolean;
}

/**
 * Searchable select. The list renders in a portal so table cells don't clip it, except inside
 * a dialog or sheet: those block clicks on anything outside them, so the list stays inline.
 */
export function Combobox<T>({
  id, items, value, getKey, getLabel, getSearchText, renderItem, onChange,
  placeholder, invalid, describedBy, className, label, disabled,
}: ComboboxProps<T>) {
  // Stable, so it runs once when the list appears and doesn't fight later scrolling.
  const reveal = useCallback((node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" }), []);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const selected = items.find((item) => getKey(item) === value);
  const matches = useMemo(() => {
    const text = query.trim().toLowerCase();
    return items
      .filter((item) => !text || (getSearchText ?? getLabel)(item).toLowerCase().includes(text))
      .slice(0, 50);
  }, [items, query, getLabel, getSearchText]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => input.current && setRect(input.current.getBoundingClientRect());
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  useEffect(() => setActive(0), [query]);

  const choose = (item: T) => {
    onChange(item);
    setOpen(false);
    setQuery("");
  };
  const inDialog = open && !!input.current?.closest('[role="dialog"]');
  const below = rect ? window.innerHeight - rect.bottom > 280 || rect.top < 280 : true;

  return (
    <div className={cn("relative min-w-0", className)}>
      <input
        ref={input}
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-label={label}
        autoComplete="off"
        disabled={disabled}
        className="q-input truncate pr-9"
        placeholder={placeholder}
        value={open ? query : selected ? getLabel(selected) : ""}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActive((index) => Math.min(index + 1, matches.length - 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
          } else if (event.key === "Enter" && open && query && matches[active]) {
            event.preventDefault();
            choose(matches[active]);
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            setQuery("");
          } else if (event.key === "Tab") {
            setOpen(false);
          }
        }}
      />
      <ChevronDown
        size={14}
        aria-hidden="true"
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
      />
      {open && rect && (() => {
        const list = (
          <ul
            id={listId}
            role="listbox"
            className={cn(
              "z-[70] max-h-64 overflow-auto rounded-2xl border border-border bg-card p-1.5 text-foreground shadow-float",
              inDialog ? "absolute inset-x-0 top-full mt-1" : "fixed",
            )}
            ref={inDialog ? reveal : undefined}
            style={inDialog ? undefined : {
              left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 280) - 8)),
              width: Math.min(Math.max(rect.width, 280), window.innerWidth - 16),
              ...(below ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }),
            }}
          >
            {matches.length ? (
              matches.map((item, index) => (
                <li
                  key={getKey(item)}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={getKey(item) === value}
                  className={cn(
                    "flex min-h-11 cursor-pointer flex-col justify-center rounded-xl px-3 py-2 text-sm",
                    index === active && "bg-muted",
                  )}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={(event) => {
                    // Without this, a click here (inside the field's <label>) finishes,
                    // then the browser replays it on the label's control - our <input> -
                    // which reopens the list we just closed via its own onClick handler.
                    event.preventDefault();
                    choose(item);
                  }}
                >
                  {renderItem ? renderItem(item) : getLabel(item)}
                </li>
              ))
            ) : (
              <li className="px-3 py-3 text-sm text-muted-foreground">No matches found.</li>
            )}
          </ul>
        );
        return inDialog ? list : createPortal(list, document.body);
      })()}
    </div>
  );
}
