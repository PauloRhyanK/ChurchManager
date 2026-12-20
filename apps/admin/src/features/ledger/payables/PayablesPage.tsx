import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, CalendarDays, Hourglass, Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Link } from "react-router-dom";
import { EntityTabs, PageShell } from "@/components/kit";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { formatCents } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ClosingTab } from "../closing/ClosingTab";
import { AgendaTab } from "./AgendaTab";
import { ApprovalsTab } from "./ApprovalsTab";
import { PAYABLES_KEY, payablesApi } from "./api";

/** A pagar e a receber: agenda de vencimentos, aprovação de despesa e fechamento de período. */
export default function PayablesPage() {
  const { can } = usePermissions();
  const canAdmin = can("FINANCIAL_ADMIN", "VIEW");
  const summary = useQuery({ queryKey: [...PAYABLES_KEY, "summary"], queryFn: payablesApi.summary, refetchInterval: 120_000 });
  const s = summary.data;
  const overdueCount = (s?.overdue.expense.count ?? 0) + (s?.overdue.income.count ?? 0);

  const chips = [
    {
      title: "Vencem hoje",
      value: formatCents(s?.dueToday.expense.amountCents ?? 0),
      note: `${s?.dueToday.expense.count ?? 0} a pagar · ${s?.dueToday.income.count ?? 0} a receber`,
      icon: CalendarClock,
      tone: "text-primary",
      href: "?aba=payable",
    },
    {
      title: "Próximos 7 dias",
      value: formatCents(s?.next7.expense.amountCents ?? 0),
      note: `${s?.next7.expense.count ?? 0} a pagar · ${s?.next7.income.count ?? 0} a receber`,
      icon: CalendarDays,
      tone: "text-primary",
      href: "?aba=payable",
    },
    {
      title: "Vencidos",
      value: formatCents((s?.overdue.expense.amountCents ?? 0) + (s?.overdue.income.amountCents ?? 0)),
      note: `${overdueCount} lançamento(s)`,
      icon: AlertTriangle,
      tone: overdueCount ? "text-red-600" : "text-muted-foreground",
      href: "?aba=overdue",
    },
    {
      title: "Para aprovar",
      value: String(s?.toApprove.count ?? 0),
      note: formatCents(s?.toApprove.amountCents ?? 0),
      icon: Hourglass,
      tone: s?.toApprove.count ? "text-amber-600" : "text-muted-foreground",
      href: canAdmin ? "?aba=approvals" : undefined,
    },
  ];

  return (
    <PageShell title="A pagar e a receber" icon={CalendarClock} description="Vencimentos, aprovação de despesas e fechamento de mês.">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {chips.map((c) => {
          const body = (
            <>
              <c.icon className={cn("h-5 w-5 flex-none", c.tone)} aria-hidden="true" />
              <span className="min-w-0">
                <span className="block truncate text-xs text-muted-foreground">{c.title}</span>
                <span className="block truncate text-sm font-semibold tabular-nums">{summary.isLoading ? "…" : c.value}</span>
                <span className="block truncate text-xs text-muted-foreground">{summary.isLoading ? "" : c.note}</span>
              </span>
            </>
          );
          const cls = "flex items-center gap-3 rounded-lg border bg-card p-3";
          return c.href ? (
            <Link key={c.title} to={c.href} className={cn(cls, "transition-colors hover:bg-accent")}>
              {body}
            </Link>
          ) : (
            <div key={c.title} className={cls}>
              {body}
            </div>
          );
        })}
      </div>
      <EntityTabs
        tabs={[
          { value: "payable", label: "A pagar", content: <AgendaTab tab="payable" /> },
          { value: "receivable", label: "A receber", content: <AgendaTab tab="receivable" /> },
          {
            value: "overdue",
            label: "Vencidos",
            badge: overdueCount ? <Badge variant="destructive">{overdueCount}</Badge> : undefined,
            content: <AgendaTab tab="overdue" />,
          },
          { value: "paid", label: "Pagos recentes", content: <AgendaTab tab="paid" /> },
          {
            value: "approvals",
            label: "Para aprovar",
            hidden: !canAdmin,
            badge: s?.toApprove.count ? <Badge>{s.toApprove.count}</Badge> : undefined,
            content: <ApprovalsTab />,
          },
          { value: "closing", label: "Fechamento", icon: Lock, hidden: !canAdmin, content: <ClosingTab /> },
        ]}
      />
    </PageShell>
  );
}
