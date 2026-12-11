import { Bell, Search, ChevronDown, Plus } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ModuleNavigation } from "./ModuleNavigation";
import { Button } from "../ui/button";
import { useAuth } from "../../shared/auth/AuthProvider";
import { toast } from "../ui/toast";
import { useNotifications } from "../../hooks/use-dashboard";
import { useNotificationReads } from "../../hooks/use-notification-reads";
export function TopNav({
  active,
  onChange,
  onSearch,
  onNotifications,
  onProfile,
  onAdd,
  onSettings,
  onHelp,
}: {
  active: string;
  onChange: (m: string) => void;
  onSearch: () => void;
  onNotifications: () => void;
  onProfile: () => void;
  onAdd: () => void;
  onSettings: () => void;
  onHelp: () => void;
}) {
  const { user, logout } = useAuth();
  const notifications = useNotifications();
  const { unread } = useNotificationReads(notifications.data);
  const initials = user?.full_name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase() || "A";
  return (
    <header className="top-nav">
      <a
        href="#"
        onClick={(e) => {
          e.preventDefault();
          onChange("Dashboard");
        }}
        className="brand"
        aria-label="Ambitions dashboard"
      >
        <img src={new URL("../../../logos/ambitions-logo.png", import.meta.url).href} alt="Ambitions Metal Products LLC" width="282" height="65" className="brand-logo" />
      </a>
      <ModuleNavigation active={active} onChange={onChange} />
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="ghost" size="icon" aria-label="Quick add" onClick={onAdd}><Plus size={18} /></Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Search workspace"
          onClick={onSearch}
        >
          <Search size={18} />
        </Button>
        <Button
          variant="soft"
          size="icon"
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
          onClick={onNotifications}
          className="relative"
        >
          <Bell size={17} />
          {unread > 0 && <span className="notification-dot" />}
        </Button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger
            className="avatar-button"
            aria-label="Open your account menu"
          >
            <span className="avatar">{initials}</span>
            <ChevronDown className="hidden 2xl:block" size={12} />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={10}
              className="dropdown-content"
            >
              <div className="px-3 py-2">
                <p className="text-sm font-semibold">{user?.full_name}</p>
                <p className="text-xs text-muted-foreground">
                  {user?.email}
                </p>
                <p className="text-xs text-muted-foreground">{user?.roles.join(", ").replace(/_/g, " ")}</p>
              </div>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item onSelect={onProfile} className="dropdown-item">
                Profile & workspace
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={onSettings} className="dropdown-item">
                Workspace settings
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={onHelp} className="dropdown-item">
                Help & shortcuts
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => onChange("account/security")} className="dropdown-item">
                Security
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => { void logout().catch(() => toast({ title: "Unable to sign out", description: "Please try again to revoke your session.", tone: "error" })); }} className="dropdown-item">
                Sign out
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </header>
  );
}
