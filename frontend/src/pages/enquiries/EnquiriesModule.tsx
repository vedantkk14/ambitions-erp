import { useHashRoute } from "../../lib/route";
import { RoleSwitcher } from "../quotations/shared";
import { EnquiriesListPage } from "./EnquiriesListPage";
import { EnquiryFormPage } from "./EnquiryFormPage";
import "../../components/sales/sales.css";

/** Routes: crm/client-enquiries · /new · /:id/edit */
export function EnquiriesModule() {
  const { path } = useHashRoute();
  const [, id, view] = path.split("/").slice(1);
  const numeric = id && /^\d+$/.test(id) ? Number(id) : undefined;
  return (
    <div className="space-y-4">
      <RoleSwitcher />
      {id === "new" ? <EnquiryFormPage /> : numeric !== undefined && view === "edit" ? <EnquiryFormPage key={numeric} id={numeric} /> : <EnquiriesListPage />}
    </div>
  );
}
