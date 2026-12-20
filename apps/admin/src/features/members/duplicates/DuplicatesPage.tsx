import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CopyCheck, GitMerge, Link2, Loader2, ScanSearch, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { DataTable, EntityTabs, IconButton, PageShell, StatusBadge, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatCpf } from "@/lib/format";
import { duplicatesApi, type DupItem, type LinkItem } from "./duplicates-api";
import { MergeDialog } from "./MergeDialog";

const MATCH_LABEL = { CPF: "CPF", LEGACY_USER: "Usuário do site", EMAIL_NAME: "E-mail e nome" } as const;
const SOURCE_LABEL = { PAYER_PROFILE: "Pagador", EVENT_REGISTRATION: "Inscrição" } as const;

function DuplicatesTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const [merging, setMerging] = useState<string | null>(null);
  const table = usePagedQuery<DupItem, never>({
    queryKey: ["members", "dup", "list"],
    queryFn: (params) => duplicatesApi.list({ ...params, status: "PENDING" }),
  });
  const scan = useMutation({
    mutationFn: duplicatesApi.scan,
    onSuccess: (r) => {
      toast.success(r.found ? `${r.found} possíveis duplicados novos.` : "Nenhum duplicado novo.");
      void qc.invalidateQueries({ queryKey: ["members", "dup"] });
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const dismiss = useMutation({
    mutationFn: duplicatesApi.dismiss,
    onSuccess: () => {
      toast.success("Par descartado.");
      void qc.invalidateQueries({ queryKey: ["members", "dup"] });
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const person = (m: DupItem["a"]) => (
    <div className="min-w-0 text-sm">
      <Link to={`/pessoas/${m.id}`} className="block truncate font-medium hover:underline">{m.fullName}</Link>
      <span className="block truncate text-xs text-muted-foreground">
        {[m.cpf && formatCpf(m.cpf), m.email, m.phone].filter(Boolean).join(" · ") || "Sem contato"}
      </span>
    </div>
  );
  const columns: DataTableColumn<DupItem>[] = [
    { id: "a", header: "Ficha A", cell: (r) => person(r.a) },
    { id: "b", header: "Ficha B", cell: (r) => person(r.b) },
    { id: "reason", header: "Motivo", cell: (r) => <span className="text-xs">{r.reason}</span> },
    { id: "score", header: "Semelhança", cell: (r) => <StatusBadge label={`${r.score}%`} tone={r.score >= 85 ? "danger" : r.score >= 65 ? "warning" : "neutral"} /> },
    {
      id: "actions",
      header: "",
      cell: (r) =>
        canEdit && (
          <span className="inline-flex gap-1">
            <IconButton icon={GitMerge} label="Comparar e mesclar" onClick={() => setMerging(r.id)} />
            <IconButton icon={X} label="Não é duplicado" disabled={dismiss.isPending} onClick={() => dismiss.mutate(r.id)} />
          </span>
        ),
    },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Mesmo e-mail, mesmo telefone ou nome parecido com a mesma data de nascimento.</p>
        {canEdit && (
          <Button className="gap-2" onClick={() => scan.mutate()} disabled={scan.isPending}>
            {scan.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ScanSearch className="h-4 w-4" aria-hidden="true" />}
            Procurar duplicados
          </Button>
        )}
      </div>
      <DataTable
        columns={columns}
        rowKey={(r) => r.id}
        {...table.tableProps}
        empty={{ icon: CopyCheck, title: "Nenhum duplicado pendente", description: "Clique em “Procurar duplicados” para varrer o cadastro." }}
      />
      <MergeDialog id={merging} onClose={() => setMerging(null)} />
    </div>
  );
}

function LinksTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const summary = useQuery({ queryKey: ["members", "links", "summary"], queryFn: duplicatesApi.linkSummary });
  const table = usePagedQuery<LinkItem, "matchBy">({
    queryKey: ["members", "links", "list"],
    queryFn: (params) => duplicatesApi.links({ ...params, status: "PENDING" }),
    filters: ["matchBy"],
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["members", "links"] });
  const fail = (e: unknown) => toast.error(getApiErrorMessage(e));
  const scan = useMutation({
    mutationFn: duplicatesApi.linkScan,
    onSuccess: (r) => { toast.success(r.found ? `${r.found} sugestões novas.` : "Nenhuma sugestão nova."); refresh(); },
    onError: fail,
  });
  const batch = useMutation({
    mutationFn: duplicatesApi.acceptBatch,
    onSuccess: (r) => { toast.success(`${r.accepted} vínculos aceitos${r.skipped ? `, ${r.skipped} já estavam ligados` : ""}.`); refresh(); },
    onError: fail,
  });
  const one = useMutation({
    mutationFn: ({ id, ok }: { id: string; ok: boolean }) => (ok ? duplicatesApi.accept(id) : duplicatesApi.reject(id)),
    onSuccess: refresh,
    onError: fail,
  });
  const create = useMutation({
    mutationFn: duplicatesApi.createFromPayers,
    onSuccess: (r) => {
      toast.success(`${r.created} fichas criadas, ${r.linked} ligadas a fichas existentes${r.errors.length ? `, ${r.errors.length} com erro` : ""}.`);
      refresh();
      void qc.invalidateQueries({ queryKey: ["members", "list"] });
    },
    onError: fail,
  });
  const p = summary.data?.pending;
  const columns: DataTableColumn<LinkItem>[] = [
    {
      id: "source",
      header: "Registro existente",
      cell: (r) => (
        <div className="min-w-0 text-sm">
          <span className="block truncate font-medium">{r.source.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{SOURCE_LABEL[r.sourceType]} · {r.source.detail} {r.source.email && `· ${r.source.email}`}</span>
        </div>
      ),
    },
    {
      id: "member",
      header: "Pessoa sugerida",
      cell: (r) => <Link to={`/pessoas/${r.member.id}`} className="block truncate text-sm font-medium hover:underline">{r.member.fullName}</Link>,
    },
    { id: "by", header: "Por", cell: (r) => <StatusBadge label={MATCH_LABEL[r.matchBy]} tone={r.matchBy === "EMAIL_NAME" ? "warning" : "success"} /> },
    {
      id: "actions",
      header: "",
      cell: (r) =>
        canEdit && (
          <span className="inline-flex gap-1">
            <IconButton icon={Check} label="Aceitar vínculo" disabled={one.isPending} onClick={() => one.mutate({ id: r.id, ok: true })} />
            <IconButton icon={X} label="Recusar" disabled={one.isPending} onClick={() => one.mutate({ id: r.id, ok: false })} />
          </span>
        ),
    },
  ];
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Liga pessoas aos pagadores e inscritos que já existem. CPF e usuário do site podem ser aceitos em lote; e-mail com nome, só um a um.
      </p>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button className="gap-2" onClick={() => scan.mutate()} disabled={scan.isPending}>
            {scan.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ScanSearch className="h-4 w-4" aria-hidden="true" />}
            Procurar vínculos
          </Button>
          <Button variant="outline" className="gap-2" disabled={!p?.CPF || batch.isPending} onClick={() => batch.mutate({ matchBy: "CPF" })}>
            <Check className="h-4 w-4" aria-hidden="true" /> Aceitar todos por CPF ({p?.CPF ?? 0})
          </Button>
          <Button variant="outline" className="gap-2" disabled={!p?.LEGACY_USER || batch.isPending} onClick={() => batch.mutate({ matchBy: "LEGACY_USER" })}>
            <Check className="h-4 w-4" aria-hidden="true" /> Aceitar todos por usuário do site ({p?.LEGACY_USER ?? 0})
          </Button>
          <Button variant="outline" className="gap-2" disabled={!summary.data?.orphanPayers || create.isPending} onClick={() => create.mutate()}>
            <UserPlus className="h-4 w-4" aria-hidden="true" /> Criar fichas de pagadores sem membro ({summary.data?.orphanPayers ?? 0})
          </Button>
        </div>
      )}
      <DataTable
        columns={columns}
        rowKey={(r) => r.id}
        {...table.tableProps}
        empty={{ icon: Link2, title: "Nenhum vínculo pendente", description: "Clique em “Procurar vínculos” para gerar as sugestões." }}
      />
    </div>
  );
}

/** `/pessoas/duplicados`: duplicados e vínculos com pagadores e inscritos. */
export default function DuplicatesPage() {
  const { can } = usePermissions();
  const canEdit = can("MEMBERS", "EDIT");
  return (
    <PageShell title="Duplicados e vínculos" description="Mantenha uma ficha por pessoa e ligue o que já existe nas finanças e nos eventos." icon={CopyCheck} back={{ to: "/pessoas", label: "Pessoas" }}>
      <EntityTabs
        tabs={[
          { value: "duplicados", label: "Duplicados", icon: GitMerge, content: <DuplicatesTab canEdit={canEdit} /> },
          { value: "vinculos", label: "Vínculos", icon: Link2, content: <LinksTab canEdit={canEdit} /> },
        ]}
      />
    </PageShell>
  );
}

