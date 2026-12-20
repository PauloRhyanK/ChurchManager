import { useQuery } from "@tanstack/react-query";
import { AlertCircle, CircleDollarSign, Lock } from "lucide-react";
import { useState } from "react";
import { EmptyState, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { api } from "@/lib/api";
import { formatCents, formatDate } from "@/lib/format";

interface Contributions {
  items: { id: string; date: string; description: string; categoryName: string | null; paymentMethod: string | null; accountName: string; amountCents: number }[];
  total: number;
  page: number;
  limit: number;
  totals: { currentYear: { year: number; totalCents: number; count: number }; previousYear: { year: number; totalCents: number; count: number } };
}

/** Aba “Contribuições” da ficha: dízimos e ofertas identificados no livro-caixa. */
export function ContributionsTab({ memberId }: { memberId: string }) {
  const { can } = usePermissions();
  const allowed = can("FINANCIAL", "VIEW");
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["members", "contributions", memberId, page],
    enabled: allowed,
    retry: false,
    queryFn: async (): Promise<Contributions> =>
      (await api.get(`/admin/tenants/me/ledger/tithes/members/${memberId}/contributions`, { params: { page, limit: 20 } })).data,
  });
  if (!allowed) {
    return <EmptyState compact icon={Lock} title="Sem acesso às finanças" description="Peça a permissão de Financeiro para ver as contribuições desta pessoa." />;
  }
  if (q.isLoading) return <Skeleton className="h-40 w-full rounded-xl" />;
  if (q.isError) {
    const status = (q.error as { response?: { status?: number } })?.response?.status;
    return (
      <EmptyState
        compact
        icon={AlertCircle}
        title={status === 404 ? "Contribuições ainda não disponíveis" : "Não foi possível carregar"}
        description={status === 404 ? "O livro-caixa ainda não publicou este relatório neste ambiente." : "Tente de novo em instantes."}
        action={status === 404 ? undefined : <Button size="sm" onClick={() => q.refetch()}>Tentar de novo</Button>}
      />
    );
  }
  const d = q.data!;
  if (!d.total) return <EmptyState compact icon={CircleDollarSign} title="Nenhuma contribuição identificada" description="Dízimos e ofertas ligados a esta pessoa aparecem aqui." />;
  const pages = Math.ceil(d.total / d.limit);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {[d.totals.currentYear, d.totals.previousYear].map((y) => (
          <div key={y.year} className="rounded-lg border p-3">
            <p className="text-xs text-muted-foreground">{y.year}</p>
            <p className="text-lg font-semibold">{formatCents(y.totalCents)}</p>
            <p className="text-xs text-muted-foreground">{y.count} lançamentos</p>
          </div>
        ))}
      </div>
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Data</TableHead>
              <TableHead>Descrição</TableHead>
              <TableHead className="hidden sm:table-cell">Categoria</TableHead>
              <TableHead className="text-right">Valor</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.items.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap">{formatDate(r.date)}</TableCell>
                <TableCell>{r.description}</TableCell>
                <TableCell className="hidden sm:table-cell">{r.categoryName ? <StatusBadge label={r.categoryName} /> : "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-right">{formatCents(r.amountCents)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</Button>
          <span>{page} de {pages}</span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>Próxima</Button>
        </div>
      )}
    </div>
  );
}
