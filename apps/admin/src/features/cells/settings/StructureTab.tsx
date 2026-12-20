import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Network, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, EmptyState, FormRow, IconButton, SideSheetForm } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { MemberSelect } from "@/features/members/shared";
import { SelectField } from "@/features/members/shared/SelectField";
import { getApiErrorMessage } from "@/lib/api";
import { cellsApi } from "../shared/cells-api";
import { cellKeys, type NodeItem, type NodeType } from "../shared/types";

const nodeSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome."),
  typeId: z.string().min(1, "Escolha o nível."),
  parentId: z.string(),
  leaderIds: z.array(z.string()),
});
type NodeValues = z.infer<typeof nodeSchema>;

function TypesCard({ types, canEdit }: { types: NodeType[]; canEdit: boolean }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: cellKeys.all });
  const onError = (e: unknown) => toast.error(getApiErrorMessage(e));
  const add = useMutation({
    mutationFn: () => cellsApi.createNodeType(name.trim()),
    onSuccess: () => {
      setName("");
      refresh();
    },
    onError,
  });
  const rename = useMutation({
    mutationFn: ({ id, value }: { id: string; value: string }) => cellsApi.updateNodeType(id, { name: value }),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => cellsApi.deleteNodeType(id), onSuccess: refresh, onError });

  return (
    <section className="space-y-3 rounded-xl border p-4">
      <div>
        <h2 className="font-semibold">Níveis da hierarquia</h2>
        <p className="text-sm text-muted-foreground">
          Do mais alto para o mais baixo. Renomeie à vontade (ex.: Rede, Supervisão, Setor). As células ficam dentro desses itens.
        </p>
      </div>
      <ol className="space-y-2">
        {types.map((t, i) => (
          <li key={t.id} className="flex items-center gap-2">
            <span className="w-6 text-sm text-muted-foreground">{i + 1}.</span>
            <Input
              aria-label={`Nome do nível ${i + 1}`}
              defaultValue={t.name}
              disabled={!canEdit}
              maxLength={80}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v.length >= 2 && v !== t.name) rename.mutate({ id: t.id, value: v });
                else e.target.value = t.name;
              }}
            />
            {canEdit && (
              <IconButton
                icon={Trash2}
                label={t.nodesCount ? "Nível em uso" : "Excluir nível"}
                variant="ghost"
                size="icon"
                disabled={!!t.nodesCount}
                onClick={() => remove.mutate(t.id)}
              />
            )}
          </li>
        ))}
      </ol>
      {canEdit && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length >= 2) add.mutate();
          }}
        >
          <Input aria-label="Novo nível" placeholder="Novo nível (ex.: Setor)" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          <Button type="submit" variant="outline" className="gap-2" disabled={add.isPending}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar
          </Button>
        </form>
      )}
    </section>
  );
}

function descendantIds(nodes: NodeItem[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of nodes) {
      if (n.parentId && out.has(n.parentId) && !out.has(n.id)) {
        out.add(n.id);
        grew = true;
      }
    }
  }
  return out;
}

