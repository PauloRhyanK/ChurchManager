import { useQueryClient } from "@tanstack/react-query";
import { Trash2, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, EmptyState, FormRow, IconButton, PersonAvatar, SideSheetForm } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MemberSelect } from "../shared/MemberSelect";
import { membersApi } from "../shared/members-api";
import { SelectField } from "../shared/SelectField";
import { RELATION_OPTIONS, memberKeys, type MemberDetail, type MemberRelationship, type RelationType } from "../shared/types";

const schema = z
  .object({ type: z.string().min(1, "Escolha o parentesco."), relatedMemberId: z.string(), relatedName: z.string() })
  .refine((v) => v.relatedMemberId || v.relatedName.trim(), {
    path: ["relatedName"],
    message: "Escolha uma pessoa cadastrada ou digite o nome.",
  });
type Values = z.infer<typeof schema>;

const relLabel = (t: RelationType) => RELATION_OPTIONS.find((o) => o.value === t)?.label ?? t;

export function FamilyTab({ member, canEdit }: { member: MemberDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<MemberRelationship | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: memberKeys.all });

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" className="gap-2" onClick={() => setAdding(true)}>
            <UserPlus className="h-4 w-4" aria-hidden="true" /> Ligar familiar
          </Button>
        </div>
      )}
      {member.relationships.length === 0 ? (
        <EmptyState icon={Users} title="Sem familiares ligados" description="Ligue cônjuge, filhos, pais e outros parentes." compact />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {member.relationships.map((r) => (
            <li key={r.id} className="flex items-center gap-3 p-3">
              <PersonAvatar name={r.relatedName ?? "?"} photoUrl={r.related?.photoUrl} size="md" />
              <div className="min-w-0 flex-1">
                {r.related ? (
                  <Link to={`/pessoas/${r.related.id}`} className="truncate font-medium hover:underline">
                    {r.relatedName}
                  </Link>
                ) : (
                  <p className="truncate font-medium">{r.relatedName}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {relLabel(r.type)}
                  {!r.related && " · sem ficha"}
                </p>
              </div>
              {canEdit && <IconButton icon={Trash2} label="Desfazer vínculo" onClick={() => setRemoving(r)} />}
            </li>
          ))}
        </ul>
      )}

      <SideSheetForm<Values, Values>
        open={adding}
        onOpenChange={setAdding}
        title="Ligar familiar"
        description="Escolha alguém já cadastrado ou digite o nome de quem não tem ficha."
        schema={schema}
        defaultValues={{ type: "", relatedMemberId: "", relatedName: "" }}
        submitLabel="Ligar"
        onSubmit={(v) =>
          membersApi.addRelationship(member.id, {
            type: v.type as RelationType,
            relatedMemberId: v.relatedMemberId || null,
            relatedName: v.relatedMemberId ? null : v.relatedName.trim() || null,
          })
        }
        onSuccess={() => {
          void refresh();
          toast.success("Familiar ligado.");
        }}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="type" label="Parentesco" description={`A pessoa ligada é … de ${member.fullName.split(" ")[0]}.`}>
              {(f) => <SelectField value={f.value} onChange={f.onChange} options={RELATION_OPTIONS} placeholder="Escolher" />}
            </FormRow>
            <FormRow control={form.control} name="relatedMemberId" label="Pessoa cadastrada">
              {(f) => <MemberSelect value={f.value || null} onChange={(id) => f.onChange(id ?? "")} excludeIds={[member.id]} />}
            </FormRow>
            {!form.watch("relatedMemberId") && (
              <FormRow control={form.control} name="relatedName" label="Ou só o nome">
                {(f) => <Input placeholder="Quem ainda não tem ficha" {...f} />}
              </FormRow>
            )}
          </>
        )}
      </SideSheetForm>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Desfazer este vínculo?"
        description="O vínculo inverso, se existir, também sai. As fichas não são apagadas."
        confirmLabel="Desfazer"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await membersApi.removeRelationship(member.id, removing.id);
          await refresh();
          toast.success("Vínculo desfeito.");
        }}
      />
    </div>
  );
}
