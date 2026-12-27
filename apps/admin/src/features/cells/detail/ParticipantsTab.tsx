import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, UserMinus, UserPlus, UsersRound } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog, EmptyState, IconButton, PersonAvatar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MemberSelect } from "@/features/members/shared";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate, formatPhone } from "@/lib/format";
import { cellsApi } from "../shared/cells-api";
import { whatsappLink } from "../shared/helpers";
import { cellKeys, type ParticipantItem } from "../shared/types";

function Row({ p, onLeave }: { p: ParticipantItem; onLeave?: () => void }) {
  const wa = whatsappLink(p.phoneIsWhatsapp ? p.phone : null);
  return (
    <li className="flex items-center gap-3 py-2">
      <PersonAvatar name={p.name} size="sm" />
      <div className="min-w-0 flex-1">
        <Link to={`/pessoas/${p.memberId}`} className="block truncate font-medium hover:underline">
          {p.name}
        </Link>
        <p className="truncate text-xs text-muted-foreground">
          {p.leftAt
            ? `Saiu em ${formatDate(p.leftAt)}${p.leftReason ? ` · ${p.leftReason}` : ""}`
            : `${p.phone ? formatPhone(p.phone) + " · " : ""}desde ${formatDate(p.joinedAt)}`}
        </p>
      </div>
      {wa && (
        <a href={wa} target="_blank" rel="noreferrer" title="Chamar no WhatsApp" aria-label={`Chamar ${p.name} no WhatsApp`} className="text-emerald-600 hover:text-emerald-700">
          <MessageCircle className="h-5 w-5" aria-hidden="true" />
        </a>
      )}
      {onLeave && <IconButton icon={UserMinus} label="Tirar da célula" variant="ghost" size="icon" onClick={onLeave} />}
    </li>
  );
}

/** Participantes atuais e ex-participantes. */
export function ParticipantsTab({ cellId, canEdit, active }: { cellId: string; canEdit: boolean; active: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: cellKeys.participants(cellId), queryFn: () => cellsApi.participants(cellId) });
  const [adding, setAdding] = useState(false);
  const [leaving, setLeaving] = useState<ParticipantItem | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: cellKeys.all });

  const add = useMutation({
    mutationFn: (memberId: string) => cellsApi.addParticipants(cellId, [memberId]),
    onSuccess: () => {
      refresh();
      toast.success("Participante adicionado.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  if (q.isLoading) return <Skeleton className="h-40 w-full" />;
  const current = q.data?.current ?? [];
  const previous = q.data?.previous ?? [];

  return (
    <div className="space-y-6">
      {canEdit && active && (
        <div className="flex flex-wrap items-center gap-2">
          {adding ? (
            <div className="w-full max-w-sm">
              <MemberSelect
                value={null}
                placeholder="Buscar pessoa para adicionar"
                excludeIds={current.map((c) => c.memberId)}
                onChange={(id) => {
                  if (id) add.mutate(id);
                  setAdding(false);
                }}
              />
            </div>
          ) : (
            <Button className="gap-2" onClick={() => setAdding(true)}>
              <UserPlus className="h-4 w-4" aria-hidden="true" /> Adicionar participante
            </Button>
          )}
        </div>
      )}
      {current.length === 0 ? (
        <EmptyState title="Nenhum participante" description="Adicione as pessoas que frequentam esta célula." icon={UsersRound} compact />
      ) : (
        <ul className="divide-y rounded-lg border px-3">
          {current.map((p) => (
            <Row key={p.id} p={p} onLeave={canEdit && active ? () => setLeaving(p) : undefined} />
          ))}
        </ul>
      )}
      {previous.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-muted-foreground">Ex-participantes ({previous.length})</h3>
          <ul className="divide-y rounded-lg border px-3">
            {previous.map((p) => (
              <Row key={p.id} p={p} />
            ))}
          </ul>
        </section>
      )}
      <ConfirmDialog
        open={!!leaving}
        onOpenChange={(o) => !o && setLeaving(null)}
        title={`Tirar ${leaving?.name ?? ""} da célula?`}
        description="A pessoa vira ex-participante e o histórico de presença é mantido."
        confirmLabel="Tirar da célula"
        destructive
        onConfirm={async () => {
          if (!leaving) return;
          await cellsApi.leave(cellId, leaving.id, null);
          refresh();
          toast.success("Participante removido.");
        }}
      />
    </div>
  );
}
