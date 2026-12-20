import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, FileText, ListPlus, Plus, Settings, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, EmptyState, EntityTabs, FormRow, IconButton, PageShell, SideSheetForm, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { errorText } from "../shared/helpers";
import { membersApi } from "../shared/members-api";
import { SelectField } from "../shared/SelectField";
import { memberKeys, type ConsentTerm, type FieldDefinition, type FieldType, type MemberTitle } from "../shared/types";

const FIELD_TYPE_OPTIONS: { value: FieldType; label: string }[] = [
  { value: "TEXT", label: "Texto" },
  { value: "NUMBER", label: "Número" },
  { value: "DATE", label: "Data" },
  { value: "BOOLEAN", label: "Sim / não" },
  { value: "SELECT", label: "Escolha de uma lista" },
];

/** `/pessoas/configuracoes`: cargos, campos personalizados e termos de consentimento. */
export default function MembersSettingsPage() {
  const canEdit = usePermissions().can("MEMBERS", "EDIT");
  return (
    <PageShell
      title="Configurações de Pessoas"
      description="Cargos, campos extras da ficha e textos dos termos."
      icon={Settings}
      back={{ to: "/pessoas", label: "Pessoas" }}
    >
      <EntityTabs
        tabs={[
          { value: "cargos", label: "Cargos", icon: BadgeCheck, content: <TitlesPanel canEdit={canEdit} /> },
          { value: "campos", label: "Campos da ficha", icon: ListPlus, content: <FieldsPanel canEdit={canEdit} /> },
          { value: "termos", label: "Termos de consentimento", icon: FileText, content: <TermsPanel canEdit={canEdit} /> },
        ]}
      />
    </PageShell>
  );
}

// ---------- cargos ----------

const titleSchema = z.object({ name: z.string().trim().min(1, "Informe o nome do cargo.") });

