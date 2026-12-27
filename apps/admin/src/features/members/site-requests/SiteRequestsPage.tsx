import { useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { Check, Eye, Inbox, Link2, PencilLine, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import {
  ConfirmDialog, DataTable, EmptyState, EntityTabs, FilterBar, FormRow, IconButton, PageShell, SideSheetForm, StatusBadge, usePagedQuery,
  type DataTableColumn, type StatusTone,
} from "@/components/kit";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatCpf, formatDate } from "@/lib/format";
import { memberKeys } from "../shared/types";
import { siteRequestKeys, siteRequestsApi, type ChangeRequestItem, type LinkRequestItem, type SiteRequestStatus } from "./api";
import { LinkRequestSheet } from "./LinkRequestSheet";
import { CountPill, useSiteRequestsSummary } from "./PendingCount";

const STATUS: Record<SiteRequestStatus, { label: string; tone: StatusTone }> = {
  PENDING: { label: "Pendente", tone: "warning" },
  APPROVED: { label: "Aprovado", tone: "success" },
  REJECTED: { label: "Recusado", tone: "danger" },
  CANCELED: { label: "Cancelado", tone: "neutral" },
};
const STATUS_OPTIONS = Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }));
const VERIFIED = { IN_PERSON: "conferido pessoalmente", PHONE: "conferido por telefone", DOCUMENT: "conferido por documento" } as const;
const rejectSchema = z.object({ message: z.string().trim().min(2, "Escreva a mensagem.").max(255, "Use até 255 caracteres.") });

function LinksTab() {
  const [open, setOpen] = useState<string | null>(null);
  const table = usePagedQuery<LinkRequestItem, "status">({
    queryKey: siteRequestKeys.links,
    queryFn: siteRequestsApi.links,
    filters: ["status"],
    defaultFilters: { status: "PENDING" },
  });
  const columns: DataTableColumn<LinkRequestItem>[] = [
    {
      id: "name",
      header: "Pessoa",
      cell: (r) => (
        <div className="min-w-0 text-sm">
          {r.member ? (
            <Link to={`/pessoas/${r.member.id}`} className="block break-words font-medium hover:underline">{r.member.fullName}</Link>
          ) : (
            <span className="block break-words font-medium">{r.declaredName ?? "Dados apagados"}</span>
          )}
          {r.tooManyAttempts && <span className="text-xs text-destructive">Muitas tentativas com este CPF</span>}
        </div>
      ),
    },
    { id: "date", header: "Pedido em", cell: (r) => <span className="text-sm">{formatDate(r.createdAt)}</span> },
    {
      id: "status",
      header: "Situação",
      cell: (r) => (
        <div className="space-y-1">
          <StatusBadge label={STATUS[r.status].label} tone={STATUS[r.status].tone} />
          {(r.automatic || r.verifiedBy || r.decisionNote) && (
            <span className="block break-words text-xs text-muted-foreground">
              {[r.automatic ? "ligação automática" : r.verifiedBy && VERIFIED[r.verifiedBy], r.decisionNote].filter(Boolean).join(" · ")}
            </span>
          )}
        </div>
      ),
    },
    {
      id: "actions",
      header: "",
      align: "right",
      cell: (r) => r.status === "PENDING" && <IconButton icon={Eye} label="Conferir pedido" onClick={() => setOpen(r.id)} />,
    },
  ];
  return (
    <div className="space-y-4">
      <FilterBar
        search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar pelo nome informado" }}
        selects={[{ key: "status", label: "Situação", value: table.filters.status, options: STATUS_OPTIONS, onChange: (v) => table.setFilter("status", v), allLabel: false }]}
      />
      <DataTable
        columns={columns}
        rowKey={(r) => r.id}
        {...table.tableProps}
        onRowClick={(r) => r.status === "PENDING" && setOpen(r.id)}
        empty={{ icon: Link2, title: "Nenhum pedido aqui", description: "Quando alguém pedir no site para ligar a conta ao cadastro, aparece aqui." }}
      />
      <LinkRequestSheet id={open} onClose={() => setOpen(null)} />
    </div>
  );
}

const show = (r: ChangeRequestItem, v: string | null) => (!v ? "Vazio" : r.field === "cpf" ? formatCpf(v) : r.field === "birthDate" ? formatDate(v) : v);

