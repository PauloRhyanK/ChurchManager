import { Paperclip, Plus, Trash2 } from "lucide-react";
import { useRef } from "react";
import { IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, type StepProps } from "./shared";

const MAX_LINKS = 5;

export interface AttachmentsState {
  /** Só com `uploadBase` o passo mostra os anexos. */
  enabled: boolean;
  items: { assetId: string; name: string }[];
  /** Arquivos subindo agora (`progress` de 0 a 100). */
  uploading: { localId: string; name: string; progress: number }[];
  /** Frases dos arquivos recusados antes de subir ou que falharam. */
  problems: string[];
  onAdd: (files: File[]) => void;
  onRemove: (assetId: string) => void;
}

export function StepContent({ config, values, set, errors, attachments }: StepProps & { attachments: AttachmentsState }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const links = values.referenceLinks;
  const maxMb = Math.round(config.limits.maxAttachmentBytes / 1_048_576);

  return (
    <div className="space-y-4">
      <Field id="brief-title" label="Título do pedido" error={errors.title}>
        <Input id="brief-title" maxLength={160} value={values.title} onChange={(e) => set("title", e.target.value)} />
      </Field>
      <Field id="brief-objective" label="Objetivo" error={errors.objective} hint="O que a peça precisa comunicar.">
        <Textarea id="brief-objective" rows={4} maxLength={2000} value={values.objective} onChange={(e) => set("objective", e.target.value)} />
      </Field>
      <Field id="brief-audience" label="Público (opcional)" error={errors.audience}>
        <Input id="brief-audience" maxLength={255} value={values.audience} onChange={(e) => set("audience", e.target.value)} />
      </Field>
      <Field id="brief-text" label="Texto obrigatório (opcional)" error={errors.mandatoryText} hint="Data, local, horário e o que precisa sair escrito na peça.">
        <Textarea id="brief-text" rows={3} maxLength={2000} value={values.mandatoryText} onChange={(e) => set("mandatoryText", e.target.value)} />
      </Field>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">Links de referência (opcional)</legend>
        {links.map((link, n) => (
          <div key={n} className="space-y-1">
            <div className="flex items-center gap-2">
              <Input
                aria-label={`Link ${n + 1}`}
                type="url"
                inputMode="url"
                maxLength={500}
                placeholder="https://"
                value={link}
                onChange={(e) => set(`referenceLinks.${n}`, e.target.value)}
              />
              <IconButton
                icon={Trash2}
                label={`Remover link ${n + 1}`}
                onClick={() => set("referenceLinks", links.filter((_, i) => i !== n))}
              />
            </div>
            {errors[`referenceLinks.${n}`] && (
              <p role="alert" className="text-sm text-destructive">
                {errors[`referenceLinks.${n}`]}
              </p>
            )}
          </div>
        ))}
        {links.length < MAX_LINKS && (
          <Button type="button" variant="outline" size="sm" onClick={() => set("referenceLinks", [...links, ""])}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Adicionar link
          </Button>
        )}
        {errors.referenceLinks && (
          <p role="alert" className="text-sm text-destructive">
            {errors.referenceLinks}
          </p>
        )}
      </fieldset>

      {attachments.enabled && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Anexos (opcional)</legend>
          <p className="text-xs text-muted-foreground">
            Até {config.limits.maxAttachments} arquivos, imagem ou PDF de até {maxMb} MB cada.
          </p>
          <ul className="space-y-1.5">
            {attachments.items.map((a) => (
              <li key={a.assetId} className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
                <span className="truncate">{a.name}</span>
                <IconButton icon={Trash2} label={`Remover anexo ${a.name}`} onClick={() => attachments.onRemove(a.assetId)} />
              </li>
            ))}
            {attachments.uploading.map((u) => (
              <li key={u.localId} className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
                <span className="truncate">{u.name}</span>
                <span className="text-xs text-muted-foreground">Enviando… {u.progress}%</span>
              </li>
            ))}
          </ul>
          {attachments.problems.map((p) => (
            <p key={p} role="alert" className="text-sm text-destructive">
              {p}
            </p>
          ))}
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="image/*,application/pdf"
            aria-label="Escolher anexos"
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              attachments.onAdd(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
            <Paperclip className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Anexar arquivos
          </Button>
        </fieldset>
      )}
    </div>
  );
}
