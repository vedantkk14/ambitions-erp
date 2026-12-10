import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, FileText, X } from "lucide-react";
import { DataState } from "../../../../components/ui/async-state";
import { Button } from "../../../../components/ui/button";
import { ReasonDialog } from "../../components/Dialogs";
import { Banner } from "../../components/Field";
import { useMe } from "../../hooks/use-me";
import { navigate } from "../../hooks/use-route";
import { formatDate } from "../../lib/format";
import { procurementPath } from "../../routes";
import { requisitionsApi, type DraftLine } from "./api";
import { prKey, usePrMutation } from "./shared";
import { t } from "./i18n";

function sourceLabel(line: DraftLine) {
  return line.sources.map((s) => t("pr.source.linkFor", { type: s.source_type, id: s.source_id })).join(", ");
}

/** `#procurement/requisitions/drafts`: requests other modules auto-raised, not yet submitted. */
export function DraftRequests() {
  const { can } = useMe();
  const canApprove = can("purchase_requisition.approve") || can("purchase_requisition.approve_unlimited");
  const query = useQuery({ queryKey: [...prKey, "drafts"], queryFn: requisitionsApi.drafts });
  const [picked, setPicked] = useState<number[]>([]);
  const [rejecting, setRejecting] = useState<DraftLine | null>(null);

  const approve = usePrMutation((line: DraftLine) => requisitionsApi.approveDraft(line.number, line.version));
  const reject = usePrMutation(({ line, reason }: { line: DraftLine; reason: string }) =>
    requisitionsApi.rejectDraft(line.number, line.version, reason));
  const merge = usePrMutation((ids: number[]) => requisitionsApi.mergeDrafts(ids));

  const lines = query.data ?? [];
  const toggle = (id: number, on: boolean) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)));
  const selected = lines.filter((l) => picked.includes(l.id));
  const canMergeSelection = selected.length >= 2 && new Set(selected.map((l) => l.item_ref)).size === 1;

  return (
    <div className="proc-page">
      <section className="dashboard-card proc-list-card">
        <div className="proc-list-head">
          <div className="card-heading">
            <div>
              <span className="card-icon"><FileText size={13} /></span>
              <h2>{t("pr.draftsTitle")}</h2>
              {query.data && <span className="count-chip">{query.data.length}</span>}
            </div>
            <p className="text-[11px] text-muted-foreground">{t("pr.draftsBody")}</p>
          </div>
          <div className="proc-list-actions">
            <Button variant="outline" size="sm" onClick={() => navigate(procurementPath("requisitions"))}>
              {t("pr.allTab")}
            </Button>
            {canApprove && (
              <Button size="sm" disabled={!canMergeSelection || merge.isPending}
                onClick={() => merge.mutate(picked, { onSuccess: (pr) => { setPicked([]); navigate(procurementPath("requisitions", pr.number)); } })}>
                {t("pr.merge", { n: picked.length })}
              </Button>
            )}
          </div>
        </div>
        {(approve.isError || reject.isError || merge.isError) && (
          <Banner tone="danger">{(approve.error ?? reject.error ?? merge.error)?.message}</Banner>
        )}
        {query.isPending ? <div className="skeleton mx-6 mb-6 h-32" />
          : query.isError ? <DataState error onRetry={() => query.refetch()} />
          : !lines.length ? <DataState title={t("pr.draftsEmpty")} />
          : (
            <ul className="inv-stockcard">
              {lines.map((line) => (
                <li key={line.id} className="flex-wrap items-center gap-3">
                  {canApprove && (
                    <input type="checkbox" className="proc-check" checked={picked.includes(line.id)}
                      onChange={(e) => toggle(line.id, e.target.checked)} aria-label={t("pr.selectItem", { name: line.sku })} />
                  )}
                  <a className="order-link min-w-0 flex-1" href={`#${procurementPath("requisitions", line.number)}`}>
                    <b className="font-medium">{line.sku}</b>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {sourceLabel(line)} · {t("pr.requiredBy")} {formatDate(line.required_by)}
                    </span>
                  </a>
                  <b className="tabular-nums">{line.qty} {line.uom}</b>
                  {canApprove && (
                    <div className="flex items-center gap-1">
                      <Button variant="outline" size="sm" disabled={approve.isPending} onClick={() => approve.mutate(line)}>
                        <CheckCircle2 size={13} />{t("pr.approve")}
                      </Button>
                      <Button variant="outline" size="sm" disabled={reject.isPending} onClick={() => setRejecting(line)}>
                        <X size={13} />{t("pr.reject")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
      </section>
      <ReasonDialog
        open={!!rejecting}
        onOpenChange={(o) => !o && setRejecting(null)}
        title={t("pr.rejectTitle")}
        label={t("pr.reason")}
        confirmLabel={t("pr.reject")}
        onConfirm={async (reason) => {
          if (rejecting) await reject.mutateAsync({ line: rejecting, reason }).catch(() => undefined);
          setRejecting(null);
        }}
      />
    </div>
  );
}
