import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Repeat } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getApiErrorMessage } from "@/lib/api";
import { opsApi } from "../shared/ops-api";
import { SCHEDULES_KEY } from "../shared/labels";
import type { MyScheduleItem } from "../shared/types";

const ANY = "__any__";

/** Pedido de troca: o voluntário pode sugerir um substituto (só aparece quem tem a função e está livre). */
export function SwapDialog({ item, onClose, onDone }: { item: MyScheduleItem | null; onClose: () => void; onDone: () => void }) {
  const [who, setWho] = useState(ANY);
  const [reason, setReason] = useState("");
  const cands = useQuery({
    queryKey: [...SCHEDULES_KEY, "my-swap-cands", item?.id],
    queryFn: () => opsApi.mySwapCandidates(item!.id),
    enabled: !!item,
  });
  useEffect(() => {
    setWho(ANY);
    setReason("");
  }, [item?.id]);
  const send = useMutation({
    mutationFn: () => opsApi.requestSwap(item!.id, { suggestedMemberId: who === ANY ? null : who, reason: reason.trim() || null }),
    onSuccess: () => {
      toast.success("Pedido de troca enviado.");
      onClose();
      onDone();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Repeat className="h-5 w-5" aria-hidden="true" />
            Pedir troca
          </DialogTitle>
          <DialogDescription>
            {item?.eventName} · {item?.roleName}. Você continua escalado até alguém assumir a vaga.
          </DialogDescription>
        </DialogHeader>
        <Select value={who} onValueChange={setWho}>
          <SelectTrigger aria-label="Quem pode assumir">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Qualquer pessoa com a função</SelectItem>
            {(cands.data ?? []).map((c) => (
              <SelectItem key={c.memberId} value={c.memberId}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={255} placeholder="Motivo (opcional)" aria-label="Motivo" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button onClick={() => send.mutate()} disabled={send.isPending}>
            {send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Pedir troca
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
