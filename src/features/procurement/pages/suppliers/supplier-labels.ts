import { t } from "../../i18n";
import type { SupplierStatus } from "../../types";

export const statusLabel = (s: SupplierStatus) =>
  s === "Active" ? t("status.active") : s === "On hold" ? t("status.onHold") : t("status.blacklisted");
