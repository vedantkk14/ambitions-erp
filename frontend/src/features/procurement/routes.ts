import { LayoutGrid, Truck, Link2, ShoppingBag, FileText, Mail, ShoppingCart, PackageCheck, ClipboardCheck, Warehouse } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { I18nKey } from "./i18n";

export interface ProcurementPage {
  slug: string;
  label: I18nKey;
  icon: LucideIcon;
}

export const PROCUREMENT_PAGES: ProcurementPage[] = [
  { slug: "dashboard", label: "nav.dashboard", icon: LayoutGrid },
  { slug: "suppliers", label: "nav.suppliers", icon: Truck },
  { slug: "item-supplier-mapping", label: "nav.mapping", icon: Link2 },
  { slug: "pending-purchase", label: "nav.pending", icon: ShoppingBag },
  { slug: "requisitions", label: "nav.requisitions", icon: FileText },
  { slug: "rfqs", label: "nav.rfqs", icon: Mail },
  { slug: "purchase-orders", label: "nav.orders", icon: ShoppingCart },
  { slug: "receiving", label: "nav.receiving", icon: PackageCheck },
  { slug: "inspection", label: "nav.inspection", icon: ClipboardCheck },
  { slug: "grn", label: "nav.grn", icon: Warehouse },
];

export const procurementPath = (slug: string, ...rest: string[]) => ["procurement", slug, ...rest].join("/");
