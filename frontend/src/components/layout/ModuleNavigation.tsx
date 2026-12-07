import { ChevronDown, Check } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { navigationGroups, findNavigationPage } from "./navigation";
import "./navigation.css";

export function ModuleNavigation({ active, onChange }: {
  active: string;
  onChange: (path: string) => void;
}) {
  const activeGroup = findNavigationPage(active)?.group;
  return (
    <nav className="module-nav" aria-label="ERP navigation">
      <div className="module-nav-track">
        {navigationGroups.map((group) => {
          const selected = group.label === activeGroup;
          const Icon = group.icon;
          if (group.path) return (
            <a key={group.label} className={`module-trigger ${selected ? "is-active" : ""}`} href={`#${group.path}`}
              aria-current={selected ? "page" : undefined} onClick={(event) => { event.preventDefault(); onChange(group.path!); }}>
              <Icon size={15} /><span>{group.label}</span>
            </a>
          );
          return (
            <DropdownMenu.Root key={group.label} modal={false}>
              <DropdownMenu.Trigger className={`module-trigger ${selected ? "is-active" : ""}`} aria-label={`${group.label} menu`}>
                <Icon size={15} /><span>{group.label}</span><ChevronDown size={13} className="module-chevron" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className={`module-menu ${group.sections.length > 1 ? "module-mega" : ""}`} sideOffset={10} align={group.sections.length > 1 ? "end" : "start"} collisionPadding={12}>
                  {group.sections.map((section, index) => (
                    <DropdownMenu.Group key={section.label ?? index} className="module-section">
                      {section.label && <DropdownMenu.Label className="module-section-label">{section.label}</DropdownMenu.Label>}
                      {section.items.map((item) => {
                        const ItemIcon = item.icon;
                        const current = active === item.path || active.startsWith(`${item.path}/`);
                        return <DropdownMenu.Item key={item.path} asChild>
                          <a href={`#${item.path}`} className="module-menu-item" aria-current={current ? "page" : undefined}>
                            <span className="module-item-icon"><ItemIcon size={15} /></span>
                            <span>{item.label}</span>{current && <Check size={14} className="module-item-check" />}
                          </a>
                        </DropdownMenu.Item>;
                      })}
                    </DropdownMenu.Group>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          );
        })}
      </div>
    </nav>
  );
}
