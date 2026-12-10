import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Eye, FileSpreadsheet, FileText, Image as ImageIcon, Paperclip, Trash2 } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { DataState } from "../../../components/ui/async-state";
import { formatDate } from "../lib/format";
import { t } from "../i18n";
import { ConfirmDialog } from "./Dialogs";
import {
  ACCEPT, MAX_MB, documentsApi, openDocument, saveDocument, viewable,
  type DocType, type DocumentRow, type OwnerType,
} from "./documents-api";

const sizeLabel = (b: number) => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
export const documentsKey = (owner: OwnerType, id: string) => ["purchase", "documents", owner, id] as const;

function Icon({ d }: { d: DocumentRow }) {
  if (d.content_type.startsWith("image/")) return <ImageIcon size={15} />;
  if (/sheet|excel/.test(d.content_type)) return <FileSpreadsheet size={15} />;
  return <FileText size={15} />;
}

/** Files on one purchase document: grouped by supplier, then general. Works for RFQs and POs. */
export function DocumentsTab({ ownerType, ownerId, canUpload }: { ownerType: OwnerType; ownerId: string; canUpload: boolean }) {
  const qc = useQueryClient();
  const key = documentsKey(ownerType, ownerId);
  const query = useQuery({ queryKey: key, queryFn: () => documentsApi.list(ownerType, ownerId) });
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [doomed, setDoomed] = useState<DocumentRow | null>(null);
  const refetch = () => qc.invalidateQueries({ queryKey: key });
  const add = useMutation({ mutationFn: (f: File) => documentsApi.upload(ownerType, ownerId, f), onSuccess: refetch, onError: (e: Error) => setError(e.message) });
  const remove = useMutation({ mutationFn: (id: number) => documentsApi.remove(id), onSuccess: refetch, onError: (e: Error) => setError(e.message) });
  const guard = (job: Promise<unknown>) => { setError(""); job.catch((e: Error) => setError(e.message)); };

  const choose = (files: FileList | null) => {
    setError("");
    for (const f of Array.from(files ?? [])) {
      if (f.size > MAX_MB * 1_048_576) { setError(t("att.tooLarge", { name: f.name, mb: MAX_MB })); continue; }
      add.mutate(f);
    }
    if (input.current) input.current.value = "";
  };

  if (query.isPending) return <div className="skeleton h-24" />;
  if (query.isError) return <DataState error onRetry={() => query.refetch()} title={t("doc.loadFailed")} />;

  const groups = new Map<string, DocumentRow[]>();
  for (const d of query.data) groups.set(d.supplier || t("doc.general"), [...(groups.get(d.supplier || t("doc.general")) ?? []), d]);

  return (
    <div className="space-y-4">
      {canUpload && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={add.isPending} onClick={() => input.current?.click()}>
            <Paperclip size={13} />{add.isPending ? t("common.uploading") : t("doc.upload")}
          </Button>
          <input ref={input} type="file" multiple accept={ACCEPT} className="sr-only" aria-label={t("doc.upload")} onChange={(e) => choose(e.target.files)} />
          <span className="text-[11px] text-muted-foreground">{t("att.limits", { mb: MAX_MB })}</span>
        </div>
      )}
      {error && <p role="alert" className="proc-error">{error}</p>}
      {query.data.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("doc.none")}</p>
      ) : [...groups].map(([group, rows]) => (
        <section key={group}>
          <h3 className="mb-1 text-[12px] font-medium text-muted-foreground">{group}</h3>
          <ul className="proc-file-list">
            {rows.map((d) => (
              <li key={d.id} className="flex-wrap">
                <span className="card-icon !h-9 !w-9"><Icon d={d} /></span>
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate text-[12px] font-medium">{d.name}</p>
                  <p className="text-[11px] text-muted-foreground">{t(`doc.type.${d.doc_type}`)} · {sizeLabel(d.size)} · {d.uploaded_by} · {formatDate(d.uploaded_at)}</p>
                </div>
                <div className="flex items-center gap-1">
                  {viewable(d) && <button type="button" className="proc-icon-btn" aria-label={t("doc.view", { name: d.name })} onClick={() => guard(openDocument(d))}><Eye size={15} /></button>}
                  <button type="button" className="proc-icon-btn" aria-label={t("doc.download", { name: d.name })} onClick={() => guard(saveDocument(d))}><Download size={15} /></button>
                  {d.can_delete && <button type="button" className="proc-icon-btn" aria-label={t("att.remove", { name: d.name })} onClick={() => setDoomed(d)}><Trash2 size={15} /></button>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <ConfirmDialog open={!!doomed} onOpenChange={(o) => !o && setDoomed(null)} title={t("doc.deleteTitle")} description={doomed?.name} confirmLabel={t("common.delete")} danger
        onConfirm={() => { if (doomed) remove.mutate(doomed.id); setDoomed(null); }} />
    </div>
  );
}

export type { DocType };
