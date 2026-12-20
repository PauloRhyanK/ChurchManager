import { AlertCircle, BarChart3 } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { EmptyState } from "./EmptyState";

export interface ChartCardProps {
  title: string;
  description?: string;
  /** Botões no canto do cartão (ex.: trocar visão, exportar). */
  actions?: ReactNode;
  /** Séries: rótulo e cor (use `CHART_SERIES`). Vira `--color-<chave>` no gráfico. */
  config: ChartConfig;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  /** Sem dados para mostrar. */
  empty?: boolean;
  emptyText?: string;
  /** Altura da área do gráfico. Padrão: "h-64". */
  heightClassName?: string;
  /** Texto ou legenda abaixo do gráfico. */
  footer?: ReactNode;
  className?: string;
  /** Um gráfico do recharts (`<BarChart>`, `<LineChart>`...). */
  children: ComponentProps<typeof ChartContainer>["children"];
}

/** Cartão com um gráfico recharts por cima de `components/ui/chart`, com carregando, erro e vazio. */
export function ChartCard({
  title,
  description,
  actions,
  config,
  loading,
  error,
  onRetry,
  empty,
  emptyText = "Sem dados no período.",
  heightClassName = "h-64",
  footer,
  className,
  children,
}: ChartCardProps) {
  let body: ReactNode;
  if (loading) {
    body = <Skeleton className={cn("w-full", heightClassName)} />;
  } else if (error) {
    body = (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-3 text-center text-sm text-destructive",
          heightClassName,
        )}
      >
        <AlertCircle className="h-5 w-5" aria-hidden="true" />
        <p>{getApiErrorMessage(error)}</p>
        {onRetry && (
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            Tentar novamente
          </Button>
        )}
      </div>
    );
  } else if (empty) {
    body = <EmptyState compact icon={BarChart3} title={emptyText} className={heightClassName} />;
  } else {
    body = (
      <ChartContainer config={config} className={cn("aspect-auto w-full", heightClassName)}>
        {children}
      </ChartContainer>
    );
  }

  return (
    <Card className={cn("border-0 shadow-sm", className)}>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-2">
        <div className="space-y-1">
          <CardTitle className="text-base">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {actions && <div className="flex items-center gap-1">{actions}</div>}
      </CardHeader>
      <CardContent>
        {body}
        {footer && <div className="mt-3 text-sm text-muted-foreground">{footer}</div>}
      </CardContent>
    </Card>
  );
}