function TitlesPanel({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: memberKeys.titles, queryFn: membersApi.titles });
  const [editing, setEditing] = useState<MemberTitle | "new" | null>(null);
  const [removing, setRemoving] = useState<MemberTitle | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["members"] });
  const toggle = useMutation({
    mutationFn: (t: MemberTitle) => membersApi.updateTitle(t.id, { active: !t.active }),
    onSuccess: () => void refresh(),
    onError: (e) => toast.error(errorText(e)),
  });
  const items = q.data?.items ?? [];

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" className="gap-2" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Novo cargo
          </Button>
        </div>
      )}
      {!q.isLoading && items.length === 0 ? (
        <EmptyState icon={BadgeCheck} title="Nenhum cargo" description="Pastor, presbítero, diácono, obreiro… cadastre os da sua igreja." compact />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {items.map((t) => (
            <li key={t.id} className="flex items-center gap-3 p-3">
              <button type="button" className="min-w-0 flex-1 text-left" disabled={!canEdit} onClick={() => setEditing(t)}>
                <p className="truncate font-medium">{t.name}</p>
                <p className="text-xs text-muted-foreground">{t.membersCount ?? 0} pessoa(s)</p>
              </button>
              {!t.active && <StatusBadge label="Inativo" tone="neutral" />}
              {canEdit && (
                <>
                  <Switch checked={t.active} onCheckedChange={() => toggle.mutate(t)} aria-label={`Ativar ${t.name}`} />
                  <IconButton icon={Trash2} label="Excluir cargo" onClick={() => setRemoving(t)} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <SideSheetForm<z.infer<typeof titleSchema>, z.infer<typeof titleSchema>>
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? "Novo cargo" : "Editar cargo"}
        schema={titleSchema}
        defaultValues={{ name: editing && editing !== "new" ? editing.name : "" }}
        onSubmit={(v) =>
          editing && editing !== "new" ? membersApi.updateTitle(editing.id, { name: v.name.trim() }) : membersApi.createTitle({ name: v.name.trim() })
        }
        onSuccess={() => {
          void refresh();
          toast.success("Salvo.");
        }}
      >
        {(form) => (
          <FormRow control={form.control} name="name" label="Nome do cargo">
            {(f) => <Input autoFocus {...f} />}
          </FormRow>
        )}
      </SideSheetForm>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Excluir “${removing?.name}”?`}
        description="As pessoas com este cargo ficam sem cargo. Para só esconder, desative."
        confirmLabel="Excluir"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await membersApi.deleteTitle(removing.id);
          await refresh();
          toast.success("Cargo excluído.");
        }}
      />
    </div>
  );
}

// ---------- campos ----------

const fieldSchema = z
  .object({ label: z.string().trim().min(1, "Informe o nome do campo."), type: z.string().min(1), options: z.string(), required: z.boolean() })
  .refine((v) => v.type !== "SELECT" || v.options.split("\n").some((o) => o.trim()), {
    path: ["options"],
    message: "Informe ao menos uma opção.",
  });
type FieldValues = z.infer<typeof fieldSchema>;

function FieldsPanel({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: memberKeys.fields, queryFn: membersApi.fields });
  const [editing, setEditing] = useState<FieldDefinition | "new" | null>(null);
  const [removing, setRemoving] = useState<FieldDefinition | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["members"] });
  const toggle = useMutation({
    mutationFn: (f: FieldDefinition) => membersApi.updateField(f.id, { active: !f.active }),
    onSuccess: () => void refresh(),
    onError: (e) => toast.error(errorText(e)),
  });
  const items = q.data?.items ?? [];
  const current = editing && editing !== "new" ? editing : null;

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" className="gap-2" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Novo campo
          </Button>
        </div>
      )}
      {!q.isLoading && items.length === 0 ? (
        <EmptyState icon={ListPlus} title="Nenhum campo extra" description="Crie campos próprios para a ficha (ex.: tamanho da camiseta)." compact />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {items.map((f) => (
            <li key={f.id} className="flex items-center gap-3 p-3">
              <button type="button" className="min-w-0 flex-1 text-left" disabled={!canEdit} onClick={() => setEditing(f)}>
                <p className="truncate font-medium">
                  {f.label}
                  {f.required && " *"}
                </p>
                <p className="text-xs text-muted-foreground">{FIELD_TYPE_OPTIONS.find((o) => o.value === f.type)?.label}</p>
              </button>
              {canEdit && (
                <>
                  <Switch checked={f.active} onCheckedChange={() => toggle.mutate(f)} aria-label={`Ativar ${f.label}`} />
                  <IconButton icon={Trash2} label="Excluir campo" onClick={() => setRemoving(f)} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <SideSheetForm<FieldValues, FieldValues>
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={current ? "Editar campo" : "Novo campo"}
        schema={fieldSchema}
        defaultValues={{
          label: current?.label ?? "",
          type: current?.type ?? "TEXT",
          options: (current?.options ?? []).join("\n"),
          required: current?.required ?? false,
        }}
        onSubmit={(v) => {
          const options = v.type === "SELECT" ? v.options.split("\n").map((o) => o.trim()).filter(Boolean) : undefined;
          return current
            ? membersApi.updateField(current.id, { label: v.label.trim(), required: v.required, ...(current.type === "SELECT" ? { options } : {}) })
            : membersApi.createField({ label: v.label.trim(), type: v.type as FieldType, options, required: v.required });
        }}
        onSuccess={() => {
          void refresh();
          toast.success("Salvo.");
        }}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="label" label="Nome do campo">
              {(f) => <Input autoFocus {...f} />}
            </FormRow>
            <FormRow control={form.control} name="type" label="Tipo" description={current ? "O tipo não muda depois de criado." : undefined}>
              {(f) => <SelectField value={f.value} onChange={f.onChange} options={FIELD_TYPE_OPTIONS} disabled={!!current} />}
            </FormRow>
            {(form.watch("type") === "SELECT") && (
              <FormRow control={form.control} name="options" label="Opções" description="Uma por linha.">
                {(f) => <Textarea rows={5} {...f} />}
              </FormRow>
            )}
            <FormRow control={form.control} name="required" label="Obrigatório" description="Aparece marcado com * na ficha. O cadastro rápido não exige.">
              {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} ref={f.ref} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Excluir “${removing?.label}”?`}
        description="Os valores já preenchidos nas fichas também são apagados. Para só esconder, desative."
        confirmLabel="Excluir"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await membersApi.deleteField(removing.id);
          await refresh();
          toast.success("Campo excluído.");
        }}
      />
    </div>
  );
}

// ---------- termos ----------

function TermsPanel({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: memberKeys.terms, queryFn: membersApi.terms });
  const [draft, setDraft] = useState<ConsentTerm[]>([]);
  useEffect(() => {
    if (q.data) setDraft(q.data.items);
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => membersApi.putTerms(draft.map((t) => ({ purpose: t.purpose, version: t.version.trim(), text: t.text.trim() }))),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: memberKeys.terms });
      toast.success("Termos salvos.");
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const set = (i: number, patch: Partial<ConsentTerm>) => setDraft((d) => d.map((t, k) => (k === i ? { ...t, ...patch } : t)));
  const invalid = draft.some((t) => !t.version.trim() || !t.text.trim());

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        O texto vigente é guardado em cada consentimento, como foi aceito. Ao mudar o texto, aumente a versão.
      </p>
      {draft.map((t, i) => (
        <div key={t.purpose} className="space-y-2 rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium">{t.label}</p>
            <Input
              className="w-24"
              value={t.version}
              maxLength={32}
              disabled={!canEdit}
              onChange={(e) => set(i, { version: e.target.value })}
              aria-label={`Versão do termo ${t.label}`}
              title="Versão do termo"
            />
          </div>
          <Textarea rows={4} value={t.text} disabled={!canEdit} onChange={(e) => set(i, { text: e.target.value })} aria-label={`Texto do termo ${t.label}`} />
        </div>
      ))}
      {canEdit && (
        <div className="flex justify-end">
          <Button disabled={save.isPending || invalid} onClick={() => save.mutate()}>
            {save.isPending ? "Salvando…" : "Salvar termos"}
          </Button>
        </div>
      )}
    </div>
  );
}
