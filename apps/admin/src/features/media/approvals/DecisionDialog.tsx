import { useId, useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { ActionDialog } from "../tasks/ActionDialog";
import { DECISION, needsComment } from "./approval-helpers";
import type { ApprovalDecision } from "./types";

const NOTE_MAX = 2000;

interface DecisionDialogProps {
  /** `null` = fechado. */
  decision: ApprovalDecision | null;
  onClose: () => void;
  /** Comentários que esta etapa já fez nos arquivos. */
  myComments: number;
  /** Resposta no lugar do aprovador externo: a observação conta como a pessoa respondeu e é obrigatória. */
  onBehalfOf?: string;
  onConfirm: (note: string) => Promise<unknown>;
}

/** Observação antes de responder; vale no painel e na página do aprovador. */
export function DecisionDialog({ decision, onClose, myComments, onBehalfOf, onConfirm }: DecisionDialogProps) {
  const id = useId();
  const [note, setNote] = useState("");
  // Guarda a última resposta para o texto não sumir enquanto o diálogo fecha.
  const [shown, setShown] = useState<ApprovalDecision>("APPROVED");
  if (decision && decision !== shown) setShown(decision);
  const missing = onBehalfOf ? note.trim() === "" : needsComment(shown, myComments, note);

  return (
    <ActionDialog
      open={decision !== null}
      onOpenChange={(open) => !open && onClose()}
      onOpened={() => setNote("")}
      title={DECISION[shown].action}
      description={onBehalfOf ? `Você responde em nome de ${onBehalfOf}.` : undefined}
      confirmLabel={DECISION[shown].action}
      disabled={missing}
      onConfirm={() => onConfirm(note.trim())}
    >
      <div className="space-y-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {onBehalfOf ? "Como a pessoa respondeu" : missing ? "O que ajustar" : "Observação (opcional)"}
        </label>
        <Textarea
          id={id}
          rows={3}
          maxLength={NOTE_MAX}
          placeholder={onBehalfOf ? "Ex.: por telefone, hoje à tarde" : undefined}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {!onBehalfOf && shown !== "APPROVED" && myComments === 0 && (
          <p className="text-xs text-muted-foreground">Escreva aqui ou feche e comente direto no arquivo.</p>
        )}
      </div>
    </ActionDialog>
  );
}
