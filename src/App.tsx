import { useCallback, useEffect, useState } from "react";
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
      const nextAuthMode = getAuthMode();
      setActive(getRoute());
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
      />
      <main id="main-content" className="main-content" tabIndex={-1}>
        <PageHeader active={findNavigationPage(active)?.label ?? active} group={findNavigationPage(active)?.group} onSchedule={() => setAction("schedule")} />
        {active === "Dashboard" ? (
          <DashboardPage
            onAction={setAction}
            onOrder={selectOrder}
            onNavigate={navigate}
          />
        ) : legacyModules.includes(active as Module) ? (
          <ModulePage key={active} module={active as Exclude<Module, "Dashboard">} onAction={setAction} />
        ) : active === "crm/quotations" || active.startsWith("crm/quotations/") ? (
          <QuotationsModule />
        ) : active === "crm/orders" || active.startsWith("crm/orders/") ? (
          <SalesOrdersModule />
        ) : active === "inventory/overview" || active === "production/dashboard" ? (
          <ModulePage key={active} module={active === "inventory/overview" ? "Stock" : "Manufacturing"} onAction={setAction} />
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
