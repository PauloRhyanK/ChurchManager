import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getApiErrorMessage } from "@/lib/api";

interface ActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A cada abertura, para limpar os campos. */
  onOpened: () => void;
  title: string;
  description?: string;
  confirmLabel: string;
  destructive?: boolean;
  disabled?: boolean;
  /** Fecha no sucesso; na falha, mostra a mensagem da API e fica aberto. */
  onConfirm: () => Promise<unknown>;
  children: ReactNode;
}

/** Diálogo curto com campos antes de uma ação (o `ConfirmDialog` do kit não aceita campos). */
export function ActionDialog({ open, onOpenChange, onOpened, title, description, confirmLabel, destructive, disabled, onConfirm, children }: ActionDialogProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opened = useRef(onOpened);
  opened.current = onOpened;

  useEffect(() => {
    if (!open) return;
    setError(null);
    opened.current();
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    // O diálogo abre de dentro de outros formulários: o envio não pode subir até eles.
    e.stopPropagation();
    if (disabled || pending) return;
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className={description ? undefined : "sr-only"}>{description ?? title}</DialogDescription>
          </DialogHeader>
          {children}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
              Voltar
            </Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={disabled || pending}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
