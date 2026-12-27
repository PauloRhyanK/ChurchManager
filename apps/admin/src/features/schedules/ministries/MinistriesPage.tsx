import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderPlus, Layers, Pencil, Plus, Trash2, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, EmptyState, FormRow, IconButton, PageShell, SideSheetForm } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { schedulesApi } from "../shared/api";
import { SCHEDULES_KEY } from "../shared/labels";
import type { MinistryItem, MinistryRole } from "../shared/types";

const NO_AREA = "__none";

const roleSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da função.").max(120, "Máximo de 120 caracteres."),
  areaId: z.string(),
  instructions: z.string().max(2000, "Máximo de 2000 caracteres."),
  isGeneric: z.boolean(),
});
type RoleValues = z.infer<typeof roleSchema>;

function RoleSheet({
  ministry,
  role,
  open,
  onClose,
}: {
  ministry: MinistryItem;
  role: MinistryRole | null;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  return (
    <SideSheetForm<RoleValues, RoleValues>
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={role ? "Editar função" : `Nova função em ${ministry.name}`}
      schema={roleSchema}
      defaultValues={{
        name: role?.name ?? "",
        areaId: role?.areaId ?? NO_AREA,
        instructions: role?.instructions ?? "",
        isGeneric: role?.isGeneric ?? false,
      }}
      onSubmit={async (v) => {
        const body = {
          name: v.name,
          areaId: v.areaId === NO_AREA ? null : v.areaId,
          instructions: v.instructions.trim() || null,
          isGeneric: v.isGeneric,
        };
        if (role) await schedulesApi.updateRole(role.id, body);
        else await schedulesApi.createRole({ ...body, ministryId: ministry.id });
        await qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
      }}
      onSuccess={() => toast.success(role ? "Função atualizada." : "Função criada.")}
    >
      {(form) => (
        <>
          <FormRow control={form.control} name="name" label="Nome">
            {(f) => <Input {...f} maxLength={120} placeholder="Ex.: Câmera 1, Recepção, Violão" />}
          </FormRow>
          <FormRow control={form.control} name="areaId" label="Área (opcional)">
            {(f) => (
              <Select value={f.value} onValueChange={f.onChange}>
                <SelectTrigger aria-label="Área">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_AREA}>Sem área</SelectItem>
                  {ministry.areas.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormRow>
          <FormRow control={form.control} name="instructions" label="Instruções para quem serve" description="Aparece em Minhas escalas.">
            {(f) => <Textarea {...f} rows={4} maxLength={2000} />}
          </FormRow>
          <FormRow control={form.control} name="isGeneric" label="Função genérica" description="Qualquer voluntário do ministério pode ser escalado, sem cadastro prévio da função.">
            {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} aria-label="Função genérica" />}
          </FormRow>
        </>
      )}
    </SideSheetForm>
  );
}

const areaSchema = z.object({ name: z.string().trim().min(1, "Informe o nome da área.").max(120) });

function AreaSheet({ ministry, open, onClose }: { ministry: MinistryItem; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  return (
    <SideSheetForm<z.infer<typeof areaSchema>, z.infer<typeof areaSchema>>
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Nova área em ${ministry.name}`}
      description="Áreas agrupam funções (ex.: Som, Imagem)."
      width="sm"
      schema={areaSchema}
      defaultValues={{ name: "" }}
      onSubmit={async (v) => {
        await schedulesApi.createArea({ ministryId: ministry.id, name: v.name });
        await qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
      }}
      onSuccess={() => toast.success("Área criada.")}
    >
      {(form) => (
        <FormRow control={form.control} name="name" label="Nome">
          {(f) => <Input {...f} maxLength={120} />}
        </FormRow>
      )}
    </SideSheetForm>
  );
}

export default function MinistriesPage() {
  const { can } = usePermissions();
  const canEdit = can("SCHEDULES", "EDIT");
  const qc = useQueryClient();
  const query = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries });
  const [roleSheet, setRoleSheet] = useState<{ ministry: MinistryItem; role: MinistryRole | null } | null>(null);
  const [areaFor, setAreaFor] = useState<MinistryItem | null>(null);
  const [toDelete, setToDelete] = useState<MinistryRole | null>(null);
  const del = useMutation({
    mutationFn: (id: string) => schedulesApi.deleteRole(id),
    onSuccess: (r) => {
      toast.success(r.deactivated ? "Função desativada (já tinha uso)." : "Função removida.");
      qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
    },
  });

  return (
    <PageShell
      title="Ministérios e funções"
      icon={Layers}
      description="Cada ministério tem as funções que entram nas escalas. Quem lidera vem do cadastro de Pessoas."
    >
      {query.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      ) : query.error ? (
        <EmptyState title="Não foi possível carregar" description={getApiErrorMessage(query.error)} />
      ) : !query.data?.length ? (
        <EmptyState title="Nenhum ministério cadastrado" description="Cadastre os ministérios em Igreja → Ministérios." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {query.data.map((m) => {
            const active = m.roles.filter((r) => r.active);
            return (
              <Card key={m.id}>
                <CardHeader className="flex-row items-start justify-between gap-2 space-y-0">
                  <div className="min-w-0">
                    <CardTitle className="text-base">{m.name}</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {m.leaders.length ? `Líder: ${m.leaders.map((l) => l.name).join(", ")}` : "Sem líder definido"}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex shrink-0">
                      <IconButton icon={FolderPlus} label="Nova área" onClick={() => setAreaFor(m)} />
                      <IconButton icon={Plus} label="Nova função" onClick={() => setRoleSheet({ ministry: m, role: null })} />
                    </div>
                  )}
                </CardHeader>
                <CardContent className="space-y-3">
                  {m.areas.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {m.areas.map((a) => (
                        <Badge key={a.id} variant="secondary">
                          {a.name}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {active.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nenhuma função ainda.</p>
                  ) : (
                    <ul className="divide-y rounded-md border">
                      {active.map((r) => (
                        <li key={r.id} className="flex items-center gap-2 px-3 py-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">
                              {r.name}
                              {r.isGeneric && <span className="ml-2 text-xs font-normal text-muted-foreground">genérica</span>}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {m.areas.find((a) => a.id === r.areaId)?.name ?? "Sem área"}
                            </p>
                          </div>
                          <span className="flex items-center gap-1 text-xs text-muted-foreground" title="Voluntários com esta função">
                            <Users className="h-3.5 w-3.5" aria-hidden="true" />
                            {r.volunteers}
                          </span>
                          {canEdit && (
                            <>
                              <IconButton icon={Pencil} label="Editar função" onClick={() => setRoleSheet({ ministry: m, role: r })} />
                              <IconButton icon={Trash2} label="Remover função" onClick={() => setToDelete(r)} />
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      {roleSheet && (
        <RoleSheet ministry={roleSheet.ministry} role={roleSheet.role} open onClose={() => setRoleSheet(null)} />
      )}
      {areaFor && <AreaSheet ministry={areaFor} open onClose={() => setAreaFor(null)} />}
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={`Remover a função "${toDelete?.name ?? ""}"?`}
        description="Se ela já foi usada em escalas, só será desativada."
        confirmLabel="Remover"
        destructive
        onConfirm={() => toDelete && del.mutateAsync(toDelete.id)}
      />
    </PageShell>
  );
}
