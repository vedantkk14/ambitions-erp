import { useHashRoute } from "../../lib/route";
import { QuotationsListPage } from "./QuotationsListPage";
import { QuotationFormPage } from "./QuotationFormPage";
import { QuotationDetailPage } from "./QuotationDetailPage";
import { QuotationPrintPage } from "./QuotationPrintPage";
import { RoleSwitcher } from "./shared";
import "../../components/sales/sales.css";

/** Routes: crm/quotations · /new · /:id · /:id/edit · /:id/print */
export function QuotationsModule() {
  const { path } = useHashRoute();
  const [, , id, view] = path.split("/");
  return (
    <div className="space-y-4">
      <RoleSwitcher />
      {!id ? (
        <QuotationsListPage />
      ) : id === "new" ? (
        <QuotationFormPage />
      ) : view === "edit" ? (
        <QuotationFormPage key={id} id={id} />
      ) : view === "print" ? (
        <QuotationPrintPage id={id} />
      ) : (
        <QuotationDetailPage key={id} id={id} />
      )}
    </div>
  );
}
