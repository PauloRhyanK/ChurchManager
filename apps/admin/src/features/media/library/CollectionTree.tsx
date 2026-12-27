import { useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderPlus,
  FolderX,
  Layers,
  Link2,
  MoreHorizontal,
  Pencil,
  Stamp,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, FormRow, IconButton, SideSheetForm } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { UploadLinkSheet } from "../upload-links/UploadLinkSheet";
import { libraryApi, libraryErrorMessage, libraryKeys, withLibraryError } from "./api";
import { flattenCollections, MAX_COLLECTION_DEPTH, moveTargets, type FlatCollection } from "./library-rules";
import type { CollectionNode } from "./types";

/** Valor de "Raiz" no seletor (o Radix não aceita valor vazio). */
const ROOT = "__root__";

const nameSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome.").max(120, "Use até 120 caracteres."),
});
type NameValues = z.infer<typeof nameSchema>;
const moveSchema = z.object({ parentId: z.string() });
type MoveValues = z.infer<typeof moveSchema>;

type NameTarget = { mode: "create"; parent: CollectionNode | null } | { mode: "rename"; node: CollectionNode };

interface MenuAction {
  key: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  destructive?: boolean;
}

export interface CollectionTreeProps {
  /** `collectionId` do filtro: id, `none` ou ausente (todas). */
  selectedId?: string;
  includeChildren: boolean;
  onSelect: (collectionId: string | undefined) => void;
  onIncludeChildrenChange: (value: boolean) => void;
  /** Criar, renomear, mover e excluir (`MEDIA` `EDIT`). */
  canManage: boolean;
}

/** Árvore de coleções da lateral: "Todas", "Marca" no topo, as coleções e "Sem coleção". */
export function CollectionTree({ selectedId, includeChildren, onSelect, onIncludeChildrenChange, canManage }: CollectionTreeProps) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: libraryKeys.collections, queryFn: libraryApi.collections });
  const flat = useMemo(() => flattenCollections(q.data ?? []), [q.data]);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [nameTarget, setNameTarget] = useState<NameTarget | null>(null);
  const [moving, setMoving] = useState<FlatCollection | null>(null);
  const [removing, setRemoving] = useState<CollectionNode | null>(null);
  const [linkFor, setLinkFor] = useState<string | null>(null);

  // Abre o caminho até a coleção escolhida (link aberto direto); o clique na seta vale mais.
  const openByDefault = useMemo(() => {
    const parentOf = new Map(flat.map((f) => [f.node.id, f.node.parentId]));
    const out = new Set<string>();
    let current = selectedId ? parentOf.get(selectedId) : null;
    while (current && !out.has(current)) {
      out.add(current);
      current = parentOf.get(current) ?? null;
    }
    return out;
  }, [flat, selectedId]);
  const isOpen = (id: string) => toggled[id] ?? openByDefault.has(id);
  const selected = flat.find((f) => f.node.id === selectedId);

  const refresh = () => void qc.invalidateQueries({ queryKey: libraryKeys.all });

  const actionsFor = (f: FlatCollection): MenuAction[] => {
    const { node } = f;
    const out: MenuAction[] = [];
    if (f.depth < MAX_COLLECTION_DEPTH) {
      out.push({ key: "child", label: "Nova subcoleção", icon: FolderPlus, onSelect: () => setNameTarget({ mode: "create", parent: node }) });
    }
    if (node.type === "MANUAL") {
      out.push(
        { key: "upload-link", label: "Criar link de envio", icon: Link2, onSelect: () => setLinkFor(node.id) },
        { key: "rename", label: "Renomear", icon: Pencil, onSelect: () => setNameTarget({ mode: "rename", node }) },
        { key: "move", label: "Mover", icon: FolderInput, onSelect: () => setMoving(f) },
        { key: "remove", label: "Excluir", icon: Trash2, onSelect: () => setRemoving(node), destructive: true },
      );
    }
    return out;
  };

  const rows: FlatCollection[] = [];
  let hiddenBelow = Infinity;
  for (const f of flat) {
    if (f.depth > hiddenBelow) continue;
    hiddenBelow = Infinity;
    rows.push(f);
    if (f.height > 1 && !isOpen(f.node.id)) hiddenBelow = f.depth;
  }

  return (
    <section aria-label="Coleções" className="space-y-1">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Coleções</h3>
        {canManage && (
          <IconButton
            icon={FolderPlus}
            label="Nova coleção"
            className="h-7 w-7"
            onClick={() => setNameTarget({ mode: "create", parent: null })}
          />
        )}
      </div>
      <ul className="space-y-0.5">
        <TreeRow icon={Layers} label="Todas" active={!selectedId} onSelect={() => onSelect(undefined)} />
        {q.isLoading &&
          Array.from({ length: 3 }, (_, i) => (
            <li key={i}>
              <Skeleton className="h-7 w-full" />
            </li>
          ))}
        {rows.map((f) => {
          const open = isOpen(f.node.id);
          const actions = canManage ? actionsFor(f) : [];
          return (
            <TreeRow
              key={f.node.id}
              icon={f.node.type === "BRAND" ? Stamp : Folder}
              label={f.node.name}
              count={f.node.assetCount}
              depth={f.depth}
              active={selectedId === f.node.id}
              onSelect={() => onSelect(f.node.id)}
              expand={
                f.height > 1
                  ? { open, onToggle: () => setToggled((t) => ({ ...t, [f.node.id]: !open })) }
                  : undefined
              }
              menu={actions.length > 0 ? <CollectionMenu actions={actions} /> : undefined}
            />
          );
        })}
        <TreeRow icon={FolderX} label="Sem coleção" active={selectedId === "none"} onSelect={() => onSelect("none")} />
      </ul>
      {q.isError && <p className="px-2 text-xs text-destructive">Não foi possível carregar as coleções.</p>}
      {selected && selected.height > 1 && (
        <div className="flex items-center gap-2 px-2 pt-1">
          <Checkbox
            id="library-include-children"
            checked={includeChildren}
            onCheckedChange={(v) => onIncludeChildrenChange(v === true)}
          />
          <Label htmlFor="library-include-children" className="text-xs font-normal text-muted-foreground">
            Incluir subcoleções
          </Label>
        </div>
      )}

      <SideSheetForm<NameValues, NameValues>
        open={nameTarget !== null}
        onOpenChange={(open) => !open && setNameTarget(null)}
        title={
          nameTarget?.mode === "rename"
            ? "Renomear coleção"
            : nameTarget?.parent
              ? `Nova subcoleção em ${nameTarget.parent.name}`
              : "Nova coleção"
        }
        schema={nameSchema}
        defaultValues={{ name: nameTarget?.mode === "rename" ? nameTarget.node.name : "" }}
        onSubmit={(v) =>
          withLibraryError(() => {
            if (nameTarget?.mode === "rename") return libraryApi.updateCollection(nameTarget.node.id, { name: v.name });
            const parent = nameTarget?.mode === "create" ? nameTarget.parent : null;
            return libraryApi.createCollection(parent ? { name: v.name, parentId: parent.id } : { name: v.name });
          })
        }
        onSuccess={() => {
          refresh();
          toast.success("Coleção salva.");
        }}
      >
        {(form) => (
          <FormRow control={form.control} name="name" label="Nome">
            {(field) => <Input autoFocus maxLength={120} {...field} />}
          </FormRow>
        )}
      </SideSheetForm>

      <SideSheetForm<MoveValues, MoveValues>
        open={moving !== null}
        onOpenChange={(open) => !open && setMoving(null)}
        title={moving ? `Mover ${moving.node.name}` : "Mover coleção"}
        schema={moveSchema}
        defaultValues={{ parentId: moving?.node.parentId ?? ROOT }}
        submitLabel="Mover"
        onSubmit={(v) =>
          moving &&
          withLibraryError(() =>
            libraryApi.updateCollection(moving.node.id, { parentId: v.parentId === ROOT ? null : v.parentId }),
          )
        }
        onSuccess={() => {
          refresh();
          toast.success("Coleção movida.");
        }}
      >
        {(form) => (
          <FormRow control={form.control} name="parentId" label="Para dentro de">
            {(field) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ROOT}>Raiz</SelectItem>
                  {(moving ? moveTargets(flat, moving.node.id) : []).map((t) => (
                    <SelectItem key={t.node.id} value={t.node.id}>
                      <span style={{ paddingLeft: `${(t.depth - 1) * 0.75}rem` }}>{t.node.name}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormRow>
        )}
      </SideSheetForm>

      {linkFor && <UploadLinkSheet open onOpenChange={(open) => !open && setLinkFor(null)} collectionId={linkFor} />}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={removing ? `Excluir ${removing.name}?` : "Excluir coleção?"}
        description="Só dá para excluir coleção vazia: sem arquivos e sem subcoleções."
        confirmLabel="Excluir"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          try {
            await libraryApi.removeCollection(removing.id);
          } catch (err) {
            // O diálogo mostra a mensagem; a do 409 ("A coleção ainda tem arquivos…") vem da própria API.
            throw new Error(libraryErrorMessage(err));
          }
          if (selectedId === removing.id) onSelect(undefined);
          refresh();
          toast.success("Coleção excluída.");
        }}
      />
    </section>
  );
}

