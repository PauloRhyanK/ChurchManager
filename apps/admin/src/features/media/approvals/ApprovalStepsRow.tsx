import { Copy, MessageCircle, RefreshCw, SkipForward } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { IconButton, PhoneField, StatusBadge, type StatusTone } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMediaAccess } from "../access";
import { ActionDialog } from "../tasks/ActionDialog";
import { ReasonDialog } from "../tasks/ReasonDialog";
import { approvalsApi } from "./api";
import { contactChanges, DECISION, stepSituation, type StepSituation } from "./approval-helpers";
import { DecisionDialog } from "./DecisionDialog";
import type { ApprovalDecision, ApprovalStep, Deliverable } from "./types";
import { useApprovalChanges } from "./use-approval-changes";

const SITUATION_TONE: Record<StepSituation, StatusTone> = {
  "Aguardando a vez": "neutral",
  Aberta: "info",
  Visto: "primary",
  Respondida: "success",
  Pulada: "neutral",
};
const DECISIONS: ApprovalDecision[] = ["APPROVED", "APPROVED_WITH_NOTES", "CHANGES_REQUESTED"];

/** Quem aprova a versão, na ordem, com a situação de cada etapa e as ações de quem está logado. */
export function ApprovalStepsRow({ taskId, version }: { taskId: string; version: Deliverable }) {
  if (version.steps.length === 0) {
    return version.state === "DRAFT" ? null : <p className="text-sm text-muted-foreground">Sem aprovadores.</p>;
  }
  return (
    <ol aria-label="Aprovadores" className="divide-y rounded-lg border bg-card">
      {version.steps.map((step) => (
        <StepItem key={step.id} taskId={taskId} version={version} step={step} />
      ))}
    </ol>
  );
}

function StepItem({ taskId, version, step }: { taskId: string; version: Deliverable; step: ApprovalStep }) {
  const { isAdmin } = useMediaAccess();
  const change = useApprovalChanges(taskId);
  const [deciding, setDeciding] = useState<ApprovalDecision | null>(null);
  const [asking, setAsking] = useState<"skip" | "resend" | null>(null);
  const situation = stepSituation(step);
  const external = step.approverType === "REQUESTER";
  const myComments = version.files.flatMap((f) => f.annotations).filter((a) => a.stepId === step.id).length;
  const live = step.status === "OPEN" && version.state === "IN_APPROVAL";

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(step.approvalUrl!);
      toast.success("Link copiado.");
    } catch {
      toast.error("Não foi possível copiar. Use “Abrir WhatsApp” ou reenvie o link.");
    }
  }

  return (
    <li className="space-y-2 px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="tabular-nums text-muted-foreground">{step.stepOrder}.</span>
        <span className="min-w-0 break-words font-medium">{step.approverName}</span>
        {step.decision ? (
          <StatusBadge label={DECISION[step.decision].label} tone={DECISION[step.decision].tone} />
        ) : (
          <StatusBadge label={situation} tone={SITUATION_TONE[situation]} />
        )}
        {live && step.dueAt && (
          <span className={cn("text-xs", step.overdue ? "font-medium text-destructive" : "text-muted-foreground")}>
            {step.overdue ? "Venceu em" : "Responder até"} {formatDate(step.dueAt, "datetime")}
          </span>
        )}
        <span className="ml-auto flex items-center">
          {step.approvalUrl && <IconButton icon={Copy} label="Copiar link" onClick={() => void copyLink()} />}
          {step.whatsappUrl && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button asChild variant="ghost" size="icon" className="h-9 w-9">
                  <a href={step.whatsappUrl} target="_blank" rel="noopener noreferrer" aria-label="Abrir WhatsApp">
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Abrir WhatsApp</TooltipContent>
            </Tooltip>
          )}
          {step.approvalUrl && <IconButton icon={RefreshCw} label="Reenviar" onClick={() => setAsking("resend")} />}
          {isAdmin && step.canDecide && <IconButton icon={SkipForward} label="Pular etapa" onClick={() => setAsking("skip")} />}
        </span>
      </div>
      {step.status === "DECIDED" && (
        <p className="text-xs text-muted-foreground">
          {step.decidedOnBehalf
            ? `${step.decidedByName ?? "Coordenação"}, em nome de ${step.approverName}`
            : (step.decidedByName ?? "pelo link")}
          {" · "}
          {formatDate(step.decidedAt, "datetime")}
        </p>
      )}
      {step.decisionNote && <p className="whitespace-pre-wrap break-words">{step.decisionNote}</p>}
      {step.status === "SKIPPED" && step.skipReason && <p className="break-words text-muted-foreground">{step.skipReason}</p>}
      {step.canDecide && (
        <div className="space-y-1.5">
          {external && <p className="text-xs text-muted-foreground">Responder em nome de {step.approverName}:</p>}
          <div className="flex flex-wrap gap-2">
            {DECISIONS.map((d) => (
              <Button key={d} type="button" size="sm" variant={d === "APPROVED" && !external ? "default" : "outline"} onClick={() => setDeciding(d)}>
                {DECISION[d].action}
              </Button>
            ))}
          </div>
        </div>
      )}

      <DecisionDialog
        decision={deciding}
        onClose={() => setDeciding(null)}
        myComments={myComments}
        onBehalfOf={external ? step.approverName : undefined}
        onConfirm={(note) => change(() => approvalsApi.decide(step.id, { decision: deciding!, note, onBehalf: external }))}
      />
      <ReasonDialog
        open={asking === "skip"}
        onOpenChange={(open) => !open && setAsking(null)}
        title="Pular etapa"
        description={`${step.approverName} não vai responder esta versão.`}
        confirmLabel="Pular etapa"
        onConfirm={(reason) => change(() => approvalsApi.skip(step.id, reason))}
      />
      <ResendDialog open={asking === "resend"} onClose={() => setAsking(null)} step={step} taskId={taskId} />
    </li>
  );
}

