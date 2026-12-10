import { useState } from "react";
import { RequirePermission } from "../../shared/auth/ProtectedRoute";
import { useHashRoute } from "../../lib/route";
import { Button } from "../../components/ui/button";
import { EngineeringPage } from "./EngineeringPage";
import { ProductionDashboard } from "./ProductionDashboard";
import { RequestsListPage } from "./RequestsListPage";
import { RequestDetailPage } from "./RequestDetailPage";
import { WorkOrdersListPage } from "./WorkOrdersListPage";
import { WorkOrderDetailPage } from "./WorkOrderDetailPage";
import { CapacityPage } from "./CapacityPage";
import { MaterialRequestsListPage } from "./MaterialRequestsListPage";
import { MaterialRequestDetailPage } from "./MaterialRequestDetailPage";
import { JobCardsPage } from "./JobCardsPage";
import { JobCardDetailPage } from "./JobCardDetailPage";
import { ShopFloorPage } from "./ShopFloorPage";
import { RejectionsPage } from "./RejectionsPage";
import { QCQueuePage } from "./QCQueuePage";
import { QCInspectionPage } from "./QCInspectionPage";
import type { ProductionEntity } from "./types";
import "../procurement/procurement.css";

export function ProductionRouter() {
  const { path } = useHashRoute();
  const segments = path.split("/");
  const section = segments[1];
  const [calendarTab, setCalendarTab] = useState<ProductionEntity>("shifts");
  if (section === "dashboard" || !section) return <ProductionDashboard />;
  if (section === "requests") {
    const requestId = segments[2] ? Number(segments[2]) : null;
    return (
      <RequirePermission perm="production.view">
        {requestId ? <RequestDetailPage key={requestId} id={requestId} /> : <RequestsListPage />}
      </RequirePermission>
    );
  }
  if (section === "work-orders") {
    const workOrderId = segments[2] ? Number(segments[2]) : null;
    return (
      <RequirePermission perm="production.view">
        {workOrderId ? <WorkOrderDetailPage key={workOrderId} id={workOrderId} /> : <WorkOrdersListPage />}
      </RequirePermission>
    );
  }
  if (section === "capacity") {
    return (
      <RequirePermission perm="production.view">
        <CapacityPage />
      </RequirePermission>
    );
  }
  if (section === "material-requests") {
    const mrId = segments[2] ? Number(segments[2]) : null;
    return (
      <RequirePermission perm="production.view">
        {mrId ? <MaterialRequestDetailPage key={mrId} id={mrId} /> : <MaterialRequestsListPage />}
      </RequirePermission>
    );
  }
  if (section === "job-cards") {
    const jcId = segments[2] ? Number(segments[2]) : null;
    return (
      <RequirePermission perm="production.view">
        {jcId ? <JobCardDetailPage key={jcId} id={jcId} /> : <JobCardsPage />}
      </RequirePermission>
    );
  }
  if (section === "shop-floor") {
    return (
      <RequirePermission perm="production.view">
        <ShopFloorPage />
      </RequirePermission>
    );
  }
  if (section === "rejections") {
    return (
      <RequirePermission perm="production.view">
        <RejectionsPage />
      </RequirePermission>
    );
  }
  if (section === "qc") {
    const qcId = segments[2] ? Number(segments[2]) : null;
    return (
      <RequirePermission perm="production.view">
        {qcId ? <QCInspectionPage key={qcId} id={qcId} /> : <QCQueuePage />}
      </RequirePermission>
    );
  }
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
