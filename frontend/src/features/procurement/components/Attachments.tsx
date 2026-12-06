import { useRef, useState } from "react";
import { FileText, Image as ImageIcon, Paperclip, Trash2, Upload } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { formatDate } from "../lib/format";
import { t } from "../i18n";
import type { Attachment } from "../types";

const sizeLabel = (b: number) => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Upload / list / remove files. Mock storage keeps an object URL for preview. */
export function Attachments({ value, onAdd, onRemove, readOnly, accept = "image/*,.pdf,.xlsx,.csv", maxSizeMb = 10 }: {
  value: Attachment[];
  onAdd?: (file: { name: string; size: number; type: string; url?: string }) => Promise<unknown>;
  onRemove?: (id: string) => Promise<unknown>;
  readOnly?: boolean;
  accept?: string;
  maxSizeMb?: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);

  async function upload(files: FileList | null) {
    if (!files?.length || !onAdd) return;
    setError("");
    setBusy(true);
    try {
      for (const f of Array.from(files)) {
        if (f.size > maxSizeMb * 1_048_576) { setError(t("att.tooLarge", { name: f.name, mb: maxSizeMb })); continue; }
        await onAdd({ name: f.name, size: f.size, type: f.type, url: URL.createObjectURL(f) });
      }
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-3">
      {!readOnly && onAdd && (
        <div
          className={`proc-dropzone ${drag ? "is-drag" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void upload(e.dataTransfer.files); }}
        >
          <Upload size={18} aria-hidden="true" />
          <p>{t("att.drop")}</p>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            <Paperclip size={13} />{busy ? t("common.uploading") : t("att.choose")}
          </Button>
          <input ref={input} type="file" multiple accept={accept} className="sr-only" aria-label={t("att.choose")} onChange={(e) => void upload(e.target.files)} />
          <p className="text-[11px] text-muted-foreground">{t("att.limits", { mb: maxSizeMb })}</p>
        </div>
      )}
      {error && <p role="alert" className="proc-error">{error}</p>}
      {value.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("att.none")}</p>
      ) : (
        <ul className="proc-file-list">
          {value.map((a) => (
            <li key={a.id}>
              <span className="card-icon !h-9 !w-9">{a.type.startsWith("image/") ? <ImageIcon size={15} /> : <FileText size={15} />}</span>
              <div className="min-w-0 flex-1">
                {a.url ? <a href={a.url} target="_blank" rel="noreferrer" className="order-link block truncate">{a.name}</a> : <p className="truncate text-[12px] font-medium">{a.name}</p>}
                <p className="text-[11px] text-muted-foreground">{sizeLabel(a.size)} · {a.uploadedBy} · {formatDate(a.uploadedAt)}</p>
              </div>
              {!readOnly && onRemove && (
                <button type="button" className="proc-icon-btn" aria-label={t("att.remove", { name: a.name })} onClick={() => void onRemove(a.id)}><Trash2 size={15} /></button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
