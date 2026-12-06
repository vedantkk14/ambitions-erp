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
import { ProcurementRouter } from "./features/procurement/ProcurementRouter";
import { InventoryRouter } from "./features/inventory/InventoryRouter";
import { ProductionDashboard } from "./features/production/ProductionDashboard";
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
    // The query part carries list filters (procurement); routing uses the path only.
    const route = decodeURIComponent(window.location.hash.slice(1).split("?")[0]).replace(/^\//, "");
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
  useEffect(() => {
    document.documentElement.classList.remove("dark");
    try { localStorage.removeItem("ambitions-theme"); } catch { /* Storage may be disabled. */ }
  }, []);
  const navigate = useCallback((module: string) => {
    setActive(module);
    window.location.hash = module;
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  const selectOrder = useCallback((o: ProductionOrder) => setOrder(o), []);
  useEffect(() => {
    const hash = () => {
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
        ) : active.startsWith("inventory/") ? (
          <InventoryRouter />
        ) : active === "production/dashboard" ? (
          <ProductionDashboard />
        ) : active.startsWith("procurement/") ? (
          <ProcurementRouter />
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
