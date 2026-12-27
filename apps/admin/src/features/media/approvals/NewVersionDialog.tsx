import { RotateCcw, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { z } from "zod";
import { FormRow, IconButton, SideSheetForm, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { mediaApi } from "../api";
import type { MediaUploadItem } from "../upload/upload-client";
import { UPLOAD_STATES } from "../upload/upload-states";
import { useMediaUpload, type UseMediaUploadOptions } from "../upload/useMediaUpload";
import { approvalsApi, taskUploadBase } from "./api";
import { useApprovalChanges } from "./use-approval-changes";

const MAX_FILES = 10;

const schema = z.object({
  notes: z.string().trim().max(2000, "A nota deve ter no máximo 2.000 caracteres."),
  /** Espelho da fila de envio; `assetId` vazio = o arquivo ainda não chegou. */
  files: z
    .array(z.object({ localId: z.string(), assetId: z.string(), label: z.string().trim().max(80) }))
    .min(1, "Envie ao menos 1 arquivo.")
    .max(MAX_FILES, `Uma versão tem no máximo ${MAX_FILES} arquivos.`)
    .refine((files) => files.every((f) => f.assetId), "Espere os envios terminarem ou tire da lista os que falharam."),
});
type Values = z.infer<typeof schema>;

const EMPTY: Values = { notes: "", files: [] };
/** O arquivo já está inteiro no servidor (o processamento segue sozinho). */
const ARRIVED: MediaUploadItem["state"][] = ["processing", "done"];
const CANCELABLE: MediaUploadItem["state"][] = ["queued", "uploading", "paused", "failed"];
/** A situação dos arquivos é a mesma rota do acervo, não uma da demanda. */
const UPLOAD_OPTIONS: UseMediaUploadOptions = { transport: { status: mediaApi.assetStatus } };

interface NewVersionDialogProps {
  taskId: string;
  /** Número que a versão vai receber. */
  number: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Arquivos com rótulo e a nota do que mudou; salva como rascunho. */
export function NewVersionDialog({ taskId, number, open, onOpenChange }: NewVersionDialogProps) {
  const change = useApprovalChanges(taskId);
  return (
    <SideSheetForm
      open={open}
      onOpenChange={onOpenChange}
      title={`Versão ${number}`}
      description="Fica como rascunho até você enviar para aprovação."
      schema={schema}
      defaultValues={EMPTY}
      submitLabel="Salvar rascunho"
      width="lg"
      onSubmit={(v) =>
        change(() =>
          approvalsApi.createDraft(taskId, {
            notes: v.notes || null,
            files: v.files.map((f) => ({ assetId: f.assetId, label: f.label || null })),
          }),
        )
      }
    >
      {(form) => (
        <>
          <VersionFiles taskId={taskId} form={form} />
          <FormRow control={form.control} name="notes" label={number > 1 ? "O que mudou" : "Nota (opcional)"}>
            {(field) => <Textarea {...field} rows={3} maxLength={2000} />}
          </FormRow>
        </>
      )}
    </SideSheetForm>
  );
}

function VersionFiles({ taskId, form }: { taskId: string; form: UseFormReturn<Values> }) {
  const base = useMemo(() => taskUploadBase(taskId), [taskId]);
  const { items, add, cancel, retry, online } = useMediaUpload(base, UPLOAD_OPTIONS);
  const input = useRef<HTMLInputElement>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const files = useWatch({ control: form.control, name: "files" });
  const shown = items.filter((i) => i.state !== "canceled" && !removed.includes(i.localId));
  const error = form.formState.errors.files;
  const message = error?.message ?? error?.root?.message;

  // A fila manda na lista; do formulário só vem o rótulo.
  const signature = shown.map((i) => `${i.localId}:${ARRIVED.includes(i.state) ? i.assetId : ""}`).join("\n");
  useEffect(() => {
    const current = form.getValues("files");
    if (signature === "" && current.length === 0) return;
    const next = signature
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [localId, assetId] = line.split(":");
        return { localId, assetId, label: current.find((f) => f.localId === localId)?.label ?? "" };
      });
    form.setValue("files", next, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
    // `form` é estável; só a fila importa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  function setLabel(localId: string, label: string) {
    form.setValue(
      "files",
      form.getValues("files").map((f) => (f.localId === localId ? { ...f, label } : f)),
      { shouldDirty: true },
    );
  }
  function remove(item: MediaUploadItem) {
    if (CANCELABLE.includes(item.state)) cancel(item.localId);
    setRemoved((ids) => [...ids, item.localId]);
  }

  return (
    <section
      aria-label="Arquivos da versão"
      className="space-y-2"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const dropped = Array.from(e.dataTransfer.files);
        if (dropped.length > 0) add(dropped);
      }}
    >
      <Button type="button" variant="outline" className="h-16 w-full border-dashed" onClick={() => input.current?.click()}>
        <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
        Escolher ou soltar arquivos
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        className="hidden"
        aria-label="Arquivos"
        onChange={(e) => {
          const chosen = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (chosen.length > 0) add(chosen);
        }}
      />
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          Sem conexão. O envio continua quando a rede voltar.
        </p>
      )}
      {shown.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {shown.map((item) => (
            <li key={item.localId} className="space-y-2 px-3 py-2.5">
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-sm" title={item.name}>
                  {item.name}
                </p>
                <StatusBadge {...statusProps(UPLOAD_STATES, item.state)} />
                {item.state === "failed" && (
                  <IconButton icon={RotateCcw} label="Tentar de novo" className="h-7 w-7" onClick={() => retry(item.localId)} />
                )}
                <IconButton icon={X} label={`Tirar ${item.name}`} className="h-7 w-7" onClick={() => remove(item)} />
              </div>
              {item.state === "failed" && item.error && <p className="text-xs text-destructive">{item.error}</p>}
              {!ARRIVED.includes(item.state) && item.state !== "failed" && (
                <Progress value={item.progress} className="h-1.5" aria-label={`Progresso de ${item.name}`} />
              )}
              <Input
                aria-label={`Rótulo de ${item.name}`}
                placeholder="Rótulo: Feed, Story…"
                maxLength={80}
                value={files.find((f) => f.localId === item.localId)?.label ?? ""}
                onChange={(e) => setLabel(item.localId, e.target.value)}
              />
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      )}
    </section>
  );
}
