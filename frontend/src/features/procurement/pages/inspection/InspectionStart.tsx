import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ClipboardCheck } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Banner } from "../../components/Field";
import { navigate, useSearchParams } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { inspectionApi } from "./api";
import { t } from "./i18n";

/** Starting is a deliberate step: it locks the receipt against cancellation. */
export function InspectionStart() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const receipt = params.get("receipt") ?? "";
  const start = useMutation({
    mutationFn: () => inspectionApi.start(receipt),
    onSuccess: async (made) => {
      await qc.invalidateQueries({ queryKey: ["purchase"] });
      navigate(procurementPath("inspection", made.number));
    },
  });
  return (
    <div className="proc-page">
      <a href={`#${procurementPath("inspection")}`} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t("qc.title")}</a>
      {start.error && <Banner tone="danger">{start.error.message}</Banner>}
      <section className="dashboard-card space-y-4">
        <h2 className="proc-detail-h">{receipt}</h2>
        <p className="text-sm text-muted-foreground">{t("qc.startBody", { number: receipt })}</p>
        <Button className="proc-tap" disabled={!receipt || start.isPending} onClick={() => start.mutate()}><ClipboardCheck size={15} />{t("qc.start")}</Button>
      </section>
    </div>
  );
}
