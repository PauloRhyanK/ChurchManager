import { useQuery } from "@tanstack/react-query";
import { Archive, ArchiveRestore, FolderTree, Pencil, Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, EmptyState, FormRow, IconButton, SideSheetForm } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { LEDGER_KEY, ledgerApi, useInvalidateLedger, type LedgerCategoryKind, type LedgerCategoryNode } from "../shared";

const categorySchema = z.object({
  name: z.string().trim().min(1, "Informe o nome.").max(120, "Máximo de 120 caracteres."),
  kind: z.enum(["INCOME", "EXPENSE"]),
  parentId: z.string(),
  code: z.string().max(20, "Máximo de 20 caracteres."),
});
type CategoryValues = z.infer<typeof categorySchema>;
const NO_PARENT = "__root__";

function CategorySheet({
  onClose,
  editing,
  preset,
  tree,
}: {
  onClose: () => void;
  editing: LedgerCategoryNode | null;
  preset: { kind: LedgerCategoryKind; parentId: string } | null;
  tree: LedgerCategoryNode[];
}) {
  const invalidate = useInvalidateLedger();
  return (
    <SideSheetForm<CategoryValues, CategoryValues>
      open
      onOpenChange={(o) => !o && onClose()}
      title={editing ? "Editar categoria" : preset?.parentId ? "Nova subcategoria" : "Nova categoria"}
      schema={categorySchema}
      defaultValues={{
        name: editing?.name ?? "",
        kind: editing?.kind ?? preset?.kind ?? "EXPENSE",
        parentId: editing?.parentId ?? (preset?.parentId || NO_PARENT),
        code: editing?.code ?? "",
      }}
      onSubmit={async (v) => {
        const parentId = v.parentId === NO_PARENT ? null : v.parentId;
        if (editing) {
          await ledgerApi.updateCategory(editing.id, { name: v.name, parentId, code: v.code.trim() || null });
        } else {
          await ledgerApi.createCategory({
            kind: v.kind,
            name: v.name,
            ...(parentId ? { parentId } : {}),
            ...(v.code.trim() ? { code: v.code.trim() } : {}),
          });
        }
        await invalidate();
      }}
      onSuccess={() => toast.success("Categoria salva.")}
      width="sm"
    >
      {(form) => {
        const kind = form.watch("kind");
        const parents = tree.filter((c) => c.kind === kind && c.id !== editing?.id && !(editing && editing.children.length > 0));
        return (
          <>
            <FormRow control={form.control} name="name" label="Nome">
              {(f) => <Input {...f} maxLength={120} />}
            </FormRow>
            {!editing && (
              <FormRow control={form.control} name="kind" label="Tipo">
                {(f) => (
                  <Select
                    value={f.value}
                    onValueChange={(v) => {
                      f.onChange(v);
                      form.setValue("parentId", NO_PARENT);
                    }}
                  >
                    <SelectTrigger aria-label="Tipo">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="INCOME">Receita</SelectItem>
                      <SelectItem value="EXPENSE">Despesa</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </FormRow>
            )}
            <FormRow control={form.control} name="parentId" label="Dentro de" description="Deixe como principal para criar um grupo.">
              {(f) => (
                <Select value={f.value} onValueChange={f.onChange}>
                  <SelectTrigger aria-label="Dentro de">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_PARENT}>Categoria principal</SelectItem>
                    {parents.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FormRow>
            <FormRow control={form.control} name="code" label="Código (opcional)" description="Ex.: 1.2">
              {(f) => <Input {...f} maxLength={20} />}
            </FormRow>
          </>
        );
      }}
    </SideSheetForm>
  );
}

function TemplateConfirm({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const invalidate = useInvalidateLedger();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Aplicar o modelo de igreja?"
      description="Cria as categorias padrão de receitas e despesas. O que já existe com a mesma chave não é duplicado."
      confirmLabel="Aplicar modelo"
      onConfirm={async () => {
        const res = await ledgerApi.applyDefaultTemplate();
        await invalidate();
        toast.success(res.created ? `${res.created} categorias criadas.` : "O modelo já estava aplicado.");
      }}
    />
  );
}

/** Plano de contas em árvore (dois níveis), com o modelo pronto para igreja. */
export function CategoriesTab() {
  const invalidate = useInvalidateLedger();
  const [showArchived, setShowArchived] = useState(false);
  const { data: tree = [], isLoading } = useQuery({
    queryKey: [...LEDGER_KEY, "categories", showArchived],
    queryFn: () => ledgerApi.categories(showArchived),
  });
  const [sheet, setSheet] = useState<{ editing: LedgerCategoryNode | null; preset: { kind: LedgerCategoryKind; parentId: string } | null } | null>(null);
  const [confirmTemplate, setConfirmTemplate] = useState(false);

  async function toggle(c: LedgerCategoryNode) {
    try {
      if (c.archived) await ledgerApi.restoreCategory(c.id);
      else await ledgerApi.archiveCategory(c.id);
      await invalidate();
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  }

  const row = (c: LedgerCategoryNode, child: boolean) => (
    <li key={c.id} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50", child && "ml-6", c.archived && "opacity-50")}>
      <span className="min-w-0 flex-1 truncate">
        {c.code && <span className="mr-2 text-xs text-muted-foreground">{c.code}</span>}
        <span className={cn(!child && "font-medium")}>{c.name}</span>
        {c.archived && <span className="ml-2 text-xs text-muted-foreground">arquivada</span>}
      </span>
      {!child && !c.archived && (
        <IconButton icon={Plus} label="Nova subcategoria" onClick={() => setSheet({ editing: null, preset: { kind: c.kind, parentId: c.id } })} />
      )}
      <IconButton icon={Pencil} label="Editar" onClick={() => setSheet({ editing: c, preset: null })} />
      <IconButton icon={c.archived ? ArchiveRestore : Archive} label={c.archived ? "Restaurar" : "Arquivar"} onClick={() => void toggle(c)} />
    </li>
  );

  const groups: { kind: LedgerCategoryKind; title: string }[] = [
    { kind: "INCOME", title: "Receitas" },
    { kind: "EXPENSE", title: "Despesas" },
  ];

  if (!isLoading && tree.length === 0) {
    return (
      <>
        <EmptyState
          title="Plano de contas vazio"
          description="Comece com o modelo pronto para igrejas (receitas e despesas) e ajuste depois."
          icon={FolderTree}
          action={
            <Button className="gap-2" onClick={() => setConfirmTemplate(true)}>
              <Sparkles className="h-4 w-4" aria-hidden="true" /> Aplicar modelo de igreja
            </Button>
          }
        />
        <TemplateConfirm open={confirmTemplate} onOpenChange={setConfirmTemplate} />
      </>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Switch id="cat-archived" checked={showArchived} onCheckedChange={setShowArchived} />
          <label htmlFor="cat-archived">Mostrar arquivadas</label>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="gap-2" onClick={() => setConfirmTemplate(true)}>
            <Sparkles className="h-4 w-4" aria-hidden="true" /> Aplicar modelo de igreja
          </Button>
          <Button className="gap-2" onClick={() => setSheet({ editing: null, preset: null })}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nova categoria
          </Button>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        {groups.map((g) => (
          <section key={g.kind} className="rounded-lg border p-3">
            <h3 className="mb-2 flex items-center justify-between text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {g.title}
              <IconButton
                icon={Plus}
                label={`Nova categoria de ${g.title.toLowerCase()}`}
                onClick={() => setSheet({ editing: null, preset: { kind: g.kind, parentId: "" } })}
              />
            </h3>
            <ul>
              {tree
                .filter((c) => c.kind === g.kind)
                .map((c) => (
                  <div key={c.id}>
                    {row(c, false)}
                    {c.children.map((ch) => row(ch, true))}
                  </div>
                ))}
            </ul>
          </section>
        ))}
      </div>
      {sheet && <CategorySheet onClose={() => setSheet(null)} editing={sheet.editing} preset={sheet.preset} tree={tree} />}
      <TemplateConfirm open={confirmTemplate} onOpenChange={setConfirmTemplate} />
    </div>
  );
}
