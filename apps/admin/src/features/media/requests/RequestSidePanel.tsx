import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, HelpCircle, Loader2, MessageCircle, MessageSquarePlus, Pencil, XCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { IconButton, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate, formatPhone } from "@/lib/format";
import { AcceptSection } from "./AcceptSection";
import { EditRequestSection } from "./EditRequestSection";
import { mediaRequestKeys, mediaRequestsApi } from "./api";
import { MEDIA_CHANNEL_LABELS, MEDIA_REQUEST_STATUS, MEDIA_TASK_STATUS } from "./labels";
import type { RequestDetail } from "./types";

type Mode = "accept" | "info" | "message" | "reject" | "edit" | null;

interface RequestSidePanelProps {
  id: string | undefined;
  /** Só `MEDIA_ADMIN` `EDIT` escreve. */
  isAdmin: boolean;
  onClose: () => void;
}

/** Painel lateral do pedido: resumo, peças, conversa e as ações da triagem. */
export function RequestSidePanel({ id, isAdmin, onClose }: RequestSidePanelProps) {
  return (
    <Sheet open={Boolean(id)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
        {id && <PanelBody key={id} id={id} isAdmin={isAdmin} />}
      </SheetContent>
    </Sheet>
  );
}

function PanelBody({ id, isAdmin }: { id: string; isAdmin: boolean }) {
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: mediaRequestKeys.detail(id), queryFn: () => mediaRequestsApi.get(id) });
  const config = useQuery({ queryKey: mediaRequestKeys.form, queryFn: mediaRequestsApi.form, enabled: isAdmin });
  const [mode, setMode] = useState<Mode>(null);
  const request = detail.data;

  /** Troca o detalhe pelo que a API devolveu e atualiza a lista e as contagens. */
  function apply(next: RequestDetail) {
    qc.setQueryData(mediaRequestKeys.detail(id), next);
    void qc.invalidateQueries({ queryKey: mediaRequestKeys.list });
    void qc.invalidateQueries({ queryKey: mediaRequestKeys.stats });
    setMode(null);
  }

  if (detail.isError) {
    return (
      <div className="p-6">
        <SheetTitle>Pedido</SheetTitle>
        <SheetDescription className="sr-only">Detalhe do pedido</SheetDescription>
        <p role="alert" className="mt-4 text-sm text-destructive">
          {getApiErrorMessage(detail.error)}
        </p>
      </div>
    );
  }
  if (!request) {
    return (
      <div className="p-6">
        <SheetTitle>Pedido</SheetTitle>
        <SheetDescription className="sr-only">Detalhe do pedido</SheetDescription>
        <p className="mt-4 text-sm text-muted-foreground">Carregando…</p>
      </div>
    );
  }

  const open = request.status === "RECEIVED" || request.status === "NEEDS_INFO";
  const status = statusProps(MEDIA_REQUEST_STATUS, request.status);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(request!.trackingUrl);
      toast.success("Link copiado.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o link e copie à mão.");
    }
  }

  return (
    <>
      <SheetHeader className="space-y-2 border-b px-6 py-4 pr-12 text-left">
        <SheetTitle>
          #{request.number} · {request.title}
        </SheetTitle>
        <SheetDescription asChild>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge {...status} />
            {request.urgent && <StatusBadge label="urgente" tone="danger" />}
            <span className="text-xs">Pedido em {formatDate(request.createdAt)}</span>
          </div>
        </SheetDescription>
        <div className="flex flex-wrap items-center gap-1">
          {isAdmin && open && <IconButton icon={CheckCircle2} label="Aceitar" onClick={() => setMode("accept")} />}
          {isAdmin && open && <IconButton icon={HelpCircle} label="Pedir informação" onClick={() => setMode("info")} />}
          {isAdmin && open && <IconButton icon={XCircle} label="Recusar" onClick={() => setMode("reject")} />}
          {isAdmin && open && <IconButton icon={Pencil} label="Corrigir" onClick={() => setMode("edit")} />}
          {isAdmin && <IconButton icon={MessageSquarePlus} label="Enviar mensagem" onClick={() => setMode("message")} />}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild variant="ghost" size="icon" className="h-9 w-9">
                <a href={request.whatsappUrl} target="_blank" rel="noopener noreferrer" aria-label="Abrir WhatsApp">
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Abrir WhatsApp</TooltipContent>
          </Tooltip>
          <IconButton icon={Copy} label="Copiar link do pedido" onClick={() => void copyLink()} />
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {mode === "accept" && (
          <AcceptSection request={request} onAccepted={apply} onCancel={() => setMode(null)} />
        )}
        {mode === "edit" && (
          <EditRequestSection request={request} config={config.data} onSaved={apply} onCancel={() => setMode(null)} />
        )}
        {mode === "reject" && (
          <TextAction
            region="Recusar pedido"
            label="Motivo da recusa"
            hint="O solicitante lê o motivo no link do pedido."
            confirmLabel="Confirmar recusa"
            emptyError="Explique o motivo da recusa."
            maxLength={500}
            destructive
            onSubmit={async (text) => apply(await mediaRequestsApi.reject(id, text))}
            onCancel={() => setMode(null)}
          />
        )}
        {mode === "info" && (
          <TextAction
            region="Pedir informação"
            label="Mensagem"
            hint="O solicitante recebe a pergunta por e-mail e responde pelo link."
            confirmLabel="Enviar"
            emptyError="Escreva a mensagem."
            maxLength={2000}
            onSubmit={async (text) => apply(await mediaRequestsApi.requestInfo(id, text))}
            onCancel={() => setMode(null)}
          />
        )}
        {mode === "message" && (
          <TextAction
            region="Enviar mensagem"
            label="Mensagem"
            confirmLabel="Enviar"
            emptyError="Escreva a mensagem."
            maxLength={2000}
            onSubmit={async (text) => apply(await mediaRequestsApi.sendMessage(id, text))}
            onCancel={() => setMode(null)}
          />
        )}

        {request.rejectReason && (
          <Block title="Motivo da recusa">
            <p className="whitespace-pre-wrap text-sm">{request.rejectReason}</p>
          </Block>
        )}
        <Summary request={request} />
        <Pieces request={request} />
        <Attachments request={request} />
        <Conversation request={request} />
      </div>
    </>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap break-words text-sm">{children}</dd>
    </div>
  );
}

