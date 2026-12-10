import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/ui/button";
import { Sheet } from "../../components/ui/sheet";
import { Modal } from "../../components/ui/dialog";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import { StatusBadge } from "../../components/sales/ui";
import { MasterSelect } from "../../components/masters/MasterSelect";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { ApiError } from "../../shared/auth/api";
import { setLeaveGuard } from "../../lib/route";
import { useProductionPermissions } from "./useProductionPermissions";
import { useProductionLeaveGuard } from "./useProductionLeaveGuard";
import { engineeringApi, useMockProduction } from "./api/engineering";
import {
  editCode,
  machineStatuses,
  productionFields,
  productionLabels,
} from "./fields";
import type {
  ProductionEntity,
  ProductionField,
  ProductionRecord,
} from "./types";

type Values = Record<string, unknown>;
const listKey = (entity: ProductionEntity) => [
  "production-engineering",
  entity,
];
const title = (record: ProductionRecord) =>
  record.name ??
  record.full_name ??
  record.code ??
  record.employee_code ??
  (record.item
    ? `Item ${record.item} / revision ${record.revision}`
    : `#${record.id}`);
const useRows = (entity: ProductionEntity) =>
  useQuery({
    queryKey: listKey(entity),
    queryFn: () => engineeringApi.list(entity),
  });

function useReferences() {
  return useQuery({
    queryKey: ["production-engineering", "references"],
    queryFn: async () => {
      const [items, types, uoms] = await Promise.all([
        itemApi.list(),
        masterApi.list("item-types"),
        masterApi.list("uoms"),
      ]);
      return { items, types, uoms };
    },
  });
}

