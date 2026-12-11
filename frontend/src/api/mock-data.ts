import type { ModuleOverview, Module } from "../types";

// Legacy module overview pages (Sales/Manufacturing/Stock/Accounting/HR/Reporting) only.
// The main Dashboard and header pop-ups read real data from ./dashboard.ts.
export const modules: Record<Exclude<Module, "Dashboard">, ModuleOverview> = {
  Sales: {
    description:
      "A clear view of every opportunity, from enquiry to confirmed order.",
    metrics: [
      {
        label: "Active opportunities",
        value: "48",
        detail: "Across your sales pipeline",
      },
      {
        label: "Pipeline value",
        value: "AED 4.28M",
        detail: "24 new enquiries",
      },
      {
        label: "Awaiting approval",
        value: "2",
        detail: "Quotations ready for review",
      },
    ],
    columns: ["Reference", "Client", "Opportunity", "Value", "Stage"],
    rows: [
      {
        id: "QT-1082",
        name: "Al Naboodah Group",
        detail: "Perimeter fencing · DIP expansion",
        value: "AED 428,000",
        status: "Quotation",
      },
      {
        id: "QT-1081",
        name: "ASGC Construction",
        detail: "Security gates · Site B",
        value: "AED 186,000",
        status: "Negotiation",
      },
      {
        id: "EN-1090",
        name: "Dubai Municipality",
        detail: "Gabion retaining wall",
        value: "AED 320,000",
        status: "Enquiry",
      },
      {
        id: "SO-1048",
        name: "ALEC Engineering",
        detail: "Geosynthetic lining · Phase 2",
        value: "AED 124,000",
        status: "Won",
      },
    ],
  },
  Manufacturing: {
    description:
      "Keep production moving, from material release to final quality checks.",
    metrics: [
      {
        label: "On the floor",
        value: "6 orders",
        detail: "5 on track · 1 behind",
      },
      { label: "Panels today", value: "86", detail: "Against a target of 100" },
      { label: "Quality pass rate", value: "98.4%", detail: "Last 14 days" },
    ],
    columns: ["Work order", "Client", "Product", "Quantity", "Status"],
    // Real work orders live under Production → Work Orders.
    rows: [],
  },
  Stock: {
    description:
      "Materials, finished goods, and everything needed for the next production run.",
    metrics: [
      {
        label: "Inventory value",
        value: "AED 1.86M",
        detail: "Across 3 storage locations",
      },
      {
        label: "Low-stock items",
        value: "1",
        detail: "Steel coils need replenishment",
      },
      { label: "Inbound deliveries", value: "3", detail: "Expected this week" },
    ],
    columns: ["SKU", "Material", "Specification", "Available", "Status"],
    rows: [
      {
        id: "RM-0101",
        name: "Galvanized steel wire",
        detail: "3.15 mm · Warehouse A",
        value: "12.5 tonnes",
        status: "Available",
      },
      {
        id: "RM-0102",
        name: "Steel coils",
        detail: "2 mm · Warehouse A",
        value: "0.8 tonnes",
        status: "Low stock",
      },
      {
        id: "FG-0204",
        name: "Welded mesh panels",
        detail: "2 × 2.5 m · Yard B",
        value: "640 pcs",
        status: "Available",
      },
      {
        id: "RM-0108",
        name: "HDPE geogrid rolls",
        detail: "40 kN · Warehouse C",
        value: "86 rolls",
        status: "Available",
      },
    ],
  },
  Accounting: {
    description: "Stay close to your cash, receivables, and supplier payments.",
    metrics: [
      {
        label: "Cash on hand",
        value: "AED 812,540",
        detail: "+AED 64,200 in 14 days",
      },
      {
        label: "Accounts receivable",
        value: "AED 426,800",
        detail: "12 open invoices",
      },
      {
        label: "Accounts payable",
        value: "AED 218,400",
        detail: "8 supplier invoices",
      },
    ],
    columns: ["Invoice", "Account", "Description", "Amount", "Status"],
    rows: [
      {
        id: "INV-2042",
        name: "Al Naboodah Group",
        detail: "Progress payment · Chain link fence",
        value: "AED 78,500",
        status: "Paid",
      },
      {
        id: "INV-2043",
        name: "ASGC Construction",
        detail: "Security gates · Final payment",
        value: "AED 124,600",
        status: "Due",
      },
      {
        id: "BILL-0918",
        name: "Emirates Steel",
        detail: "Galvanized steel coils",
        value: "AED 42,300",
        status: "Paid",
      },
    ],
  },
  HR: {
    description: "A connected view of the people behind your production.",
    metrics: [
      { label: "Team members", value: "84", detail: "Across 6 departments" },
      {
        label: "On shift today",
        value: "68",
        detail: "Day shift · 7:00 am – 5:00 pm",
      },
      {
        label: "Pending requests",
        value: "3",
        detail: "Leave requests to review",
      },
    ],
    columns: ["Employee", "Name", "Department", "Role", "Status"],
    rows: [
      {
        id: "EMP-001",
        name: "Faisal Ahmed",
        detail: "Management",
        value: "Workspace administrator",
        status: "On duty",
      },
      {
        id: "EMP-018",
        name: "Mohammed Ali",
        detail: "Manufacturing",
        value: "Production supervisor",
        status: "On duty",
      },
      {
        id: "EMP-024",
        name: "Sarah Thomas",
        detail: "Quality assurance",
        value: "QC engineer",
        status: "On duty",
      },
      {
        id: "EMP-042",
        name: "Omar Hassan",
        detail: "Logistics",
        value: "Dispatch coordinator",
        status: "On leave",
      },
    ],
  },
  Reporting: {
    description:
      "Turn operational performance into your next informed decision.",
    metrics: [
      {
        label: "Revenue year to date",
        value: "AED 14.28M",
        detail: "+18.6% vs last year",
      },
      {
        label: "On-time delivery",
        value: "91%",
        detail: "Down 2 pts from November",
      },
      { label: "Units produced", value: "28,460", detail: "Year to date" },
    ],
    columns: ["Report", "Name", "Period", "Format", "Status"],
    rows: [
      {
        id: "RPT-001",
        name: "Production performance",
        detail: "December 2026",
        value: "CSV",
        status: "Ready",
      },
      {
        id: "RPT-002",
        name: "Revenue & cost analysis",
        detail: "Year to date · 2026",
        value: "CSV",
        status: "Ready",
      },
      {
        id: "RPT-003",
        name: "Inventory valuation",
        detail: "December 2026",
        value: "CSV",
        status: "Ready",
      },
    ],
  },
};