function Summary({ request }: { request: RequestDetail }) {
  return (
    <Block title="Resumo">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Fact label="Solicitante">
          {request.requesterName} · {formatPhone(request.requesterPhone)}
          {request.requesterEmail && <> · {request.requesterEmail}</>}
        </Fact>
        <Fact label="Ministério">{request.ministry?.name ?? request.ministryOther ?? "—"}</Fact>
        {request.event && <Fact label="Evento">{request.event.title}</Fact>}
        <Fact label="Data pedida">{formatDate(request.dueDate)}</Fact>
        {request.campaignStartDate && <Fact label="Início da campanha">{formatDate(request.campaignStartDate)}</Fact>}
        {request.channels.length > 0 && (
          <Fact label="Canais">{request.channels.map((c) => MEDIA_CHANNEL_LABELS[c]).join(", ")}</Fact>
        )}
        <Fact label="Objetivo">{request.objective}</Fact>
        {request.audience && <Fact label="Público">{request.audience}</Fact>}
        {request.mandatoryText && <Fact label="Texto obrigatório">{request.mandatoryText}</Fact>}
        {request.urgentReason && <Fact label="Justificativa da urgência">{request.urgentReason}</Fact>}
        {request.referenceLinks.length > 0 && (
          <Fact label="Links de referência">
            <span className="flex flex-col gap-1">
              {request.referenceLinks.map((link) => (
                <a key={link} href={link} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                  {link}
                </a>
              ))}
            </span>
          </Fact>
        )}
      </dl>
    </Block>
  );
}

