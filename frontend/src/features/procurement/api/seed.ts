/** Development identities for the role switcher. Suppliers, items and mappings now come from the API. */
import type { Me, Permission, Role } from "../types";

/* ---------- Users / roles ---------- */
const ALL: Permission[] = ["supplier.edit", "supplier.status", "supplier.bank", "price.view", "mapping.edit", "inventory.value", "inventory.import", "inventory.lock", "production.machines", "production.cost"];
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  admin: ALL,
  proc_manager: ALL,
  buyer: ["supplier.edit", "price.view", "mapping.edit", "inventory.value"],
  viewer: [],
  director: ["inventory.value", "production.cost"],
  prod_manager: ["inventory.value", "production.machines", "production.cost"],
  supervisor: ["production.machines"],
};
export const USERS: Record<Role, Omit<Me, "permissions">> = {
  admin: { id: "u_faisal", name: "Faisal Ahmed", role: "admin" },
  proc_manager: { id: "u_priya", name: "Priya Nair", role: "proc_manager" },
  buyer: { id: "u_omar", name: "Omar Haddad", role: "buyer" },
  viewer: { id: "u_sara", name: "Sara Al Mansoori", role: "viewer" },
  director: { id: "u_khalid", name: "Khalid Al Suwaidi", role: "director" },
  prod_manager: { id: "u_arun", name: "Arun Menon", role: "prod_manager" },
  supervisor: { id: "u_rashid", name: "Rashid Khan", role: "supervisor", lineId: "CL-1", shift: "day" },
};
