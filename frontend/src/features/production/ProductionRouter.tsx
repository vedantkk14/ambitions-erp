import { useState } from "react";
import { RequirePermission } from "../../shared/auth/ProtectedRoute";
import { useHashRoute } from "../../lib/route";
import { Button } from "../../components/ui/button";
import { EngineeringPage } from "./EngineeringPage";
import { ProductionDashboard } from "./ProductionDashboard";
import type { ProductionEntity } from "./types";
import "../procurement/procurement.css";

export function ProductionRouter() {
  const { path } = useHashRoute();
  const section = path.split("/")[1];
  const [calendarTab, setCalendarTab] = useState<ProductionEntity>("shifts");
  if (section === "dashboard" || !section) return <ProductionDashboard />;
  const entity = [
    "work-centres",
    "machines",
    "operators",
    "shifts",
    "reason-codes",
    "routings",
    "boms",
  ].includes(section)
    ? (section as ProductionEntity)
    : null;
  if (!entity) return <p>Production page not found.</p>;
  return (
    <RequirePermission perm="production.view">
      <div className="space-y-5">
        {entity === "shifts" && (
          <div className="flex flex-wrap gap-2">
            {(["shifts", "calendars", "holidays"] as const).map((tab) => (
              <Button
                key={tab}
                variant={calendarTab === tab ? "default" : "outline"}
                onClick={() => setCalendarTab(tab)}
              >
                {tab === "calendars"
                  ? "Working calendar"
                  : tab === "holidays"
                    ? "Holidays"
                    : "Shifts"}
              </Button>
            ))}
          </div>
        )}
        <EngineeringPage
          key={entity === "shifts" ? calendarTab : entity}
          entity={entity === "shifts" ? calendarTab : entity}
        />
      </div>
    </RequirePermission>
  );
}
