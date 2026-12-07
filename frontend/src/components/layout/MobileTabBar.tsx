import {
  LayoutDashboard,
  ChartNoAxesCombined,
  Factory,
  Package,
  Ellipsis,
  Plus,
  Wallet,
  Users,
  ChartPie,
} from "lucide-react";
import { useState } from "react";
import type { Module } from "../../types";
import { Modal } from "../ui/dialog";
export function MobileTabBar({
  active,
  onChange,
  onAdd,
}: {
  active: Module;
  onChange: (m: Module) => void;
  onAdd: () => void;
}) {
  const [more, setMore] = useState(false);
  const tabs = [
    { label: "Dashboard" as Module, icon: LayoutDashboard },
    { label: "Sales" as Module, icon: ChartNoAxesCombined, count: 4 },
    { label: "Manufacturing" as Module, icon: Factory, count: 2 },
    { label: "Stock" as Module, icon: Package, count: 1 },
  ];
  return (
    <>
      <button className="mobile-fab" aria-label="Quick add" onClick={onAdd}>
        <Plus size={24} />
      </button>
      <nav className="mobile-tabs" aria-label="Mobile navigation">
        {tabs.map((tab) => (
          <button
            key={tab.label}
            onClick={() => onChange(tab.label)}
            aria-current={active === tab.label ? "page" : undefined}
            className={active === tab.label ? "active" : ""}
          >
            <span className="relative">
              <tab.icon size={21} />
              {tab.count && <span className="mobile-badge">{tab.count}</span>}
            </span>
            <span>
              {tab.label === "Manufacturing" ? "Production" : tab.label}
            </span>
          </button>
        ))}
        <button
          onClick={() => setMore(true)}
          className={
            ["Accounting", "HR", "Reporting"].includes(active) ? "active" : ""
          }
          aria-label="More modules"
        >
          <Ellipsis size={23} />
          <span>More</span>
        </button>
      </nav>
      <Modal
        open={more}
        onOpenChange={setMore}
        title="Your workspace"
        description="More ways to keep business moving."
        sheet
      >
        <div className="space-y-2">
          {[
            { label: "Accounting" as Module, icon: Wallet },
            { label: "HR" as Module, icon: Users },
            { label: "Reporting" as Module, icon: ChartPie },
          ].map((item) => (
            <button
              key={item.label}
              onClick={() => {
                onChange(item.label);
                setMore(false);
              }}
              className="flex min-h-14 w-full items-center gap-4 rounded-xl p-3 text-left hover:bg-muted"
            >
              <item.icon size={20} />
              {item.label}
            </button>
          ))}
        </div>
      </Modal>
    </>
  );
}
