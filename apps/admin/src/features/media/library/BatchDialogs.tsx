import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { FormRow, SideSheetForm } from "@/components/kit";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMediaAccess } from "../access";
import { MEDIA_USAGE_LABELS } from "../labels";
import type { MediaAsset, MediaAssetUsage } from "../types";
import { libraryApi, libraryKeys, withLibraryError } from "./api";
import { LIBRARY_USAGES } from "./filters";
import { flattenCollections } from "./library-rules";
import { TagInput } from "./TagInput";
import type { BatchAction, BatchBody, ReviewBody } from "./types";

/** Valores especiais dos seletores (o Radix não aceita valor vazio). */
const NO_COLLECTION = "__none__";
const KEEP = "__keep__";

export type BatchDialogKind = "move" | "usage" | "tags" | "approve" | "reject";

/** O que cada formulário devolve ao gravar. */
interface Result {
  action: BatchAction;
  updated: number;
}

const moveSchema = z.object({ collectionId: z.string().min(1, "Escolha a coleção.") });
type MoveValues = z.infer<typeof moveSchema>;
const usageSchema = z.object({ usage: z.string().min(1, "Escolha o uso.") });
type UsageValues = z.infer<typeof usageSchema>;
const tagsSchema = z.object({
  mode: z.enum(["add", "remove"]),
  names: z.array(z.string()).min(1, "Informe ao menos uma etiqueta."),
});
type TagsValues = z.infer<typeof tagsSchema>;
const approveSchema = z.object({ collectionId: z.string(), usage: z.string(), names: z.array(z.string()) });
type ApproveValues = z.infer<typeof approveSchema>;
const rejectSchema = z.object({
  reason: z.string().trim().min(1, "Informe o motivo da recusa.").max(255, "Use até 255 caracteres."),
});
type RejectValues = z.infer<typeof rejectSchema>;

export interface BatchDialogsProps {
  /** Qual formulário está aberto. */
  open: BatchDialogKind | null;
  onClose: () => void;
  /** Os arquivos marcados. */
  assets: MediaAsset[];
  /** Depois de gravar: a ação e quantos arquivos mudaram. */
  onDone: (action: BatchAction, updated: number) => void;
}

/**
 * Formulários das ações em lote: mover, uso, etiquetas, aprovar e recusar. Corpo montado campo a
 * campo. Aprovar ou recusar um arquivo só usa `POST /assets/:id/review` (aprovar leva também as
 * etiquetas, que o `APPROVE` do lote não leva); vários usam `POST /assets/batch`. Se a API recusar,
 * a mensagem aparece no formulário e nada muda (o lote é tudo ou nada).
 */
