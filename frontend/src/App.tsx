import { useCallback, useEffect, useRef, useState } from "react";
import { TopNav } from "./components/layout/TopNav";
import { PageHeader } from "./components/layout/PageHeader";
import {
  WorkspaceDialogs,
  type WorkspaceAction,
} from "./components/layout/WorkspaceDialogs";
import { DashboardPage } from "./pages/DashboardPage";
import { ModulePage } from "./pages/ModulePage";
import { AuthPage, getAuthMode } from "./pages/AuthPage";
import type { Module, ProductionOrder } from "./types";
import { TooltipProvider } from "./components/ui/tooltip";
import { findNavigationPage } from "./components/layout/navigation";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { MasterLookupPage } from "./pages/MasterLookupPage";
import { EnquiriesModule } from "./pages/enquiries/EnquiriesModule";
import { EnquiryDashboardPage } from "./pages/enquiries/EnquiryDashboardPage";
import { ItemsPage } from "./pages/ItemsPage";
import { isMasterKey, type MasterKey } from "./masters/registry";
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
    const route = readHash().path;
    if (route === "procurement") return "procurement/dashboard";
    if (route === "inventory") return "inventory/overview";
    if (route === "production") return "production/dashboard";
    return findNavigationPage(route) || legacyModules.includes(route as Module) ? route : "Dashboard";
  } catch {
    return "Dashboard";
  }
}
export default function App() {
  const [active, setActive] = useState<string>(getRoute);
  const [authMode, setAuthMode] = useState(getAuthMode);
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
      const nextAuthMode = getAuthMode();
      setActive(nextRoute);
      setAuthMode(nextAuthMode);
      if (nextAuthMode) {
        setAction(null);
        setOrder(null);
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    };
    const keyboard = (event: KeyboardEvent) => {
      if (!getAuthMode() && (event.ctrlKey || event.metaKey) && event.key === "k") {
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
    document.title = `${authMode === "login" ? "Sign in" : authMode === "signup" ? "Create account" : findNavigationPage(active)?.label ?? active} · Ambitions`;
  }, [active, authMode]);
  if (authMode)
    return <AuthPage key={authMode} mode={authMode} />;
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
        {<PageHeader active={findNavigationPage(active)?.label ?? active} group={findNavigationPage(active)?.group} onSchedule={() => setAction("schedule")} />}
        {active === "Dashboard" ? (
          <DashboardPage
            onAction={setAction}
            onOrder={selectOrder}
            onNavigate={navigate}
          />
        ) : active === "masters/items" ? (
          <ItemsPage />
        ) : active.startsWith("masters/") && isMasterKey(active.slice(8)) ? (
          <MasterLookupPage key={active} masterKey={active.slice(8) as MasterKey} />
        ) : legacyModules.includes(active as Module) ? (
          <ModulePage key={active} module={active as Exclude<Module, "Dashboard">} onAction={setAction} />
        ) : active.startsWith("inventory/") ? (
          <InventoryRouter />
        ) : active === "production/dashboard" ? (
          <ProductionDashboard />
        ) : active.startsWith("procurement/") ? (
          <ProcurementRouter />
        ) : active === "crm/enquiries" ? (
          <EnquiryDashboardPage />
        ) : active === "crm/client-enquiries" || active.startsWith("crm/client-enquiries/") ? (
          <EnquiriesModule />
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
