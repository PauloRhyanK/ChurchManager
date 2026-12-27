import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { fetchMinistries } from "@/features/church/api/church-api";
import { fetchEvents } from "@/features/events/api/tenant-events-api";
import { formatDate } from "@/lib/format";
import { useMediaAccess } from "../access";
import { MEDIA_KIND_LABELS } from "../labels";
import type { MediaAsset, MediaAssetKind, MediaAssetUsage } from "../types";
import { isConflict, libraryApi, libraryErrorMessage, toAssetPatchBody } from "./api";
import { CollectionSelect, UsageSelect } from "./BatchDialogs";
import { LIBRARY_KINDS } from "./filters";
import { capturedDay, FIXED_KINDS, formatBytes, formatDuration } from "./library-rules";
import { TagInput } from "./TagInput";
import type { AssetFormValues } from "./types";

/** "Nenhum" nos seletores (o Radix não aceita valor vazio). */
const NONE = "__none__";

const schema = z.object({
  title: z.string().trim().min(1, "Informe o título.").max(255, "Use até 255 caracteres."),
  description: z.string(),
  collectionId: z.string(),
  tags: z.array(z.string()),
  kind: z.string(),
  usage: z.string(),
  creditName: z.string().max(255, "Use até 255 caracteres."),
  /** `AAAA-MM-DD` (dia em Brasília) ou vazio. */
  capturedAt: z.string(),
  ministryId: z.string(),
  eventId: z.string(),
});
type Values = z.infer<typeof schema>;

function toFormValues(a: MediaAsset): Values {
  return {
    title: a.title,
    description: a.description ?? "",
    collectionId: a.collection?.id ?? NONE,
    tags: a.tags.map((t) => t.name),
    kind: a.kind,
    usage: a.usage,
    creditName: a.creditName ?? "",
    capturedAt: capturedDay(a.capturedAt),
    ministryId: a.ministryId ?? NONE,
    eventId: a.eventId ?? NONE,
  };
}

/**
 * Só o que a pessoa mudou entra no corpo: reenviar o resto desfaria a mudança de outra pessoa, e a
 * data só com o dia apagaria a hora em que foi tirada. Campo fora da tela nunca fica marcado.
 */
function changes(v: Values, dirty: Partial<Record<keyof Values, unknown>>): AssetFormValues {
  const pick = <K extends keyof Values>(k: K): Values[K] | undefined => (dirty[k] ? v[k] : undefined);
  const id = (k: "collectionId" | "ministryId" | "eventId") => {
    const value = pick(k);
    return value === NONE ? "" : value;
  };
  return {
    title: pick("title"),
    description: pick("description"),
    kind: pick("kind") as MediaAssetKind | undefined,
    usage: pick("usage") as MediaAssetUsage | undefined,
    collectionId: id("collectionId"),
    ministryId: id("ministryId"),
    eventId: id("eventId"),
    creditName: pick("creditName"),
    capturedAt: pick("capturedAt"),
  };
}

const sameTags = (names: string[], asset: MediaAsset) => names.join("\n") === asset.tags.map((t) => t.name).join("\n");