export function BatchDialogs({ open, onClose, assets, onDone }: BatchDialogsProps) {
  const { isAdmin } = useMediaAccess();
  const ids = assets.map((a) => a.id);
  const single = assets.length === 1 ? assets[0] : null;
  const singleTags = single?.tags.map((t) => t.name) ?? [];
  const sheet = (kind: BatchDialogKind) => ({
    open: open === kind,
    onOpenChange: (next: boolean) => !next && onClose(),
    description: assets.length === 1 ? "1 arquivo selecionado" : `${assets.length} arquivos selecionados`,
  });
  const batch = async (body: BatchBody): Promise<Result> => {
    const { updated } = await libraryApi.batch(body);
    return { action: body.action, updated };
  };
  const finish = (result: unknown) => onDone((result as Result).action, (result as Result).updated);
  const restrictedLocked = !isAdmin && assets.some((a) => a.usage === "RESTRICTED");

  return (
    <>
      <SideSheetForm<MoveValues, MoveValues>
        {...sheet("move")}
        title="Mover para coleção"
        schema={moveSchema}
        defaultValues={{ collectionId: "" }}
        submitLabel="Mover"
        onSubmit={(v) =>
          withLibraryError(() =>
            batch({ ids, action: "MOVE", collectionId: v.collectionId === NO_COLLECTION ? null : v.collectionId }),
          )
        }
        onSuccess={finish}
      >
        {(form) => (
          <FormRow control={form.control} name="collectionId" label="Coleção">
            {(field) => (
              <CollectionSelect
                value={field.value}
                onChange={field.onChange}
                placeholder="Escolha a coleção"
                first={{ value: NO_COLLECTION, label: "Sem coleção" }}
              />
            )}
          </FormRow>
        )}
      </SideSheetForm>

      <SideSheetForm<UsageValues, UsageValues>
        {...sheet("usage")}
        title="Definir uso"
        schema={usageSchema}
        defaultValues={{ usage: "" }}
        onSubmit={(v) => withLibraryError(() => batch({ ids, action: "SET_USAGE", usage: v.usage as MediaAssetUsage }))}
        onSuccess={finish}
      >
        {(form) => (
          <FormRow
            control={form.control}
            name="usage"
            label="Uso"
            description={restrictedLocked ? "Só a coordenação muda o uso de um arquivo restrito." : undefined}
          >
            {(field) => <UsageSelect value={field.value} onChange={field.onChange} placeholder="Escolha o uso" />}
          </FormRow>
        )}
      </SideSheetForm>

      <SideSheetForm<TagsValues, TagsValues>
        {...sheet("tags")}
        title="Etiquetar"
        schema={tagsSchema}
        defaultValues={{ mode: "add", names: [] }}
        onSubmit={(v) =>
          withLibraryError(() => batch({ ids, action: v.mode === "add" ? "ADD_TAGS" : "REMOVE_TAGS", tagNames: v.names }))
        }
        onSuccess={finish}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="mode" label="O que fazer">
              {(field) => (
                <ToggleGroup
                  type="single"
                  variant="outline"
                  className="justify-start"
                  value={field.value}
                  onValueChange={(v) => v && field.onChange(v)}
                >
                  <ToggleGroupItem value="add">Acrescentar</ToggleGroupItem>
                  <ToggleGroupItem value="remove">Tirar</ToggleGroupItem>
                </ToggleGroup>
              )}
            </FormRow>
            <FormRow control={form.control} name="names" label="Etiquetas">
              {(field) => <TagInput value={field.value} onChange={field.onChange} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>

      <SideSheetForm<ApproveValues, ApproveValues>
        {...sheet("approve")}
        title="Aprovar"
        schema={approveSchema}
        defaultValues={{ collectionId: KEEP, usage: KEEP, names: singleTags }}
        submitLabel="Aprovar"
        onSubmit={(v) =>
          withLibraryError(async () => {
            const collectionId = v.collectionId === KEEP ? undefined : v.collectionId;
            const usage = v.usage === KEEP ? undefined : (v.usage as MediaAssetUsage);
            if (single) {
              const body: ReviewBody = { decision: "APPROVE" };
              if (collectionId) body.collectionId = collectionId;
              if (usage) body.usage = usage;
              if (v.names.join("\n") !== singleTags.join("\n")) body.tagNames = v.names;
              await libraryApi.review(single.id, body);
              return { action: "APPROVE", updated: 1 } satisfies Result;
            }
            const body: BatchBody = { ids, action: "APPROVE" };
            if (collectionId) body.collectionId = collectionId;
            if (usage) body.usage = usage;
            return batch(body);
          })
        }
        onSuccess={finish}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="collectionId" label="Coleção">
              {(field) => (
                <CollectionSelect
                  value={field.value}
                  onChange={field.onChange}
                  first={{ value: KEEP, label: "Manter a coleção atual" }}
                />
              )}
            </FormRow>
            <FormRow
              control={form.control}
              name="usage"
              label="Uso"
              description={restrictedLocked ? "Só a coordenação muda o uso de um arquivo restrito." : undefined}
            >
              {(field) => (
                <UsageSelect value={field.value} onChange={field.onChange} first={{ value: KEEP, label: "Manter o uso atual" }} />
              )}
            </FormRow>
            {single && (
              <FormRow control={form.control} name="names" label="Etiquetas">
                {(field) => <TagInput value={field.value} onChange={field.onChange} />}
              </FormRow>
            )}
          </>
        )}
      </SideSheetForm>

      <SideSheetForm<RejectValues, RejectValues>
        {...sheet("reject")}
        title="Recusar"
        schema={rejectSchema}
        defaultValues={{ reason: "" }}
        submitLabel="Recusar"
        onSubmit={(v) =>
          withLibraryError(async () => {
            if (!single) return batch({ ids, action: "REJECT", reason: v.reason });
            await libraryApi.review(single.id, { decision: "REJECT", reason: v.reason });
            return { action: "REJECT", updated: 1 } satisfies Result;
          })
        }
        onSuccess={finish}
      >
        {(form) => (
          <FormRow
            control={form.control}
            name="reason"
            label="Motivo"
            description="Até 255 caracteres. O arquivo recusado é apagado de vez depois de 30 dias."
          >
            {(field) => <Textarea rows={4} maxLength={255} {...field} />}
          </FormRow>
        )}
      </SideSheetForm>
    </>
  );
}

interface Option {
  value: string;
  label: string;
}

interface SelectFieldProps {
  /** Vem do `FormRow` (rótulo ligado ao seletor). */
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Opção antes das demais (manter, sem coleção). */
  first?: Option;
  disabled?: boolean;
}

/** Coleções em árvore, na ordem de leitura. */
export function CollectionSelect({ id, value, onChange, placeholder, first, disabled }: SelectFieldProps) {
  const q = useQuery({ queryKey: libraryKeys.collections, queryFn: libraryApi.collections });
  const flat = useMemo(() => flattenCollections(q.data ?? []), [q.data]);
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {first && <SelectItem value={first.value}>{first.label}</SelectItem>}
        {flat.map((f) => (
          <SelectItem key={f.node.id} value={f.node.id}>
            <span style={{ paddingLeft: `${(f.depth - 1) * 0.75}rem` }}>{f.node.name}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function UsageSelect({ id, value, onChange, placeholder, first, disabled }: SelectFieldProps) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {first && <SelectItem value={first.value}>{first.label}</SelectItem>}
        {LIBRARY_USAGES.map((u) => (
          <SelectItem key={u} value={u}>
            {MEDIA_USAGE_LABELS[u]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
