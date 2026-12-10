import { useCallback, useEffect, useRef, useState } from "react";
import { TopNav } from "./components/layout/TopNav";
import { PageHeader } from "./components/layout/PageHeader";
import {
  WorkspaceDialogs,
  type WorkspaceAction,
} from "./components/layout/WorkspaceDialogs";
import { DashboardPage } from "./pages/DashboardPage";
import { ModulePage } from "./pages/ModulePage";
import { AuthPage, publicAuthPath } from "./pages/AuthPage";
import { useAuth } from "./shared/auth/AuthProvider";
import { BrandedLoader, ProtectedRoute, RequirePermission } from "./shared/auth/ProtectedRoute";
import { SecurityPage } from "./shared/auth/SecurityPage";
import { go, safeNext } from "./shared/auth/api";
import type { Module, ProductionOrder } from "./types";
import { TooltipProvider } from "./components/ui/tooltip";
import { findNavigationPage } from "./components/layout/navigation";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { MasterLookupPage } from "./pages/MasterLookupPage";
import { EnquiriesModule } from "./pages/enquiries/EnquiriesModule";
import { EnquiryDashboardPage } from "./pages/enquiries/EnquiryDashboardPage";
import { ItemsPage } from "./pages/ItemsPage";
import { masterRegistry, isMasterKey, type MasterKey } from "./masters/registry";
import { ProcurementRouter } from "./features/procurement/ProcurementRouter";
import { InventoryRouter } from "./features/inventory/InventoryRouter";
import { ProductionDashboard } from "./features/production/ProductionDashboard";
import { QuotationsModule } from "./pages/quotations/QuotationsModule";
import { SalesOrdersModule } from "./pages/salesOrders/SalesOrdersModule";
import { Toaster } from "./components/ui/toast";
import { confirmLeave, guardHashChange, readHash } from "./lib/route";
const legacyModules: Module[] = [
    "Dashboard",
    "Sales",
    "Manufacturing",
    "Stock",
    "Accounting",
    "HR",
    "Reporting",
  ];
