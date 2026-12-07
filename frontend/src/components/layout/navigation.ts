import {
  LayoutDashboard, Handshake, ShoppingCart, Warehouse, Factory, Database,
  Inbox, MessageSquare, FileText, ClipboardList, Boxes, Upload,
  LayoutGrid, Tags, Layers, Thermometer, Ruler, ListChecks, BriefcaseBusiness,
  ListTodo, Wrench,
} from "lucide-react";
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
    { label: "Import Inventory", path: "inventory/import", icon: Upload },
  ] }] },
  { label: "Production", icon: Factory, sections: [{ items: [
    { label: "Production Dashboard", path: "production/dashboard", icon: LayoutGrid },
  ] }] },
  { label: "Master Data", icon: Database, sections: [
    { label: "Material & Inventory Masters", items: [
      { label: "Item Types", path: "masters/item-types", icon: Tags },
      { label: "Material Types", path: "masters/material-types", icon: Layers },
      { label: "Storage Conditions", path: "masters/storage-conditions", icon: Thermometer },
      { label: "Units of Measurement", path: "masters/units", icon: Ruler },
    ] },
    { label: "CRM & Sales Masters", items: [
      { label: "Enquiry Statuses", path: "masters/enquiry-statuses", icon: ListChecks },
      { label: "Enquiry Sectors", path: "masters/enquiry-sectors", icon: BriefcaseBusiness },
      { label: "Scope of Work", path: "masters/scope-of-work", icon: ListTodo },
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
