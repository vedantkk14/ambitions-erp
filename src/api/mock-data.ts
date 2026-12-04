import type {
  DashboardSummary,
  CashFlow,
  YearPerformance,
  Funnel,
  ProductionOrder,
  Notification,
  ModuleOverview,
  Module,
} from "../types";

export const summary: DashboardSummary = {
  user: "Faisal",
  floor: 6,
  onTrack: 5,
  behind: 1,
  dispatches: 3,
  quotations: 2,
  summary:
    "6 production orders on the floor, 3 dispatches on the road and 2 quotations awaiting approval, so far.",
  kpis: [
    {
      id: "revenue",
      label: "Revenue this month",
      value: "AED 1.24M",
      caption: "11 days in · on pace for AED 3.1M",
      description:
        "Revenue booked this month across fencing, gates, gabions, and geosynthetics. Current run rate is on pace for AED 3.1M.",
      module: "Accounting",
      variant: "dark",
      trend: "neutral",
      points: [12, 19, 17, 27, 24, 40, 48, 44, 53, 47, 45, 39, 43, 50].map(
        (value) => ({ value }),
      ),
    },
    {
      id: "panels",
      label: "Fence panels produced",
      value: "1,284",
      caption: "86 so far today",
      description:
        "Total fence panels produced in the last 14 days, with 86 completed so far today. Check manufacturing for current work orders.",
      module: "Manufacturing",
      variant: "blue",
      trend: "neutral",
      points: [20, 33, 24, 44, 31, 49, 33, 38, 26, 44, 29, 40, 21, 37].map(
        (value) => ({ value }),
      ),
    },
    {
      id: "orders",
      label: "Open order book",
      value: "AED 2.9M",
      caption: "18 orders confirmed or in production",
      description:
        "18 orders confirmed or in production. Follow their progress from confirmed sales order to final dispatch.",
      module: "Sales",
      variant: "default",
      trend: "positive",
      points: [12, 14, 13, 18, 16, 25, 23, 28, 25, 30, 29, 39, 38, 57].map(
        (value) => ({ value }),
      ),
    },
    {
      id: "delivery",
      label: "On-time delivery",
      value: "91%",
      caption: "Down 2 pts from November",
      description:
        "On-time delivery is down 2 percentage points from November. One active work order is delayed while material is replenished.",
      module: "Reporting",
      variant: "default",
      trend: "warning",
      points: [27, 38, 40, 30, 23, 32, 47, 51, 46, 35, 29, 33, 40, 35].map(
        (value) => ({ value }),
      ),
    },
  ],
  events: [
    {
      id: "e1",
      time: "08:15",
      position: 12,
      title: "Production started",
      detail: "WO-2048 · Chain link fence",
      color: "green",
    },
    {
      id: "e2",
      time: "08:50",
      position: 18,
      title: "Material received",
      detail: "12.5 tonnes · Galvanized wire",
      color: "blue",
    },
    {
      id: "e3",
      time: "09:10",
      position: 22,
      title: "QC completed",
      detail: "WO-2044 · Passed inspection",
      color: "gray",
    },
    {
      id: "e4",
      time: "09:35",
      position: 26,
      title: "Dispatch departed",
      detail: "DO-1082 · Al Naboodah",
      color: "orange",
    },
    {
      id: "e5",
      time: "10:05",
      position: 31,
      title: "Production started",
      detail: "WO-2049 · Welded mesh panels",
      color: "green",
    },
    {
      id: "e6",
      time: "10:35",
      position: 36,
      title: "QC check",
      detail: "WO-2046 · Gate assemblies",
      color: "blue",
    },
    {
      id: "e7",
      time: "11:00",
      position: 40,
      title: "Work order delayed",
      detail: "WO-2050 · Awaiting steel coils",
      color: "orange",
    },
  ],
};
export const cash: CashFlow = {
  balance: 812540,
  change: 64200,
  series: [14, 19, 22, 12, 25, 18, 29, 22, 15, 28, 12, 22, 21, 41].map(
    (n, i) => ({
      date: `Nov ${21 + i}`,
      incoming: n * 1100,
      outgoing: -[0, 0, 0, 17, 0, 0, 5, 13, 0, 4, 17, 0, 0, 0][i] * 1000,
    }),
  ),
};
export const year: YearPerformance = {
  revenue: 14280000,
  growth: "+18.6%",
  units: 28460,
  series: [
    ["Jan", 0.66, 0.4, 1460, 1700],
    ["Feb", 0.88, 0.54, 1760, 1800],
    ["Mar", 0.78, 0.49, 1640, 1900],
    ["Apr", 1.12, 0.65, 2140, 2100],
    ["May", 1.39, 0.78, 2580, 2300],
    ["Jun", 1.48, 0.82, 2670, 2400],
    ["Jul", 1.26, 0.74, 2490, 2500],
    ["Aug", 1.14, 0.68, 2360, 2600],
    ["Sep", 1.38, 0.76, 2720, 2700],
    ["Oct", 1.69, 0.96, 3080, 2800],
    ["Nov", 1.53, 0.89, 2960, 2900],
    ["Dec", 1.24, 0.72, 2600, 3000],
  ].map(([month, revenue, cost, units, target]) => ({
    month: month as string,
    revenue: (revenue as number) * 1e6,
    cost: (cost as number) * 1e6,
    units: units as number,
    target: target as number,
  })),
};
export const funnel: Funnel = [
  {
    stage: "Enquiry",
    count: 24,
    value: 4280000,
    percent: 100,
    color: "#667386",
  },
  {
    stage: "Quotation",
    count: 16,
    value: 3160000,
    percent: 74,
    color: "#8c9bad",
  },
  {
    stage: "Negotiation",
    count: 8,
    value: 1840000,
    percent: 48,
    color: "#aac9b8",
  },
  { stage: "Won", count: 6, value: 1240000, percent: 32, color: "#38875e" },
];
export const orders: ProductionOrder[] = [
  {
    id: "WO-2051",
    client: "Al Naboodah Group",
    initials: "AN",
    product: "Chain link fence · 2.4 m",
    quantity: "1,200 m",
    due: "2026-12-05",
    status: "In production",
  },
  {
    id: "WO-2050",
    client: "ASGC Construction",
    initials: "AS",
    product: "Welded mesh panels · 2 m",
    quantity: "480 pcs",
    due: "2026-12-04",
    status: "Delayed",
  },
  {
    id: "WO-2049",
    client: "Dubai Municipality",
    initials: "DM",
    product: "Gabion baskets · 2 × 1 m",
    quantity: "240 pcs",
    due: "2026-12-06",
    status: "In production",
  },
  {
    id: "WO-2048",
    client: "Khansaheb Civil Eng.",
    initials: "KC",
    product: "Security sliding gate · 8 m",
    quantity: "6 sets",
    due: "2026-12-05",
    status: "QC",
  },
  {
    id: "WO-2047",
    client: "ALEC Engineering",
    initials: "AE",
    product: "HDPE geogrid · 40 kN",
    quantity: "3,600 m²",
    due: "2026-12-03",
    status: "Dispatched",
  },
];
export const notifications: Notification[] = [
  {
    id: "n1",
    title: "A work order needs your attention",
    detail: "WO-2050 is awaiting steel coils. Dispatch may be affected.",
    time: "12 min ago",
    type: "warning",
  },
  {
    id: "n2",
    title: "Quality check completed",
    detail: "WO-2044 passed all checks and is ready for dispatch.",
    time: "38 min ago",
    type: "success",
  },
  {
    id: "n3",
    title: "Two quotations awaiting approval",
    detail: "Review the latest quotations in the sales pipeline.",
    time: "1 hour ago",
    type: "info",
  },
];
export const payments = [
  {
    id: "PAY-1088",
    name: "Al Naboodah Group",
    reference: "INV-2042 · Progress payment",
    amount: 78500,
    direction: "in",
    date: "2026-12-04",
    status: "Received",
  },
  {
    id: "PAY-1087",
    name: "Emirates Steel",
    reference: "PO-0918 · Galvanized steel coils",
    amount: 42300,
    direction: "out",
    date: "2026-12-03",
    status: "Paid",
  },
  {
    id: "PAY-1086",
    name: "Dubai Municipality",
    reference: "INV-2038 · Gabion supply",
    amount: 128000,
    direction: "in",
    date: "2026-12-02",
    status: "Received",
  },
];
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
    rows: orders.map((o) => ({
      id: o.id,
      name: o.client,
      detail: o.product,
      value: o.quantity,
      status: o.status,
    })),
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