function ChangesTab() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [approving, setApproving] = useState<ChangeRequestItem | null>(null);
  const [rejecting, setRejecting] = useState<ChangeRequestItem | null>(null);
  const table = usePagedQuery<ChangeRequestItem, "status">({
    queryKey: siteRequestKeys.changes,
    queryFn: siteRequestsApi.changes,
    filters: ["status"],
    defaultFilters: { status: "PENDING" },
    paramPrefix: "c_",
  });

  async function approve(r: ChangeRequestItem) {
    try {
      await siteRequestsApi.approveChange(r.id);
      toast.success("Correção aplicada na ficha.");
    } catch (e) {
      const conflict = isAxiosError(e) && e.response?.data?.code === "CPF_IN_USE";
      toast.error(getApiErrorMessage(e), conflict ? { action: { label: "Abrir Duplicados", onClick: () => navigate("/pessoas/duplicados") } } : undefined);
    }
    // Também no erro: o valor atual da ficha pode ter mudado, ou outra pessoa já decidiu.
    void qc.invalidateQueries({ queryKey: memberKeys.all });
  }

  const columns: DataTableColumn<ChangeRequestItem>[] = [
    {
      id: "member",
      header: "Pessoa",
      cell: (r) => <Link to={`/pessoas/${r.member.id}`} className="block break-words text-sm font-medium hover:underline">{r.member.fullName}</Link>,
    },
    { id: "field", header: "Campo", cell: (r) => <span className="text-sm">{r.fieldLabel}</span> },
    {
      id: "change",
      header: "Mudança",
      cell: (r) =>
        r.status === "PENDING" ? (
          <div className="min-w-0 break-words text-sm">
            <span className="block text-muted-foreground"><span className="text-xs">Na ficha: </span>{show(r, r.currentValue)}</span>
            <span className="block font-medium"><span className="text-xs font-normal text-muted-foreground">Pedido: </span>{show(r, r.requestedValue)}</span>
          </div>
        ) : (
          <span className="break-words text-sm text-muted-foreground">{r.message ?? "—"}</span>
        ),
    },
    { id: "date", header: "Pedido em", cell: (r) => <span className="text-sm">{formatDate(r.createdAt)}</span> },
    { id: "status", header: "Situação", cell: (r) => <StatusBadge label={STATUS[r.status].label} tone={STATUS[r.status].tone} /> },
    {
      id: "actions",
      header: "",
      align: "right",
      cell: (r) =>
        r.status === "PENDING" && (
          <span className="inline-flex gap-1">
            <IconButton icon={Check} label="Aprovar correção" onClick={() => setApproving(r)} />
            <IconButton icon={X} label="Recusar correção" onClick={() => setRejecting(r)} />
          </span>
        ),
    },
  ];
  return (
    <div className="space-y-4">
      <FilterBar
        search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar pelo nome da pessoa" }}
        selects={[{ key: "status", label: "Situação", value: table.filters.status, options: STATUS_OPTIONS, onChange: (v) => table.setFilter("status", v), allLabel: false }]}
      />
      <DataTable
        columns={columns}
        rowKey={(r) => r.id}
        {...table.tableProps}
        empty={{ icon: PencilLine, title: "Nenhuma correção aqui", description: "Quando alguém pedir no site para corrigir um dado do cadastro, aparece aqui." }}
      />
      <ConfirmDialog
        open={!!approving}
        onOpenChange={(o) => !o && setApproving(null)}
        title="Aplicar a correção na ficha?"
        description={approving ? `${approving.member.fullName} · ${approving.fieldLabel}: de “${show(approving, approving.currentValue)}” para “${show(approving, approving.requestedValue)}”.` : undefined}
        confirmLabel="Aplicar"
        onConfirm={() => approving && approve(approving)}
      />
      <SideSheetForm<z.infer<typeof rejectSchema>, z.infer<typeof rejectSchema>>
        open={!!rejecting}
        onOpenChange={(o) => !o && setRejecting(null)}
        title="Recusar correção"
        description={rejecting ? `${rejecting.member.fullName} · ${rejecting.fieldLabel}` : undefined}
        schema={rejectSchema}
        defaultValues={{ message: "" }}
        submitLabel="Recusar"
        onSubmit={(v) => siteRequestsApi.rejectChange((rejecting as ChangeRequestItem).id, v.message)}
        onSuccess={() => {
          toast.success("Correção recusada.");
          void qc.invalidateQueries({ queryKey: siteRequestKeys.all });
        }}
      >
        {(form) => (
          <FormRow control={form.control} name="message" label="Mensagem para a pessoa" description="A pessoa vai ler este texto.">
            {(f) => <Textarea rows={4} maxLength={255} {...f} />}
          </FormRow>
        )}
      </SideSheetForm>
    </div>
  );
}

function Tabs() {
  const summary = useSiteRequestsSummary();
  return (
    <EntityTabs
      tabs={[
        { value: "ligacao", label: "Ligação de conta", icon: Link2, badge: <CountPill count={summary?.pendingLinks} />, content: <LinksTab /> },
        { value: "correcoes", label: "Correções", icon: PencilLine, badge: <CountPill count={summary?.pendingChanges} />, content: <ChangesTab /> },
      ]}
    />
  );
}

/** `/pessoas/pedidos-do-site`: o que as pessoas pediram na Área do membro. */
export default function SiteRequestsPage() {
  const { can } = usePermissions();
  return (
    <PageShell title="Pedidos do site" description="Contas a ligar e correções pedidas pelas pessoas na área do membro." icon={Inbox} back={{ to: "/pessoas", label: "Pessoas" }}>
      {can("MEMBERS", "EDIT") ? <Tabs /> : <EmptyState title="Você não tem acesso a esta página" description="É preciso poder editar Pessoas." />}
    </PageShell>
  );
}
