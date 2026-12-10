import { useEffect, type ReactNode } from "react";
import { PlaceholderPage } from "../../pages/PlaceholderPage";
import { DevRoleSwitcher } from "./components/DevRoleSwitcher";
import { LeaveGuardDialog } from "./components/Dialogs";
import { installLinkGuard, useHashRoute } from "./hooks/use-route";
import { ProcurementDashboard } from "./pages/ProcurementDashboard";
import { SupplierList } from "./pages/suppliers/SupplierList";
import { SupplierDetail } from "./pages/suppliers/SupplierDetail";
import { SupplierFormPage } from "./pages/suppliers/SupplierForm";
import { MappingList } from "./pages/mapping/MappingList";
import { MappingDetail } from "./pages/mapping/MappingDetail";
import { MappingFormPage } from "./pages/mapping/MappingForm";
import { MappingBulkPage } from "./pages/mapping/MappingBulk";
import { MappingImportPage } from "./pages/mapping/MappingImport";
import { PendingPurchase } from "../inventory/pages/PendingPurchase";
import { RequisitionList } from "./pages/requisitions/RequisitionList";
import { DraftRequests } from "./pages/requisitions/DraftRequests";
import { RequisitionDetail } from "./pages/requisitions/RequisitionDetail";
import { RequisitionFormPage } from "./pages/requisitions/RequisitionForm";
import { RfqList } from "./pages/rfq/RfqList";
import { RfqWizard } from "./pages/rfq/RfqWizard";
import { RfqDetail } from "./pages/rfq/RfqDetail";
import { QuoteEntry } from "./pages/rfq/QuoteEntry";
import { PoList } from "./pages/po/PoList";
import { PoDetail } from "./pages/po/PoDetail";
import { PoForm } from "./pages/po/PoForm";
import { PoDirect } from "./pages/po/PoDirect";
import { ReceiptList } from "./pages/receiving/ReceiptList";
import { ReceiptDetail } from "./pages/receiving/ReceiptDetail";
import { ReceiptForm } from "./pages/receiving/ReceiptForm";
import { InspectionList } from "./pages/inspection/InspectionList";
import { InspectionStart } from "./pages/inspection/InspectionStart";
import { InspectionPage } from "./pages/inspection/InspectionPage";
import { GrnList } from "./pages/grn/GrnList";
import { GrnStart } from "./pages/grn/GrnStart";
import { GrnPage } from "./pages/grn/GrnPage";
import { ReturnPage } from "./pages/grn/ReturnPage";
import { t } from "./i18n";
import "./procurement.css";

/**
 * `#procurement/<slug>`            list
 * `#procurement/<slug>/new`        create
 * `#procurement/<slug>/<id>`       detail
 * `#procurement/<slug>/<id>/edit`  edit
 */
export function ProcurementRouter() {
  const { segments } = useHashRoute();
  const [, slug = "dashboard", a, b, c] = segments;
  useEffect(installLinkGuard, []);

  let page: ReactNode;
  if (slug === "dashboard") page = <ProcurementDashboard />;
  else if (slug === "suppliers") {
    page = !a ? <SupplierList /> : a === "new" ? <SupplierFormPage key="new" /> : b === "edit" ? <SupplierFormPage key={a} id={a} /> : <SupplierDetail id={a} />;
  } else if (slug === "item-supplier-mapping") {
    page = !a ? <MappingList />
      : a === "new" ? <MappingFormPage key="new" />
      : a === "bulk" ? <MappingBulkPage />
      : a === "import" ? <MappingImportPage />
      : b === "edit" ? <MappingFormPage key={a} id={a} />
      : <MappingDetail id={a} />;
  } else if (slug === "pending-purchase") {
    page = <PendingPurchase />;
  } else if (slug === "requisitions") {
    page = !a ? <RequisitionList />
      : a === "new" ? <RequisitionFormPage key="new" />
      : a === "drafts" ? <DraftRequests />
      : b === "edit" ? <RequisitionFormPage key={a} id={a} />
      : <RequisitionDetail key={a} id={a} />;
  } else if (slug === "rfqs") {
    page = !a ? <RfqList /> : a === "new" ? <RfqWizard /> : b === "quote" && c ? <QuoteEntry key={`${a}-${c}`} number={a} entryId={Number(c)} /> : <RfqDetail key={a} id={a} />;
  } else if (slug === "purchase-orders") {
    page = !a ? <PoList /> : a === "new" ? <PoDirect /> : b === "edit" ? <PoForm key={a} number={a} /> : <PoDetail key={a} id={a} />;
  } else if (slug === "receiving") {
    page = !a ? <ReceiptList /> : a === "new" ? <ReceiptForm key="new" /> : b === "edit" ? <ReceiptForm key={a} number={a} /> : <ReceiptDetail key={a} id={a} />;
  } else if (slug === "inspection") {
    page = !a ? <InspectionList /> : a === "new" ? <InspectionStart /> : <InspectionPage key={a} id={a} />;
  } else if (slug === "grn") {
    page = !a ? <GrnList />
      : a === "new" ? <GrnStart />
      : a === "returns" && b ? <ReturnPage key={b} id={b} />
      : <GrnPage key={a} id={a} />;
  } else {
    page = <PlaceholderPage title={t("errors.notFound")} />;
  }

  return (
    <>
      <DevRoleSwitcher />
      {page}
      <LeaveGuardDialog />
    </>
  );
}
