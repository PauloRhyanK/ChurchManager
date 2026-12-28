import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ImageIcon, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { FormRow, SideSheetForm } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { photosErrorMessage } from "../api";
import { faceKeys } from "../faces/types";
import { offerApi } from "./api";

/** A foto vem com URL assinada de 5 minutos. */
const REFRESH_MS = 4 * 60_000;
const schema = z.object({ reason: z.string().trim().min(3, "Informe o motivo.").max(255, "Use até 255 caracteres.") });
type Values = z.infer<typeof schema>;

/** Rostos cadastrados pelo site, um por vez: nada é buscado antes de alguém conferir. Fila vazia não aparece. */
export function EnrollmentReviewQueue() {
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const queue = useQuery({
    queryKey: [...faceKeys.enrollments, "a-conferir"],
    queryFn: offerApi.pendingEnrollments,
    refetchInterval: REFRESH_MS,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: faceKeys.enrollments });
  const approve = useMutation({
    mutationFn: (id: string) => offerApi.approveEnrollment(id),
    onSuccess: () => toast.success("Cadastro aprovado."),
    onError: (err) => toast.error(photosErrorMessage(err)),
    onSettled: refresh,
  });
  const current = queue.data?.items[0];
  if (queue.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Cadastros a conferir: {photosErrorMessage(queue.error)}
      </p>
    );
  }
  if (!current) return null;
  const { id, member, referenceUrl } = current;
  const busy = approve.isPending || queue.isFetching;

  return (
    <section aria-labelledby="cadastros-a-conferir" className="space-y-4 rounded-xl border bg-card p-4">
      <h2 id="cadastros-a-conferir" className="font-semibold">
        Cadastros a conferir <span className="font-normal tabular-nums text-muted-foreground">{queue.data.total.toLocaleString("pt-BR")}</span>
      </h2>
      <div className="grid max-w-xl grid-cols-2 gap-4">
        <Face key={`${id}-site`} src={referenceUrl} label="Enviada pelo site" />
        <Face key={`${id}-ficha`} src={member.photoUrl} label="Foto da ficha" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="mr-auto font-medium">{member.name}</span>
        <div className="flex gap-3">
          <Button variant="outline" className="gap-2" disabled={busy} onClick={() => setRejecting(true)}>
            <X className="h-4 w-4" aria-hidden="true" /> Recusar
          </Button>
          <Button className="gap-2" disabled={busy} onClick={() => approve.mutate(id)}>
            <Check className="h-4 w-4" aria-hidden="true" /> É a pessoa
          </Button>
        </div>
      </div>
      <SideSheetForm<Values, Values>
        open={rejecting}
        onOpenChange={setRejecting}
        title={`Recusar: ${member.name}`}
        description="A pessoa vê o motivo e pode enviar outra foto."
        schema={schema}
        defaultValues={{ reason: "" }}
        submitLabel="Recusar"
        onSubmit={async ({ reason }) => {
          try {
            await offerApi.rejectEnrollment(id, reason);
          } catch (err) {
            throw new Error(photosErrorMessage(err));
          }
        }}
        onSuccess={() => {
          toast.success("Cadastro recusado.");
          void refresh();
        }}
      >
        {(form) => (
          <FormRow control={form.control} name="reason" label="Motivo">
            {(field) => <Input maxLength={255} {...field} />}
          </FormRow>
        )}
      </SideSheetForm>
    </section>
  );
}

function Face({ src, label }: { src: string | null; label: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <figure className="space-y-1.5">
      <div className="flex aspect-square items-center justify-center overflow-hidden rounded-lg border bg-muted text-muted-foreground">
        {src && !broken ? (
          <img src={src} alt={label} className="h-full w-full object-cover" onError={() => setBroken(true)} />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs">
            <ImageIcon className="h-8 w-8" aria-hidden="true" /> Sem foto
          </span>
        )}
      </div>
      <figcaption className="text-xs text-muted-foreground">{label}</figcaption>
    </figure>
  );
}
