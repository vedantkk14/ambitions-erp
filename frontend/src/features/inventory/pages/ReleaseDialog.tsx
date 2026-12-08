import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Modal } from "../../../components/ui/dialog";
import { useReleaseLocks } from "../hooks";
import { formatStockQty } from "../components";
import { t } from "../i18n";
import type { LockRow } from "../api/locks";

/** Partial or full release for one lock; full release for several. */
export function ReleaseDialog({ locks, onClose, onDone }: { locks: LockRow[]; onClose: () => void; onDone?: () => void }) {
  const release = useReleaseLocks();
  const single = locks.length === 1 ? locks[0] : null;
  const [qty, setQty] = useState(single ? String(single.remaining) : "");
  const [reason, setReason] = useState("");
  const amount = Number(qty);
  const badQty = !!single && !(amount > 0 && amount <= single.remaining);
  const invalid = badQty || reason.trim().length < 3;

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} sheet title={single ? t("lock.releaseOne", { number: single.number }) : t("lock.releaseMany", { n: locks.length })}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (invalid) return;
          release.mutate({ ids: locks.map((l) => l.id), qty: single ? amount : undefined, reason }, { onSuccess: () => { onDone?.(); onClose(); } });
        }}
      >
        {single && (
          <label className="proc-field">
            <span>{t("lock.qtyToRelease", { max: formatStockQty(single.remaining, single.uom) })}</span>
            <input className="proc-select" type="number" step="any" min="0" max={single.remaining} value={qty} onChange={(e) => setQty(e.target.value)} aria-invalid={badQty || undefined} />
          </label>
        )}
        <label className="proc-field">
          <span>{t("lock.reason")}</span>
          <input className="proc-select" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
        </label>
        {release.isError && <p className="proc-error" role="alert">{release.error.message}</p>}
        <div className="proc-dialog-actions">
          <Button type="button" variant="outline" onClick={onClose}>{t("lock.cancel")}</Button>
          <Button type="submit" disabled={invalid || release.isPending}>{t("lock.release")}</Button>
        </div>
      </form>
    </Modal>
  );
}
