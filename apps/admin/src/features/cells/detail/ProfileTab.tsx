import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, IconButton, SideSheetForm } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { MemberSelect } from "@/features/members/shared";
import { SelectField } from "@/features/members/shared/SelectField";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { cellsApi } from "../shared/cells-api";
import { PublicFinderSection } from "./PublicFinderSection";
import { whenLabel } from "../shared/helpers";
import { FREQUENCY_OPTIONS, KIND_OPTIONS, cellKeys, type CellDetail, type LeaderRole } from "../shared/types";

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{children || "—"}</dd>
    </div>
  );
}

const leadersSchema = z.object({
  items: z.array(z.object({ memberId: z.string().min(1, "Escolha a pessoa."), role: z.string() })),
});
type LeadersValues = z.infer<typeof leadersSchema>;

/** Perfil da célula: dados, líderes e situação. */
export function ProfileTab({ cell, onEdit }: { cell: CellDetail; onEdit: () => void }) {
  const qc = useQueryClient();
  const { can } = usePermissions();
  const [editingLeaders, setEditingLeaders] = useState(false);
  const [closing, setClosing] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: cellKeys.all });
  const reopen = useMutation({
    mutationFn: () => cellsApi.reopen(cell.id),
    onSuccess: () => {
      refresh();
      toast.success("Célula reaberta.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const address = [cell.street && `${cell.street}${cell.streetNumber ? `, ${cell.streetNumber}` : ""}`, cell.complement, cell.district, cell.city && `${cell.city}${cell.state ? `/${cell.state}` : ""}`]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onEdit}>
          Editar dados
        </Button>
        {cell.canManage && <Button variant="outline" onClick={() => setEditingLeaders(true)}>Líderes e auxiliares</Button>}
        {cell.canManage &&
          (cell.status === "ACTIVE" ? (
            <Button variant="ghost" className="text-destructive" onClick={() => setClosing(true)}>
              Encerrar célula
            </Button>
          ) : cell.status === "CLOSED" ? (
            <Button variant="ghost" onClick={() => reopen.mutate()}>
              Reabrir célula
            </Button>
          ) : null)}
      </div>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Item label="Reunião">{whenLabel(cell)}</Item>
        <Item label="Frequência">{FREQUENCY_OPTIONS.find((f) => f.value === cell.frequency)?.label}</Item>
        <Item label="Tipo">{KIND_OPTIONS.find((k) => k.value === cell.kind)?.label}</Item>
        <Item label="Rede / supervisão">{cell.nodePath.join(" › ")}</Item>
        <Item label="Filial">{cell.branchName}</Item>
        <Item label="Endereço">{cell.isOnline ? `Online${cell.onlineUrl ? ` · ${cell.onlineUrl}` : ""}` : address}</Item>
        <Item label="Líderes">
          {cell.leaders.filter((l) => l.role === "LEADER").map((l) => l.name).join(", ")}
        </Item>
        <Item label="Auxiliares">
          {cell.leaders.filter((l) => l.role === "ASSISTANT").map((l) => l.name).join(", ")}
        </Item>
        <Item label="Origem">{cell.originCell?.name}</Item>
        {cell.status !== "ACTIVE" && (
          <Item label="Encerrada em">{cell.closedAt ? `${formatDate(cell.closedAt)}${cell.closedReason ? ` · ${cell.closedReason}` : ""}` : null}</Item>
        )}
      </dl>
      {cell.description && <p className="whitespace-pre-line text-sm text-muted-foreground">{cell.description}</p>}
      <PublicFinderSection cell={cell} canEdit={can("CELLS", "EDIT")} />

      <SideSheetForm<LeadersValues, LeadersValues>
        open={editingLeaders}
        onOpenChange={setEditingLeaders}
        title="Líderes e auxiliares"
        schema={leadersSchema}
        defaultValues={{ items: cell.leaders.map((l) => ({ memberId: l.memberId, role: l.role })) }}
        onSubmit={(v) => cellsApi.setLeaders(cell.id, v.items.map((i) => ({ memberId: i.memberId, role: i.role as LeaderRole })))}
        onSuccess={() => {
          refresh();
          toast.success("Líderes atualizados.");
        }}
      >
        {(form) => {
          const items = form.watch("items");
          return (
            <div className="space-y-3">
              {items.map((it, i) => (
                <div key={i} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1fr_9rem_auto]">
                  <MemberSelect
                    value={it.memberId || null}
                    clearable={false}
                    onChange={(id) => form.setValue(`items.${i}.memberId`, id ?? "", { shouldDirty: true })}
                  />
                  <div className="col-span-2 sm:col-span-1 sm:order-none">
                    <SelectField
                      value={it.role}
                      onChange={(v) => form.setValue(`items.${i}.role`, v, { shouldDirty: true })}
                      options={[
                        { value: "LEADER", label: "Líder" },
                        { value: "ASSISTANT", label: "Auxiliar" },
                      ]}
                    />
                  </div>
                  <IconButton
                    icon={Trash2}
                    label="Tirar"
                    variant="ghost"
                    size="icon"
                    type="button"
                    onClick={() => form.setValue("items", items.filter((_, j) => j !== i), { shouldDirty: true })}
                  />
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-2"
                onClick={() => form.setValue("items", [...items, { memberId: "", role: "LEADER" }], { shouldDirty: true })}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar
              </Button>
            </div>
          );
        }}
      </SideSheetForm>

      <ConfirmDialog
        open={closing}
        onOpenChange={setClosing}
        title="Encerrar esta célula?"
        description="Ela sai das listas de células ativas e deixa de cobrar relatório. Dá para reabrir depois."
        confirmLabel="Encerrar"
        destructive
        onConfirm={async () => {
          await cellsApi.close(cell.id, null);
          refresh();
          toast.success("Célula encerrada.");
        }}
      />
    </div>
  );
}
