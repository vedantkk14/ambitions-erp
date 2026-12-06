import { useState } from "react";
import { replaceQuery, useHashRoute } from "../../lib/route";
import { DevRolePill } from "../../components/sales/ui";
import { PageHeaderSlot } from "../../components/layout/PageHeader";
import { ConvertQuotationDialog, OrderHeaderActions, SalesOrdersListPage } from "./SalesOrdersListPage";
import { SalesOrderFormPage } from "./SalesOrderFormPage";
import { SalesOrderDetailPage } from "./SalesOrderDetailPage";
import { SalesOrderPrintPage } from "./SalesOrderPrintPage";
import { DispatchSchedule } from "./DispatchSchedule";
import { DispatchDrawer } from "./DispatchDrawer";
import { CreateDispatchSheet } from "./CreateDispatchSheet";
import { DeliveryNotePrintPage } from "./DeliveryNotePrintPage";
import "../../components/sales/sales.css";

/**
 * Routes: crm/orders (?view=dispatch) · /new · /new?quote=ID · /:id · /:id/edit · /:id/amend · /:id/print
 * · /dispatches/:id/print. Any route can open ?ds=ID (dispatch drawer) or ?newDispatch=ORDER_ID (create sheet).
 */
export function SalesOrdersModule() {
  const { path, query } = useHashRoute();
  const [, , id, view, extra] = path.split("/");
  const quoteId = query.get("quote") ?? undefined;
  const listView = query.get("view") === "dispatch" ? "dispatch" : "orders";
  const [converting, setConverting] = useState(false);

  let page;
  if (!id)
    page = (
      <>
        <PageHeaderSlot slot="actions">
          <OrderHeaderActions onConvert={() => setConverting(true)} />
        </PageHeaderSlot>
        <PageHeaderSlot slot="description">
          <p className="mt-2 text-sm text-muted-foreground">Confirmed customer orders, from LPO to dispatch, invoice and payment.</p>
        </PageHeaderSlot>
        <div className="q-tabs w-fit max-w-full" role="tablist" aria-label="Customer orders view">
          {(["orders", "dispatch"] as const).map((key) => (
            <button key={key} type="button" role="tab" aria-selected={listView === key} onClick={() => replaceQuery({ view: key === "orders" ? undefined : key })}>
              {key === "orders" ? "Orders" : "Dispatch schedule"}
            </button>
          ))}
        </div>
        {listView === "dispatch" ? <DispatchSchedule /> : <SalesOrdersListPage onConvert={() => setConverting(true)} />}
        <ConvertQuotationDialog open={converting} onOpenChange={setConverting} />
      </>
    );
  else if (id === "dispatches" && extra === "print" && view) page = <DeliveryNotePrintPage id={view} />;
  else if (id === "new") page = <SalesOrderFormPage key={`new:${quoteId ?? ""}`} mode="new" quoteId={quoteId} />;
  else if (view === "edit" || view === "amend") page = <SalesOrderFormPage key={`${id}:${view}`} id={id} mode={view} />;
  else if (view === "print") page = <SalesOrderPrintPage id={id} />;
  else page = <SalesOrderDetailPage key={id} id={id} />;

  return (
    <div className="space-y-5">
      {page}
      <CreateDispatchSheet orderId={query.get("newDispatch")} onClose={() => replaceQuery({ newDispatch: undefined })} />
      <DispatchDrawer dispatchId={query.get("ds")} onClose={() => replaceQuery({ ds: undefined })} />
      <DevRolePill />
    </div>
  );
}
