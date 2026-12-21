import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getApiErrorMessage } from "@/lib/api";
import { mediaRequestKeys, mediaRequestsApi } from "./api";
import { BriefingForm } from "./form/BriefingForm";
import type { BriefingBody, BriefingResult } from "./types";

interface NewRequestSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Recebe o id do pedido criado (para abrir o painel dele). */
  onCreated: (id: string) => void;
}

/** "Novo pedido" pela equipe: o mesmo formulário do site, sem rascunho e sem anexos (D5). */
export function NewRequestSheet({ open, onOpenChange, onCreated }: NewRequestSheetProps) {
  const qc = useQueryClient();
  const config = useQuery({ queryKey: mediaRequestKeys.form, queryFn: mediaRequestsApi.form, enabled: open });
  const createdId = useRef<string | null>(null);

  async function submit(body: BriefingBody): Promise<BriefingResult> {
    const created = await mediaRequestsApi.create(body);
    createdId.current = created.id;
    return { number: created.number, urgent: created.urgent, trackingUrl: created.trackingUrl };
  }

  function done(result: BriefingResult) {
    void qc.invalidateQueries({ queryKey: mediaRequestKeys.list });
    void qc.invalidateQueries({ queryKey: mediaRequestKeys.stats });
    toast.success(`Pedido #${result.number} criado.`);
    onOpenChange(false);
    if (createdId.current) onCreated(createdId.current);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
        <SheetHeader className="border-b px-6 py-4 pr-12 text-left">
          <SheetTitle>Novo pedido</SheetTitle>
          <SheetDescription>Registre um pedido recebido por outro canal. Pedidos feitos pelo painel não levam anexos.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {config.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {getApiErrorMessage(config.error)}
            </p>
          ) : config.data ? (
            <BriefingForm config={config.data} mode="panel" onSubmit={submit} onDone={done} />
          ) : (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
