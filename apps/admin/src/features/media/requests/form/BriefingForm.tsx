import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useForm, type Path } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { apiStatus, publicErrorMessage } from "../../public/api";
import type { BriefingBody, BriefingConfig, BriefingResult } from "../types";
import { clearDraft, saveDraft, type BriefingDraft } from "./briefing-draft";
import { briefingToBody, buildBriefingSchema, emptyBriefingValues, type BriefingValues } from "./briefing-schema";
import { briefingFieldErrors } from "./field-errors";
import { StepContent } from "./steps/StepContent";
import { StepDeadline } from "./steps/StepDeadline";
import { StepWhat } from "./steps/StepWhat";
import { StepWho } from "./steps/StepWho";
import { todayInBrasilia } from "./urgency";
import { checkAttachment, uploadBriefingAttachment } from "./uploadBriefingAttachment";

export interface BriefingFormProps {
  config: BriefingConfig;
  mode: "public" | "panel";
  /** Com chave, o rascunho vai para a aba a cada mudança e é apagado no envio. */
  draftKey?: string;
  /** Rota-base dos anexos; sem ela o passo "Conteúdo" não oferece anexos. */
  uploadBase?: string;
  initialDraft?: BriefingDraft | null;
  /** Pede um `formToken` novo (erro 410). */
  onTokenExpired?: () => Promise<string>;
  onSubmit: (body: BriefingBody) => Promise<BriefingResult>;
  onDone: (result: BriefingResult) => void;
}

const STEPS = ["Quem", "O quê", "Conteúdo", "Prazo"] as const;
const CONTENT_STEP = 2;
const LAST_STEP = STEPS.length - 1;
const EXPIRED_WARNING = "O formulário ficou aberto por muito tempo. Envie os anexos de novo.";
const APPROVER_REQUIRED = "Informe o nome e o WhatsApp ou o e-mail de quem aprova.";

/** Primeiro trecho do caminho de cada erro → passo em que o campo aparece. */
const STEP_OF_FIELD: Record<string, number> = {
  requester: 0, ministryId: 0, ministryOther: 0, eventId: 0,
  items: 1, channels: 1,
  title: 2, objective: 2, audience: 2, mandatoryText: 2, referenceLinks: 2,
  dueDate: 3, campaignStartDate: 3, urgentReason: 3, approver: 3,
};

const stepOf = (path: string) => STEP_OF_FIELD[path.split(".")[0]];

/** O passo "O quê" não desenha `items.N.pieceTypeId`: o tipo é a própria caixa marcada. */
const isDrawn = (path: string) => stepOf(path) !== undefined && !/^items\.\d+\.pieceTypeId$/.test(path);

function undrawnMessage(path: string, text: string): string {
  if (/^items\.\d+\.pieceTypeId$/.test(path)) {
    return "Um dos tipos de peça escolhidos não está mais disponível. Recarregue a página e escolha de novo.";
  }
  return `Não foi possível enviar: ${text}.`.replace(/\.\.$/, ".");
}

type Attachment = { assetId: string; name: string };
type Upload = { localId: string; name: string; progress: number };

