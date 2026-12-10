import { useHashRoute } from "../../lib/route";
import { RequirePermission } from "../../shared/auth/ProtectedRoute";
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
      {id === "new" ? <RequirePermission perm="sales.enquiry.add"><EnquiryFormPage /></RequirePermission> : numeric !== undefined && view === "edit" ? <RequirePermission perm="sales.enquiry.change"><EnquiryFormPage key={numeric} id={numeric} /></RequirePermission> : <EnquiriesListPage />}
    </div>
  );
}
