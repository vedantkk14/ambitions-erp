import { useLayoutEffect, useRef } from "react";
import type { Module } from "../../types";
import { animatePill } from "../../lib/gsap-utils";
export const navigation: { label: Module; count?: number }[] = [
  { label: "Dashboard" },
  { label: "Sales", count: 4 },
  { label: "Manufacturing", count: 2 },
  { label: "Stock", count: 1 },
  { label: "Accounting", count: 1 },
  { label: "HR", count: 3 },
  { label: "Reporting" },
];
export function NavPill({
  active,
  onChange,
}: {
  active: Module;
  onChange: (module: Module) => void;
}) {
  const box = useRef<HTMLDivElement>(null),
    layer = useRef<HTMLDivElement>(null),
    previous = useRef(0),
    first = useRef(true);
  useLayoutEffect(() => {
    let cleanup: undefined | (() => void);
    const update = (animate: boolean) => {
      if (!box.current || !layer.current) return;
      const target = box.current.querySelector<HTMLElement>(
        `[data-tab="${active}"]`,
      );
      if (!target) return;
      cleanup?.();
      const animation = animatePill(
        layer.current,
        box.current,
        target,
        previous.current,
        animate,
      );
      previous.current = animation.left;
      cleanup = animation.cleanup;
    };
    update(!first.current);
    first.current = false;
    const resize = new ResizeObserver(() => update(false));
    if (box.current) resize.observe(box.current);
    return () => {
      resize.disconnect();
      cleanup?.();
    };
  }, [active]);
  return (
    <div className="nav-scroll">
      <div
        className="nav-pills"
        ref={box}
        role="tablist"
        aria-label="Main modules"
      >
        {navigation.map((tab, index) => (
          <button
            key={tab.label}
            role="tab"
            aria-selected={active === tab.label}
            tabIndex={active === tab.label ? 0 : -1}
            data-tab={tab.label}
            className="nav-tab"
            onClick={() => onChange(tab.label)}
            onKeyDown={(event) => {
              if (
                ["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)
              ) {
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? navigation.length - 1
                      : (index +
                          (event.key === "ArrowRight" ? 1 : -1) +
                          navigation.length) %
                        navigation.length;
                onChange(navigation[next].label);
                box.current
                  ?.querySelector<HTMLButtonElement>(
                    `[data-tab="${navigation[next].label}"]`,
                  )
                  ?.focus();
              }
            }}
          >
            {tab.label}
            {tab.count && <span className="nav-badge">{tab.count}</span>}
          </button>
        ))}
        <div className="pill-ink" ref={layer} aria-hidden="true">
          {navigation.map((tab) => (
            <span key={tab.label} className="nav-tab">
              {tab.label}
              {tab.count && <span className="nav-badge">{tab.count}</span>}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
