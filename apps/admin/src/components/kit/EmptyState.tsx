import { Inbox, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  title: string;
  description?: string;
  /** Padrão: caixa de entrada vazia. */
  icon?: LucideIcon;
  /** Botão ou link de ação (ex.: "Novo membro"). */
  action?: ReactNode;
  /** Sem borda e com menos espaço, para uso dentro de cartões e tabelas. */
  compact?: boolean;
  className?: string;
}

/** Bloco para "ainda não há nada aqui": ícone, frase curta e, se couber, uma ação. */
export function EmptyState({ title, description, icon: Icon = Inbox, action, compact, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "px-4 py-8" : "rounded-xl border border-dashed bg-card px-6 py-14",
        className,
      )}
    >
      <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="font-semibold">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
