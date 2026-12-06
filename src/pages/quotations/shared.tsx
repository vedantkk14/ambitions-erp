import { useState } from "react";
import { Modal } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { StatusBadge, type BadgeTone } from "../../components/sales/ui";
import { cn } from "../../lib/utils";
import { daysBetween, dubaiToday, longDate } from "../../lib/formatters";
import { EXPIRY_WARNING_DAYS } from "../../lib/quotationMath";
import {
  lostReasons,
  statusLabels,
  type LostReason,
  type QuotationStatus,
} from "../../types/quotation";

export {
  Banner,
  Field,
  LinesReadOnly,
  NoteDialog,
  RoleSwitcher,
  Truncate,
} from "../../components/sales/ui";

const tones: Record<QuotationStatus, BadgeTone> = {
  draft: "outline",
  pending_approval: "amber",
  approved: "blue",
  sent: "purple",
  won: "green",
  lost: "red",
  expired: "muted",
};
export function QuotationStatusBadge({ status }: { status: QuotationStatus }) {
  return <StatusBadge label={statusLabels[status]} tone={tones[status]} />;
}

export function ValidUntil({ date, status }: { date: string; status: QuotationStatus }) {
  const open = ["draft", "pending_approval", "approved", "sent"].includes(status);
  const left = daysBetween(dubaiToday(), date);
  const expired = status === "expired" || (open && left < 0);
  const soon = open && left >= 0 && left <= EXPIRY_WARNING_DAYS;
  return (
    <span className={cn(expired && "text-accent", soon && "text-[#957024] dark:text-[#ddbf79]")}>
      {longDate(date)}
      {expired ? " · expired" : soon ? ` · ${left === 0 ? "today" : `${left}d left`}` : ""}
    </span>
  );
}

export function LostDialog({
  open,
  onOpenChange,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onConfirm: (reason: LostReason, note: string) => void;
}) {
  const [reason, setReason] = useState<LostReason | "">("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Mark as lost" description="Tell us why, so sales can learn from it.">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-xs font-medium text-muted-foreground">Reason</legend>
        {lostReasons.map((item) => (
          <label key={item} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3 text-sm has-[:checked]:border-primary">
            <input type="radio" name="lost-reason" value={item} checked={reason === item} onChange={() => setReason(item)} />
            {item}
          </label>
        ))}
      </fieldset>
      <div className="q-field mt-4">
        <label htmlFor="lost-note">Note {reason === "Other" ? "(required)" : "(optional)"}</label>
        <textarea id="lost-note" className="q-input" rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {error && <p className="q-error mt-3" role="alert">{error}</p>}
      <Button
        className="mt-6 h-11 w-full"
        disabled={pending}
        onClick={() => {
          if (!reason) return setError("Choose a reason.");
          if (reason === "Other" && !note.trim()) return setError("Add a note for “Other”.");
          setError("");
          onConfirm(reason, note);
        }}
      >
        {pending ? "Saving…" : "Mark as lost"}
      </Button>
    </Modal>
  );
}
