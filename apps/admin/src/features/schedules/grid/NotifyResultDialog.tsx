import { Check, Copy, MailCheck, MailX, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { onlyDigits } from "@/lib/format";
import type { NotifyResult } from "../shared/types";

/** Resultado do "Notificar": quem recebeu e-mail e atalhos de WhatsApp (wa.me) e de copiar o link, para quem não recebeu. */
export function NotifyResultDialog({ result, onClose }: { result: NotifyResult | null; onClose: () => void }) {
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copiado.");
    } catch {
      toast.error("Não foi possível copiar.");
    }
  };
  const failed = result?.members.filter((m) => m.hasEmail && !m.emailed).length ?? 0;
  return (
    <Dialog open={!!result} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {result?.notified} escala(s) {result?.autoConfirmed ? "confirmada(s)" : "enviada(s)"}
          </DialogTitle>
          <DialogDescription>
            {failed
              ? `O e-mail falhou para ${failed} ${failed === 1 ? "pessoa" : "pessoas"}. Chame quem não recebeu pelo WhatsApp ou copie o link.`
              : "Quem tem e-mail já foi avisado. Para os demais, chame pelo WhatsApp ou copie o link."}
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-md border">
          {result?.members.map((m) => {
            const digits = m.phone ? onlyDigits(m.phone) : "";
            return (
              <li key={m.memberId} className="flex items-center gap-2 px-3 py-2">
                {m.emailed ? (
                  <MailCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-label="E-mail enviado" />
                ) : (
                  <MailX className="h-4 w-4 shrink-0 text-amber-600" aria-hidden={m.hasEmail} aria-label={m.hasEmail ? undefined : "Sem e-mail"} />
                )}
                <span className="min-w-0 flex-1 truncate text-sm">
                  {m.name}
                  {m.hasEmail && !m.emailed && <span className="block text-xs text-amber-600">Falha no e-mail</span>}
                </span>
                {digits.length >= 10 && (
                  <IconButton
                    icon={MessageCircle}
                    label="Abrir no WhatsApp"
                    onClick={() => window.open(`https://wa.me/55${digits}?text=${encodeURIComponent(m.text)}`, "_blank", "noopener")}
                  />
                )}
                <IconButton icon={Copy} label="Copiar mensagem" onClick={() => copy(m.text)} />
              </li>
            );
          })}
        </ul>
        <Button variant="outline" onClick={() => result && copy(result.panelUrl)}>
          <Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Copiar link de Minhas escalas
        </Button>
        <Button onClick={onClose}>
          <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Concluir
        </Button>
      </DialogContent>
    </Dialog>
  );
}
