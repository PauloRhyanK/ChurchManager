import { useQueryClient } from "@tanstack/react-query";
import { Crown, HandHelping, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, EmptyState, IconButton, SideSheetForm, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { formatDate } from "@/lib/format";
import { nn } from "../shared/helpers";
import { membersApi } from "../shared/members-api";
import { SelectField } from "../shared/SelectField";
import { memberKeys, type MemberDetail } from "../shared/types";
import { useMemberOptions } from "../shared/use-member-options";

const schema = z.object({
  items: z.array(
    z.object({
      ministryId: z.string().min(1, "Escolha o ministério."),
      roleName: z.string(),
      isLeader: z.boolean(),
      joinedAt: z.string(),
    }),
  ),
});
type Values = z.infer<typeof schema>;

export function MinistriesTab({ member, canEdit }: { member: MemberDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" className="gap-2" onClick={() => setOpen(true)}>
            <Pencil className="h-4 w-4" aria-hidden="true" /> Editar ministérios
          </Button>
        </div>
      )}
      {member.ministries.length === 0 ? (
        <EmptyState icon={HandHelping} title="Fora dos ministérios" description="Nenhuma participação registrada." compact />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {member.ministries.map((m) => (
            <li key={m.id} className="flex items-center gap-3 p-3">
              <HandHelping className="h-5 w-5 flex-none text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{m.ministryName}</p>
                <p className="text-xs text-muted-foreground">
                  {[m.roleName, m.joinedAt ? `desde ${formatDate(m.joinedAt)}` : null].filter(Boolean).join(" · ") || "Participante"}
                </p>
              </div>
              {m.isLeader && <StatusBadge label="Líder" tone="primary" icon={Crown} />}
            </li>
          ))}
        </ul>
      )}

      <SideSheetForm<Values, Values>
        open={open}
        onOpenChange={setOpen}
        title="Ministérios"
        description="A lista abaixo substitui a atual. Entradas e saídas vão para a linha do tempo."
        width="lg"
        schema={schema}
        defaultValues={{
          items: member.ministries.map((m) => ({
            ministryId: m.ministryId,
            roleName: m.roleName ?? "",
            isLeader: m.isLeader,
            joinedAt: m.joinedAt ?? "",
          })),
        }}
        onSubmit={(v) =>
          membersApi.replaceMinistries(
            member.id,
            v.items.map((i) => ({
              ministryId: i.ministryId,
              roleName: nn(i.roleName),
              isLeader: i.isLeader,
              joinedAt: i.joinedAt || null,
            })),
          )
        }
        onSuccess={() => {
          void qc.invalidateQueries({ queryKey: memberKeys.all });
          toast.success("Ministérios salvos.");
        }}
      >
        {(form) => <Rows form={form} />}
      </SideSheetForm>
    </div>
  );
}

function Rows({ form }: { form: UseFormReturn<Values> }) {
  const options = useMemberOptions();
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "items" });
  const err = form.formState.errors.items;
  return (
    <div className="space-y-3">
      {fields.map((f, i) => (
        <div key={f.id} className="space-y-2 rounded-lg border p-3">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <SelectField
                value={form.watch(`items.${i}.ministryId`)}
                onChange={(v) => form.setValue(`items.${i}.ministryId`, v, { shouldDirty: true, shouldValidate: true })}
                options={options.ministries.map((m) => ({ value: m.id, label: m.name }))}
                placeholder="Ministério"
              />
            </div>
            <IconButton icon={Trash2} label="Tirar do ministério" onClick={() => remove(i)} />
          </div>
          {err?.[i]?.ministryId && <p className="text-sm text-destructive">{err[i]?.ministryId?.message}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <Input placeholder="Função (opcional)" {...form.register(`items.${i}.roleName`)} />
            <DateField
              value={form.watch(`items.${i}.joinedAt`)}
              onChange={(v) => form.setValue(`items.${i}.joinedAt`, v, { shouldDirty: true })}
              className="w-full"
              aria-label="Entrada"
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={form.watch(`items.${i}.isLeader`)}
              onCheckedChange={(v) => form.setValue(`items.${i}.isLeader`, v, { shouldDirty: true })}
            />
            Líder do ministério
          </label>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => append({ ministryId: "", roleName: "", isLeader: false, joinedAt: "" })}>
        <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar ministério
      </Button>
    </div>
  );
}