interface TreeRowProps {
  icon: LucideIcon;
  label: string;
  count?: number;
  depth?: number;
  active: boolean;
  onSelect: () => void;
  expand?: { open: boolean; onToggle: () => void };
  menu?: ReactNode;
}

function TreeRow({ icon: Icon, label, count, depth = 1, active, onSelect, expand, menu }: TreeRowProps) {
  return (
    <li className="flex items-center gap-0.5" style={{ paddingLeft: `${(depth - 1) * 0.75}rem` }}>
      {expand ? (
        <button
          type="button"
          aria-label={expand.open ? `Recolher ${label}` : `Expandir ${label}`}
          aria-expanded={expand.open}
          onClick={expand.onToggle}
          className="flex h-6 w-5 flex-none items-center justify-center rounded text-muted-foreground hover:text-foreground"
        >
          {expand.open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
      ) : (
        <span className="w-5 flex-none" aria-hidden="true" />
      )}
      <button
        type="button"
        aria-current={active ? "true" : undefined}
        onClick={onSelect}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left text-sm transition-colors hover:bg-muted",
          active && "bg-primary/10 font-medium text-primary hover:bg-primary/15",
        )}
      >
        <Icon className="h-4 w-4 flex-none" aria-hidden="true" />
        <span className="truncate">{label}</span>
        {count !== undefined && <span className="ml-auto text-xs tabular-nums text-muted-foreground">{count}</span>}
      </button>
      {menu}
    </li>
  );
}

/**
 * Menu de uma coleção; cada etapa acrescenta a sua ação em `actionsFor`. Não modal: o menu não
 * trava os cliques da página (`pointer-events` do body), senão o formulário aberto por ele herdava
 * a trava ainda ativa e a devolvia ao fechar, e a página parava de responder.
 */
function CollectionMenu({ actions }: { actions: MenuAction[] }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <IconButton icon={MoreHorizontal} label="Ações da coleção" className="h-7 w-7 flex-none" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((a) => (
          <DropdownMenuItem
            key={a.key}
            onSelect={a.onSelect}
            className={cn("gap-2", a.destructive && "text-destructive focus:text-destructive")}
          >
            <a.icon className="h-4 w-4" aria-hidden="true" />
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
