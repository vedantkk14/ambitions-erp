import {
  LayoutDashboard, Handshake, ShoppingCart, Warehouse, Factory, Database,
  Inbox, MessageSquare, FileText, ClipboardList, Boxes, Upload,
  LayoutGrid, Tags, Thermometer, Ruler, ListChecks, BriefcaseBusiness,
  ListTodo, Wrench, Globe, Map as MapIcon, Banknote, MapPin, Megaphone, History, Lock,
  Gauge, PackageCheck, Hammer, Tablet, AlertTriangle } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { PROCUREMENT_PAGES } from "../../features/procurement/routes";
import { t } from "../../features/procurement/i18n";

interface NavigationItem { label: string; path: string; icon: LucideIcon }
interface NavigationSection { label?: string; items: NavigationItem[] }
interface NavigationGroup { label: string; icon: LucideIcon; path?: string; sections: NavigationSection[] }

export const navigationGroups: NavigationGroup[] = [
  { label: "Dashboard", icon: LayoutDashboard, path: "Dashboard", sections: [] },
  { label: "CRM & Sales", icon: Handshake, sections: [{ items: [
    { label: "Enquiry Dashboard", path: "crm/enquiries", icon: Inbox },
    { label: "Client Enquiries", path: "crm/client-enquiries", icon: MessageSquare },
    { label: "Quotations", path: "crm/quotations", icon: FileText },
    { label: "Customer Orders", path: "crm/orders", icon: ClipboardList },
  ] }] },
  { label: "Procurement", icon: ShoppingCart, sections: [{
    items: PROCUREMENT_PAGES.map((p) => ({ label: t(p.label), path: `procurement/${p.slug}`, icon: p.icon })),
  }] },
  { label: "Inventory", icon: Warehouse, sections: [{ items: [
    { label: "Inventory Overview", path: "inventory/overview", icon: Boxes },
    { label: "Stock Ledger", path: "inventory/ledger", icon: History },
    { label: "Stock Locks", path: "inventory/locks", icon: Lock },
    { label: "Material Requests (temp)", path: "inventory/material-requests", icon: ListChecks },
    { label: "Import Inventory", path: "inventory/import", icon: Upload },
  ] }] },
  { label: "Production", icon: Factory, sections: [
    { label: "Overview", items: [
      { label: "Production Dashboard", path: "production/dashboard", icon: LayoutGrid },
    ] },
    { label: "Planning", items: [
      { label: "Production Requests", path: "production/requests", icon: ClipboardList },
      { label: "Work Orders", path: "production/work-orders", icon: ListTodo },
      { label: "Capacity", path: "production/capacity", icon: Gauge },
    ] },
    { label: "Shop Floor", items: [
      { label: "Material Requests", path: "production/material-requests", icon: PackageCheck },
      { label: "Job Cards", path: "production/job-cards", icon: Hammer },
      { label: "Shop-floor View", path: "production/shop-floor", icon: Tablet },
    ] },
    { label: "Quality", items: [
      { label: "QC Queue", path: "production/qc", icon: ListChecks },
      { label: "Rejections", path: "production/rejections", icon: AlertTriangle },
    ] },
    { label: "Setup", items: [
      ["Work Centres", "work-centres"], ["Machines", "machines"], ["Operators", "operators"],
      ["Shifts & Calendar", "shifts"], ["Reason Codes", "reason-codes"],
      ["Routings", "routings"], ["BOMs", "boms"],
    ].map(([label, slug]) => ({ label, path: `production/${slug}`, icon: Wrench })) },
  ] },
  { label: "Master Data", icon: Database, sections: [
    { label: "Material & Inventory Masters", items: [
      { label: "Items", path: "masters/items", icon: Tags },
      { label: "Storage Conditions", path: "masters/storage-conditions", icon: Thermometer },
      { label: "Units of Measurement", path: "masters/uoms", icon: Ruler },
    ] },
    { label: "Country, Location & Currency", items: [
      { label: "Country", path: "masters/countries", icon: Globe },
      { label: "State/County", path: "masters/states", icon: MapIcon },
      { label: "Currency", path: "masters/currencies", icon: Banknote },
      { label: "Location", path: "masters/locations", icon: MapPin },
    ] },
    { label: "CRM & Sales Masters", items: [
      { label: "Enquiry Statuses", path: "masters/enquiry-statuses", icon: ListChecks },
      { label: "Enquiry Sources", path: "masters/enquiry-sources", icon: Megaphone },
      { label: "Enquiry Sectors", path: "masters/enquiry-sectors", icon: BriefcaseBusiness },
      { label: "Scope of Work", path: "masters/scopes-of-work", icon: ListTodo },
      { label: "Job Types", path: "masters/job-types", icon: Wrench },
    ] },
  ] },
];

export function findNavigationPage(rawPath: string) {
  const path = rawPath.split("?")[0];
  const aliases: Record<string, string> = {
    Sales: "CRM & Sales", Manufacturing: "Production", Stock: "Inventory",
  };
  if (aliases[path]) return { label: path, group: aliases[path] };
  for (const group of navigationGroups) {
    if (group.path === path) return { label: group.label, group: group.label };
    for (const section of group.sections) {
      const item = section.items.find((page) => page.path === path);
      if (item) return { ...item, group: group.label, section: section.label };
    }
  }
  // Sub-routes (`procurement/suppliers/SUP-1/edit`) resolve to their nearest nav page.
  for (const group of navigationGroups) {
    for (const section of group.sections) {
      const item = section.items.find((page) => path.startsWith(`${page.path}/`));
      if (item) return { ...item, group: group.label, section: section.label };
    }
  }
  return undefined;
}
