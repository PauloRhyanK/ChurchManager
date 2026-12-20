import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useForm, type DefaultValues, type FieldValues, type Path, type UseFormReturn } from "react-hook-form";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getApiErrorMessage, getApiFieldErrors } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "./ConfirmDialog";

const widthClass = { sm: "sm:max-w-sm", md: "sm:max-w-md", lg: "sm:max-w-lg", xl: "sm:max-w-2xl" } as const;

export interface SideSheetFormProps<TIn extends FieldValues, TOut> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Esquema zod do formulário; a validação roda no navegador antes de enviar. */
  schema: z.ZodType<TOut, z.ZodTypeDef, TIn>;
  /** Valores ao abrir. O formulário volta a eles toda vez que o painel abre. */
  defaultValues: DefaultValues<TIn>;
  /**
   * Recebe os valores já validados. Monte o corpo campo a campo aqui. Se a API
   * responder 400, os erros caem nos campos com o mesmo nome; o resto vai para o topo.
   */
  onSubmit: (values: TOut) => Promise<unknown> | unknown;
  /** Chamado depois do envio sem erro, já com o painel fechado. */
  onSuccess?: (result: unknown) => void;
  /** Padrão: "Salvar". */
  submitLabel?: string;
  /** Padrão: "md". */
  width?: keyof typeof widthClass;
  /** Ações extras no rodapé, à esquerda (ex.: excluir). */
  footerExtra?: ReactNode;
  /** Pergunta antes de fechar com alterações não salvas. Padrão: sim. */
  confirmDiscard?: boolean;
  children: (form: UseFormReturn<TIn>) => ReactNode;
}

/**
 * Formulário em painel lateral (no celular ocupa a tela toda). Usa react-hook-form + zod;
 * os campos vêm de `children(form)`, normalmente com `FormRow`.
 */
export function SideSheetForm<TIn extends FieldValues, TOut>({
  open,
  onOpenChange,
  title,
  description,
  schema,
  defaultValues,
  onSubmit,
  onSuccess,
  submitLabel = "Salvar",
  width = "md",
  footerExtra,
  confirmDiscard = true,
  children,
}: SideSheetFormProps<TIn, TOut>) {
  const form = useForm<TIn>({ resolver: zodResolver(schema), defaultValues });
  const [rootError, setRootError] = useState<string | null>(null);
  const [askDiscard, setAskDiscard] = useState(false);
  const wasOpen = useRef(false);

  // Cada abertura começa dos valores padrão (que podem ser de outro item).
  useEffect(() => {
    if (open && !wasOpen.current) {
      form.reset(defaultValues);
      setRootError(null);
    }
    wasOpen.current = open;
    // defaultValues costuma ser um literal novo a cada render: só a abertura importa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function requestClose(next: boolean) {
    if (next) return onOpenChange(true);
    if (form.formState.isSubmitting) return;
    if (confirmDiscard && form.formState.isDirty) setAskDiscard(true);
    else onOpenChange(false);
  }

  const submit = form.handleSubmit(async (values) => {
    setRootError(null);
    try {
      // O resolver devolve os valores já transformados pelo esquema.
      const result = await onSubmit(values as unknown as TOut);
      onOpenChange(false);
      onSuccess?.(result);
    } catch (err) {
      const fieldErrors = getApiFieldErrors(err);
      const known = Object.keys(form.getValues());
      const leftover: string[] = [];
      for (const [field, message] of Object.entries(fieldErrors)) {
        if (known.includes(field)) form.setError(field as Path<TIn>, { type: "server", message });
        else leftover.push(message);
      }
      if (Object.keys(fieldErrors).length === 0) setRootError(getApiErrorMessage(err));
      else if (leftover.length) setRootError(leftover.join(" "));
    }
  });

  const submitting = form.formState.isSubmitting;

  return (
    <>
      <Sheet open={open} onOpenChange={requestClose}>
        <SheetContent side="right" className={cn("flex w-full flex-col gap-0 p-0", widthClass[width])}>
          <SheetHeader className="border-b px-6 py-4 pr-12 text-left">
            <SheetTitle>{title}</SheetTitle>
            {description && <SheetDescription>{description}</SheetDescription>}
          </SheetHeader>
          <Form {...form}>
            <form onSubmit={(e) => void submit(e)} className="flex min-h-0 flex-1 flex-col" noValidate>
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
                {rootError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                  >
                    {rootError}
                  </p>
                )}
                {children(form)}
              </div>
              <SheetFooter className="flex-row items-center gap-2 border-t px-6 py-4 sm:space-x-0">
                <div className="mr-auto">{footerExtra}</div>
                <Button type="button" variant="outline" disabled={submitting} onClick={() => requestClose(false)}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                  {submitLabel}
                </Button>
              </SheetFooter>
            </form>
          </Form>
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={askDiscard}
        onOpenChange={setAskDiscard}
        title="Descartar alterações?"
        description="O que você preencheu neste formulário será perdido."
        confirmLabel="Descartar"
        cancelLabel="Continuar editando"
        destructive
        onConfirm={() => onOpenChange(false)}
      />
    </>
  );
}
