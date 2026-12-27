import { useId, useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { ActionDialog } from "./ActionDialog";

const REASON_MAX = 255;

interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: (reason: string) => Promise<unknown>;
}

/** Pede o motivo (obrigatório) de um movimento à força ou de um cancelamento. */
export function ReasonDialog({ onConfirm, ...dialog }: ReasonDialogProps) {
  const id = useId();
  const [reason, setReason] = useState("");
  return (
    <ActionDialog {...dialog} onOpened={() => setReason("")} disabled={!reason.trim()} onConfirm={() => onConfirm(reason.trim())}>
      <div className="space-y-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          Motivo
        </label>
        <Textarea id={id} rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
    </ActionDialog>
  );
}
