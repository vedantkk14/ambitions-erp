import { useState } from "react";
import { Lock, Pencil, RefreshCcw, Star } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Modal } from "../../../../components/ui/dialog";
import { AuditTrail, ConflictBanner, DocDetail, PrintSheet } from "../../components/DocDetail";
import { Attachments } from "../../components/Attachments";
import { Banner, Field } from "../../components/Field";
import { StatusChip } from "../../components/StatusChip";
import { DocAlertChip } from "./SupplierList";
import { statusLabel } from "./supplier-labels";
import { isConflict } from "../../api";
import { useMappingsFor, useSetSupplierStatus, useSupplier, useSupplierAttachments } from "../../hooks/queries";
import { useMe } from "../../hooks/use-me";
import { procurementPath } from "../../routes";
import { daysUntil, formatDate, formatMoney, formatQty } from "../../lib/format";
import { t, tMsg } from "../../i18n";
import { supplierStatusSchema, type Supplier, type SupplierStatus } from "../../types";

export function SupplierDetail({ id }: { id: string }) {
  const { can } = useMe();
  const q = useSupplier(id);
  const s = q.data;
  const [statusOpen, setStatusOpen] = useState(false);
  const [conflict, setConflict] = useState(false);
  const files = useSupplierAttachments(id);
  const items = useMappingsFor({ supplier: id, page_size: 100 }, !!s);

  const editHref = `#${procurementPath("suppliers", id, "edit")}`;
  const listHref = `#${procurementPath("suppliers")}`;

  return (
    <>
      <DocDetail
        backHref={listHref}
        backLabel={t("nav.suppliers")}
        isPending={q.isPending}
        isError={q.isError}
        onRetry={() => q.refetch()}
        code={s?.code}
        title={s?.name}
        status={s && <StatusChip status={s.status} label={statusLabel(s.status)} />}
        badges={s && <DocAlertChip s={s} />}
        banner={<>
          {conflict && <ConflictBanner onReload={() => { setConflict(false); void q.refetch(); }} />}
          {s && s.status !== "Active" && <Banner tone={s.status === "Blacklisted" ? "danger" : "warning"}><b>{statusLabel(s.status)}:</b> {s.statusReason}</Banner>}
        </>}
        actions={s && <>
          {can("supplier.status") && <Button variant="outline" size="sm" onClick={() => setStatusOpen(true)}><RefreshCcw size={13} />{t("supplier.changeStatus")}</Button>}
          {can("supplier.edit") && <Button size="sm" asChild><a href={editHref}><Pencil size={13} />{t("common.edit")}</a></Button>}
        </>}
        primaryAction={s && can("supplier.edit") && <Button asChild className="w-full"><a href={editHref}><Pencil size={14} />{t("common.edit")}</a></Button>}
        meta={s ? [
          { label: t("col.type"), value: s.type },
          { label: t("col.country"), value: [s.city, s.country].filter(Boolean).join(", ") },
          { label: t("col.trn"), value: s.trn || "—" },
          { label: t("col.terms"), value: `${s.currency} · ${s.paymentTerms}` },
          { label: t("col.leadTime"), value: t("supplier.leadDays", { n: s.leadTimeDays }) },
          { label: t("col.categories"), value: s.categories.join(", ") },
        ] : []}
        tabs={s ? [
          { value: "overview", label: t("tab.overview"), content: <Overview s={s} /> },
          { value: "contacts", label: t("tab.contacts"), count: s.contacts.length, content: <Contacts s={s} /> },
          {
            value: "items", label: t("tab.items"), count: items.data?.count,
            content: items.isPending ? <div className="skeleton h-24" /> : !items.data?.count ? <p className="py-6 text-center text-sm text-muted-foreground">{t("supplier.noItems")}</p> : (
              <div className="desktop-table"><table>
                <thead><tr><th>{t("col.item")}</th><th>{t("col.supplierItemCode")}</th><th>{t("col.purchaseUom")}</th><th className="text-end">{t("col.lastPrice")}</th><th>{t("col.validTill")}</th><th /></tr></thead>
                <tbody>{items.data.results.map((m) => (
                  <tr key={m.id}>
                    <td><a className="order-link" href={`#${procurementPath("item-supplier-mapping", m.id)}`}>{m.itemCode}</a> <span className="text-muted-foreground">{m.itemName}</span></td>
                    <td>{m.supplierItemCode || "—"}</td>
                    <td>{m.purchaseUom}{m.conversion !== 1 && <span className="text-muted-foreground"> = {formatQty(m.conversion, m.baseUom)}</span>}</td>
                    <td className="text-end tabular-nums">{m.lastPriceMinor == null ? <HiddenValue /> : formatMoney(m.lastPriceMinor, m.currency)}</td>
                    <td>{m.expired ? <StatusChip status="Expired" label={t("mapping.expired")} /> : formatDate(m.validTill)}</td>
                    <td>{m.preferred && <Star size={13} className="fill-current text-[#432774]" aria-label={t("mapping.preferred")} />}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            ),
          },
          { value: "bank", label: t("tab.bank"), content: <BankTab s={s} /> },
          {
            value: "documents", label: t("tab.documents"), count: s.documents.length + s.attachments.length,
            content: (
              <div className="space-y-5">
                <SupplierDocs s={s} />
                <div>
                  <h3 className="proc-subhead">{t("att.title")}</h3>
                  <Attachments value={s.attachments} readOnly={!can("supplier.edit")} onAdd={(f) => files.add.mutateAsync(f)} onRemove={(a) => files.remove.mutateAsync(a)} />
                </div>
              </div>
            ),
          },
          { value: "performance", label: t("tab.performance"), content: <Performance s={s} showValue={can("price.view")} /> },
          { value: "activity", label: t("tab.activity"), content: <AuditTrail entries={s.activity} /> },
        ] : []}
        printView={s && (
          <PrintSheet title={t("print.supplier")} code={s.code} meta={[
            { label: t("col.supplier"), value: s.name }, { label: t("col.trn"), value: s.trn || "—" },
            { label: t("col.country"), value: s.country }, { label: t("col.terms"), value: `${s.currency} · ${s.paymentTerms}` },
            { label: t("col.status"), value: statusLabel(s.status) }, { label: t("col.leadTime"), value: t("supplier.leadDays", { n: s.leadTimeDays }) },
          ]}>
            <Contacts s={s} />
            <SupplierDocs s={s} />
          </PrintSheet>
        )}
      />
      {s && <StatusDialog s={s} open={statusOpen} onOpenChange={setStatusOpen} onConflict={() => setConflict(true)} />}
    </>
  );
}

export function HiddenValue() {
  return <span className="inline-flex items-center gap-1 text-muted-foreground" title={t("perm.hidden")}><Lock size={11} aria-hidden="true" /><span className="sr-only">{t("perm.hidden")}</span>•••</span>;
}

function Overview({ s }: { s: Supplier }) {
  const rows: [string, string][] = [
    [t("supplier.address"), s.address || "—"],
    [t("supplier.tradeLicence"), s.tradeLicenceNo ? `${s.tradeLicenceNo} · ${t("doc.expires", { date: formatDate(s.tradeLicenceExpiry) })}` : "—"],
    [t("supplier.createdBy"), `${formatDate(s.createdAt)}`],
    [t("supplier.updated"), formatDate(s.updatedAt)],
  ];
  return <dl className="proc-meta is-plain">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function Contacts({ s }: { s: Supplier }) {
  if (!s.contacts.length) return <p className="py-6 text-center text-sm text-muted-foreground">{t("supplier.noContacts")}</p>;
  return (
    <ul className="proc-contact-grid">
      {s.contacts.map((c) => (
        <li key={c.id}>
          <p className="font-medium">{c.name} {c.primary && <StatusChip status="Preferred" label={t("supplier.primary")} />}</p>
          <p className="text-[11px] text-muted-foreground">{c.role}</p>
          {c.email && <a className="order-link block" href={`mailto:${c.email}`}>{c.email}</a>}
          {c.phone && <a className="block text-[12px]" href={`tel:${c.phone.replace(/\s/g, "")}`} dir="ltr">{c.phone}</a>}
        </li>
      ))}
    </ul>
  );
}

function SupplierDocs({ s }: { s: Supplier }) {
  const docs = [...s.documents, ...(s.tradeLicenceNo ? [{ id: "tl", type: "Trade licence" as const, number: s.tradeLicenceNo, expiry: s.tradeLicenceExpiry, fileName: "" }] : [])]
    .filter((d, i, all) => all.findIndex((x) => x.type === d.type && x.number === d.number) === i);
  if (!docs.length) return <p className="py-6 text-center text-sm text-muted-foreground">{t("supplier.noDocs")}</p>;
  return (
    <div className="desktop-table"><table>
      <thead><tr><th>{t("col.docType")}</th><th>{t("col.number")}</th><th>{t("col.expiry")}</th><th>{t("col.status")}</th></tr></thead>
      <tbody>{docs.map((d) => {
        const days = daysUntil(d.expiry);
        return (
          <tr key={d.id}>
            <td>{d.type}</td><td>{d.number}</td><td>{formatDate(d.expiry)}</td>
            <td>{days < 0 ? <StatusChip status="Expired" label={t("doc.expiredAgo", { n: -days })} /> : days <= 30 ? <StatusChip status="Expiring" label={t("doc.expiresIn", { n: days })} /> : <StatusChip status="Active" label={t("doc.valid")} />}</td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

function BankTab({ s }: { s: Supplier }) {
  if (s.bankHidden || !s.bank) return <Banner tone="info"><span className="inline-flex items-center gap-2"><Lock size={14} />{t("perm.bank")}</span></Banner>;
  const b = s.bank;
  return (
    <dl className="proc-meta is-plain">
      {[[t("bank.name"), b.bankName], [t("bank.account"), b.accountName], [t("bank.iban"), b.iban], [t("bank.swift"), b.swift]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd dir="ltr">{v || "—"}</dd></div>)}
    </dl>
  );
}

function Performance({ s, showValue }: { s: Supplier; showValue: boolean }) {
  const p = s.performance;
  const stats = [
    { label: t("perf.onTime"), value: `${p.onTimePct}%`, tone: p.onTimePct >= 90 ? "good" : p.onTimePct >= 75 ? "mid" : "bad" },
    { label: t("perf.rejection"), value: `${p.rejectionPct}%`, tone: p.rejectionPct <= 1 ? "good" : p.rejectionPct <= 3 ? "mid" : "bad" },
    { label: t("perf.avgLead"), value: t("supplier.leadDays", { n: p.avgLeadDays }), tone: p.avgLeadDays <= s.leadTimeDays ? "good" : "mid" },
  ];
  return (
    <div className="space-y-5">
      <div className="proc-perf">
        {stats.map((x) => (
          <div key={x.label} className={`proc-perf-tile is-${x.tone}`}>
            <p className="text-[11px] text-muted-foreground">{x.label}</p>
            <p className="proc-kpi-value">{x.value}</p>
          </div>
        ))}
      </div>
      <h3 className="proc-subhead">{t("perf.history")}</h3>
      {p.poHistory.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">{t("perf.noHistory")}</p> : (
        <div className="desktop-table"><table>
          <thead><tr><th>{t("col.po")}</th><th>{t("col.date")}</th><th className="text-end">{t("col.value")}</th><th>{t("col.status")}</th></tr></thead>
          <tbody>{p.poHistory.map((po) => (
            <tr key={po.code}>
              <td className="order-link">{po.code}</td><td>{formatDate(po.date)}</td>
              <td className="text-end tabular-nums">{showValue ? formatMoney(po.valueMinor, po.currency) : <HiddenValue />}</td>
              <td><StatusChip status={po.status} /></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

function StatusDialog({ s, open, onOpenChange, onConflict }: { s: Supplier; open: boolean; onOpenChange: (o: boolean) => void; onConflict: () => void }) {
  const mutation = useSetSupplierStatus(s.id);
  const [status, setStatus] = useState<SupplierStatus>(s.status);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const needsReason = status !== "Active";
  const invalid = needsReason && reason.trim().length < 5;
  return (
    <Modal open={open} onOpenChange={(o) => { onOpenChange(o); if (o) { setStatus(s.status); setReason(""); setTouched(false); } }} title={t("supplier.changeStatus")} description={t("supplier.statusHelp")} sheet>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        setTouched(true);
        if (invalid || mutation.isPending) return;
        try {
          await mutation.mutateAsync({ status, reason, version: s.version });
          onOpenChange(false);
        } catch (err) {
          if (isConflict(err)) { onOpenChange(false); onConflict(); }
        }
      }}>
        <Field label={t("col.status")}>
          <select className="proc-select" value={status} onChange={(e) => setStatus(e.target.value as SupplierStatus)}>
            {supplierStatusSchema.options.map((x) => <option key={x} value={x}>{statusLabel(x)}</option>)}
          </select>
        </Field>
        {needsReason && (
          <Field label={t("supplier.statusReason")} required error={touched && invalid ? "v.reasonRequired" : undefined}>
            <textarea className="proc-input min-h-24 py-2" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {status === "Blacklisted" && <Banner tone="danger">{t("supplier.blacklistWarn")}</Banner>}
        {mutation.isError && !isConflict(mutation.error) && <Banner tone="danger">{tMsg(mutation.error.message)}</Banner>}
        <div className="proc-dialog-actions">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={mutation.isPending || status === s.status}>{t("common.save")}</Button>
        </div>
      </form>
    </Modal>
  );
}