export interface AssetInfoFormProps {
  asset: MediaAsset;
  /** Depois de gravar, com o arquivo como a API devolveu (também quando só uma parte gravou). */
  onSaved: (asset: MediaAsset) => void;
  /** Buscar o arquivo de novo (depois de um 409). */
  onReload: () => void;
  /** Há alterações não salvas. */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * Direita do detalhe: os dados do arquivo, editáveis com `MEDIA` `EDIT`. Grava só o que mudou
 * (`PATCH /assets/:id`) e, se mudaram, as etiquetas (`PUT /assets/:id/tags`). Uso de restrito só a
 * coordenação muda; vídeo e áudio não mudam de tipo. Ministério e evento só aparecem para quem vê
 * Igreja e Eventos.
 */
export function AssetInfoForm({ asset, onSaved, onReload, onDirtyChange }: AssetInfoFormProps) {
  const { isTeam, isAdmin } = useMediaAccess();
  const { can } = usePermissions();
  const canChurch = can("CHURCH", "VIEW");
  const canEvents = can("EVENTS", "VIEW");
  // Mesmas chaves das telas de Igreja e de Eventos: um cache só para os mesmos dados.
  const ministries = useQuery({ queryKey: ["ministries"], queryFn: fetchMinistries, enabled: canChurch });
  const events = useQuery({ queryKey: ["events"], queryFn: fetchEvents, enabled: canEvents });

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: toFormValues(asset) });
  const [error, setError] = useState<{ message: string; conflict: boolean } | null>(null);
  // Pelos campos marcados: depois de recarregar, o `isDirty` do formulário volta a falso.
  const dirty = Object.keys(form.formState.dirtyFields).length > 0;
  const submitting = form.formState.isSubmitting;

  // Arquivo atualizado por fora (recarregar, lista): o que a pessoa digitou fica; o resto acompanha.
  useEffect(() => {
    form.reset(toFormValues(asset), { keepDirtyValues: true });
  }, [form, asset]);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const save = form.handleSubmit(async (values) => {
    setError(null);
    const body = toAssetPatchBody(changes(values, form.formState.dirtyFields));
    let saved: MediaAsset | null = null;
    try {
      if (Object.keys(body).length > 0) saved = await libraryApi.update(asset.id, body);
      if (!sameTags(values.tags, asset)) saved = await libraryApi.setTags(asset.id, values.tags);
    } catch (err) {
      setError({ message: libraryErrorMessage(err), conflict: isConflict(err) });
      // O que já gravou fica; o resto segue na tela para tentar de novo.
      if (saved) onSaved(saved);
      return;
    }
    form.reset(toFormValues(saved ?? asset));
    if (!saved) return;
    onSaved(saved);
    toast.success("Alterações salvas.");
  });

  const readOnly = !isTeam;
  const usageLocked = asset.usage === "RESTRICTED" && !isAdmin;
  const kindFixed = FIXED_KINDS.includes(asset.kind);
  const kinds = kindFixed ? [asset.kind] : LIBRARY_KINDS.filter((k) => !FIXED_KINDS.includes(k));
  const facts = [
    asset.width && asset.height ? `${asset.width}×${asset.height}` : null,
    formatBytes(asset.sizeBytes),
    asset.durationSeconds != null ? formatDuration(asset.durationSeconds) : null,
    asset.cameraModel,
  ].filter(Boolean);

  return (
    <Form {...form}>
      <form onSubmit={(e) => void save(e)} className="space-y-4" noValidate>
        {error && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            <p>{error.message}</p>
            {error.conflict && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => {
                  setError(null);
                  onReload();
                }}
              >
                Recarregar
              </Button>
            )}
          </div>
        )}

        <fieldset disabled={readOnly || submitting} className="space-y-4">
          <FormRow control={form.control} name="title" label="Título">
            {(field) => <Input maxLength={255} {...field} />}
          </FormRow>
          <FormRow control={form.control} name="description" label="Descrição">
            {(field) => <Textarea rows={3} {...field} />}
          </FormRow>
          <FormRow control={form.control} name="collectionId" label="Coleção">
            {(field) => (
              <CollectionSelect
                value={field.value}
                onChange={field.onChange}
                first={{ value: NONE, label: "Sem coleção" }}
                disabled={readOnly}
              />
            )}
          </FormRow>
          <FormRow control={form.control} name="tags" label="Etiquetas">
            {(field) => <TagInput value={field.value} onChange={field.onChange} disabled={readOnly} />}
          </FormRow>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow control={form.control} name="kind" label="Tipo">
              {(field) => (
                <OptionSelect
                  value={field.value}
                  onChange={field.onChange}
                  disabled={readOnly || kindFixed}
                  options={kinds.map((k) => ({ value: k, label: MEDIA_KIND_LABELS[k] }))}
                />
              )}
            </FormRow>
            <FormRow
              control={form.control}
              name="usage"
              label="Uso"
              description={usageLocked && isTeam ? "Só a coordenação muda o uso de um arquivo restrito." : undefined}
            >
              {(field) => <UsageSelect value={field.value} onChange={field.onChange} disabled={readOnly || usageLocked} />}
            </FormRow>
            <FormRow control={form.control} name="creditName" label="Crédito">
              {(field) => <Input maxLength={255} {...field} />}
            </FormRow>
            <FormRow control={form.control} name="capturedAt" label="Tirada em">
              {(field) => <DateField {...field} className="sm:w-full" />}
            </FormRow>
            {canChurch && (
              <FormRow control={form.control} name="ministryId" label="Ministério">
                {(field) => (
                  <OptionSelect
                    value={field.value}
                    onChange={field.onChange}
                    disabled={readOnly}
                    options={[{ value: NONE, label: "Nenhum" }, ...(ministries.data ?? []).map((m) => ({ value: m.id, label: m.name }))]}
                  />
                )}
              </FormRow>
            )}
            {canEvents && (
              <FormRow control={form.control} name="eventId" label="Evento">
                {(field) => (
                  <OptionSelect
                    value={field.value}
                    onChange={field.onChange}
                    disabled={readOnly}
                    options={[
                      { value: NONE, label: "Nenhum" },
                      ...(events.data ?? []).map((e) => ({ value: e.id, label: `${e.title} · ${formatDate(e.date)}` })),
                    ]}
                  />
                )}
              </FormRow>
            )}
          </div>
        </fieldset>

        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-t pt-4 text-sm">
          <dt className="text-muted-foreground">Arquivo</dt>
          <dd className="truncate" title={asset.originalName}>
            {asset.originalName}
          </dd>
          <dt className="text-muted-foreground">Dados</dt>
          <dd>{facts.join(" · ")}</dd>
          <dt className="text-muted-foreground">Enviado</dt>
          <dd>{[asset.uploadedBy?.name, formatDate(asset.createdAt)].filter(Boolean).join(" · ")}</dd>
        </dl>

        {isTeam && (
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!dirty || submitting}
              onClick={() => {
                setError(null);
                form.reset(toFormValues(asset));
              }}
            >
              Descartar
            </Button>
            <Button type="submit" disabled={!dirty || submitting}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Salvar
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}

interface OptionSelectProps {
  /** Vem do `FormRow` (rótulo ligado ao seletor). */
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
}

function OptionSelect({ id, value, onChange, options, disabled }: OptionSelectProps) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