function getRoute(): string {
  try {
    if (window.location.pathname === "/account/security" && !window.location.hash) return "account/security";
    const route = readHash().path;
    if (route === "account/security") return route;
    if (route === "masters/units") return "masters/uoms";
    if (route.startsWith("masters/") && isMasterKey(route.slice(8))) return route;
    if (route === "procurement") return "procurement/dashboard";
    if (route === "inventory") return "inventory/overview";
    if (route === "production") return "production/dashboard";
    return findNavigationPage(route) || legacyModules.includes(route as Module) ? route : "Dashboard";
  } catch {
    return "Dashboard";
  }
}
export default function App() {
  const auth = useAuth();
  const [publicPath, setPublicPath] = useState(publicAuthPath);
  useEffect(() => {
    const update = () => setPublicPath(publicAuthPath());
    window.addEventListener("popstate", update);
    window.addEventListener("hashchange", update);
    return () => { window.removeEventListener("popstate", update); window.removeEventListener("hashchange", update); };
  }, []);
  useEffect(() => {
    if (auth.status === "authenticated" && publicPath === "/login") go(safeNext(new URLSearchParams(window.location.search).get("next")));
  }, [auth.status, publicPath]);
  if (auth.status === "loading") return <BrandedLoader />;
  if (publicPath) return <AuthPage key={publicPath} path={publicPath} />;
  return <ProtectedRoute><Workspace /></ProtectedRoute>;
}
function Workspace() {
  const [active, setActive] = useState<string>(getRoute);
  const [action, setAction] = useState<WorkspaceAction>(null);
  const [order, setOrder] = useState<ProductionOrder | null>(null);
  const activeRoute = useRef(active);
  activeRoute.current = active;
  useEffect(() => {
    document.documentElement.classList.remove("dark");
    try { localStorage.removeItem("ambitions-theme"); } catch { /* Storage may be disabled. */ }
  }, []);
  const navigate = useCallback((module: string) => {
    if (!confirmLeave()) return;
    setActive(module);
    window.location.hash = module;
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  const selectOrder = useCallback((o: ProductionOrder) => setOrder(o), []);
  useEffect(() => {
    const hash = () => {
      if (!guardHashChange()) return;
      const nextRoute = getRoute();
      setActive(nextRoute);
    };
    const keyboard = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "k") {
        event.preventDefault();
        setAction("search");
      }
    };
    window.addEventListener("hashchange", hash);
    window.addEventListener("keydown", keyboard);
    return () => {
      window.removeEventListener("hashchange", hash);
      window.removeEventListener("keydown", keyboard);
    };
  }, []);
  useEffect(() => {
    document.title = `${findNavigationPage(active)?.label ?? active} · Ambitions`;
  }, [active]);
  return (
    <TooltipProvider>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <TopNav
        active={active}
        onChange={navigate}
        onSearch={() => setAction("search")}
        onNotifications={() => setAction("notifications")}
        onProfile={() => setAction("profile")}
        onAdd={() => setAction("add")}
        onSettings={() => setAction("settings")}
        onHelp={() => setAction("help")}
      />
      <main id="main-content" className="main-content" tabIndex={-1}>
        <PageHeader active={findNavigationPage(active)?.label ?? active} group={findNavigationPage(active)?.group} onSchedule={() => setAction("schedule")} />
        {active === "Dashboard" ? (
          <DashboardPage
            onAction={setAction}
            onOrder={selectOrder}
            onNavigate={navigate}
          />
        ) : active === "masters/items" ? (
          <RequirePermission perm="catalog.item.view"><ItemsPage /></RequirePermission>
        ) : active.startsWith("masters/") && isMasterKey(active.slice(8)) ? (
          <RequirePermission perm={masterPermission(active.slice(8) as MasterKey)}><MasterLookupPage key={active} masterKey={active.slice(8) as MasterKey} /></RequirePermission>
        ) : active === "account/security" ? (
          <SecurityPage />
        ) : legacyModules.includes(active as Module) ? (
          <ModulePage key={active} module={active as Exclude<Module, "Dashboard">} onAction={setAction} />
        ) : active.startsWith("inventory/") ? (
          <InventoryRouter />
        ) : active === "production/dashboard" ? (
          <ProductionDashboard />
        ) : active.startsWith("procurement/") ? (
          <ProcurementRouter />
        ) : active === "crm/enquiries" ? (
          <RequirePermission perm="sales.enquiry.view"><EnquiryDashboardPage /></RequirePermission>
        ) : active === "crm/client-enquiries" || active.startsWith("crm/client-enquiries/") ? (
          <RequirePermission perm="sales.enquiry.view"><EnquiriesModule /></RequirePermission>
        ) : active === "crm/quotations" || active.startsWith("crm/quotations/") ? (
          <QuotationsModule />
        ) : active === "crm/orders" || active.startsWith("crm/orders/") ? (
          <SalesOrdersModule />
        ) : <PlaceholderPage title={findNavigationPage(active)?.label ?? active} />}
        <footer className="page-footer">
          <span>
            Ambitions Metal Products LLC{" "}
            <span className="mx-2 opacity-40">/</span> Made for what’s next.
          </span>
          <span className="flex items-center gap-2">
            <span className="small-status-dot" />
            Demo workspace
            <span className="hidden sm:inline">· All systems operational</span>
          </span>
        </footer>
      </main>
      <Toaster />
      <WorkspaceDialogs
        action={action}
        onClose={() => setAction(null)}
        order={order}
        onOrder={setOrder}
        onNavigate={navigate}
      />
    </TooltipProvider>
  );
}

function masterPermission(key: MasterKey): string {
  const model = { "item-types": "itemtype", "material-types": "materialtype", "storage-conditions": "storagecondition", uoms: "unitofmeasure", "enquiry-statuses": "enquirystatus", "enquiry-sources": "enquirysource", "enquiry-sectors": "enquirysector", "scopes-of-work": "scopeofwork", "job-types": "jobtype", countries: "country", states: "statecounty", currencies: "currency", locations: "location" }[key];
  return `${masterRegistry[key].module}.${model}.view`;
}
