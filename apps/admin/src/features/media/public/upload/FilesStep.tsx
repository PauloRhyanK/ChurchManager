import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Film, ImagePlus, Loader2, RotateCcw, WifiOff, X } from "lucide-react";
import { IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { MediaUploadItem } from "../../upload/upload-client";
import { useMediaUpload } from "../../upload/useMediaUpload";
import { apiStatus, publicErrorMessage } from "../api";
import { batchStatus, finishBatch, isSessionEnded, linkTransport, publicUploadBase, type UploadPageData } from "./api";
import { loadBatchFiles, saveBatchFiles, type BatchFiles, type BatchSession } from "./batch-session";
import { acceptedTypes, fileKey, pickFiles } from "./pick-files";
import { useWakeLock } from "./useWakeLock";

const STATUS_POLL_MS = 3000;
/** Espera para repetir a primeira consulta, se falhar. */
const STATUS_RETRY_MS = 5000;
/** Situações do servidor que contam como arquivo que chegou. */
const ARRIVED = new Set(["PROCESSING", "IN_REVIEW", "ACTIVE", "REJECTED"]);

const files = (n: number) => `${n.toLocaleString("pt-BR")} ${n === 1 ? "arquivo" : "arquivos"}`;
const isOpen = (i: MediaUploadItem) => i.state === "queued" || i.state === "uploading" || i.state === "paused";
const key = (i: MediaUploadItem) => fileKey({ name: i.name, size: i.sizeBytes });
const sameKeys = (a: string[], b: string[]) => a.length === b.length && a.every((k, n) => k === b[n]);
const isIn = (i: MediaUploadItem) => i.state === "processing" || i.state === "done";

export interface FilesStepProps {
  slug: string;
  token: string;
  page: UploadPageData;
  session: BatchSession;
  onDone: (received: number) => void;
  onEnded: () => void;
  onClosed: () => void;
}

/** Passo 2: escolher da galeria, acompanhar cada arquivo e concluir. */
export function FilesStep({ slug, token, page, session, onDone, onEnded, onClosed }: FilesStepProps) {
  const { batchToken } = session;
  const qc = useQueryClient();
  const statusKey = useMemo(() => ["media-public-upload-status", batchToken], [batchToken]);
  const status = useQuery({
    queryKey: statusKey,
    queryFn: () => batchStatus(slug, token, batchToken),
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => {
      if (!q.state.data) return q.state.error && apiStatus(q.state.error) !== 410 && !isSessionEnded(q.state.error) ? STATUS_RETRY_MS : false;
      return q.state.data.files.some((f) => f.status === "PROCESSING") ? STATUS_POLL_MS : false;
    },
  });
  // A mesma resposta serve à fila e à contagem: uma consulta a cada 3 s, não uma por arquivo.
  const readStatus = useCallback(
    () =>
      qc.fetchQuery({
        queryKey: statusKey,
        queryFn: () => batchStatus(slug, token, batchToken),
        staleTime: STATUS_POLL_MS - 100,
        retry: false,
      }),
    [qc, statusKey, slug, token, batchToken],
  );
  const later = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Relê depois de 3 s; quem pede nesse intervalo aproveita a mesma leitura. */
  const readStatusLater = useCallback(() => {
    later.current ??= setTimeout(() => {
      later.current = null;
      readStatus().catch(() => undefined); // o erro já aparece em `status`
    }, STATUS_POLL_MS);
  }, [readStatus]);
  useEffect(
    () => () => {
      if (later.current) clearTimeout(later.current);
      later.current = null;
    },
    [],
  );
  const statusError = status.error;
  useEffect(() => {
    if (!statusError) return;
    if (apiStatus(statusError) === 410) onClosed();
    else if (isSessionEnded(statusError)) onEnded();
  }, [statusError, onClosed, onEnded]);

  const stored = useRef<BatchFiles>({ sent: [], open: [], pending: [] });
  const store = useCallback(
    (change: (f: BatchFiles) => BatchFiles) => {
      stored.current = change(stored.current);
      saveBatchFiles(token, stored.current);
    },
    [token],
  );

  const transport = useMemo(
    () =>
      linkTransport(slug, token, batchToken, {
        onClosed,
        onEnded,
        onOpened: (id) => store((f) => ({ ...f, open: [...f.open, id] })),
        onFinished: (id) => store((f) => ({ ...f, open: f.open.filter((o) => o !== id) })),
        status: readStatus,
      }),
    [slug, token, batchToken, onClosed, onEnded, store, readStatus],
  );

  // Ao voltar para um envio: o que ficou pela metade (e não se retoma) sai, para não ocupar vaga.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    stored.current = loadBatchFiles(token);
    const halfway = stored.current.open;
    if (!halfway.length) return;
    void Promise.allSettled(halfway.map((id) => transport.cancel(id))).then(() => {
      store((f) => ({ ...f, open: f.open.filter((id) => !halfway.includes(id)) }));
      void qc.invalidateQueries({ queryKey: statusKey });
    });
  }, [token, transport, store, qc, statusKey]);

  const upload = useMediaUpload(publicUploadBase(slug, token), {
    tokenFields: { batchToken },
    transport,
    onSettled: readStatusLater,
  });
  useWakeLock(upload.busy);

  // `items` segue a ordem em que os arquivos entraram: a miniatura local de cada um é a da mesma posição.
  const thumbs = useRef<(string | null)[]>([]);
  useEffect(() => () => thumbs.current.forEach((url) => url && URL.revokeObjectURL(url)), []);

  // Escolhidos antes de recarregar que não chegaram: só escolhendo de novo.
  const [lost, setLost] = useState(() => {
    const { sent, pending } = loadBatchFiles(token);
    return pending.filter((k) => !sent.includes(k));
  });

  // O que chegou não é mandado de novo; o que falhou no processamento pode ser.
  useEffect(() => {
    const arrived = new Set(upload.items.filter(isIn).map(key));
    const failed = new Set(upload.items.filter((i) => i.state === "failed").map(key));
    const before = stored.current.sent;
    const sent = [...new Set([...before.filter((k) => !failed.has(k) || arrived.has(k)), ...arrived])];
    const waiting = upload.items.filter((i) => isOpen(i) || i.state === "failed").map(key);
    const pending = [...new Set([...lost, ...waiting])].filter((k) => !arrived.has(k));
    if (!sameKeys(sent, before) || !sameKeys(pending, stored.current.pending)) store((f) => ({ ...f, sent, pending }));
  }, [upload.items, lost, store]);

  const { busy } = upload;
  useEffect(() => {
    if (!busy) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [busy]);

  const serverFiles = status.data?.files ?? [];
  const known = new Set(serverFiles.map((f) => f.assetId));
  const localIds = new Set(upload.items.map((i) => i.assetId));
  // Vagas pela última resposta, menos o que está na tela e ela ainda não conta.
  const pendingHere = upload.items.filter((i) => (isOpen(i) || isIn(i)) && !(i.assetId && known.has(i.assetId))).length;
  const slots = Math.max(0, (status.data?.remaining ?? page.maxFiles) - pendingHere);
  const earlier = serverFiles.filter((f) => ARRIVED.has(f.status) && !localIds.has(f.assetId)).length;
  const here = upload.items.filter(isIn).length;
  const visible = upload.items.map((item, n) => ({ item, thumb: thumbs.current[n] ?? null })).filter(({ item }) => item.state !== "canceled");

  const input = useRef<HTMLInputElement>(null);
  const [refused, setRefused] = useState<string[]>([]);
  const [repeated, setRepeated] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  function add(list: File[]) {
    // Já na fila ou já recebido; o que falhou ou foi cancelado pode entrar de novo.
    const taken = new Set([
      ...stored.current.sent,
      ...upload.items.filter((i) => isOpen(i) || isIn(i)).map(key),
    ]);
    const picked = pickFiles(list, page, taken, slots);
    setRefused(picked.refused);
    setRepeated(picked.repeated);
    // Escolhido de novo, aceito ou já recebido, deixa de faltar.
    const chosen = new Set(list.map(fileKey));
    const left = new Set(picked.accepted.map(fileKey));
    setLost((keys) => keys.filter((k) => !chosen.has(k) || (!left.has(k) && !taken.has(k))));
    if (!picked.accepted.length) return;
    for (const file of picked.accepted) {
      const local = file.type.startsWith("image/") && typeof URL.createObjectURL === "function";
      thumbs.current.push(local ? URL.createObjectURL(file) : null);
    }
    upload.add(picked.accepted);
  }

  async function finish() {
    setFinishing(true);
    setFinishError(null);
    try {
      onDone((await finishBatch(slug, token, batchToken)).received);
    } catch (err) {
      if (apiStatus(err) === 410) return onClosed();
      if (isSessionEnded(err)) return onEnded();
      setFinishError(publicErrorMessage(err));
      setFinishing(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-xl border bg-card p-5 text-center">
        {earlier > 0 && (
          <p className="text-sm font-medium">
            {files(earlier)} já {earlier === 1 ? "chegou" : "chegaram"}
          </p>
        )}
        <Button size="lg" className="w-full" disabled={slots === 0 || finishing} onClick={() => input.current?.click()}>
          <ImagePlus className="mr-2 h-5 w-5" aria-hidden="true" />
          {visible.length + earlier > 0 ? "Adicionar mais" : page.acceptVideo ? "Escolher fotos e vídeos" : "Escolher fotos"}
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          accept={acceptedTypes(page).join(",")}
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (list.length) add(list);
          }}
        />
        <p className="text-xs text-muted-foreground">
          {slots === 0
            ? `Este envio chegou ao máximo de ${files(page.maxFiles)}.`
            : busy
              ? "Deixe esta página aberta até terminar."
              : `Até ${files(slots)}.`}
        </p>
      </section>

      {lost.length > 0 && (
        <p role="status" className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          {files(lost.length)} {lost.length === 1 ? "não foi enviado" : "não foram enviados"}. Escolha de novo; o que já chegou não se repete.
        </p>
      )}

      {(refused.length > 0 || repeated > 0) && (
        <div role="status" className="space-y-1 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          {repeated > 0 && (
            <p>
              {files(repeated)} já {repeated === 1 ? "estava" : "estavam"} neste envio.
            </p>
          )}
          {refused.slice(0, 5).map((text, n) => (
            <p key={n} className="break-words">
              {text}
            </p>
          ))}
          {refused.length > 5 && <p>E mais {files(refused.length - 5)} de fora.</p>}
        </div>
      )}

      {!upload.online && (
        <p role="status" className="flex items-center gap-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          <WifiOff className="h-4 w-4 flex-none" aria-hidden="true" />
          Sem conexão. O envio continua quando a rede voltar.
        </p>
      )}

      {visible.length > 0 && (
        <section className="rounded-xl border bg-card">
          <p className="border-b px-4 py-2 text-sm font-medium tabular-nums" aria-live="polite">
            {here.toLocaleString("pt-BR")} de {files(visible.length)}
          </p>
          <ul className="divide-y">
            {visible.map(({ item, thumb }) => (
              <UploadRow
                key={item.localId}
                item={item}
                thumb={thumb}
                onRetry={() => upload.retry(item.localId)}
                onCancel={() => upload.cancel(item.localId)}
              />
            ))}
          </ul>
        </section>
      )}

      {finishError && (
        <p role="alert" className="text-sm text-destructive">
          {finishError}
        </p>
      )}
      <Button
        size="lg"
        className="w-full"
        variant={here + earlier > 0 && !busy ? "default" : "outline"}
        disabled={busy || finishing || here + earlier === 0}
        onClick={() => void finish()}
      >
        {finishing && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
        Concluir envio
      </Button>
    </div>
  );
}

function UploadRow({ item, thumb, onRetry, onCancel }: { item: MediaUploadItem; thumb: string | null; onRetry: () => void; onCancel: () => void }) {
  return (
    <li data-upload={item.state} className="flex items-center gap-3 px-4 py-2.5">
      {thumb ? (
        <img src={thumb} alt="" loading="lazy" decoding="async" className="h-12 w-12 flex-none rounded-md bg-muted object-cover" />
      ) : (
        <span className="flex h-12 w-12 flex-none items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Film className="h-5 w-5" aria-hidden="true" />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate text-sm">{item.name}</p>
        {item.state === "failed" ? (
          <p className="text-xs text-destructive">{item.error}</p>
        ) : (
          isOpen(item) && <Progress value={item.progress} className="h-1.5" aria-label={`Progresso de ${item.name}`} />
        )}
      </div>
      {isIn(item) && <Check className="h-5 w-5 flex-none text-emerald-600" aria-label="Recebido" />}
      {item.state === "failed" && <IconButton icon={RotateCcw} label="Tentar de novo" onClick={onRetry} />}
      {(isOpen(item) || item.state === "failed") && <IconButton icon={X} label="Tirar da lista" onClick={onCancel} />}
    </li>
  );
}