export function StructureTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const types = useQuery({ queryKey: cellKeys.nodeTypes, queryFn: cellsApi.nodeTypes });
  const nodes = useQuery({ queryKey: cellKeys.nodes, queryFn: cellsApi.nodes });
  const [sheet, setSheet] = useState<{ node?: NodeItem; parentId?: string } | null>(null);
  const [removing, setRemoving] = useState<NodeItem | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: cellKeys.all });

  if (types.isLoading || nodes.isLoading) return <Skeleton className="h-64 w-full" />;
  const typeList = types.data?.items ?? [];
  const all = nodes.data?.items ?? [];
  const typeOptions = typeList.filter((t) => t.active).map((t) => ({ value: t.id, label: t.name }));

  const renderLevel = (parentId: string | null, depth: number): React.ReactNode =>
    all
      .filter((n) => n.parentId === parentId)
      .map((n) => (
        <li key={n.id}>
          <div className="flex items-center gap-2 rounded-md py-1.5 hover:bg-muted/50" style={{ paddingLeft: `${depth * 1.25}rem` }}>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {n.name} <span className="font-normal text-muted-foreground">· {n.typeName}</span>
                {!n.active && <span className="ml-2 text-xs text-muted-foreground">(inativo)</span>}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {n.leaders.length ? n.leaders.map((l) => l.name).join(", ") : "Sem responsável"} · {n.cellsCount}{" "}
                {n.cellsCount === 1 ? "célula" : "células"}
              </p>
            </div>
            {canEdit && (
              <span className="flex shrink-0">
                <IconButton icon={Plus} label="Adicionar dentro" variant="ghost" size="icon" onClick={() => setSheet({ parentId: n.id })} />
                <IconButton icon={Pencil} label="Editar" variant="ghost" size="icon" onClick={() => setSheet({ node: n })} />
                <IconButton icon={Trash2} label="Excluir" variant="ghost" size="icon" onClick={() => setRemoving(n)} />
              </span>
            )}
          </div>
          <ul>{renderLevel(n.id, depth + 1)}</ul>
        </li>
      ));

  const node = sheet?.node;
  const blocked = node ? descendantIds(all, node.id) : new Set<string>();

  return (
    <div className="space-y-6">
      <TypesCard types={typeList} canEdit={canEdit} />
      <section className="space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Redes e supervisões</h2>
            <p className="text-sm text-muted-foreground">A árvore em que as células ficam. O responsável de cada item acompanha as células abaixo dele.</p>
          </div>
          {canEdit && (
            <Button className="gap-2" onClick={() => setSheet({})}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Novo item
            </Button>
          )}
        </div>
        {all.length === 0 ? (
          <EmptyState title="Nenhuma rede ou supervisão" description="Crie a primeira para organizar as células." icon={Network} compact />
        ) : (
          <ul>{renderLevel(null, 0)}</ul>
        )}
      </section>

      <SideSheetForm<NodeValues, NodeValues>
        open={!!sheet}
        onOpenChange={(o) => !o && setSheet(null)}
        title={node ? "Editar item" : "Novo item"}
        schema={nodeSchema}
        defaultValues={{
          name: node?.name ?? "",
          typeId: node?.typeId ?? (sheet?.parentId ? typeOptions[1]?.value : typeOptions[0]?.value) ?? "",
          parentId: node ? (node.parentId ?? "") : (sheet?.parentId ?? ""),
          leaderIds: node?.leaders.map((l) => l.memberId) ?? [],
        }}
        onSubmit={(v) => {
          const body = { name: v.name.trim(), typeId: v.typeId, parentId: v.parentId || null, leaderMemberIds: v.leaderIds.filter(Boolean) };
          return node ? cellsApi.updateNode(node.id, body) : cellsApi.createNode(body);
        }}
        onSuccess={() => {
          refresh();
          toast.success("Estrutura atualizada.");
        }}
      >
        {(form) => {
          const leaderIds = form.watch("leaderIds");
          return (
            <>
              <FormRow control={form.control} name="name" label="Nome">
                {(field) => <Input autoFocus autoComplete="off" {...field} />}
              </FormRow>
              <FormRow control={form.control} name="typeId" label="Nível">
                {(field) => <SelectField value={field.value} onChange={field.onChange} options={typeOptions} />}
              </FormRow>
              <FormRow control={form.control} name="parentId" label="Dentro de">
                {(field) => (
                  <SelectField
                    value={field.value}
                    onChange={field.onChange}
                    emptyLabel="Nenhum (topo)"
                    placeholder="Escolher"
                    options={all.filter((n) => !blocked.has(n.id)).map((n) => ({ value: n.id, label: `${n.name} (${n.typeName})` }))}
                  />
                )}
              </FormRow>
              <div className="space-y-2">
                <p className="text-sm font-medium">Responsáveis</p>
                {leaderIds.map((lid, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <MemberSelect
                        value={lid || null}
                        clearable={false}
                        onChange={(id) => form.setValue(`leaderIds.${i}`, id ?? "", { shouldDirty: true })}
                      />
                    </div>
                    <IconButton
                      icon={Trash2}
                      label="Tirar"
                      variant="ghost"
                      size="icon"
                      type="button"
                      onClick={() => form.setValue("leaderIds", leaderIds.filter((_, j) => j !== i), { shouldDirty: true })}
                    />
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => form.setValue("leaderIds", [...leaderIds, ""], { shouldDirty: true })}>
                  <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar responsável
                </Button>
              </div>
            </>
          );
        }}
      </SideSheetForm>

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Excluir ${removing?.name ?? ""}?`}
        description="Só é possível excluir itens sem células e sem itens dentro."
        confirmLabel="Excluir"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await cellsApi.deleteNode(removing.id);
          refresh();
          toast.success("Item excluído.");
        }}
      />
    </div>
  );
}