function Pieces({ request }: { request: RequestDetail }) {
  return (
    <Block title="Peças">
      <ul className="space-y-2">
        {request.items.map((item) => (
          <li key={item.id} className="space-y-1 rounded-md border p-3 text-sm">
            <p className="font-medium">
              {item.pieceTypeName}
              {item.quantity > 1 ? ` ×${item.quantity}` : ""}
            </p>
            {item.lateByDays > 0 && (
              <p className="text-amber-700 dark:text-amber-300">
                Atenção: faltaram {item.lateByDays} {item.lateByDays === 1 ? "dia" : "dias"} para o prazo mínimo de{" "}
                {item.minLeadDays} dias.
              </p>
            )}
            {item.answers.map((answer) => (
              <p key={answer.label} className="text-muted-foreground">
                {answer.label}: <span className="text-foreground">{String(answer.value)}</span>
              </p>
            ))}
            {item.notes && <p className="whitespace-pre-wrap text-muted-foreground">{item.notes}</p>}
            {item.task && (
              <p className="flex flex-wrap items-center gap-2">
                <span>
                  Demanda #{item.task.number} · {item.task.title}
                </span>
                <StatusBadge {...statusProps(MEDIA_TASK_STATUS, item.task.status)} />
                <span className="text-muted-foreground">
                  {item.task.assignee?.name ?? "Sem responsável"} · prazo {formatDate(item.task.dueDate)}
                </span>
              </p>
            )}
          </li>
        ))}
      </ul>
      {request.items.some((i) => i.task) && (
        <Link to={`/midia/demandas?requestId=${request.id}`} className="text-sm text-primary underline">
          Ver as demandas deste pedido
        </Link>
      )}
    </Block>
  );
}

function Attachments({ request }: { request: RequestDetail }) {
  if (request.attachments.length === 0) return null;
  return (
    <Block title="Anexos">
      <ul className="flex flex-wrap gap-3">
        {request.attachments.map((asset) => (
          <li key={asset.id} className="w-28 text-xs">
            {asset.urls.thumb ? (
              <img src={asset.urls.thumb} alt={asset.originalName} className="h-24 w-28 rounded-md border object-cover" />
            ) : (
              <span className="break-words">{asset.originalName}</span>
            )}
          </li>
        ))}
      </ul>
    </Block>
  );
}

function Conversation({ request }: { request: RequestDetail }) {
  return (
    <Block title="Conversa">
      {request.messages.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma mensagem ainda.</p>
      ) : (
        <ul className="space-y-2">
          {request.messages.map((message, n) => (
            <li
              key={n}
              className={`rounded-md border p-3 text-sm ${message.author === "TEAM" ? "bg-primary/5" : "bg-muted/30"}`}
            >
              <p className="text-xs text-muted-foreground">
                {message.authorName} · {formatDate(message.createdAt, "datetime")}
              </p>
              <p className="whitespace-pre-wrap">{message.body}</p>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}

interface TextActionProps {
  region: string;
  label: string;
  hint?: string;
  confirmLabel: string;
  emptyError: string;
  maxLength: number;
  destructive?: boolean;
  onSubmit: (text: string) => Promise<void>;
  onCancel: () => void;
}

/** Campo de texto obrigatório com botão de confirmar; vazio não chama a API. */
function TextAction({ region, label, hint, confirmLabel, emptyError, maxLength, destructive, onSubmit, onCancel }: TextActionProps) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const value = text.trim();
    if (!value) return setError(emptyError);
    setPending(true);
    setError(null);
    try {
      await onSubmit(value);
    } catch (err) {
      setError(getApiErrorMessage(err));
      setPending(false);
    }
  }

  return (
    <section aria-label={region} className="space-y-3 rounded-lg border bg-muted/30 p-4">
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      <Textarea
        aria-label={label}
        maxLength={maxLength}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="button" variant={destructive ? "destructive" : "default"} disabled={pending} onClick={() => void submit()}>
          {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {confirmLabel}
        </Button>
      </div>
    </section>
  );
}
