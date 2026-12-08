import type { ProductionEntity, ProductionField } from "./types";

const text = (
  key: string,
  label: string,
  required = false,
): ProductionField => ({ key, label, required });
const ref = (
  key: string,
  label: string,
  source: ProductionField["source"],
  required = false,
): ProductionField => ({ key, label, source, type: "select", required });
const number = (key: string, label: string, value = "0"): ProductionField => ({
  key,
  label,
  type: "number",
  default: value,
  required: true,
});
const bool = (key: string, label: string): ProductionField => ({
  key,
  label,
  type: "bool",
  default: false,
});
const choice = (
  key: string,
  label: string,
  values: string[],
): ProductionField => ({
  key,
  label,
  type: "select",
  options: values.map((value) => ({
    value,
    label: value.replaceAll("_", " "),
  })),
  required: true,
});
const named = [text("code", "Code", true), text("name", "Name", true)];
const engineering = [
  ref("item", "Manufactured item", "items", true),
  {
    key: "effective_from",
    label: "Effective from",
    type: "date",
  } as ProductionField,
  text("notes", "Notes"),
];
export const machineStatuses = [
  "AVAILABLE",
  "RUNNING",
  "IDLE",
  "BREAKDOWN",
  "MAINTENANCE",
  "RETIRED",
];
export const productionFields: Record<ProductionEntity, ProductionField[]> = {
  "work-centres": [
    ...named,
    text("description", "Description"),
    ref("wip_location", "WIP location", "locations"),
    ref("default_shift", "Default shift", "shifts"),
  ],
  machines: [
    ...named,
    ref("work_centre", "Work centre", "work-centres", true),
    choice("machine_type", "Machine type", [
      "WIRE_DRAWING",
      "WEAVING",
      "WELDING",
      "COATING",
      "CUTTING",
      "BENDING",
      "FABRICATION",
      "PACKING",
      "OTHER",
    ]),
    text("make", "Make"),
    text("model", "Model"),
    text("serial_no", "Serial number"),
    { key: "capacity_per_hour", label: "Capacity / hour", type: "number" },
    ref("capacity_uom", "Capacity UOM", "uoms"),
  ],
  operators: [
    text("employee_code", "Employee code", true),
    text("full_name", "Full name", true),
    text("phone", "Phone"),
    { key: "user", label: "Login user ID (optional)", type: "number" },
    ref("primary_work_centre", "Primary work centre", "work-centres", true),
    ref("shift", "Shift", "shifts", true),
    {
      ...ref("skills", "Skills (work centres)", "work-centres"),
      type: "multi",
      default: [],
    },
  ],
  shifts: [
    ...named,
    { key: "start_time", label: "Start time", type: "time", required: true },
    { key: "end_time", label: "End time", type: "time", required: true },
    number("break_minutes", "Break minutes", "30"),
  ],
  calendars: [
    {
      key: "working_weekdays",
      label: "Working weekdays",
      type: "multi",
      default: [0, 1, 2, 3, 4],
      options: [
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
        "Sunday",
      ].map((label, value) => ({ label, value })),
    },
    {
      ...ref("active_shifts", "Active shifts", "shifts"),
      type: "multi",
      default: [],
    },
  ],
  holidays: [
    { key: "date", label: "Date", type: "date", required: true },
    text("name", "Name", true),
  ],
  "reason-codes": [
    ...named,
    choice("category", "Category", [
      "SCRAP",
      "REWORK",
      "REJECTION",
      "DOWNTIME",
      "HOLD",
    ]),
    bool("requires_note", "Requires note"),
  ],
  routings: engineering,
  boms: [
    ...engineering,
    number("base_quantity", "Output base quantity", "1"),
    ref("base_uom", "Output UOM", "uoms", true),
    ref("routing", "Routing", "routings"),
  ],
  "routing-operations": [
    number("sequence", "Sequence (10, 20, 30...)", "10"),
    text("name", "Operation", true),
    ref("work_centre", "Work centre", "work-centres", true),
    ref("default_machine", "Default machine", "machines"),
    number("setup_minutes", "Setup minutes"),
    number("run_minutes_per_unit", "Run minutes / base unit", "1"),
    bool("is_qc_point", "QC point"),
    text("instructions", "Instructions"),
  ],
  "bom-lines": [
    number("sequence", "Sequence", "10"),
    ref("component", "Component", "components", true),
    number("quantity", "Quantity", "1"),
    ref("uom", "UOM", "uoms", true),
    number("scrap_pct", "Scrap %"),
    ref("operation_sequence", "Consumption operation", "operations"),
    text("notes", "Notes"),
  ],
};
export const productionLabels: Record<ProductionEntity, string> = {
  "work-centres": "Work Centres",
  machines: "Machines",
  operators: "Operators",
  shifts: "Shifts & Calendar",
  calendars: "Working Calendar",
  holidays: "Holidays",
  "reason-codes": "Reason Codes",
  routings: "Routings",
  "routing-operations": "Operations",
  boms: "BOMs",
  "bom-lines": "Components",
};
export const editCode = (entity: ProductionEntity) =>
  ["boms", "bom-lines"].includes(entity)
    ? "bom.edit"
    : ["routings", "routing-operations"].includes(entity)
      ? "routing.edit"
      : "production.masters.edit";
