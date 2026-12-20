import { Info, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { StatCard } from "@/components/dashboard/StatCard";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface StatItem {
  title: string;
  /** Já formatado (ex.: `formatCents(...)`). */
  value: string;
  icon: LucideIcon;
  /** Linha pequena abaixo do valor (ex.: "+12% sobre novembro"). */
  change?: string;
  changeType?: "positive" | "negative" | "neutral";
  /** Classes do quadrado do ícone. Padrão: cor primária. */
  iconColor?: string;
  /** Explicação ao passar o mouse no "i". */
  hint?: string;
  /** O cartão vira link. */
  href?: string;
}

export interface StatGridProps {
  items: StatItem[];
  loading?: boolean;
  /** Colunas no computador. Padrão: 4. */
  columns?: 2 | 3 | 4;
  className?: string;
}

const columnsClass = { 2: "lg:grid-cols-2", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4" } as const;

/** Fileira de indicadores sobre o `StatCard` da visão geral. Uma coluna no celular. */
export function StatGrid({ items, loading, columns = 4, className }: StatGridProps) {
  return (
    <div className={cn("grid grid-cols-1 gap-4 sm:grid-cols-2", columnsClass[columns], className)}>
      {loading
        ? Array.from({ length: items.length || columns }, (_, i) => (
            <Card key={i} className="border-0 shadow-sm">
              <CardContent className="space-y-3 p-6">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-7 w-32" />
              </CardContent>
            </Card>
          ))
        : items.map((item) => {
            const card = (
              <div className="relative h-full">
                <StatCard
                  title={item.title}
                  value={item.value}
                  change={item.change}
                  changeType={item.changeType}
                  icon={item.icon}
                  iconColor={item.iconColor}
                />
                {item.hint && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={item.hint}
                        className="absolute bottom-3 right-3 rounded-full p-1 text-muted-foreground/60 hover:text-foreground"
                        onClick={(e) => e.preventDefault()}
                      >
                        <Info className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs">{item.hint}</TooltipContent>
                  </Tooltip>
                )}
              </div>
            );
            return item.href ? (
              <Link
                key={item.title}
                to={item.href}
                className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {card}
              </Link>
            ) : (
              <div key={item.title}>{card}</div>
            );
          })}
    </div>
  );
}
