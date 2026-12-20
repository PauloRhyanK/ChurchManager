import { ArrowLeft, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { cn } from "@/lib/utils";

export interface PageShellProps {
  title: string;
  /** Uma linha curta abaixo do título. */
  description?: string;
  /** Ícone ao lado do título. */
  icon?: LucideIcon;
  /** Trilha de volta: link acima do título (ex.: { to: "/pessoas", label: "Membros" }). */
  back?: { to: string; label: string };
  /** Ações à direita do título (botões). No celular descem para a linha de baixo. */
  actions?: ReactNode;
  /** Sem o menu e o cabeçalho do painel, para compor dentro de outra casca. */
  bare?: boolean;
  className?: string;
  children?: ReactNode;
}

/** Casca de toda página dos módulos: menu do painel, título, descrição, ações e conteúdo. */
export function PageShell({
  title,
  description,
  icon: Icon,
  back,
  actions,
  bare,
  className,
  children,
}: PageShellProps) {
  const content = (
    <div className={cn("space-y-6", className)}>
      <header className="space-y-2">
        {back && (
          <Link
            to={back.to}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            {back.label}
          </Link>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 items-center gap-3">
            {Icon && (
              <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </header>
      {children}
    </div>
  );
  return bare ? content : <DashboardLayout>{content}</DashboardLayout>;
}
