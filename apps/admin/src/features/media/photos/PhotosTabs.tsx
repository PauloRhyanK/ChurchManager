import { Images, UserSearch } from "lucide-react";
import { NavLink } from "react-router-dom";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/midia/fotos", label: "Álbuns", icon: Images },
  { to: "/midia/fotos/pessoas", label: "Pessoas", icon: UserSearch },
];

/** Álbuns · Pessoas, no topo das duas páginas. */
export function PhotosTabs() {
  return (
    <nav aria-label="Fotos do culto" className="inline-flex gap-1 rounded-xl bg-muted p-1 text-muted-foreground">
      {TABS.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end
          className={({ isActive }) =>
            cn(
              "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              isActive ? "bg-background text-foreground shadow-sm" : "hover:text-foreground",
            )
          }
        >
          <Icon className="h-4 w-4" aria-hidden="true" /> {label}
        </NavLink>
      ))}
    </nav>
  );
}
