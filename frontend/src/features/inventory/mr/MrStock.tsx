/**
 * Stock pieces for a material request page: header chip, per-line chips and the
 * "Check & lock stock" button with its preview. Production can drop these into theirs.
 */
import { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { DataState } from "../../../components/ui/async-state";
import { Modal } from "../../../components/ui/dialog";
import { toast } from "../../../components/ui/toast";
import { StatusChip } from "../../procurement/components/StatusChip";
import { useIsMobile } from "../../procurement/hooks/use-media";
import { useMe } from "../../procurement/hooks/use-me";
import { useMrPreview, useProcessMr } from "../hooks";
import { formatStockQty } from "../components";
import { t } from "../i18n";
import type { MaterialStatus, MrStatus } from "../types";

const TONE = { Pending: "neutral", "Partially ready": "warning", "Material ready": "success" } as const;
export const MrStatusChip = ({ status }: { status: MaterialStatus }) => <StatusChip status={status} tone={TONE[status]} />;

export function MrLineChips({ line, uom }: { line: MrStatus["lines"][number]; uom: string }) {
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      {line.locked > 0 && <StatusChip status="locked" tone="info" label={t("mr.locked", { qty: formatStockQty(line.locked, uom) })} />}
      {line.issued > 0 && <StatusChip status="issued" tone="success" label={t("mr.issued", { qty: formatStockQty(line.issued, uom) })} />}
      {line.shortage > 0 && <StatusChip status="short" tone="danger" label={t("mr.shortage", { qty: formatStockQty(line.shortage, uom) })} />}
    </span>
  );
}

export function CheckLockButton({ mrId, mrNumber, disabled }: { mrId: string; mrNumber: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const { can } = useMe();
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} disabled={disabled || !can("inventory.lock")} title={can("inventory.lock") ? undefined : t("mr.noPermission")}>
        <Lock size={13} />{t("mr.check")}
      </Button>
      {open && <PreviewDialog mrId={mrId} mrNumber={mrNumber} onClose={() => setOpen(false)} />}
    </>
  );
}

function PreviewDialog({ mrId, mrNumber, onClose }: { mrId: string; mrNumber: string; onClose: () => void }) {
  const preview = useMrPreview(mrId);
  const process = useProcessMr();
  const isMobile = useIsMobile();
  const lines = preview.data ?? [];
  const changes = lines.some((l) => l.toLock > 0 || l.shortage > 0);

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={t("mr.previewTitle", { number: mrNumber })} description={t("mr.previewBody")} sheet>
      <div>
        {preview.isPending ? <div className="skeleton h-32" />
          : preview.isError ? <DataState error title={preview.error.message} onRetry={() => preview.refetch()} />
          : isMobile ? (
            <ul className="inv-stockcard">
              {lines.map((l) => (
                <li key={l.mrLineId} className="!block">
                  <p className="font-medium">{l.sku}</p><p className="text-[11px] text-muted-foreground">{l.name}</p>
                  <dl className="proc-meta is-plain mt-2">
                    <div><dt>{t("mr.required")}</dt><dd>{formatStockQty(l.required, l.uom)}</dd></div>
                    <div><dt>{t("inv.col.available")}</dt><dd>{formatStockQty(l.available, l.uom)}</dd></div>
                    <div><dt>{t("mr.willLock")}</dt><dd>{formatStockQty(l.toLock, l.uom)}</dd></div>
                    <div><dt>{t("mr.short")}</dt><dd className={l.shortage ? "text-[#b4441f]" : undefined}>{formatStockQty(l.shortage, l.uom)}</dd></div>
                    <div><dt>{t("mr.late")}</dt><dd>—</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          ) : (
            <div className="desktop-table inv-preview">
              <table>
                <thead><tr><th>{t("inv.col.material")}</th><th className="text-end">{t("mr.required")}</th><th className="text-end">{t("inv.col.available")}</th><th className="text-end">{t("mr.willLock")}</th><th className="text-end">{t("mr.short")}</th><th>{t("mr.late")}</th></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.mrLineId}>
                      <td><span className="font-medium">{l.sku}</span>{l.alreadyLocked > 0 && <span className="block text-[11px] text-muted-foreground">{t("mr.locked", { qty: formatStockQty(l.alreadyLocked, l.uom) })}</span>}</td>
                      <td className="text-end tabular-nums">{formatStockQty(l.required, l.uom)}</td>
                      <td className="text-end tabular-nums">{formatStockQty(l.available, l.uom)}</td>
                      <td className="text-end tabular-nums font-medium">{formatStockQty(l.toLock, l.uom)}</td>
                      <td className={l.shortage ? "text-end tabular-nums text-[#b4441f]" : "text-end tabular-nums"}>{formatStockQty(l.shortage, l.uom)}</td>
                      {/* Stages 5–6 fill this from supplier dates. */}
                      <td className="text-muted-foreground">—</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        {process.isError && <p className="proc-error" role="alert">{process.error.message}</p>}
        <div className="proc-dialog-actions">
          <Button variant="outline" onClick={onClose}>{t("lock.cancel")}</Button>
          <Button onClick={() => process.mutate(mrId, { onSuccess: (r) => { toast({ title: `${mrNumber}: ${r.status}`, description: r.warnings.join(" ") || undefined }); onClose(); } })} disabled={!changes || process.isPending}>
            {preview.data && !changes ? t("mr.nothing") : t("mr.confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
