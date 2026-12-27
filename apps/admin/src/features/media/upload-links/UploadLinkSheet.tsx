import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, DateField, FormRow, IconButton, SideSheetForm } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { libraryApi, libraryErrorMessage, libraryKeys, withLibraryError } from "../library/api";
import { capturedDay, flattenCollections } from "../library/library-rules";
import { uploadLinkKeys, uploadLinksApi } from "./api";
import type { UploadLink, UploadLinkForm } from "./types";

const MAX_EMAILS = 10;
const splitEmails = (text: string) => [...new Set(text.split(/[\s,;]+/).filter(Boolean))];

const schema = z.object({
  collectionId: z.string().min(1, "Escolha a coleção."),
  title: z.string().trim().min(1, "Informe o título.").max(160, "Use até 160 caracteres."),
  message: z.string().trim().max(1000, "Use até 1.000 caracteres."),
  consentText: z.string().trim().min(1, "Informe o texto do aceite.").max(4000, "Use até 4.000 caracteres."),
  acceptVideo: z.boolean(),
  maxFilesPerSender: z.coerce
    .number({ invalid_type_error: "Informe um número de 1 a 500." })
    .int("Informe um número de 1 a 500.")
    .min(1, "Informe um número de 1 a 500.")
    .max(500, "Informe um número de 1 a 500."),
  expiresOn: z.string(),
  notifyEmails: z
    .string()
    .transform(splitEmails)
    .refine((list) => list.every((e) => z.string().email().safeParse(e).success), "Há um e-mail inválido.")
    .refine((list) => list.length <= MAX_EMAILS, `Use no máximo ${MAX_EMAILS} e-mails.`),
});
type FormInput = z.input<typeof schema>;
type FormOutput = z.output<typeof schema>;

export interface UploadLinkSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Coleção já escolhida (menu da coleção): fica fixa. */
  collectionId?: string;
  /** Editar este link; sem ele, cria. */
  link?: UploadLink | null;
}

/** Criar ou editar um link de envio. Ao criar, o texto do aceite e o e-mail avisado vêm da API. */
export function UploadLinkSheet({ open, onOpenChange, collectionId, link }: UploadLinkSheetProps) {
  const qc = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const defaults = useQuery({ queryKey: uploadLinkKeys.defaults, queryFn: uploadLinksApi.defaults, enabled: open && !link });
  const refresh = () => void qc.invalidateQueries({ queryKey: uploadLinkKeys.links });

  const values: FormInput = link
    ? {
        collectionId: link.collection.id,
        title: link.title,
        message: link.message ?? "",
        consentText: link.consentText,
        acceptVideo: link.acceptVideo,
        maxFilesPerSender: link.maxFilesPerSender,
        expiresOn: capturedDay(link.expiresAt),
        notifyEmails: link.notifyEmails.join(", "),
      }
    : {
        collectionId: collectionId ?? "",
        title: "",
        message: "",
        consentText: defaults.data?.consentText ?? "",
        acceptVideo: true,
        maxFilesPerSender: 200,
        expiresOn: "",
        notifyEmails: defaults.data?.notifyEmails.join(", ") ?? "",
      };

  return (
    <>
      <SideSheetForm<FormInput, FormOutput>
        // O formulário lê os valores ao abrir: espera o texto padrão (ou a falha dele) chegar.
        open={open && (Boolean(link) || !defaults.isPending)}
        onOpenChange={onOpenChange}
        title={link ? "Editar link de envio" : "Novo link de envio"}
        schema={schema}
        defaultValues={values}
        submitLabel={link ? "Salvar" : "Criar link"}
        onSubmit={(v) => {
          const form = v as UploadLinkForm;
          return withLibraryError(() => (link ? uploadLinksApi.update(link.id, form) : uploadLinksApi.create(form)));
        }}
        onSuccess={() => {
          refresh();
          toast.success(link ? "Link salvo." : "Link criado.");
        }}
        footerExtra={
          link && link.counts.batches === 0 ? (
            <IconButton icon={Trash2} label="Apagar link" className="text-destructive" onClick={() => setRemoving(true)} />
          ) : undefined
        }
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="collectionId" label="Coleção">
              {(field) =>
                link ? (
                  <Input value={link.collection.name} readOnly disabled />
                ) : (
                  <ManualCollectionSelect value={field.value} onChange={field.onChange} disabled={Boolean(collectionId)} />
                )
              }
            </FormRow>
            <FormRow control={form.control} name="title" label="Título">
              {(field) => <Input maxLength={160} placeholder="Fotos do retiro" {...field} />}
            </FormRow>
            <FormRow control={form.control} name="message" label="Mensagem para quem envia">
              {(field) => <Textarea rows={3} maxLength={1000} {...field} />}
            </FormRow>
            <FormRow control={form.control} name="consentText" label="Texto do aceite">
              {(field) => <Textarea rows={7} maxLength={4000} {...field} />}
            </FormRow>
            <FormRow control={form.control} name="acceptVideo" label="Aceitar vídeo" className="flex items-center justify-between space-y-0">
              {(field) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
            </FormRow>
            <FormRow control={form.control} name="maxFilesPerSender" label="Máximo de arquivos por pessoa">
              {(field) => <Input type="number" inputMode="numeric" min={1} max={500} className="w-28" {...field} />}
            </FormRow>
            <FormRow control={form.control} name="expiresOn" label="Validade" description="Vale até o fim do dia. Vazio: sem validade.">
              {(field) => <DateField {...field} />}
            </FormRow>
            <FormRow
              control={form.control}
              name="notifyEmails"
              label="Avisar por e-mail"
              description="Separe por vírgula. Vazio: ninguém é avisado."
            >
              {(field) => <Textarea rows={2} inputMode="email" autoCapitalize="none" spellCheck={false} {...field} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={link ? `Apagar ${link.title}?` : "Apagar link?"}
        description="O endereço e o QR Code deixam de existir."
        confirmLabel="Apagar"
        destructive
        onConfirm={async () => {
          if (!link) return;
          try {
            await uploadLinksApi.remove(link.id);
          } catch (err) {
            throw new Error(libraryErrorMessage(err));
          }
          onOpenChange(false);
          refresh();
          toast.success("Link apagado.");
        }}
      />
    </>
  );
}

interface ManualCollectionSelectProps {
  /** Vem do `FormRow`. */
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

/** Só as coleções criadas pela equipe: as da marca, das demandas e dos álbuns não recebem envio por link. */
function ManualCollectionSelect({ id, value, onChange, disabled }: ManualCollectionSelectProps) {
  const q = useQuery({ queryKey: libraryKeys.collections, queryFn: libraryApi.collections });
  const options = useMemo(() => flattenCollections(q.data ?? []).filter((f) => f.node.type === "MANUAL"), [q.data]);
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id}>
        <SelectValue placeholder={q.isSuccess && options.length === 0 ? "Crie uma coleção no acervo" : "Escolha a coleção"} />
      </SelectTrigger>
      <SelectContent>
        {options.map((f) => (
          <SelectItem key={f.node.id} value={f.node.id}>
            <span style={{ paddingLeft: `${(f.depth - 1) * 0.75}rem` }}>{f.node.name}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
