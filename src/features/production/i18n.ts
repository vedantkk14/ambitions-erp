import { createI18n } from "../../lib/i18n";

/** Production strings (English). Keys are type-checked; add locales with the same keys. */
const en = {
  "prd.description": "Live output, machines and work orders across the Dubai Investment Park plant.",
  "prd.tv": "Shop-floor TV", "prd.print": "Print report", "prd.exportCsv": "Export CSV", "prd.soon": "Coming soon",
  "prd.retry": "Try again", "prd.error": "We couldn’t load this widget.",
  /* filters */
  "prd.f.label": "Dashboard filters", "prd.f.date": "Date", "prd.f.shift": "Shift", "prd.f.line": "Line", "prd.f.family": "Product family",
  "prd.f.from": "From", "prd.f.to": "To", "prd.f.allShifts": "All shifts", "prd.f.allLines": "All lines", "prd.f.allFamilies": "All families",
  "prd.f.reset": "Reset filters", "prd.f.apply": "Show results", "prd.f.more": "{n} more",
  "prd.range.today": "Today", "prd.range.yesterday": "Yesterday", "prd.range.week": "This week", "prd.range.month": "This month", "prd.range.custom": "Custom",
  "prd.shift.day": "Day", "prd.shift.night": "Night", "prd.shift.dayHours": "Day · 07:00–19:00", "prd.shift.nightHours": "Night · 19:00–07:00",
  "prd.fam.wire": "Wire", "prd.fam.coating": "Coating", "prd.fam.chainlink": "Chain link", "prd.fam.mesh": "Welded mesh", "prd.fam.palisade": "Palisade", "prd.fam.gabion": "Gabion",
  "prd.updated": "Last updated {time}", "prd.refresh": "Refresh", "prd.autoRefresh": "Refreshes every minute while this tab is visible",
  "prd.stale": "Data may be outdated — last data received {time}.",
  "prd.closed.friday": "The plant is closed on Fridays.",
  "prd.closed.no_shift": "No shift is running in this selection.",
  "prd.closed.title": "No production scheduled",
  "prd.noData": "No data for this selection", "prd.supervisorDefault": "Showing your line and shift by default.",
  /* KPIs */
  "prd.kpi.output": "Output vs plan", "prd.kpi.oee": "OEE", "prd.kpi.ontime": "On-time WOs", "prd.kpi.scrap": "Scrap rate",
  "prd.kpi.running": "Machines running", "prd.kpi.behind": "WOs behind schedule",
  "prd.kpi.ofPlan": "{pct} of plan", "prd.kpi.ape": "A {a} · P {p} · Q {q}", "prd.kpi.completed": "{n} of {total} completed on time",
  "prd.kpi.rejected": "{kg} rejected", "prd.kpi.stopped": "{n} stopped now", "prd.kpi.behindCaption": "At risk or late, now",
  "prd.kpi.vs": "{d} vs {period}", "prd.kpi.noCompare": "No comparison",
  "prd.period.today": "yesterday", "prd.period.yesterday": "day before", "prd.period.week": "last week", "prd.period.month": "last month", "prd.period.custom": "prior period",
  "prd.period.now": "this time yesterday",
  /* chart */
  "prd.chart.title": "Production vs plan", "prd.chart.actual": "Actual (good output)", "prd.chart.plan": "Plan",
  "prd.chart.kg": "kg", "prd.chart.hourly": "Hourly · kg", "prd.chart.daily": "Daily · kg", "prd.chart.shiftChange": "Night shift",
  "prd.chart.closed": "Closed", "prd.chart.future": "Not started", "prd.chart.label": "Bar chart of actual output against plan, in kilograms.",
  "prd.chart.attain": "Attainment",
  /* machines */
  "prd.m.title": "Machine status", "prd.m.all": "All", "prd.m.stopped": "Not running",
  "prd.m.state.running": "Running", "prd.m.state.idle": "Idle", "prd.m.state.down": "Down", "prd.m.state.setup": "Setup", "prd.m.state.maintenance": "Maintenance",
  "prd.m.offShift": "Off shift", "prd.m.noSignal": "No signal", "prd.m.noSignalHint": "Last signal {time} — check the PLC connection.",
  "prd.m.inState": "{state} for {dur}", "prd.m.speed": "{speed} {unit}/h", "prd.m.noWo": "No work order on this machine",
  "prd.m.timeline": "Today’s timeline", "prd.m.stops": "Stops today", "prd.m.noStops": "No stops recorded today.", "prd.m.ongoing": "ongoing",
  "prd.m.today": "Today’s output", "prd.m.history": "Machine history", "prd.m.empty": "No machines match these filters.",
  "prd.reason.wire_break": "Wire break", "prd.reason.die_change": "Die change", "prd.reason.material_shortage": "Material shortage",
  "prd.reason.mechanical": "Mechanical failure", "prd.reason.electrical": "Electrical fault", "prd.reason.no_operator": "No operator",
  "prd.reason.quality_hold": "Quality hold", "prd.reason.power_dip": "Power dip", "prd.reason.changeover": "Changeover",
  "prd.reason.planned_maintenance": "Planned maintenance", "prd.reason.off_shift": "Off shift", "prd.reason.waiting": "Waiting / idle", "prd.reason.other": "Other",
  "prd.reason.coating_thickness": "Coating thickness", "prd.reason.weld_failure": "Weld failure", "prd.reason.dimension": "Out of tolerance",
  "prd.reason.surface_damage": "Surface damage", "prd.reason.bare_spots": "Bare spots", "prd.reason.punch_misalignment": "Punch misalignment", "prd.reason.packaging": "Packaging damage",
  /* work orders */
  "prd.wo.title": "Work orders", "prd.wo.live": "Live · not affected by the date filter",
  "prd.wo.tab.inprogress": "In progress", "prd.wo.tab.atrisk": "At risk", "prd.wo.tab.onhold": "On hold", "prd.wo.tab.due": "Due today",
  "prd.wo.col.wo": "WO", "prd.wo.col.product": "Product", "prd.wo.col.line": "Line", "prd.wo.col.progress": "Progress", "prd.wo.col.due": "Due",
  "prd.wo.col.status": "Status", "prd.wo.col.risk": "Risk", "prd.wo.col.material": "Material", "prd.wo.col.value": "Value (AED)", "prd.wo.col.customer": "Customer / SO",
  "prd.wo.status.planned": "Planned", "prd.wo.status.released": "Released", "prd.wo.status.in_progress": "In progress", "prd.wo.status.on_hold": "On hold",
  "prd.wo.status.qc": "QC", "prd.wo.status.completed": "Completed",
  "prd.risk.on_track": "On track", "prd.risk.at_risk": "At risk", "prd.risk.late": "Late",
  "prd.wo.matReady": "Material ready", "prd.wo.matNotReady": "Material not ready", "prd.wo.empty": "No work orders in this view.",
  "prd.wo.overrun": "+{pct} over plan", "prd.wo.eta": "Projected finish", "prd.wo.rate": "Current rate", "prd.wo.start": "Started",
  "prd.wo.planned": "Planned", "prd.wo.produced": "Produced (good)", "prd.wo.rejected": "Rejected", "prd.wo.hourly": "Hourly output (last 24 h)",
  "prd.wo.rejections": "Rejections", "prd.wo.noRejections": "No rejections recorded.", "prd.wo.scrapCost": "Scrap cost", "prd.wo.open": "Open work order",
  "prd.wo.noEta": "No current rate",
  /* losses */
  "prd.loss.title": "Losses", "prd.loss.downtime": "Downtime by reason", "prd.loss.scrap": "Scrap by reason",
  "prd.loss.minutes": "Minutes", "prd.loss.kg": "kg", "prd.loss.share": "Share", "prd.loss.cum": "Cumulative",
  "prd.loss.totalDown": "{dur} lost", "prd.loss.totalScrap": "{kg} · {pct} of output", "prd.loss.cost": "≈ {aed} material",
  "prd.loss.none": "No losses recorded for this selection.",
  /* attention */
  "prd.att.title": "Needs attention", "prd.att.none": "All clear — nothing needs attention.",
  "prd.att.high": "High", "prd.att.medium": "Medium", "prd.att.low": "Low",
  "prd.att.machine_down": "{machine} down — {reason}", "prd.att.wo_late": "{wo} is past due on {line}",
  "prd.att.material": "{wo}: material not ready ({line})", "prd.att.qc_hold": "{wo} waiting for QC — {product}",
  "prd.att.shift_below": "{shift} shift at {pct}% of plan", "prd.att.shiftCurrent": "so far",
  "prd.att.view": "View", "prd.att.request": "Request material", "prd.att.ago": "{dur} ago", "prd.att.in": "in {dur}",
  /* TV */
  "prd.tv.title": "Shop floor", "prd.tv.exit": "Exit (Esc)", "prd.tv.late": "Late work orders", "prd.tv.noLate": "No late work orders.",
  "prd.tv.section": "Section {n} of {total}", "prd.tv.pause": "Pause rotation", "prd.tv.play": "Resume rotation",
  /* print */
  "prd.print.title": "Daily production report", "prd.print.generated": "Generated {time} GST by {user}",
  "prd.print.byLine": "Output by line", "prd.print.plannedKg": "Plan (kg)", "prd.print.actualKg": "Good output (kg)", "prd.print.attain": "Attainment",
  "prd.print.state": "State now",
  /* dev */
  "prd.dev.fail": "Fail the Losses widget (500)", "prd.dev.stale": "Simulate stale data (6 min)", "prd.dev.friday": "Jump to Friday (plant closed)",
} as const;

export type I18nKey = keyof typeof en;
export const { t } = createI18n(en);
