import { Search, Plus, Settings2, CircleHelp } from "lucide-react";
import { Button } from "../ui/button";
import { Tip } from "../ui/tooltip";
export function SideToolbar({
  onSearch,
  onAdd,
  onSettings,
  onHelp,
}: {
  onSearch: () => void;
  onAdd: () => void;
  onSettings: () => void;
  onHelp: () => void;
}) {
  const tools = [
    { label: "Search workspace", icon: Search, action: onSearch },
    { label: "Quick add", icon: Plus, action: onAdd },
    { label: "Workspace settings", icon: Settings2, action: onSettings },
    { label: "Help & shortcuts", icon: CircleHelp, action: onHelp },
  ];
  return (
    <aside className="side-toolbar" aria-label="Workspace tools">
      {tools.map((tool) => (
        <Tip key={tool.label} label={tool.label}>
          <Button
            variant="ghost"
            size="icon"
            aria-label={tool.label}
            onClick={tool.action}
          >
            <tool.icon size={17} strokeWidth={1.7} />
          </Button>
        </Tip>
      ))}
    </aside>
  );
}
