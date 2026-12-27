import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Globe2, MapPin, Phone } from "lucide-react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { getApiErrorMessage } from "@/lib/api";
import { cellsApi } from "../shared/cells-api";
import { whenLabel } from "../shared/helpers";
import { KIND_OPTIONS, cellKeys, type CellDetail } from "../shared/types";

/** Buscador público do site: liga/desliga e mostra a prévia do que aparece (só dados públicos). */
export function PublicFinderSection({ cell, canEdit }: { cell: CellDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: { isPublic?: boolean; publicLeaderContact?: boolean }) => cellsApi.update(cell.id, body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: cellKeys.all }),
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const leader = cell.leaders.find((l) => l.role === "LEADER");
  const place = cell.isOnline ? "Online" : [cell.district, cell.city && `${cell.city}${cell.state ? `/${cell.state}` : ""}`].filter(Boolean).join(" · ");
  const hasPoint = !cell.isOnline && cell.latitude !== null && cell.longitude !== null;
  const editable = canEdit && cell.status === "ACTIVE";

  return (
    <section className="space-y-3 rounded-lg border p-4" aria-label="Buscador público">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Globe2 className="h-4 w-4" aria-hidden="true" /> Buscador de células do site
      </h3>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <span className="inline-flex items-center gap-2">
          <Switch id="pub" checked={cell.isPublic} disabled={!editable || save.isPending} onCheckedChange={(v) => save.mutate({ isPublic: v })} />
          <Label htmlFor="pub">Aparece no buscador</Label>
        </span>
        <span className="inline-flex items-center gap-2">
          <Switch
            id="pub-contact"
            checked={cell.publicLeaderContact}
            disabled={!editable || !cell.isPublic || save.isPending}
            onCheckedChange={(v) => save.mutate({ publicLeaderContact: v })}
          />
          <Label htmlFor="pub-contact" title="Só com a permissão do líder">
            Mostrar contato do líder
          </Label>
        </span>
      </div>
      {cell.isPublic ? (
        <div className="space-y-1 rounded-md bg-muted/50 p-3 text-sm" aria-label="Prévia">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Prévia do que o visitante vê</p>
          <p className="font-medium">{cell.name}</p>
          <p className="text-muted-foreground">
            {KIND_OPTIONS.find((k) => k.value === cell.kind)?.label} · {whenLabel(cell)}
          </p>
          <p className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" /> {place || "Sem bairro ou cidade informados"}
          </p>
          {!cell.isOnline && (
            <p className="text-xs text-muted-foreground">
              {hasPoint ? "Aparece no mapa num ponto aproximado (cerca de 1 km), nunca o endereço exato." : "Sem ponto no mapa: informe latitude e longitude em Editar dados."}
            </p>
          )}
          {cell.publicLeaderContact && leader ? (
            <p className="flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5" aria-hidden="true" /> {leader.name} · telefone cadastrado do líder
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">Sem telefone nem nome do líder.</p>
          )}
          {cell.description && <p className="whitespace-pre-line text-muted-foreground">{cell.description}</p>}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">A célula não aparece no site.</p>
      )}
    </section>
  );
}
