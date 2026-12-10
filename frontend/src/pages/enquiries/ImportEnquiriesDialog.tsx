import { useRef, useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { Modal } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { toast } from "../../components/ui/toast";
import { useEnquiryMutations } from "../../hooks/useEnquiries";
import type { ImportResult } from "../../types/enquiry";

const HEADERS = ["Name", "Mobile", "Email", "Source", "Requirements"];
const aliases: Record<string, string> = {
  name: "name", "client name": "name", mobile: "mobile", "mobile number": "mobile", phone: "mobile",
  email: "email", source: "source", requirements: "requirements", requirement: "requirements",
};

async function readRows(file: File) {
  const XLSX = await import("xlsx");
  const book = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheet = book.Sheets[book.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  return raw.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      const field = aliases[key.trim().toLowerCase()];
      if (field) out[field] = value;
    }
    return out;
  });
}
async function downloadTemplate() {
  const XLSX = await import("xlsx");
  const sheet = XLSX.utils.aoa_to_sheet([HEADERS, ["Rahul Sharma", "+971 50 123 4567", "rahul@example.com", "Website", "Chain link fence, about 300 m"]]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Enquiries");
  XLSX.writeFile(book, "client-enquiries-template.xlsx");
}

export function ImportEnquiriesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { import: importRows } = useEnquiryMutations();
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const close = (next: boolean) => { if (!next) setResult(null); onOpenChange(next); };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const rows = await readRows(file);
      if (!rows.length) throw new Error("The file has no rows. The first row must be the headers: " + HEADERS.join(", ") + ".");
      if (rows.length > 500) throw new Error("Import up to 500 rows at a time.");
      setResult(await importRows.mutateAsync(rows));
    } catch (error) {
      toast({ tone: "error", title: "Couldn’t import the file", description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <Modal open={open} onOpenChange={close} title="Import from Excel" description={`Columns: ${HEADERS.join(", ")}. Only Name and Mobile are required; numbers without a country code use the default country.`}>
      {result ? (
        <div className="space-y-4">
          <p className="text-sm"><b>{result.created}</b> enquir{result.created === 1 ? "y" : "ies"} added{result.skipped.length ? `, ${result.skipped.length} skipped.` : "."}</p>
          {result.skipped.length > 0 && (
            <ul className="max-h-60 space-y-1 overflow-y-auto rounded-2xl bg-muted p-3 text-xs">
              {result.skipped.map((s) => <li key={s.row}>Row {s.row}{s.name ? ` (${s.name})` : ""}: {s.reason}</li>)}
            </ul>
          )}
          <div className="flex justify-end"><Button className="h-11" onClick={() => close(false)}>Done</Button></div>
        </div>
      ) : (
        <div className="space-y-4">
          <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="sr-only" id="enq-import-file" onChange={(e) => void pick(e.target.files?.[0])} />
          <label htmlFor="enq-import-file" className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border p-6 text-sm text-muted-foreground hover:bg-muted">
            <FileSpreadsheet size={24} aria-hidden="true" />
            {busy ? "Importing…" : "Choose an Excel or CSV file"}
          </label>
          <div className="flex justify-between gap-2">
            <Button variant="ghost" className="h-11" onClick={() => void downloadTemplate()}><Download size={15} /> Download template</Button>
            <Button variant="outline" className="h-11" onClick={() => close(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
