import { useState, type ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, FlaskConical } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useMe, useSwitchRole } from "../hooks/use-me";
import { devFlags } from "../api";
import { t, type I18nKey } from "../i18n";
import type { Role } from "../types";

const ROLES: Role[] = ["admin", "proc_manager", "buyer", "viewer"];
export const roleLabel = (r: string) => t(`role.${r}` as I18nKey);

/** Demo-only: switch mock user/role and force error states to test permissions and edge cases. */
export function DevRoleSwitcher({ roles = ROLES, children }: {
  /** Roles relevant to the current module (default: procurement roles). */
  roles?: Role[];
  /** Module-specific dev toggles (DropdownMenu.CheckboxItem); replace the procurement ones. */
  children?: ReactNode;
} = {}) {
  const { me } = useMe();
  const switchRole = useSwitchRole();
  const qc = useQueryClient();
  const [fail, setFail] = useState(devFlags.failLists);
  const [conflict, setConflict] = useState(devFlags.conflictNextSave);
  if (!import.meta.env.DEV || import.meta.env.VITE_USE_MOCK_AUTH !== "true") return null;
  return (
    <div className="proc-devbar no-print">
      <FlaskConical size={13} aria-hidden="true" />
      <span className="hidden sm:inline">{t("dev.viewingAs")}</span>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className="proc-dev-trigger" aria-label={t("dev.switchRole")}>
          {me ? `${me.name} · ${roleLabel(me.role)}` : "…"}<ChevronDown size={12} />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="dropdown-content" align="start" sideOffset={8}>
            <DropdownMenu.Label className="px-3 py-1.5 text-[11px] text-muted-foreground">{t("dev.role")}</DropdownMenu.Label>
            {roles.map((r) => (
              <DropdownMenu.Item key={r} className="dropdown-item" onSelect={() => switchRole.mutate(r)}>
                <span className="flex-1">{roleLabel(r)}</span>{me?.role === r && <Check size={14} />}
              </DropdownMenu.Item>
            ))}
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            {children ?? <>
            <DropdownMenu.CheckboxItem className="dropdown-item" checked={fail} onCheckedChange={(v) => { devFlags.failLists = v; setFail(v); void qc.invalidateQueries({ queryKey: ["procurement"] }); }}>
              <span className="flex-1">{t("dev.failLists")}</span>{fail && <Check size={14} />}
            </DropdownMenu.CheckboxItem>
            <DropdownMenu.CheckboxItem className="dropdown-item" checked={conflict} onCheckedChange={(v) => { devFlags.conflictNextSave = v; setConflict(v); }}>
              <span className="flex-1">{t("dev.conflict")}</span>{conflict && <Check size={14} />}
            </DropdownMenu.CheckboxItem>
            </>}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
