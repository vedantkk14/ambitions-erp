import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Warehouse } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Banner } from "../../components/Field";
import { navigate, useSearchParams } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { grnApi } from "./api";
import { t } from "./i18n";

/** Drafts the note (or opens the one already drafted). Stock moves only when it is posted. */
export function GrnStart() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const inspection = params.get("inspection") ?? "";
  const create = useMutation({
    mutationFn: () => grnApi.create(inspection),
    onSuccess: async (made) => {
      await qc.invalidateQueries({ queryKey: ["purchase"] });
      navigate(procurementPath("grn", made.number));
    },
  });
  return (
    <div className="proc-page">
      <a href={`#${procurementPath("grn")}`} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t("grn.title")}</a>
      {create.error && <Banner tone="danger">{create.error.message}</Banner>}
      <section className="dashboard-card space-y-4">
        <h2 className="proc-detail-h">{inspection}</h2>
        <p className="text-sm text-muted-foreground">{t("grn.createBody", { number: inspection })}</p>
        <Button className="proc-tap" disabled={!inspection || create.isPending} onClick={() => create.mutate()}><Warehouse size={15} />{t("grn.create")}</Button>
      </section>
    </div>
  );
}
