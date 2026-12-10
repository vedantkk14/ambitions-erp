import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Undo2 } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { isConflict } from "../../api/http";
import { ConfirmDialog } from "../../components/Dialogs";
import { ConflictBanner, DocDetail } from "../../components/DocDetail";
import { Banner } from "../../components/Field";
import { StatusChip } from "../../components/StatusChip";
import { formatDate, formatQty } from "../../lib/format";
import { procurementPath } from "../../routes";
import { usePrMutation } from "../requisitions/shared";
import { grnApi } from "./api";
import { t } from "./i18n";

const link = (slug: string, number: string) => <a className="order-link" href={`#${procurementPath(slug, number)}`}>{number}</a>;

export function ReturnPage({ id }: { id: string }) {
  const query = useQuery({ queryKey: ["purchase", "returns", id], queryFn: () => grnApi.getReturn(id) });
  const found = query.data;
  const [confirming, setConfirming] = useState(false);
  const action = usePrMutation((version: number) => grnApi.postReturn(id, version));
  const post = found?.actions.includes("post") && (
    <Button size="sm" disabled={action.isPending} onClick={() => setConfirming(true)}><Undo2 size={13} />{t("ret.post")}</Button>
  );
  return (
    <>
      <DocDetail
        backHref={found ? `#${procurementPath("inspection", found.inspection_number)}` : `#${procurementPath("inspection")}`}
        backLabel={found?.inspection_number ?? t("ret.title")}
        isPending={query.isPending}
        isError={query.isError}
        onRetry={() => query.refetch()}
        code={found?.number}
        title={found?.supplier ?? ""}
        status={found && <StatusChip status={found.status} label={t(`ret.${found.status}`)} tone={found.status === "POSTED" ? "success" : "warning"} />}
        banner={action.error && (isConflict(action.error)
          ? <ConflictBanner onReload={() => { action.reset(); void query.refetch(); }} />
          : <Banner tone="danger">{action.error.message}</Banner>)}
        actions={post}
        primaryAction={post || undefined}
        meta={found ? [
          { label: t("grn.po"), value: link("purchase-orders", found.po_number) },
          { label: t("grn.receipt"), value: link("receiving", found.receipt_number) },
          { label: t("grn.inspection"), value: link("inspection", found.inspection_number) },
          ...(found.status === "POSTED" ? [{ label: t("ret.when"), value: `${found.posted_by} · ${formatDate(found.posted_at)}` }] : []),
        ] : []}
        tabs={found ? [{
          value: "lines", label: t("grn.tab.lines"),
          content: (
            <div className="text-[13px]">
              <p className="font-medium">{found.sku} — {found.name}</p>
              <p className="text-base font-semibold tabular-nums">{formatQty(found.qty, found.uom)}</p>
              {found.batch && <p className="text-muted-foreground">{t("grn.batch")} {found.batch}</p>}
              <p className="mt-2">{t("ret.reason")}: {found.reason}</p>
            </div>
          ),
        }] : []}
      />
      {found && (
        <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={t("ret.post")} confirmLabel={t("ret.post")}
          description={t("ret.postBody", { qty: formatQty(found.qty, found.uom), supplier: found.supplier })}
          onConfirm={() => { setConfirming(false); action.mutate(found.version); }} />
      )}
    </>
  );
}
