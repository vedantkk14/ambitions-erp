import { useEffect } from "react";
import { PlaceholderPage } from "../../pages/PlaceholderPage";
import { DevRoleSwitcher } from "../procurement/components/DevRoleSwitcher";
import { LeaveGuardDialog } from "../procurement/components/Dialogs";
import { installLinkGuard, useHashRoute } from "../procurement/hooks/use-route";
import { InventoryOverview } from "./pages/InventoryOverview";
import { ImportInventory } from "./pages/import/ImportInventory";
import { t } from "./i18n";
import "../procurement/procurement.css";
import "./inventory.css";

/** `#inventory/overview`, `#inventory/import`. Shares the demo role bar and leave guard with Procurement. */
export function InventoryRouter() {
  const { segments } = useHashRoute();
  const slug = segments[1] ?? "overview";
  useEffect(installLinkGuard, []);
  return (
    <>
      <DevRoleSwitcher />
      {slug === "overview" ? <InventoryOverview /> : slug === "import" ? <ImportInventory /> : <PlaceholderPage title={t("inv.notFound")} />}
      <LeaveGuardDialog />
    </>
  );
}
