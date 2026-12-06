import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  Columns3,
  Download,
  Plus,
  Search,
  X,
} from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/dialog";
import {
  EmptyState,
  MasterDataPageLayout,
  MasterDataToolbar,
  Pagination,
  RecordFormDrawer,
  ReusableDataTable,
  RowActions,
  StatusIndicator,
} from "../components/master-data/MasterDataComponents";
import { companyName } from "../types/item-type";
import type { MasterType } from "../types/material-type";
import { measurementCategories } from "../types/unit-of-measurement";
import "./item-types.css";

type FormValues = {
  name: string;
  code: string;
  description: string;
  storageInstructions: string;
  measurementCategory: string;
  decimalPrecision: string;
  referenceUnitId: string;
  conversionFactor: string;
  finishedProduct: boolean;
  active: boolean;
};
type DrawerState = {
  mode: "create" | "edit" | "view";
  record?: MasterType;
} | null;
const emptyForm: FormValues = {
  name: "",
  code: "",
  description: "",
  storageInstructions: "",
  measurementCategory: "",
  decimalPrecision: "",
  referenceUnitId: "",
  conversionFactor: "",
  finishedProduct: false,
  active: true,
};

function exportRecords(
  records: MasterType[],
  kind: "item" | "material" | "storage" | "unit",
) {
  const isItem = kind === "item";
  const escape = (value: string) => {
    const safe = /^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const rows = [
    [
      kind === "unit"
        ? "UOM Name"
        : isItem
          ? "Item Type Name"
          : kind === "storage"
            ? "Storage Condition Name"
            : "Material Type Name",
      "Code",
      ...(kind === "unit" ? ["Measurement Category", "Decimal Precision"] : []),
      "Description",
      ...(isItem ? ["Finished Product"] : []),
      "Status",
      "Company",
    ],
    ...records.map((r) => [
      r.name,
      r.code,
      ...(kind === "unit"
        ? [
            r.measurementCategory ?? "",
            r.decimalPrecision == null ? "" : String(r.decimalPrecision),
          ]
        : []),
      r.description,
      ...(isItem ? [r.finishedProduct ? "Yes" : "No"] : []),
      r.active ? "Active" : "Inactive",
      r.company,
    ]),
  ];
  const csv = rows.map((row) => row.map(escape).join(",")).join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = isItem
    ? "item-types.csv"
    : kind === "unit"
      ? "units-of-measurement.csv"
      : kind === "storage"
        ? "storage-conditions.csv"
        : "material-types.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MasterTypesPage({
  kind,
  records,
  onChange,
  onDirtyChange,
}: {
  kind: "item" | "material" | "storage" | "unit";
  records: MasterType[];
  onChange: Dispatch<SetStateAction<MasterType[]>>;
  onDirtyChange: (value: boolean) => void;
}) {
  const isItem = kind === "item";
  const isStorage = kind === "storage";
  const isUnit = kind === "unit";
  const singular = isUnit
    ? "Unit"
    : isItem
      ? "Item Type"
      : isStorage
        ? "Storage Condition"
        : "Material Type";
  const lower = singular.toLowerCase();
  const [search, setSearch] = useState("");
  const [finished, setFinished] = useState("all");
  const [status, setStatus] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [visibility, setVisibility] = useState<VisibilityState>({});
  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [form, setForm] = useState<FormValues>(emptyForm);
  const [initialForm, setInitialForm] = useState<FormValues>(emptyForm);
  const [errors, setErrors] = useState<
    Partial<
      Record<
        | "name"
        | "code"
        | "measurementCategory"
        | "decimalPrecision"
        | "referenceUnitId"
        | "conversionFactor",
        string
      >
    >
  >({});
  const [discardOpen, setDiscardOpen] = useState(false);
  const [deactivateRecord, setDeactivateRecord] = useState<MasterType | null>(
    null,
  );
  const [notice, setNotice] = useState("");
  const dirty =
    !!drawer &&
    drawer.mode !== "view" &&
    JSON.stringify(form) !== JSON.stringify(initialForm);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const filtered =
    search.trim() !== "" ||
    finished !== "all" ||
    status !== "all" ||
    categoryFilter !== "all";

  const clearFilters = () => {
    setSearch("");
    setFinished("all");
    setStatus("all");
    setCategoryFilter("all");
  };
  const openDrawer = useCallback(
    (mode: "create" | "edit" | "view", record?: MasterType) => {
      const values = record
        ? {
            name: record.name,
            code: record.code,
            description: record.description,
            storageInstructions: record.storageInstructions ?? "",
            measurementCategory: record.measurementCategory ?? "",
            decimalPrecision:
              record.decimalPrecision == null
                ? ""
                : String(record.decimalPrecision),
            referenceUnitId: record.referenceUnitId ?? "",
            conversionFactor:
              record.conversionFactor == null
                ? ""
                : String(record.conversionFactor),
            finishedProduct: record.finishedProduct ?? false,
            active: record.active,
          }
        : { ...emptyForm };
      setForm(values);
      setInitialForm(values);
      setErrors({});
      setDrawer({ mode, record });
    },
    [],
  );
  const closeDrawer = () => {
    if (dirty) setDiscardOpen(true);
    else setDrawer(null);
  };
  const toggle = useCallback(
    (record: MasterType) => {
      if (record.active) {
        setDeactivateRecord(record);
        return;
      }
      onChange((current) =>
        current.map((item) =>
          item.id === record.id ? { ...item, active: true } : item,
        ),
      );
      setNotice(`${record.name} activated.`);
    },
    [onChange],
  );

  const columns = useMemo<ColumnDef<MasterType>[]>(() => {
    const sortable =
      (label: string) =>
      ({
        column,
      }: {
        column: import("@tanstack/react-table").Column<MasterType, unknown>;
      }) => {
        const direction = column.getIsSorted();
        return (
          <button
            className="master-sort"
            onClick={column.getToggleSortingHandler()}
          >
            {label}
            {direction === "asc" ? (
              <ArrowUp size={13} />
            ) : direction === "desc" ? (
              <ArrowDown size={13} />
            ) : (
              <ArrowUpDown size={13} />
            )}
          </button>
        );
      };
    return [
      {
        accessorKey: "name",
        header: sortable(isUnit ? "UOM Name" : `${singular} Name`),
        cell: (info) => (
          <button
            className="item-name"
            onClick={() => openDrawer("view", info.row.original)}
          >
            {String(info.getValue())}
          </button>
        ),
      },
      {
        accessorKey: "code",
        header: sortable("Code"),
        cell: (info) =>
          info.getValue() ? (
            <span className="item-code">{String(info.getValue())}</span>
          ) : (
            <span className="item-empty-value">—</span>
          ),
      },
      ...(isUnit
        ? [
            {
              accessorKey: "measurementCategory",
              header: sortable("Measurement Category"),
              cell: (
                info: import("@tanstack/react-table").CellContext<
                  MasterType,
                  unknown
                >,
              ) =>
                info.getValue() || <span className="item-empty-value">—</span>,
            },
            {
              accessorKey: "decimalPrecision",
              header: sortable("Decimal Precision"),
              cell: (
                info: import("@tanstack/react-table").CellContext<
                  MasterType,
                  unknown
                >,
              ) =>
                info.getValue() == null ? (
                  <span className="item-empty-value">—</span>
                ) : (
                  String(info.getValue())
                ),
            },
          ]
        : []),
      {
        accessorKey: "description",
        header: sortable("Description"),
        cell: (info) => (
          <span
            className={
              info.getValue() ? "item-description" : "item-empty-value"
            }
          >
            {String(info.getValue() || "—")}
          </span>
        ),
      },
      ...(isItem
        ? [
            {
              accessorKey: "finishedProduct",
              header: sortable("Finished Product"),
              cell: (
                info: import("@tanstack/react-table").CellContext<
                  MasterType,
                  unknown
                >,
              ) => (
                <span className="item-boolean">
                  <span className={info.getValue() ? "yes" : ""} />
                  {info.getValue() ? "Yes" : "No"}
                </span>
              ),
            },
          ]
        : []),
      {
        accessorKey: "active",
        header: sortable("Status"),
        cell: (info) => <StatusIndicator active={Boolean(info.getValue())} />,
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableHiding: false,
        enableSorting: false,
        cell: (info) => (
          <RowActions
            name={info.row.original.name}
            active={info.row.original.active}
            onView={() => openDrawer("view", info.row.original)}
            onEdit={() => openDrawer("edit", info.row.original)}
            onToggle={() => toggle(info.row.original)}
          />
        ),
      },
    ];
  }, [openDrawer, toggle, isItem, isUnit, singular]);

  const displayed = useMemo(
    () =>
      records.filter((record) => {
        const query = search.trim().toLocaleLowerCase();
        return (
          record.company === companyName &&
          (!query ||
            [record.name, record.code, record.description].some((value) =>
              value.toLocaleLowerCase().includes(query),
            )) &&
          (finished === "all" ||
            Boolean(record.finishedProduct) === (finished === "yes")) &&
          (status === "all" || record.active === (status === "active")) &&
          (categoryFilter === "all" ||
            (categoryFilter === "unconfigured"
              ? !record.measurementCategory
              : record.measurementCategory === categoryFilter))
        );
      }),
    [records, search, finished, status, categoryFilter],
  );
  const table = useReactTable({
    data: displayed,
    columns,
    state: { sorting, columnVisibility: visibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setVisibility,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
    autoResetPageIndex: true,
  });

  function save(event: FormEvent) {
    event.preventDefault();
    const name = form.name.trim();
    const code = form.code.trim();
    const issues: typeof errors = {};
    if (!name) issues.name = `Enter ${isItem ? "an" : "a"} ${lower} name.`;
    else if (
      records.some(
        (item) =>
          item.id !== drawer?.record?.id &&
          item.company === companyName &&
          item.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase(),
      )
    )
      issues.name = `${isItem ? "An" : "A"} ${lower} with this name already exists for this company.`;
    if (
      code &&
      records.some(
        (item) =>
          item.id !== drawer?.record?.id &&
          item.company === companyName &&
          item.code.trim().toLocaleLowerCase() === code.toLocaleLowerCase(),
      )
    )
      issues.code = "This code is already in use for this company.";
    if (isUnit) {
      if (drawer?.mode === "create" && !form.measurementCategory)
        issues.measurementCategory = "Select a measurement category.";
      if (
        form.measurementCategory &&
        !measurementCategories.includes(
          form.measurementCategory as (typeof measurementCategories)[number],
        )
      )
        issues.measurementCategory = "Select a valid measurement category.";
      if (
        form.decimalPrecision !== "" &&
        (!/^\d+$/.test(form.decimalPrecision) ||
          Number(form.decimalPrecision) > 12)
      )
        issues.decimalPrecision = "Enter a whole number from 0 to 12.";
      if (
        drawer?.record &&
        records.some(
          (r) =>
            r.referenceUnitId === drawer.record?.id &&
            r.id !== drawer.record?.id &&
            r.measurementCategory !== (form.measurementCategory || null),
        )
      )
        issues.measurementCategory =
          "Other units reference this unit. Update their conversion settings before changing its category.";
      const reference = records.find(
        (r) =>
          r.id === form.referenceUnitId &&
          r.id !== drawer?.record?.id &&
          r.company === companyName,
      );
      if (
        form.referenceUnitId &&
        (!reference ||
          !form.measurementCategory ||
          reference.measurementCategory !== form.measurementCategory)
      )
        issues.referenceUnitId = "Select a compatible reference unit.";
      if (reference && drawer?.record) {
        const seen = new Set<string>();
        let current: MasterType | undefined = reference;
        while (current && !seen.has(current.id)) {
          if (current.id === drawer.record.id) {
            issues.referenceUnitId =
              "This reference would create a circular conversion.";
            break;
          }
          seen.add(current.id);
          current = records.find(
            (record) => record.id === current?.referenceUnitId,
          );
        }
      }
      if (!form.referenceUnitId && form.conversionFactor !== "")
        issues.referenceUnitId = "Select a reference unit for this factor.";
      if (
        form.referenceUnitId &&
        (form.conversionFactor.trim() === "" ||
          !Number.isFinite(Number(form.conversionFactor)) ||
          Number(form.conversionFactor) <= 0)
      )
        issues.conversionFactor = "Enter a positive conversion factor.";
    }
    setErrors(issues);
    if (Object.keys(issues).length) return;
    if (drawer?.mode === "edit" && drawer.record?.active && !form.active) {
      setDeactivateRecord({
        ...drawer.record,
        ...form,
        name,
        code,
        measurementCategory: form.measurementCategory || null,
        decimalPrecision:
          form.decimalPrecision === "" ? null : Number(form.decimalPrecision),
        conversionFactor: form.referenceUnitId
          ? Number(form.conversionFactor)
          : null,
      });
      return;
    }
    commit({ ...form, name, code });
  }
  function commit(values: FormValues) {
    const recordValues = isItem
      ? {
          name: values.name,
          code: values.code,
          description: values.description,
          finishedProduct: values.finishedProduct,
          active: values.active,
        }
      : isUnit
        ? {
            name: values.name,
            code: values.code,
            description: values.description,
            active: values.active,
            measurementCategory: values.measurementCategory || null,
            decimalPrecision:
              values.decimalPrecision === ""
                ? null
                : Number(values.decimalPrecision),
            referenceUnitId: values.referenceUnitId,
            conversionFactor: values.referenceUnitId
              ? Number(values.conversionFactor)
              : null,
          }
        : isStorage
          ? {
              name: values.name,
              code: values.code,
              description: values.description,
              storageInstructions: values.storageInstructions,
              active: values.active,
            }
          : {
              name: values.name,
              code: values.code,
              description: values.description,
              active: values.active,
            };
    if (drawer?.mode === "edit" && drawer.record) {
      const id = drawer.record.id;
      onChange((current) =>
        current.map((item) =>
          item.id === id ? { ...item, ...recordValues } : item,
        ),
      );
      setNotice(`${values.name} updated.`);
    } else {
      onChange((current) => [
        ...current,
        {
          ...recordValues,
          id: `item-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          company: companyName,
        },
      ]);
      setNotice(`${values.name} added.`);
    }
    setDrawer(null);
  }
  function confirmDeactivation() {
    if (!deactivateRecord) return;
    if (drawer?.mode === "edit" && drawer.record?.id === deactivateRecord.id)
      commit({
        name: deactivateRecord.name,
        code: deactivateRecord.code,
        description: deactivateRecord.description,
        storageInstructions: deactivateRecord.storageInstructions ?? "",
        measurementCategory: deactivateRecord.measurementCategory ?? "",
        decimalPrecision:
          deactivateRecord.decimalPrecision == null
            ? ""
            : String(deactivateRecord.decimalPrecision),
        referenceUnitId: deactivateRecord.referenceUnitId ?? "",
        conversionFactor:
          deactivateRecord.conversionFactor == null
            ? ""
            : String(deactivateRecord.conversionFactor),
        finishedProduct: deactivateRecord.finishedProduct ?? false,
        active: false,
      });
    else {
      onChange((current) =>
        current.map((item) =>
          item.id === deactivateRecord.id ? { ...item, active: false } : item,
        ),
      );
      setNotice(`${deactivateRecord.name} deactivated.`);
    }
    setDeactivateRecord(null);
  }

  const headings: Record<string, string> = {
    name: isUnit ? "UOM Name" : `${singular} Name`,
    code: "Code",
    description: "Description",
    finishedProduct: "Finished Product",
    measurementCategory: "Measurement Category",
    decimalPrecision: "Decimal Precision",
    active: "Status",
  };
  const normalizeSimilarity = (value: string) =>
    value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const terms = [form.name, form.code]
    .map(normalizeSimilarity)
    .filter((value) => value.length >= 2);
  const similarUnits =
    isUnit && drawer?.mode !== "view"
      ? records.filter(
          (record) =>
            record.company === companyName &&
            record.id !== drawer?.record?.id &&
            [record.name, record.code]
              .map(normalizeSimilarity)
              .some(
                (value) =>
                  value.length >= 2 &&
                  terms.some(
                    (term) => term.startsWith(value) || value.startsWith(term),
                  ),
              ),
        )
      : [];
  const referenceOptions =
    isUnit && form.measurementCategory
      ? records.filter(
          (record) =>
            record.company === companyName &&
            record.id !== drawer?.record?.id &&
            record.measurementCategory === form.measurementCategory &&
            (record.active || record.id === form.referenceUnitId),
        )
      : [];
  const selectedReference = records.find(
    (record) => record.id === form.referenceUnitId,
  );
  const validPrecision =
    /^\d+$/.test(form.decimalPrecision) && Number(form.decimalPrecision) <= 12;
  return (
    <MasterDataPageLayout
      title={isUnit ? "Units of Measurement" : `${singular}s`}
      description={
        isUnit
          ? "Manage standardized measurement units used across manufacturing and inventory."
          : isItem
            ? "Manage item classifications used across inventory and manufacturing."
            : isStorage
              ? "Define storage and handling requirements for inventory materials."
              : "Manage material classifications used across inventory, procurement and production."
      }
      actions={
        <Button className="master-primary" onClick={() => openDrawer("create")}>
          <Plus size={16} />
          Add {singular}
        </Button>
      }
    >
      {notice && (
        <div className="master-notice" role="status">
          {notice}
          <button
            aria-label="Dismiss notification"
            onClick={() => setNotice("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
      <section className="master-surface" aria-label={`${lower}s`}>
        <div className="master-context">
          <div>
            <h2>
              {isUnit
                ? "Units of measurement"
                : isItem
                  ? "Item types"
                  : isStorage
                    ? "Storage conditions"
                    : "Material types"}
            </h2>
            <p>
              Company <span aria-hidden="true">·</span>{" "}
              <strong>{companyName}</strong>
            </p>
          </div>
          <span className="master-total">{records.length} total</span>
        </div>
        <MasterDataToolbar>
          <label className="master-search">
            <Search size={16} />
            <input
              aria-label={`Search ${lower}s`}
              placeholder="Search name, code or description"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
              >
                <X size={15} />
              </button>
            )}
          </label>
          <div className="master-filters">
            {isUnit && (
              <label className="master-select">
                <span className="sr-only">Measurement Category filter</span>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <option value="all">Category: All</option>
                  <option value="unconfigured">Unconfigured</option>
                  {measurementCategories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} />
              </label>
            )}
            {isItem && (
              <label className="master-select">
                <span className="sr-only">Finished product filter</span>
                <select
                  value={finished}
                  onChange={(e) => setFinished(e.target.value)}
                >
                  <option value="all">Finished product: All</option>
                  <option value="yes">Finished product: Yes</option>
                  <option value="no">Finished product: No</option>
                </select>
                <ChevronDown size={14} />
              </label>
            )}
            <label className="master-select">
              <span className="sr-only">Status filter</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="all">Status: All</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
              <ChevronDown size={14} />
            </label>
            {filtered && (
              <button className="master-clear" onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>
          <div className="master-toolbar-actions">
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="master-tool-button"
                >
                  <Columns3 size={15} />
                  Columns
                  <ChevronDown size={13} />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={5}
                  className="dropdown-content master-action-menu"
                >
                  <DropdownMenu.Label className="master-menu-label">
                    Visible columns
                  </DropdownMenu.Label>
                  {table
                    .getAllLeafColumns()
                    .filter((c) => c.getCanHide())
                    .map((column) => (
                      <DropdownMenu.CheckboxItem
                        key={column.id}
                        className="dropdown-item master-column-item"
                        checked={column.getIsVisible()}
                        onCheckedChange={(value) =>
                          column.toggleVisibility(value === true)
                        }
                        onSelect={(event) => event.preventDefault()}
                      >
                        <span className="master-check">
                          <DropdownMenu.ItemIndicator>
                            ✓
                          </DropdownMenu.ItemIndicator>
                        </span>
                        {headings[column.id]}
                      </DropdownMenu.CheckboxItem>
                    ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
            <Button
              variant="outline"
              size="sm"
              className="master-tool-button"
              onClick={() =>
                exportRecords(
                  table.getSortedRowModel().rows.map((row) => row.original),
                  kind,
                )
              }
              disabled={!displayed.length}
            >
              <Download size={15} />
              Export CSV
            </Button>
          </div>
        </MasterDataToolbar>
        <ReusableDataTable
          table={table}
          empty={
            <EmptyState
              filtered={filtered}
              onClear={clearFilters}
              recordName={lower}
            />
          }
        />
        <Pagination table={table} />
      </section>
      <RecordFormDrawer
        open={!!drawer}
        title={
          drawer?.mode === "create"
            ? `Add ${singular}`
            : drawer?.mode === "edit"
              ? `Edit ${singular}`
              : `${singular} Details`
        }
        description={
          drawer?.mode === "view"
            ? `Review this ${lower} classification.`
            : `Configure a ${lower} classification for your company.`
        }
        onClose={closeDrawer}
      >
        <form className="master-drawer-form" onSubmit={save} noValidate>
          <div className="master-drawer-body">
            {isStorage && (
              <h3 className="master-section-heading">Basic Information</h3>
            )}
            <label className="master-field">
              <span>Company</span>
              <input value={companyName} readOnly aria-readonly="true" />
            </label>
            <label className="master-field">
              <span>
                {isUnit ? "UOM" : singular} Name <b aria-hidden="true">*</b>
              </span>
              <input
                value={form.name}
                onChange={(e) => {
                  setForm({ ...form, name: e.target.value });
                  setErrors({ ...errors, name: undefined });
                }}
                readOnly={drawer?.mode === "view"}
                aria-required="true"
                aria-invalid={!!errors.name}
                aria-describedby={errors.name ? "item-name-error" : undefined}
                placeholder="e.g. Raw Material"
              />
              {errors.name && (
                <span className="master-field-error" id="item-name-error">
                  {errors.name}
                </span>
              )}
            </label>
            <label className="master-field">
              <span>
                Code <small>Optional</small>
              </span>
              <input
                value={form.code}
                onChange={(e) => {
                  setForm({ ...form, code: e.target.value });
                  setErrors({ ...errors, code: undefined });
                }}
                readOnly={drawer?.mode === "view"}
                aria-invalid={!!errors.code}
                aria-describedby={errors.code ? "item-code-error" : undefined}
                placeholder="e.g. RM"
              />
              {errors.code && (
                <span className="master-field-error" id="item-code-error">
                  {errors.code}
                </span>
              )}
            </label>
            {isUnit && similarUnits.length > 0 && (
              <p className="master-similar" role="status">
                Similar names or codes found:{" "}
                {similarUnits.map((record) => record.name).join(", ")}. Review
                them before saving; similarity does not establish equivalence.
              </p>
            )}
            {isUnit && (
              <>
                <label className="master-field">
                  <span>
                    Measurement Category{" "}
                    {drawer?.mode === "create" && <b aria-hidden="true">*</b>}
                  </span>
                  <select
                    aria-label="Measurement Category"
                    value={form.measurementCategory}
                    disabled={drawer?.mode === "view"}
                    aria-required={drawer?.mode === "create"}
                    aria-invalid={!!errors.measurementCategory}
                    aria-describedby={
                      errors.measurementCategory
                        ? "unit-category-error"
                        : undefined
                    }
                    onChange={(e) => {
                      setForm({ ...form, measurementCategory: e.target.value });
                      setErrors({ ...errors, measurementCategory: undefined });
                    }}
                  >
                    <option value="">Unconfigured</option>
                    {measurementCategories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                  {errors.measurementCategory && (
                    <span
                      className="master-field-error"
                      id="unit-category-error"
                    >
                      {errors.measurementCategory}
                    </span>
                  )}
                </label>
                <label className="master-field">
                  <span>
                    Decimal Precision <small>Optional</small>
                  </span>
                  <input
                    aria-label="Decimal Precision"
                    type="number"
                    min="0"
                    max="12"
                    step="1"
                    value={form.decimalPrecision}
                    readOnly={drawer?.mode === "view"}
                    aria-invalid={!!errors.decimalPrecision}
                    aria-describedby={
                      errors.decimalPrecision
                        ? "unit-precision-help unit-precision-error"
                        : "unit-precision-help"
                    }
                    onChange={(e) => {
                      setForm({ ...form, decimalPrecision: e.target.value });
                      setErrors({ ...errors, decimalPrecision: undefined });
                    }}
                    placeholder="Unconfigured"
                  />
                  <span className="master-help" id="unit-precision-help">
                    Digits shown after the decimal point, from 0 to 12. For
                    example, precision 3 displays 12.500; precision 0 displays
                    25.
                  </span>
                  {errors.decimalPrecision && (
                    <span
                      className="master-field-error"
                      id="unit-precision-error"
                    >
                      {errors.decimalPrecision}
                    </span>
                  )}
                  <span className="master-preview" aria-live="polite">
                    Preview:{" "}
                    {validPrecision
                      ? new Intl.NumberFormat("en-AE", {
                          minimumFractionDigits: Number(form.decimalPrecision),
                          maximumFractionDigits: Number(form.decimalPrecision),
                        }).format(12.5)
                      : "Select a valid precision"}
                    {validPrecision && form.code.trim()
                      ? ` ${form.code.trim()}`
                      : ""}
                  </span>
                </label>
              </>
            )}
            <label className="master-field">
              <span>
                Description <small>Optional</small>
              </span>
              <textarea
                rows={3}
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
                readOnly={drawer?.mode === "view"}
                placeholder="Add a short description"
              />
            </label>
            {isStorage && (
              <section className="master-storage-instructions">
                <label className="master-field">
                  <span>
                    Storage Instructions <small>Optional</small>
                  </span>
                  {drawer?.mode === "view" && !form.storageInstructions ? (
                    <span className="master-instructions-empty">—</span>
                  ) : (
                    <textarea
                      rows={4}
                      value={form.storageInstructions}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          storageInstructions: e.target.value,
                        })
                      }
                      readOnly={drawer?.mode === "view"}
                      placeholder="Add warehouse handling guidelines"
                    />
                  )}
                </label>
              </section>
            )}
            {isItem && (
              <div className="master-option">
                <input
                  id="finished-product"
                  type="checkbox"
                  checked={form.finishedProduct}
                  disabled={drawer?.mode === "view"}
                  onChange={(e) =>
                    setForm({ ...form, finishedProduct: e.target.checked })
                  }
                />
                <label htmlFor="finished-product">
                  <strong>Finished product</strong>
                  <span>Classify items of this type as finished products.</span>
                </label>
              </div>
            )}
            <div className="master-option">
              <input
                id="active-status"
                type="checkbox"
                checked={form.active}
                disabled={drawer?.mode === "view"}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              <label htmlFor="active-status">
                <strong>Active status</strong>
                <span>Inactive types are retained for existing records.</span>
              </label>
            </div>
            {isUnit && (
              <details className="master-advanced">
                <summary>Advanced Settings</summary>
                <p className="master-help">
                  Optional conversion configuration for a unit in the same
                  category.
                </p>
                <label className="master-field">
                  <span>
                    Reference unit <small>Optional</small>
                  </span>
                  <select
                    aria-label="Reference unit"
                    value={form.referenceUnitId}
                    disabled={drawer?.mode === "view"}
                    aria-invalid={!!errors.referenceUnitId}
                    aria-describedby={
                      errors.referenceUnitId
                        ? "unit-reference-error"
                        : undefined
                    }
                    onChange={(e) => {
                      const value = e.target.value;
                      setForm({
                        ...form,
                        referenceUnitId: value,
                        conversionFactor: value ? form.conversionFactor : "",
                      });
                      setErrors({
                        ...errors,
                        referenceUnitId: undefined,
                        conversionFactor: undefined,
                      });
                    }}
                  >
                    <option value="">No reference unit</option>
                    {selectedReference &&
                      !referenceOptions.some(
                        (record) => record.id === selectedReference.id,
                      ) && (
                        <option value={selectedReference.id} disabled>
                          {selectedReference.name} (incompatible)
                        </option>
                      )}
                    {referenceOptions.map((record) => (
                      <option key={record.id} value={record.id}>
                        {record.name}
                        {record.code ? ` (${record.code})` : ""}
                        {!record.active ? " (inactive)" : ""}
                      </option>
                    ))}
                  </select>
                  {errors.referenceUnitId && (
                    <span
                      className="master-field-error"
                      id="unit-reference-error"
                    >
                      {errors.referenceUnitId}
                    </span>
                  )}
                </label>
                <label className="master-field">
                  <span>
                    Conversion factor <small>Optional</small>
                  </span>
                  <input
                    aria-label="Conversion factor"
                    type="number"
                    min="0"
                    step="any"
                    value={form.conversionFactor}
                    readOnly={drawer?.mode === "view"}
                    aria-invalid={!!errors.conversionFactor}
                    aria-describedby={
                      errors.conversionFactor ? "unit-factor-error" : undefined
                    }
                    onChange={(e) => {
                      setForm({ ...form, conversionFactor: e.target.value });
                      setErrors({ ...errors, conversionFactor: undefined });
                    }}
                    placeholder="e.g. 1000"
                  />
                  {errors.conversionFactor && (
                    <span className="master-field-error" id="unit-factor-error">
                      {errors.conversionFactor}
                    </span>
                  )}
                </label>
                {selectedReference &&
                  selectedReference.measurementCategory ===
                    form.measurementCategory &&
                  form.conversionFactor !== "" &&
                  Number.isFinite(Number(form.conversionFactor)) &&
                  Number(form.conversionFactor) > 0 && (
                    <p className="master-preview">
                      1 {form.name.trim() || "unit"} ={" "}
                      {new Intl.NumberFormat("en-AE", {
                        maximumFractionDigits: 12,
                      }).format(Number(form.conversionFactor))}{" "}
                      {selectedReference.name}
                    </p>
                  )}
              </details>
            )}
            {kind === "material" && drawer?.mode === "view" && (
              <section
                className="master-usage"
                aria-labelledby="related-usage-title"
              >
                <h3 id="related-usage-title">Related Usage</h3>
                <p>Inventory items and BOM records are not connected yet.</p>
              </section>
            )}
          </div>
          <div className="master-drawer-footer">
            {drawer?.mode === "view" ? (
              <>
                <Button type="button" variant="outline" onClick={closeDrawer}>
                  Close
                </Button>
                <Button
                  type="button"
                  onClick={(event) => {
                    event.preventDefault();
                    openDrawer("edit", drawer.record);
                  }}
                >
                  Edit {singular}
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={closeDrawer}>
                  Cancel
                </Button>
                <Button type="submit">Save {singular}</Button>
              </>
            )}
          </div>
        </form>
      </RecordFormDrawer>
      <Modal
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        title="Discard unsaved changes?"
        description={`Your changes to this ${lower} have not been saved.`}
      >
        <div className="master-confirm-actions">
          <Button variant="outline" onClick={() => setDiscardOpen(false)}>
            Keep editing
          </Button>
          <Button
            onClick={() => {
              setDiscardOpen(false);
              setDrawer(null);
            }}
          >
            Discard changes
          </Button>
        </div>
      </Modal>
      <Modal
        open={!!deactivateRecord}
        onOpenChange={(open) => {
          if (!open) setDeactivateRecord(null);
        }}
        title={`Deactivate ${lower}?`}
        description={`${deactivateRecord?.name ?? `This ${lower}`} will be marked inactive and retained for existing records.`}
      >
        <div className="master-confirm-actions">
          <Button variant="outline" onClick={() => setDeactivateRecord(null)}>
            Cancel
          </Button>
          <Button onClick={confirmDeactivation}>Deactivate</Button>
        </div>
      </Modal>
    </MasterDataPageLayout>
  );
}