function ResendDialog({ open, onClose, step, taskId }: { open: boolean; onClose: () => void; step: ApprovalStep; taskId: string }) {
  const change = useApprovalChanges(taskId);
  const { isAdmin } = useMediaAccess();
  const before = { name: step.approverName, phone: step.approverPhone ?? "", email: step.approverEmail ?? "" };
  const [fields, setFields] = useState(before);
  const set = (part: Partial<typeof fields>) => setFields((f) => ({ ...f, ...part }));
  const badPhone = fields.phone !== before.phone && fields.phone !== "" && fields.phone.length < 10;

  async function resend() {
    const after = { name: fields.name.trim(), phone: fields.phone, email: fields.email.trim() };
    await change(() => approvalsApi.resend(step.id, contactChanges(before, after)));
    toast.success("Link novo criado. O antigo deixou de funcionar.");
  }

  return (
    <ActionDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onOpened={() => setFields(before)}
      title="Reenviar link"
      description="O link atual deixa de funcionar e um novo é criado. O prazo não muda."
      confirmLabel="Reenviar"
      disabled={!fields.name.trim() || badPhone}
      onConfirm={resend}
    >
      <label className="block space-y-1.5 text-sm font-medium">
        Nome
        <Input maxLength={255} value={fields.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="block space-y-1.5 text-sm font-medium">
        WhatsApp
        <PhoneField value={fields.phone} onChange={(phone) => set({ phone })} />
      </label>
      {badPhone && <p className="text-xs text-destructive">Informe o DDD e o número.</p>}
      <label className="block space-y-1.5 text-sm font-medium">
        E-mail
        <Input type="email" maxLength={255} value={fields.email} onChange={(e) => set({ email: e.target.value })} />
      </label>
      {!isAdmin && <p className="text-xs text-muted-foreground">Em branco, vale o contato que já está na etapa.</p>}
    </ActionDialog>
  );
}