export function BriefingForm({ config, mode, draftKey, uploadBase, initialDraft, onTokenExpired, onSubmit, onDone }: BriefingFormProps) {
  const form = useForm<BriefingValues>({ defaultValues: initialDraft?.values ?? emptyBriefingValues() });
  const values = form.watch();
  const [step, setStep] = useState(Math.min(Math.max(initialDraft?.step ?? 0, 0), LAST_STEP));
  const [formToken, setFormToken] = useState(initialDraft?.formToken ?? config.formToken ?? "");
  const [tokenAt, setTokenAt] = useState(initialDraft?.formTokenAt ?? Date.now());
  const [attachments, setAttachments] = useState<Attachment[]>(initialDraft?.attachments ?? []);
  const [uploading, setUploading] = useState<Upload[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [topError, setTopError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Leituras de callbacks assíncronos (envio de anexo, 410) e do rascunho.
  const live = useRef({ step, formToken, tokenAt, attachments });
  live.current = { step, formToken, tokenAt, attachments };
  const finished = useRef(false);
  const aborter = useRef(new AbortController());
  const top = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const controller = aborter.current;
    return () => controller.abort();
  }, []);

  const persist = useCallback(() => {
    if (!draftKey || finished.current) return;
    const s = live.current;
    saveDraft(draftKey, {
      values: form.getValues(),
      step: s.step,
      formToken: s.formToken,
      formTokenAt: s.tokenAt,
      attachments: s.attachments,
    });
  }, [draftKey, form]);

  useEffect(() => {
    const subscription = form.watch(() => persist());
    return () => subscription.unsubscribe();
  }, [form, persist]);
  useEffect(() => persist(), [persist, step, formToken, tokenAt, attachments]);

  const set = useCallback(
    (path: string, value: unknown) => {
      form.setValue(path as Path<BriefingValues>, value as never, { shouldDirty: true });
      setErrors((prev) => {
        const keys = Object.keys(prev).filter((k) => k === path || k.startsWith(`${path}.`) || path.startsWith(`${k}.`));
        if (keys.length === 0) return prev;
        const next = { ...prev };
        keys.forEach((k) => delete next[k]);
        return next;
      });
    },
    [form],
  );

  const schema = useMemo(() => buildBriefingSchema(config, todayInBrasilia()), [config]);

  /** Valida os valores atuais; devolve os erros por caminho (todos os passos). */
  function collectErrors(): Record<string, string> {
    // Links em branco não contam: saem antes de conferir.
    const links = form.getValues("referenceLinks");
    const kept = links.filter((l) => l.trim() !== "");
    if (kept.length !== links.length) form.setValue("referenceLinks", kept);
    const current = form.getValues();
    const found: Record<string, string> = {};
    const parsed = schema.safeParse(current);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".");
        if (!(key in found)) found[key] = issue.message;
      }
    }
    const a = current.approver;
    const anyApprover = [a.name, a.phone, a.email].some((v) => v.trim() !== "");
    if (anyApprover && !("approver.name" in found) && (a.name.trim() === "" || (a.phone.trim() === "" && a.email.trim() === ""))) {
      found["approver.name"] = APPROVER_REQUIRED;
    }
    return found;
  }

  function goTo(next: number) {
    setStep(next);
    top.current?.scrollIntoView?.({ block: "start" });
  }

  function next() {
    const found = collectErrors();
    const here = Object.fromEntries(Object.entries(found).filter(([k]) => stepOf(k) === step));
    setErrors(here);
    if (Object.keys(here).length === 0) goTo(step + 1);
  }

  async function renewToken(): Promise<boolean> {
    try {
      const token = await onTokenExpired?.();
      if (!token) {
        setTopError("O formulário expirou. Recarregue a página para continuar.");
        return false;
      }
      setFormToken(token);
      setTokenAt(Date.now());
      return true;
    } catch (err) {
      setTopError(publicErrorMessage(err));
      return false;
    }
  }

  /** 410: token novo, anexos esvaziados (eram do lote antigo) e o texto digitado fica. */
  async function handleExpired() {
    const renewed = await renewToken();
    if (!renewed) return;
    setAttachments([]);
    setWarning(EXPIRED_WARNING);
    if (uploadBase) goTo(CONTENT_STEP);
  }

  function addFiles(files: File[]) {
    if (!uploadBase || files.length === 0) return;
    setWarning(null);
    const refused: string[] = [];
    let count = live.current.attachments.length + uploading.length;
    for (const file of files) {
      if (count >= config.limits.maxAttachments) {
        refused.push(`No máximo ${config.limits.maxAttachments} anexos por pedido.`);
        break;
      }
      const problem = checkAttachment(file, config.limits.maxAttachmentBytes);
      if (problem) {
        refused.push(problem);
        continue;
      }
      count += 1;
      void startUpload(uploadBase, file);
    }
    setProblems([...new Set(refused)]);
  }

  async function startUpload(base: string, file: File) {
    const localId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const patch = (progress: number) =>
      setUploading((list) => list.map((u) => (u.localId === localId ? { ...u, progress } : u)));
    setUploading((list) => [...list, { localId, name: file.name, progress: 0 }]);
    try {
      const { assetId } = await uploadBriefingAttachment(
        base,
        live.current.formToken,
        file,
        (sent) => patch(Math.min(100, Math.round((sent / file.size) * 100))),
        aborter.current.signal,
      );
      setAttachments((list) => [...list, { assetId, name: file.name }]);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (apiStatus(err) === 410) await handleExpired();
      else setProblems((list) => [...list, `"${file.name}": ${publicErrorMessage(err)}`]);
    } finally {
      setUploading((list) => list.filter((u) => u.localId !== localId));
    }
  }

  async function submit() {
    const found = collectErrors();
    const first = Object.keys(found).sort((a, b) => (stepOf(a) ?? 9) - (stepOf(b) ?? 9))[0];
    setErrors(found);
    setTopError(null);
    if (first !== undefined) {
      goTo(stepOf(first) ?? step);
      return;
    }
    setSubmitting(true);
    try {
      const body = briefingToBody(
        form.getValues(),
        mode === "public"
          ? { formToken, attachmentIds: attachments.map((a) => a.assetId), website }
          : undefined,
      );
      const result = await onSubmit(body);
      finished.current = true;
      if (draftKey) clearDraft(draftKey);
      onDone(result);
    } catch (err) {
      const status = apiStatus(err);
      if (status === 410) {
        await handleExpired();
      } else if (status === 400) {
        const server = briefingFieldErrors(err);
        const keys = Object.keys(server);
        const known = keys.filter(isDrawn);
        const hidden = keys.filter((k) => !isDrawn(k));
        if (known.length === 0) {
          // Nenhum campo na tela para mostrar o erro: a frase vai no topo, nunca em silêncio.
          setTopError(hidden.length > 0 ? [...new Set(hidden.map((k) => undrawnMessage(k, server[k])))].join(" ") : publicErrorMessage(err));
        } else {
          setErrors(server);
          if (hidden.length > 0) setTopError([...new Set(hidden.map((k) => undrawnMessage(k, server[k])))].join(" "));
          goTo(Math.min(...known.map((k) => stepOf(k) as number)));
        }
      } else {
        setTopError(publicErrorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  }

  function onFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    if (step < LAST_STEP) next();
    else void submit();
  }

  const stepProps = { config, values, set, errors };
  const busy = submitting || uploading.length > 0;

  return (
    <form onSubmit={onFormSubmit} noValidate className="space-y-5">
      <ol ref={top} className="flex items-center gap-1.5 text-xs" aria-label="Passos do pedido">
        {STEPS.map((label, n) => (
          <li
            key={label}
            aria-current={n === step ? "step" : undefined}
            className={cn(
              "flex-1 rounded-full px-2 py-1 text-center font-medium",
              n === step ? "bg-primary text-primary-foreground" : n < step ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
            )}
          >
            {n + 1}. {label}
          </li>
        ))}
      </ol>

      {warning && (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          {warning}
        </p>
      )}
      {topError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {topError}
        </p>
      )}

      {step === 0 && <StepWho {...stepProps} />}
      {step === 1 && <StepWhat {...stepProps} />}
      {step === 2 && (
        <StepContent
          {...stepProps}
          attachments={{
            enabled: Boolean(uploadBase),
            items: attachments,
            uploading,
            problems,
            onAdd: addFiles,
            onRemove: (assetId) => setAttachments((list) => list.filter((a) => a.assetId !== assetId)),
          }}
        />
      )}
      {step === 3 && <StepDeadline {...stepProps} />}

      {mode === "public" && (
        <div aria-hidden="true" className="pointer-events-none absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        {step > 0 ? (
          <Button type="button" variant="outline" onClick={() => goTo(step - 1)} disabled={submitting}>
            Voltar
          </Button>
        ) : (
          <span />
        )}
        {step < LAST_STEP ? (
          <Button type="submit">Continuar</Button>
        ) : (
          <Button type="submit" disabled={busy}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Enviar pedido
          </Button>
        )}
      </div>
    </form>
  );
}
