import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { ArrowDown, ArrowUp, Layers, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, DataTable, IconButton, StatusBadge, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { errorText } from "@/features/members/shared/helpers";
import { mediaSettingsApi, mediaSettingsKeys, type PieceType, type PieceTypeApprover, type TeamMember } from "./api";
import { PieceTypeSheet } from "./PieceTypeSheet";
import { pieceTypeToBody } from "./piece-type-body";

function chainLabel(chain: PieceTypeApprover[], team: TeamMember[]): string {
  if (chain.length === 0) return "Sem aprovação";
  return chain
    .map((a) => (a.type === "REQUESTER" ? "Solicitante" : a.type === "COORDINATION" ? "Coordenação" : (team.find((m) => m.id === a.userId)?.name ?? "Pessoa da equipe")))
    .join(" → ");
}

/** Mensagem da API num 409, ou `null` se o erro for outro. */
function conflictMessage(err: unknown): string | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 409) return null;
  const m = (err.response.data as { message?: string | string[] } | undefined)?.message;
  return (Array.isArray(m) ? m[0] : m) ?? "Este tipo de peça está em uso e não pode ser apagado.";
}

export function PieceTypesTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const types = useQuery({ queryKey: mediaSettingsKeys.pieceTypes, queryFn: mediaSettingsApi.pieceTypes });
  const team = useQuery({ queryKey: mediaSettingsKeys.team, queryFn: mediaSettingsApi.team });
  const [editing, setEditing] = useState<PieceType | "new" | null>(null);
  const [removing, setRemoving] = useState<PieceType | null>(null);
  const [inUse, setInUse] = useState<{ type: PieceType; message: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: mediaSettingsKeys.pieceTypes });
  const items = types.data ?? [];
  const members = team.data ?? [];

  const move = useMutation({
    mutationFn: ({ index, delta }: { index: number; delta: -1 | 1 }) => {
      const ids = items.map((t) => t.id);
      [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]];
      return mediaSettingsApi.reorderPieceTypes(ids);
    },
    onSuccess: () => void refresh(),
    onError: (e) => toast.error(errorText(e)),
  });

  const columns: DataTableColumn<PieceType>[] = [
    { id: "name", header: "Nome", primary: true, cell: (t) => <span className="font-medium">{t.name}</span> },
    { id: "lead", header: "Prazo", cell: (t) => `${t.minLeadDays} ${t.minLeadDays === 1 ? "dia" : "dias"}` },
    { id: "chain", header: "Aprovação", hideOnMobile: true, cell: (t) => chainLabel(t.approvalChain, members) },
    { id: "briefing", header: "No briefing", hideOnMobile: true, cell: (t) => (t.showInBriefing ? "Sim" : "Não") },
    { id: "status", header: "Situação", cell: (t) => <StatusBadge label={t.active ? "Ativo" : "Inativo"} tone={t.active ? "success" : "neutral"} /> },
  ];
  if (canEdit) {
    columns.push({
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      align: "right",
      cell: (t) => {
        const index = items.findIndex((x) => x.id === t.id);
        return (
          <div className="flex justify-end">
            <IconButton icon={ArrowUp} label={`Subir ${t.name}`} disabled={index <= 0 || move.isPending} onClick={() => move.mutate({ index, delta: -1 })} />
            <IconButton icon={ArrowDown} label={`Descer ${t.name}`} disabled={index === items.length - 1 || move.isPending} onClick={() => move.mutate({ index, delta: 1 })} />
            <IconButton icon={Pencil} label={`Editar ${t.name}`} onClick={() => setEditing(t)} />
            <IconButton icon={Trash2} label={`Apagar ${t.name}`} onClick={() => setRemoving(t)} />
          </div>
        );
      },
    });
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" className="gap-2" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Novo tipo de peça
          </Button>
        </div>
      )}
      <DataTable
        columns={columns}
        data={items}
        rowKey={(t) => t.id}
        isLoading={types.isLoading}
        error={types.error}
        onRetry={() => void types.refetch()}
        empty={{ icon: Layers, title: "Nenhum tipo de peça", description: "Cadastre os tipos de material que a igreja pede." }}
      />
      <PieceTypeSheet
        editing={editing}
        team={members}
        onClose={() => setEditing(null)}
        onSubmit={(v, existing) => {
          const body = pieceTypeToBody(v, existing);
          return existing ? mediaSettingsApi.updatePieceType(existing.id, body) : mediaSettingsApi.createPieceType(body);
        }}
        onSaved={() => {
          void refresh();
          toast.success("Salvo.");
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Apagar “${removing?.name}”?`}
        description="Esta ação não tem volta. Para só esconder o tipo, desative."
        confirmLabel="Apagar"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          try {
            await mediaSettingsApi.removePieceType(removing.id);
          } catch (err) {
            const message = conflictMessage(err);
            if (message === null) throw err;
            setInUse({ type: removing, message });
            return;
          }
          await refresh();
          toast.success("Tipo de peça apagado.");
        }}
      />
      <ConfirmDialog
        open={inUse !== null}
        onOpenChange={(o) => !o && setInUse(null)}
        title={`Não dá para apagar “${inUse?.type.name}”`}
        description={inUse?.message}
        confirmLabel="Desativar"
        onConfirm={async () => {
          if (!inUse) return;
          await mediaSettingsApi.updatePieceType(inUse.type.id, { active: false });
          await refresh();
          toast.success("Tipo de peça desativado.");
        }}
      />
    </div>
  );
}