export function EngineeringPage({
  entity,
  parent,
  readOnly = false,
}: {
  entity: ProductionEntity;
  parent?: ProductionRecord;
  readOnly?: boolean;
}) {
  const { can } = useProductionPermissions();
  const client = useQueryClient();
  const list = useRows(entity);
  const refs = useReferences();
  const centres = useQuery({
    queryKey: listKey("work-centres"),
    queryFn: () => engineeringApi.list("work-centres"),
    enabled: entity === "routing-operations",
  });
  const machines = useQuery({
    queryKey: listKey("machines"),
    queryFn: () => engineeringApi.list("machines"),
    enabled: entity === "routing-operations",
  });
  const [search, setSearch] = useState("");
  const [active, setActive] = useState("active");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<ProductionRecord | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);
  const parentKey = entity === "bom-lines" ? "bom" : "routing";
  const rows = (list.data ?? []).filter(
    (r) =>
      (!parent || r[parentKey] === parent.id) &&
      (active === "all" || r.is_active === (active === "active")) &&
      (!status ||
        (entity === "reason-codes" ? r.category : r.status) === status) &&
      JSON.stringify(r).toLowerCase().includes(search.toLowerCase()),
  );
  const editable = can(editCode(entity)) && !readOnly;
  const engineering = entity === "boms" || entity === "routings";
  const extraColumns =
    entity === "routing-operations"
      ? [
          "Sequence",
          "Work centre",
          "Default machine",
          "Setup minutes",
          "Run minutes / base unit",
          "QC point",
        ]
      : entity === "bom-lines"
        ? ["Sequence", "Component", "Scrap %", "Operation"]
        : [];
  const details = (row: ProductionRecord): string[] =>
    entity === "routing-operations"
      ? [
          String(row.sequence),
          centres.data?.find((r) => r.id === row.work_centre)?.name ??
            String(row.work_centre),
          machines.data?.find((r) => r.id === row.default_machine)?.name ?? "—",
          String(row.setup_minutes),
          String(row.run_minutes_per_unit),
          row.is_qc_point ? "Yes" : "No",
        ]
      : [
          String(row.sequence),
          refs.data?.items.find((i) => i.id === row.component)?.code ??
            String(row.component),
          String(row.scrap_pct),
          String(row.operation_sequence ?? "—"),
        ];
  const formattedQuantity = (row: ProductionRecord) => {
    const unit = refs.data?.uoms.find((u) => u.id === row.uom);
    return `${Number(row.quantity).toLocaleString("en-AE", { minimumFractionDigits: Number(unit?.decimals ?? 4), maximumFractionDigits: Number(unit?.decimals ?? 4) })} ${unit?.code ?? ""}`;
  };

  const act = async (row: ProductionRecord, action: string) => {
    if (busyRef.current) return;
    if (action === "deactivate" && !window.confirm(`Deactivate ${title(row)}?`))
      return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await engineeringApi.action(entity, row, action, {}, crypto.randomUUID());
      await client.invalidateQueries({ queryKey: ["production-engineering"] });
      toast({ title: "Saved" });
    } catch (cause) {
      setError(cause as Error);
      toast({
        title: "Couldn’t save",
        description: (cause as Error).message,
        tone: "error",
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const label = (row: ProductionRecord) =>
    row.item
      ? `${refs.data?.items.find((i) => i.id === row.item)?.code ?? `Item ${row.item}`} / revision ${row.revision}`
      : title(row);
  return (
    <section className="dashboard-card min-w-0 space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{productionLabels[entity]}</h2>
        {editable && (
          <Button
            onClick={() => setEditing("new")}
            disabled={entity === "calendars" && !!list.data?.length}
          >
            Add{" "}
            {entity === "boms"
              ? "BOM"
              : entity === "routings"
                ? "routing"
                : "record"}
          </Button>
        )}
      </div>
      {useMockProduction && (
        <p className="text-xs text-muted-foreground">
          Demo records · explosion calculations require the backend
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <input
          className="q-input min-w-0 flex-1"
          aria-label="Search production"
          placeholder="Search…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="q-input"
          aria-label="Active filter"
          value={active}
          onChange={(e) => setActive(e.target.value)}
        >
          <option value="active">Active records</option>
          <option value="inactive">Inactive records</option>
          <option value="all">All records</option>
        </select>
        {(engineering ||
          entity === "machines" ||
          entity === "reason-codes") && (
          <select
            className="q-input"
            aria-label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            {(engineering
              ? ["DRAFT", "ACTIVE", "ARCHIVED"]
              : entity === "machines"
                ? machineStatuses
                : ["SCRAP", "REWORK", "REJECTION", "DOWNTIME", "HOLD"]
            ).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
      </div>
      {error && <ErrorBanner error={error} />}
      {list.isPending ? (
        <CardSkeleton />
      ) : list.isError ? (
        <DataState error onRetry={() => void list.refetch()} />
      ) : !rows.length ? (
        <DataState title="No records match. Add a record to get started." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="p-3">Record</th>
                <th className="p-3">Details</th>
                {extraColumns.map((column) => (
                  <th className="p-3" key={column}>
                    {column}
                  </th>
                ))}
                <th className="p-3">Status</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr className="border-b border-border" key={row.id}>
                  <td className="p-3">
                    <button
                      className="text-primary underline-offset-4 hover:underline"
                      onClick={() => setEditing(row)}
                    >
                      {row.code ?? row.employee_code ?? label(row)}
                    </button>
                  </td>
                  <td className="p-3">
                    {row.name ??
                      row.full_name ??
                      (row.quantity
                        ? formattedQuantity(row)
                        : row.item
                          ? label(row)
                          : `#${row.id}`)}
                  </td>
                  {extraColumns.length > 0 &&
                    details(row).map((value, index) => (
                      <td key={extraColumns[index]} className="p-3">
                        {value}
                      </td>
                    ))}
                  <td className="p-3">
                    <StatusBadge
                      label={
                        row.status ?? (row.is_active ? "Active" : "Inactive")
                      }
                      tone={row.is_active ? "green" : "muted"}
                    />
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-2">
                      {engineering ? (
                        <>
                          {row.status === "DRAFT" &&
                            row.is_active &&
                            can(
                              entity === "boms"
                                ? "bom.activate"
                                : "routing.activate",
                            ) && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => void act(row, "activate")}
                              >
                                Activate
                              </Button>
                            )}
                          {!row.is_active && editable && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void act(row, "restore")}
                            >
                              Restore draft
                            </Button>
                          )}
                          {editable && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void act(row, "copy")}
                            >
                              Copy
                            </Button>
                          )}
                        </>
                      ) : (
                        editable && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              void act(
                                row,
                                row.is_active ? "deactivate" : "activate",
                              )
                            }
                          >
                            {row.is_active ? "Deactivate" : "Activate"}
                          </Button>
                        )
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <RecordEditor
          key={`${entity}-${editing === "new" ? "new" : editing.id}`}
          entity={entity}
          record={editing === "new" ? null : editing}
          parent={parent}
          readOnly={readOnly}
          onClose={() => setEditing(null)}
          onReload={(row) => setEditing(row)}
        />
      )}
    </section>
  );
}

const fieldLabel = (key: string) =>
  key === "non_field_errors"
    ? null
    : key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Turns a DRF-style {field: [messages]} payload into plain reader-facing lines. */
function fieldMessages(details: unknown): string[] {
  if (details == null || typeof details !== "object") return [];
  return Object.entries(details as Record<string, unknown>).flatMap(([key, value]) => {
    const texts = (Array.isArray(value) ? value : [value]).map(String);
    const label = fieldLabel(key);
    return texts.map((text) => (label ? `${label}: ${text}` : text));
  });
}

function ErrorBanner({ error }: { error: Error }) {
  const messages =
    error instanceof ApiError ? fieldMessages(error.details) : [];
  return (
    <div
      role="alert"
      className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900"
    >
      <p>
        {error instanceof ApiError && error.code === "version_conflict"
          ? "This record changed. Reload before saving."
          : messages.length
            ? "Couldn’t save this record:"
            : error.message}
      </p>
      {messages.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {messages.map((text, index) => (
            <li key={index}>{text}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReferenceInput({
  field,
  value,
  values,
  onChange,
  disabled,
  parent,
}: {
  field: ProductionField;
  value: unknown;
  values: Values;
  onChange: (value: unknown) => void;
  disabled: boolean;
  parent?: ProductionRecord;
}) {
  const source = field.source!;
  const refs = useReferences();
  const productionSource = ![
    "uoms",
    "locations",
    "items",
    "components",
    "operations",
  ].includes(source);
  const entity = productionSource
    ? (source as ProductionEntity)
    : "routing-operations";
  const list = useQuery({
    queryKey: listKey(entity),
    queryFn: () => engineeringApi.list(entity),
    enabled: productionSource || source === "operations",
  });
  if (source === "uoms" || source === "locations")
    return (
      <MasterSelect
        masterKey={source}
        value={value ? Number(value) : null}
        onChange={(id) => onChange(id)}
        disabled={disabled}
        clearable={!field.required}
        label={field.label}
      />
    );
  let options: { value: number; label: string }[];
  if (source === "items" || source === "components")
    options = (refs.data?.items ?? [])
      .filter(
        (i) =>
          i.is_active &&
          (source !== "components" || i.id !== parent?.item) &&
          refs.data?.types.some(
            (t) =>
              t.id === i.item_type &&
              t.is_active &&
              t[source === "items" ? "can_produce" : "is_stocked"] === true,
          ),
      )
      .map((i) => ({ value: i.id, label: `${i.code} · ${i.name}` }));
  else
    options = (list.data ?? [])
      .filter(
        (r) =>
          (r.is_active || r.id === value) &&
          (source !== "machines" ||
            !values.work_centre ||
            r.work_centre === values.work_centre) &&
          (source !== "routings" || !values.item || r.item === values.item) &&
          (source !== "operations" || r.routing === parent?.routing),
      )
      .map((r) => ({
        value: source === "operations" ? Number(r.sequence) : r.id,
        label: `${r.code ?? r.sequence ?? `#${r.id}`} · ${title(r)}`,
      }));
  const failed =
    source === "items" || source === "components" ? refs.isError : list.isError;
  if (failed)
    return (
      <DataState
        error
        onRetry={() => {
          void list.refetch();
          void refs.refetch();
        }}
        title={`Couldn’t load ${field.label.toLowerCase()}`}
      />
    );
  return (
    <select
      className="q-input w-full"
      aria-label={field.label}
      multiple={field.type === "multi"}
      required={field.required}
      disabled={disabled}
      value={
        field.type === "multi"
          ? Array.isArray(value)
            ? value.map(String)
            : []
          : String(value ?? "")
      }
      onChange={(e) =>
        onChange(
          field.type === "multi"
            ? Array.from(e.target.selectedOptions, (o) => Number(o.value))
            : e.target.value
              ? Number(e.target.value)
              : null,
        )
      }
    >
      {field.type !== "multi" && <option value="">Select…</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function RecordEditor({
  entity,
  record,
  parent,
  onClose,
  onReload,
  readOnly,
}: {
  entity: ProductionEntity;
  record: ProductionRecord | null;
  parent?: ProductionRecord;
  onClose: () => void;
  onReload: (row: ProductionRecord) => void;
  readOnly: boolean;
}) {
  const { can } = useProductionPermissions();
  const client = useQueryClient();
  const fields = productionFields[entity];
  const initial = Object.fromEntries(
    fields.map((f) => [
      f.key,
      record?.[f.key] ??
        f.default ??
        (f.type === "bool" ? false : f.type === "multi" ? [] : ""),
    ]),
  );
  const [values, setValues] = useState<Values>(initial);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const submitKey = useRef(crypto.randomUUID());
  useEffect(() => {
    submitKey.current = crypto.randomUUID();
  }, [values]);
  const [error, setError] = useState<Error | null>(null);
  const locked =
    readOnly ||
    !can(editCode(entity)) ||
    ((entity === "boms" || entity === "routings") &&
      !!record &&
      record.status !== "DRAFT");
  const dirty = JSON.stringify(initial) !== JSON.stringify(values);
  useProductionLeaveGuard(dirty);
  const close = () => {
    if (!busy && (!dirty || window.confirm("Discard unsaved changes?")))
      onClose();
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current || locked) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const data: Values = {
      ...values,
      ...(record ? { version: record.version } : {}),
      ...(parent
        ? { [entity === "bom-lines" ? "bom" : "routing"]: parent.id }
        : {}),
    };
    for (const field of fields)
      if (
        data[field.key] === "" &&
        (field.source ||
          field.type === "date" ||
          field.key === "capacity_per_hour" ||
          field.key === "user")
      )
        data[field.key] = null;
    try {
      await engineeringApi.save(entity, data, record, submitKey.current);
      setLeaveGuard(null);
      await client.invalidateQueries({ queryKey: ["production-engineering"] });
      toast({ title: "Saved" });
      onClose();
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={`${record ? title(record) : "New record"} · ${productionLabels[entity]}`}
      className="sm:max-w-3xl"
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-5">
        {error && <ErrorBanner error={error} />}
        {record?.status && (
          <StatusBadge
            label={`${record.status}${record.revision ? ` · revision ${record.revision}` : ""}`}
            tone="blue"
          />
        )}
        <fieldset
          disabled={locked || busy}
          className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2"
        >
          {fields.map((field) => (
            <label key={field.key} className="min-w-0 space-y-2 text-sm">
              <span className="block font-medium">
                {field.label}
                {field.required ? " *" : ""}
              </span>
              {field.source ? (
                <ReferenceInput
                  field={field}
                  value={values[field.key]}
                  values={values}
                  onChange={(v) =>
                    setValues((old) => ({
                      ...old,
                      [field.key]: v,
                      ...(field.key === "work_centre"
                        ? { default_machine: null }
                        : {}),
                    }))
                  }
                  disabled={locked || busy}
                  parent={parent}
                />
              ) : field.type === "bool" ? (
                <input
                  type="checkbox"
                  checked={Boolean(values[field.key])}
                  onChange={(e) =>
                    setValues({ ...values, [field.key]: e.target.checked })
                  }
                />
              ) : field.options ? (
                <select
                  className="q-input w-full"
                  multiple={field.type === "multi"}
                  required={field.required}
                  value={
                    field.type === "multi"
                      ? (values[field.key] as number[]).map(String)
                      : String(values[field.key])
                  }
                  onChange={(e) =>
                    setValues({
                      ...values,
                      [field.key]:
                        field.type === "multi"
                          ? Array.from(e.target.selectedOptions, (o) =>
                              Number(o.value),
                            )
                          : e.target.value,
                    })
                  }
                >
                  {field.type !== "multi" && <option value="">Select…</option>}
                  {field.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="q-input w-full"
                  required={field.required}
                  type={field.type ?? "text"}
                  step={field.type === "number" ? "0.0001" : undefined}
                  value={String(values[field.key] ?? "")}
                  onChange={(e) =>
                    setValues({ ...values, [field.key]: e.target.value })
                  }
                />
              )}
            </label>
          ))}
        </fieldset>
        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={close}
            disabled={busy}
          >
            Close
          </Button>
          {!locked && (
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          )}
        </div>
      </form>
      {record && entity === "machines" && (
        <MachinePanel record={record} onUpdated={onReload} />
      )}
      {record && (entity === "boms" || entity === "routings") && (
        <div className="mt-6 space-y-5">
          <EngineeringPage
            entity={entity === "boms" ? "bom-lines" : "routing-operations"}
            parent={record}
            readOnly={locked}
          />
          {entity === "boms" && <BOMPreview record={record} />}
        </div>
      )}
    </Sheet>
  );
}

function MachinePanel({
  record,
  onUpdated,
}: {
  record: ProductionRecord;
  onUpdated: (record: ProductionRecord) => void;
}) {
  const { can } = useProductionPermissions();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const submitKey = useRef(crypto.randomUUID());
  useEffect(() => {
    submitKey.current = crypto.randomUUID();
  }, [to, reason, note]);
  const dirty = open && Boolean(to || reason || note);
  useProductionLeaveGuard(dirty);
  const close = (nextOpen: boolean) => {
    if (
      !submitting.current &&
      (nextOpen || !dirty || window.confirm("Discard the status change?"))
    )
      setOpen(nextOpen);
  };
  const [error, setError] = useState<Error | null>(null);
  const reasons = useRows("reason-codes");
  const timeline = useQuery({
    queryKey: ["production-engineering", "timeline", record.id],
    queryFn: () => engineeringApi.timeline(record.id),
    enabled: can("production.machines"),
  });
  const needsReason = ["BREAKDOWN", "MAINTENANCE"].includes(to);
  const needsNote =
    reasons.data?.find((r) => r.id === Number(reason))?.requires_note === true;
  const submit = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await engineeringApi.action(
        "machines",
        record,
        "change-status",
        { to, reason_code: reason ? Number(reason) : null, note },
        submitKey.current,
      );
      onUpdated(updated);
      await client.invalidateQueries({ queryKey: ["production-engineering"] });
      setOpen(false);
      setTo("");
      setReason("");
      setNote("");
      toast({ title: "Machine status changed" });
    } catch (cause) {
      setError(cause as Error);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="mt-6 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">Status timeline</h3>
        {can("production.masters.edit") && (
          <Button
            onClick={() => setOpen(true)}
            disabled={record.status === "RETIRED"}
          >
            Change status
          </Button>
        )}
      </div>
      {timeline.isPending ? (
        <CardSkeleton />
      ) : timeline.isError ? (
        <DataState error onRetry={() => void timeline.refetch()} />
      ) : !timeline.data?.length ? (
        <DataState title="No status changes recorded." />
      ) : (
        <ol className="space-y-3">
          {timeline.data.map((log) => (
            <li key={log.id} className="rounded-lg border p-3 text-sm">
              {log.from_status} → {log.to_status}
              <p className="text-muted-foreground">
                {new Date(log.started_at).toLocaleString("en-AE", {
                  timeZone: "Asia/Dubai",
                })}{" "}
                · {log.note}
              </p>
            </li>
          ))}
        </ol>
      )}
      <Modal open={open} onOpenChange={close} title="Change machine status">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {error && <ErrorBanner error={error} />}
          <label className="block text-sm">
            Status
            <select
              className="q-input mt-2 w-full"
              required
              value={to}
              onChange={(e) => setTo(e.target.value)}
            >
              <option value="">Choose status</option>
              {machineStatuses
                .filter((s) => s !== record.status)
                .map((s) => (
                  <option key={s}>{s}</option>
                ))}
            </select>
          </label>
          {needsReason && (
            <label className="block text-sm">
              Downtime reason
              <select
                className="q-input mt-2 w-full"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              >
                <option value="">Choose reason</option>
                {reasons.data
                  ?.filter((r) => r.is_active && r.category === "DOWNTIME")
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label className="block text-sm">
            Note
            <input
              className="q-input mt-2 w-full"
              required={needsNote}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Change status"}
          </Button>
        </form>
      </Modal>
    </div>
  );
}

function BOMPreview({ record }: { record: ProductionRecord }) {
  const refs = useReferences();
  const [tab, setTab] = useState("explosion");
  const [quantity, setQuantity] = useState("1");
  const [uom, setUom] = useState<number | null>(record.base_uom ?? null);
  const [multi, setMulti] = useState(false);
  const [request, setRequest] = useState<{
    quantity: string;
    uom_id: number | null;
    multi_level: boolean;
  } | null>(null);
  const explosion = useQuery({
    queryKey: ["production-engineering", "explosion", record.id, request],
    queryFn: () => engineeringApi.explode(record, request!),
    enabled: !!request && tab === "explosion",
  });
  const where = useQuery({
    queryKey: ["production-engineering", "where-used", record.id],
    queryFn: () => engineeringApi.whereUsed(record.id),
    enabled: tab === "where",
  });
  return (
    <section className="space-y-4">
      <div className="flex gap-2">
        <Button
          variant={tab === "explosion" ? "default" : "outline"}
          onClick={() => setTab("explosion")}
        >
          Explosion preview
        </Button>
        <Button
          variant={tab === "where" ? "default" : "outline"}
          onClick={() => setTab("where")}
        >
          Where used
        </Button>
      </div>
      {tab === "where" ? (
        where.isPending ? (
          <CardSkeleton />
        ) : where.isError ? (
          <DataState error onRetry={() => void where.refetch()} />
        ) : where.data?.length ? (
          <ul className="space-y-2 text-sm">
            {where.data.map((r) => (
              <li key={r.id}>
                BOM #{r.bom} · component line {r.sequence}
              </li>
            ))}
          </ul>
        ) : (
          <DataState title="Not used in another BOM." />
        )
      ) : (
        <>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setRequest({ quantity, uom_id: uom, multi_level: multi });
            }}
          >
            <label className="text-sm">
              Quantity
              <input
                className="q-input mt-2 w-full"
                type="number"
                min="0.0001"
                step="0.0001"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </label>
            <div className="min-w-36 flex-1">
              <MasterSelect
                masterKey="uoms"
                value={uom}
                onChange={setUom}
                label="Preview UOM"
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={multi}
                onChange={(e) => setMulti(e.target.checked)}
              />
              Multi-level
            </label>
            <Button type="submit" disabled={explosion.isFetching || !uom}>
              Preview
            </Button>
          </form>
          {explosion.isFetching ? (
            <CardSkeleton />
          ) : explosion.isError ? (
            <DataState
              error
              title={explosion.error.message}
              onRetry={() => void explosion.refetch()}
            />
          ) : (
            explosion.data &&
            (explosion.data.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th>Component</th>
                      <th>Required</th>
                      <th>UOM</th>
                      <th>Operation</th>
                      <th>Level / path</th>
                    </tr>
                  </thead>
                  <tbody>
                    {explosion.data.map((r, i) => {
                      const unit = refs.data?.uoms.find(
                        (u) => u.id === r.uom_id,
                      );
                      return (
                        <tr key={i}>
                          <td className="p-2">{r.item_code}</td>
                          <td className="p-2 text-right tabular-nums">
                            {Number(r.qty_base).toLocaleString("en-AE", {
                              minimumFractionDigits: Number(
                                unit?.decimals ?? 4,
                              ),
                              maximumFractionDigits: Number(
                                unit?.decimals ?? 4,
                              ),
                            })}
                          </td>
                          <td className="p-2">{unit?.code ?? r.uom_id}</td>
                          <td className="p-2">{r.operation_sequence ?? "—"}</td>
                          <td className="p-2">
                            {r.level} / {r.path.join(" → ")}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <DataState />
            ))
          )}
        </>
      )}
    </section>
  );
}
