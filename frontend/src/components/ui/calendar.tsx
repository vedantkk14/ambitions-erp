import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Button } from "./button";
import { cn } from "../../lib/utils";
import { addDays, dubaiToday, longDate } from "../../lib/formatters";

// shadcn/ui-style Calendar, DatePicker and DateRangePicker on ISO "YYYY-MM-DD" strings
// (Asia/Dubai calendar days, no time zone shifts).

const weekdays = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m, d));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};
const parts = (value: string) => value.split("-").map(Number) as [number, number, number];

export function Calendar({
  focusDate,
  isSelected,
  isInRange,
  onPick,
  min,
  label = "Calendar",
}: {
  /** The day that has keyboard focus when the calendar opens. */
  focusDate: string;
  isSelected: (day: string) => boolean;
  isInRange?: (day: string) => boolean;
  onPick: (day: string) => void;
  min?: string;
  label?: string;
}) {
  const [focused, setFocused] = useState(focusDate);
  const [year, month] = parts(focused);
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focused}"]`)?.focus();
  }, [focused]);

  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const days = Array.from({ length: 42 }, (_, index) => iso(year, month - 1, index - offset + 1));
  const today = dubaiToday();
  const shiftMonth = (delta: number) => {
    const [, , d] = parts(focused);
    const last = new Date(Date.UTC(year, month - 1 + delta + 1, 0)).getUTCDate();
    setFocused(iso(year, month - 1 + delta, Math.min(d, last)));
  };
  const onKey = (event: KeyboardEvent) => {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.key in step) {
      event.preventDefault();
      moved.current = true;
      setFocused((current) => addDays(current, step[event.key]));
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      moved.current = true;
      shiftMonth(event.key === "PageUp" ? -1 : 1);
    }
  };

  return (
    <div className="w-[17.5rem] max-w-full">
      <div className="mb-2 flex items-center justify-between">
        <Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => shiftMonth(-1)}>
          <ChevronLeft size={16} />
        </Button>
        <p className="text-sm font-semibold" aria-live="polite">{monthNames[month - 1]} {year}</p>
        <Button variant="ghost" size="icon" aria-label="Next month" onClick={() => shiftMonth(1)}>
          <ChevronRight size={16} />
        </Button>
      </div>
      <div ref={grid} role="grid" aria-label={label} onKeyDown={onKey} className="grid grid-cols-7 gap-y-0.5 text-center">
        {weekdays.map((day) => (
          <span key={day} role="columnheader" className="py-1 text-[11px] font-medium text-muted-foreground">{day}</span>
        ))}
        {days.map((day) => {
          const outside = parts(day)[1] !== month;
          const selected = isSelected(day);
          const inRange = !selected && isInRange?.(day);
          const disabled = !!min && day < min;
          return (
            <button
              key={day}
              type="button"
              role="gridcell"
              data-day={day}
              tabIndex={day === focused ? 0 : -1}
              aria-selected={selected}
              aria-label={longDate(day)}
              disabled={disabled}
              onClick={() => onPick(day)}
              onFocus={() => setFocused(day)}
              className={cn(
                "mx-auto flex h-10 w-10 items-center justify-center rounded-xl text-sm tabular-nums outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-30",
                outside && "text-muted-foreground/60",
                day === today && !selected && "font-semibold text-primary",
                inRange && "rounded-none bg-primary/10",
                selected && "bg-primary text-primary-foreground hover:bg-primary",
              )}
            >
              {parts(day)[2]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Single date, shown as "04 Dec 2026". */
export function DatePicker({
  id,
  value,
  onChange,
  placeholder = "Choose a date",
  invalid,
  describedBy,
  min,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
  min?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className={cn("q-input flex items-center gap-2 text-left", !value && "text-muted-foreground", className)}
        >
          <CalendarDays size={15} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{value ? longDate(value) : placeholder}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-3">
        <Calendar
          focusDate={value || dubaiToday()}
          min={min}
          isSelected={(day) => day === value}
          onPick={(day) => {
            onChange(day);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export interface DateRange {
  from: string;
  to: string;
}
const startOfWeek = (day: string) => {
  const [y, m, d] = parts(day);
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return addDays(day, -weekday);
};

/** Range picker with quick presets. `header` holds extra controls, e.g. which date the range applies to. */
export function DateRangePicker({
  value,
  onChange,
  label = "Dates",
  header,
  className,
}: {
  value: DateRange;
  onChange: (range: DateRange) => void;
  label?: string;
  header?: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange>(value);
  useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);
  const today = dubaiToday();
  const presets: [string, DateRange][] = [
    ["Today", { from: today, to: today }],
    ["This week", { from: startOfWeek(today), to: addDays(startOfWeek(today), 6) }],
    ["Next 7 days", { from: today, to: addDays(today, 6) }],
    ["Last 30 days", { from: addDays(today, -29), to: today }],
  ];
  const apply = (range: DateRange) => {
    onChange(range);
    setOpen(false);
  };
  const pick = (day: string) => {
    if (!draft.from || draft.to) return setDraft({ from: day, to: "" });
    if (day < draft.from) return setDraft({ from: day, to: "" });
    apply({ from: draft.from, to: day });
  };
  const text = value.from
    ? value.to && value.to !== value.from
      ? `${longDate(value.from)} – ${longDate(value.to)}`
      : longDate(value.from)
    : label;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn("q-input flex items-center gap-2 text-left", !value.from && "text-muted-foreground", className)} aria-label={`${label}: ${value.from ? text : "any"}`}>
          <CalendarDays size={15} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{text}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-3">
        {header && <div className="mb-3">{header}</div>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="flex flex-wrap gap-1.5 sm:w-32 sm:flex-col">
            {presets.map(([name, range]) => (
              <Button key={name} variant="ghost" size="sm" className="h-11 justify-start sm:h-9" onClick={() => apply(range)}>
                {name}
              </Button>
            ))}
            {value.from && (
              <Button variant="ghost" size="sm" className="h-11 justify-start text-muted-foreground sm:h-9" onClick={() => apply({ from: "", to: "" })}>
                <X size={13} /> Clear
              </Button>
            )}
          </div>
          <div>
            <Calendar
              label={label}
              focusDate={draft.from || today}
              isSelected={(day) => day === draft.from || day === draft.to}
              isInRange={(day) => !!draft.from && !!draft.to && day > draft.from && day < draft.to}
              onPick={pick}
            />
            <p className="mt-2 text-center text-[11px] text-muted-foreground">
              {draft.from && !draft.to ? "Now pick the end date." : "Pick a start date."}
            </p>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
