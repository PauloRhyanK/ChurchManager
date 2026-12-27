import axios from "axios";
import { useCallback, useEffect, useState } from "react";
import { getApiErrorMessage } from "@/lib/api";
import type { MediaUploadParts } from "../types";
import { probeFile } from "./file-probe";
import { clearResume, fileIdentity, findResume, resumeScope, saveResume } from "./resume-store";
import {
  createTransport,
  putToStorage,
  type MediaUploadBeginBody,
  type MediaUploadItem,
  type MediaUploadTransport,
} from "./upload-client";

export const UPLOAD_FILES_AT_ONCE = 3;
export const UPLOAD_PARTS_AT_ONCE = 3;
export const UPLOAD_PART_URL_BLOCK = 10;
export const UPLOAD_RETRY_WAITS_MS = [1000, 3000];
/** Esperas antes de repetir uma chamada à API ocupada (429, 5xx ou sem resposta); não gastam as tentativas do `PUT`. */
export const UPLOAD_API_RETRY_WAITS_MS = [2000, 5000, 10000, 20000, 30000, 30000];
export const UPLOAD_STATUS_POLL_MS = 2000;
export const UPLOAD_FAILED_MESSAGE = "Não foi possível enviar o arquivo. Tente de novo.";

/** Partes de 16 MB (binário), como a API divide; serve para retomar sem abrir o envio de novo. */
const PART_SIZE_BYTES = 16 * 1024 * 1024;
/** Máximo de ids por chamada de `status`. */
const STATUS_IDS_PER_CALL = 100;

export interface UseMediaUploadOptions {
  /** Campos extras só do corpo de `POST uploads` (ex.: `collectionId`). */
  beginFields?: Record<string, string | null>;
  /** Campos que vão em todas as chamadas do transporte padrão (ex.: `batchToken`). */
  tokenFields?: Record<string, string>;
  /** Troca qualquer chamada do transporte padrão (rotas públicas). */
  transport?: Partial<MediaUploadTransport>;
  /** Chamado quando um arquivo termina: pronto ou falhou. */
  onSettled?: (item: MediaUploadItem) => void;
}

export interface UseMediaUpload {
  items: MediaUploadItem[];
  add(files: File[]): void;
  cancel(localId: string): void;
  retry(localId: string): void;
  clearFinished(): void;
  online: boolean;
  busy: boolean;
}

interface Config {
  baseUrl: string;
  options: UseMediaUploadOptions | undefined;
}

interface Entry {
  item: MediaUploadItem;
  file: File;
  identity: string;
  /** Destino do envio (rota-base e campos), fixado no `add`: grava e limpa a retomada até o fim. */
  scope: string;
  /** `assetId` aberto na API (o da tela pode não ser atualizado depois de cancelar). */
  assetId: string | null;
  /** Execução em curso; `null` quando parado (na fila, processando, terminado). */
  run: AbortController | null;
  /** O `assetId` ainda está em `UPLOADING` na API (cancelar apaga, tentar de novo descarta). */
  uploadOpen: boolean;
  /** Envio em partes aberto que pode ser retomado com `parts`. */
  resumeAssetId: string | null;
  canceled: boolean;
}

/** Falha do envio que já traz o motivo para a tela. */
class UploadFailure extends Error {}

const abortError = () => new DOMException("Envio interrompido.", "AbortError");
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
const apiStatus = (err: unknown) => (axios.isAxiosError(err) ? err.response?.status : undefined);
/** A API não atendeu agora (limite, fora do ar ou sem resposta): vale esperar e repetir a mesma chamada. */
const apiBusy = (err: unknown) => {
  if (!axios.isAxiosError(err) || err.code === "ERR_CANCELED") return false;
  const status = err.response?.status;
  return status === undefined || status === 429 || status >= 500;
};

/** Sinal que aborta quando qualquer um dos de entrada aborta (ou quando `abort` é chamado). */
function linkSignals(...signals: AbortSignal[]) {
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  for (const s of signals) {
    if (s.aborted) ctrl.abort();
    else s.addEventListener("abort", abort, { once: true });
  }
  return { signal: ctrl.signal, abort, dispose: () => signals.forEach((s) => s.removeEventListener("abort", abort)) };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

let localSeq = 0;

/** A fila em si, fora do React: o hook só a liga à tela e aos eventos de rede. */
class UploadQueue {
  private entries = new Map<string, Entry>();
  private order: string[] = [];
  private online: boolean;
  private netCtrl = new AbortController();
  private waiters = new Set<() => void>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(
    public config: Config,
    private readonly onItems: (items: MediaUploadItem[]) => void,
    private readonly onOnline: (online: boolean) => void,
  ) {
    this.online = typeof navigator === "undefined" || navigator.onLine !== false;
  }

  attach(): () => void {
    this.disposed = false;
    const goOnline = () => this.setOnline(true);
    const goOffline = () => this.setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      this.disposed = true;
      if (this.pollTimer) clearTimeout(this.pollTimer);
      this.pollTimer = null;
      for (const e of this.entries.values()) e.run?.abort();
    };
  }

  add = (files: File[]) => {
    const { baseUrl, options } = this.config;
    const scope = resumeScope(baseUrl, options?.beginFields, options?.tokenFields);
    for (const file of files) {
      const localId = `up-${Date.now().toString(36)}-${(localSeq += 1)}`;
      const identity = fileIdentity(file);
      const saved = findResume(scope, identity);
      this.entries.set(localId, {
        item: { localId, name: file.name, sizeBytes: file.size, state: "queued", progress: 0, assetId: null, thumbUrl: null, error: null },
        file,
        identity,
        scope,
        assetId: null,
        run: null,
        uploadOpen: false,
        // Se outra entrada viva da fila já usa esse envio, este arquivo abre um envio próprio.
        resumeAssetId: saved && !this.holds(saved) ? saved : null,
        canceled: false,
      });
      this.order.push(localId);
    }
    this.publish();
    this.pump();
  };

  cancel = (localId: string) => {
    const e = this.entries.get(localId);
    if (!e || !["queued", "uploading", "paused", "failed"].includes(e.item.state)) return;
    e.canceled = true;
    this.patch(e, { state: "canceled", error: null }, true);
    if (e.run) e.run.abort();
    else this.discard(e);
  };

  retry = (localId: string) => {
    const e = this.entries.get(localId);
    if (!e || e.item.state !== "failed" || e.run) return;
    // Envio simples aberto não se retoma: descarta e abre outro. Em partes, retoma pelo `assetId`.
    if (e.uploadOpen && !e.resumeAssetId) this.discard(e);
    if (!e.resumeAssetId) {
      e.uploadOpen = false;
      e.assetId = null;
      this.patch(e, { assetId: null, thumbUrl: null });
    }
    this.patch(e, { state: "queued", progress: 0, error: null });
    this.pump();
  };

  clearFinished = () => {
    this.order = this.order.filter((id) => {
      const e = this.entries.get(id)!;
      const finished = e.item.state === "done" || e.item.state === "canceled";
      if (finished) this.entries.delete(id);
      return !finished;
    });
    this.publish();
  };

  /** Alguma entrada não terminada (na fila, enviando, pausada ou com falha) usa este `assetId`. */
  private holds(assetId: string): boolean {
    for (const e of this.entries.values()) {
      if (!["queued", "uploading", "paused", "failed"].includes(e.item.state)) continue;
      if (e.assetId === assetId || e.resumeAssetId === assetId) return true;
    }
    return false;
  }

  private transport(): MediaUploadTransport {
    const { baseUrl, options } = this.config;
    return { ...createTransport(baseUrl, options?.tokenFields), ...options?.transport };
  }

  private publish() {
    if (this.disposed) return;
    this.onItems(this.order.map((id) => this.entries.get(id)!.item));
  }

  private patch(e: Entry, p: Partial<MediaUploadItem>, force = false) {
    if (e.canceled && !force) return;
    e.item = { ...e.item, ...p };
    this.publish();
  }

  private settle(e: Entry) {
    if (!this.disposed) this.config.options?.onSettled?.(e.item);
  }

  private pump() {
    if (this.disposed) return;
    let active = 0;
    for (const e of this.entries.values()) if (e.run) active += 1;
    for (const id of this.order) {
      if (active >= UPLOAD_FILES_AT_ONCE) break;
      const e = this.entries.get(id)!;
      if (e.item.state === "queued" && !e.run) {
        active += 1;
        void this.run(e);
      }
    }
  }

  private setOnline(on: boolean) {
    if (on === this.online) return;
    this.online = on;
    this.onOnline(on);
    if (!on) {
      this.netCtrl.abort();
      for (const e of this.entries.values()) if (e.run && e.item.state === "uploading") this.patch(e, { state: "paused" });
      return;
    }
    this.netCtrl = new AbortController();
    const waiters = [...this.waiters];
    this.waiters.clear();
    waiters.forEach((w) => w());
    for (const e of this.entries.values()) if (e.run && e.item.state === "paused") this.patch(e, { state: "uploading" });
  }

  /** Espera a rede voltar, com o arquivo em `paused`. */
  private async waitOnline(e: Entry, signal: AbortSignal) {
    if (this.online) return;
    this.patch(e, { state: "paused" });
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        this.waiters.delete(done);
        reject(abortError());
      };
      const done = () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      };
      if (signal.aborted) return reject(abortError());
      this.waiters.add(done);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    if (e.item.state === "paused") this.patch(e, { state: "uploading" });
  }

  /**
   * Executa uma chamada; se a rede cair no meio, espera voltar e repete sem contar tentativa.
   * Com `api`, resposta 429, 5xx ou sem resposta repete depois de `UPLOAD_API_RETRY_WAITS_MS`.
   */
  private async net<T>(e: Entry, signal: AbortSignal, fn: (signal: AbortSignal) => Promise<T>, api = false): Promise<T> {
    let waited = 0;
    for (;;) {
      await this.waitOnline(e, signal);
      if (signal.aborted) throw abortError();
      const linked = linkSignals(signal, this.netCtrl.signal);
      try {
        return await fn(linked.signal);
      } catch (err) {
        if (signal.aborted) throw err;
        if (!this.online) continue;
        if (!api || !apiBusy(err) || waited >= UPLOAD_API_RETRY_WAITS_MS.length) throw err;
      } finally {
        linked.dispose();
      }
      // Espera no estado em que está; se a rede cair, a espera para e a chamada aguarda a rede voltar.
      const pause = linkSignals(signal, this.netCtrl.signal);
      try {
        await sleep(UPLOAD_API_RETRY_WAITS_MS[waited], pause.signal);
        waited += 1;
      } catch (err) {
        if (signal.aborted) throw err;
      } finally {
        pause.dispose();
      }
    }
  }

  /** `PUT` com até 3 tentativas (esperas de 1 s e 3 s); `urlFor` dá a URL de cada tentativa. */
  private async putWithRetry(
    e: Entry,
    signal: AbortSignal,
    urlFor: (attempt: number) => Promise<string>,
    body: Blob,
    contentType: string,
    onProgress: (sent: number) => void,
  ): Promise<{ etag: string | null }> {
    for (let attempt = 1; ; attempt += 1) {
      let url: string;
      try {
        url = await urlFor(attempt); // a API ocupada já foi repetida em `net`: não gasta tentativa
      } catch (err) {
        if (signal.aborted || !apiBusy(err)) throw err; // recusa da API ao pedir URL nova
        throw new UploadFailure(UPLOAD_FAILED_MESSAGE);
      }
      try {
        return await this.net(e, signal, (s) => putToStorage(url, body, contentType, onProgress, s));
      } catch (err) {
        if (signal.aborted) throw err;
        if (attempt > UPLOAD_RETRY_WAITS_MS.length) throw new UploadFailure(UPLOAD_FAILED_MESSAGE);
        onProgress(0);
        await sleep(UPLOAD_RETRY_WAITS_MS[attempt - 1], signal);
      }
    }
  }

  private async run(e: Entry) {
    const ctrl = new AbortController();
    e.run = ctrl;
    this.patch(e, { state: "uploading", error: null });
    try {
      await this.upload(e, this.transport(), ctrl.signal);
      if (e.resumeAssetId) clearResume(e.scope, e.identity, e.resumeAssetId);
      e.resumeAssetId = null;
      e.uploadOpen = false;
      this.patch(e, { state: "processing", progress: 100 });
      this.schedulePoll();
    } catch (err) {
      if (e.canceled) this.discard(e);
      else if (!ctrl.signal.aborted) this.fail(e, err);
    } finally {
      if (e.run === ctrl) e.run = null;
      this.pump();
    }
  }

  private async upload(e: Entry, t: MediaUploadTransport, signal: AbortSignal) {
    const contentType = e.file.type || "application/octet-stream";
    if (e.resumeAssetId) {
      const assetId = e.resumeAssetId;
      const partCount = Math.max(1, Math.ceil(e.file.size / PART_SIZE_BYTES));
      let first: MediaUploadParts | null = null;
      try {
        first = await this.net(e, signal, () => t.parts(assetId, range(1, Math.min(UPLOAD_PART_URL_BLOCK, partCount))), true);
      } catch (err) {
        const status = apiStatus(err);
        if (status !== 404 && status !== 409) throw err;
        this.forgetResume(e); // o envio guardado não serve mais: começa do zero
      }
      if (first) {
        e.uploadOpen = true;
        e.assetId = assetId;
        this.patch(e, { assetId });
        await this.sendParts(e, t, signal, assetId, partCount, PART_SIZE_BYTES, contentType, first);
        return;
      }
    }

    const probe = await probeFile(e.file);
    if (signal.aborted) throw abortError();
    const body: MediaUploadBeginBody = {
      ...this.config.options?.beginFields,
      fileName: e.file.name,
      contentType,
      sizeBytes: e.file.size,
      width: probe.width ?? null,
      height: probe.height ?? null,
      durationSeconds: probe.durationSeconds ?? null,
    };
    const begin = await this.net(e, signal, () => t.begin(body), true);
    e.uploadOpen = true;
    e.assetId = begin.assetId;
    this.patch(e, { assetId: begin.assetId });
    if (begin.mode === "multipart") {
      e.resumeAssetId = begin.assetId;
      saveResume(e.scope, e.identity, begin.assetId);
    }
    if (signal.aborted) throw abortError();
    if (probe.poster) await t.poster(begin.assetId, probe.poster).catch(() => undefined);

    if (begin.mode === "single") {
      const size = e.file.size;
      await this.putWithRetry(e, signal, async () => begin.uploadUrl, e.file, contentType, (sent) =>
        this.patch(e, { progress: size ? Math.min(99, Math.round((sent / size) * 100)) : 0 }),
      );
      await this.net(e, signal, () => t.complete(begin.assetId), true);
      return;
    }
    await this.sendParts(e, t, signal, begin.assetId, begin.partCount, begin.partSizeBytes, contentType, null);
  }

  private async sendParts(
    e: Entry,
    t: MediaUploadTransport,
    signal: AbortSignal,
    assetId: string,
    partCount: number,
    partSize: number,
    contentType: string,
    first: MediaUploadParts | null,
  ) {
    const size = e.file.size;
    const etags = new Map<number, string | null>();
    const urls = new Map<number, string>();
    const inFlight = new Map<number, number>();
    const partBytes = (n: number) => Math.max(0, Math.min(partSize, size - (n - 1) * partSize));
    const absorb = (r: MediaUploadParts) => {
      r.uploaded.forEach((p) => etags.set(p.number, p.etag));
      r.urls.forEach((u) => urls.set(u.number, u.url));
    };
    const progress = () => {
      let sent = 0;
      for (const n of etags.keys()) sent += partBytes(n);
      for (const b of inFlight.values()) sent += b;
      this.patch(e, { progress: size ? Math.min(99, Math.round((sent / size) * 100)) : 0 });
    };

    absorb(first ?? (await this.net(e, signal, () => t.parts(assetId, range(1, Math.min(UPLOAD_PART_URL_BLOCK, partCount))), true)));
    const pending = range(1, partCount).filter((n) => !etags.has(n));
    progress();

    let fetching: Promise<void> | null = null;
    const urlFor = async (n: number, attempt: number): Promise<string> => {
      if (attempt > 1) {
        // A URL anterior pode ter vencido: cada nova tentativa pede outra.
        urls.delete(n);
        absorb(await this.net(e, signal, () => t.parts(assetId, [n]), true));
      }
      if (!urls.has(n) && fetching) await fetching;
      if (!urls.has(n)) {
        const block = [n, ...pending.filter((m) => !urls.has(m))].slice(0, UPLOAD_PART_URL_BLOCK);
        const request: Promise<void> = this.net(e, signal, () => t.parts(assetId, block), true).then(absorb);
        fetching = request;
        try {
          await request;
        } finally {
          if (fetching === request) fetching = null;
        }
      }
      const url = urls.get(n);
      if (!url) throw new UploadFailure(UPLOAD_FAILED_MESSAGE);
      return url;
    };

    const group = linkSignals(signal);
    const worker = async () => {
      while (pending.length) {
        const n = pending.shift()!;
        if (etags.has(n)) continue;
        const start = (n - 1) * partSize;
        const { etag } = await this.putWithRetry(
          e,
          group.signal,
          (attempt) => urlFor(n, attempt),
          e.file.slice(start, start + partBytes(n)),
          contentType,
          (sent) => {
            inFlight.set(n, sent);
            progress();
          },
        );
        inFlight.delete(n);
        etags.set(n, etag);
        progress();
      }
    };
    try {
      const workers = range(1, Math.min(UPLOAD_PARTS_AT_ONCE, pending.length)).map(() =>
        worker().catch((err) => {
          group.abort(); // uma parte falhou de vez: as outras param
          throw err;
        }),
      );
      await Promise.all(workers);
    } finally {
      group.dispose();
    }

    const parts = range(1, partCount).map((n) => ({ number: n, etag: etags.get(n) ?? null }));
    const readable = parts.every((p) => !!p.etag);
    await this.net(
      e,
      signal,
      () => (readable ? t.complete(assetId, parts.map((p) => ({ number: p.number, etag: p.etag as string }))) : t.complete(assetId)),
      true,
    );
  }

  private fail(e: Entry, err: unknown) {
    const status = apiStatus(err);
    // 404: o envio sumiu; 422: a API descartou o arquivo. Tentar de novo começa do zero.
    if (status === 404 || status === 422) {
      this.forgetResume(e);
      e.uploadOpen = false;
    }
    const message = err instanceof UploadFailure ? err.message : getApiErrorMessage(err);
    this.patch(e, { state: "failed", error: message });
    this.settle(e);
  }

  private forgetResume(e: Entry) {
    const own = e.resumeAssetId ?? e.assetId;
    if (own) clearResume(e.scope, e.identity, own);
    e.resumeAssetId = null;
  }

  /** Cancela o envio aberto na API (se houver) e esquece a retomada. */
  private discard(e: Entry) {
    const assetId = e.assetId;
    if (assetId && e.uploadOpen) void this.transport().cancel(assetId).catch(() => undefined);
    e.uploadOpen = false;
    this.forgetResume(e);
  }

  private schedulePoll() {
    if (this.pollTimer || this.disposed) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.poll();
    }, UPLOAD_STATUS_POLL_MS);
  }

  /** Situação de quem está em `processing`, até sair de `PROCESSING`. */
  private async poll() {
    const waiting = [...this.entries.values()].filter((e) => e.item.state === "processing" && e.item.assetId);
    if (!waiting.length) return;
    const t = this.transport();
    for (let i = 0; i < waiting.length; i += STATUS_IDS_PER_CALL) {
      const chunk = waiting.slice(i, i + STATUS_IDS_PER_CALL);
      let rows;
      try {
        rows = await t.status(chunk.map((e) => e.item.assetId!));
      } catch {
        continue; // tenta de novo na próxima volta
      }
      if (this.disposed) return;
      for (const e of chunk) {
        if (e.item.state !== "processing") continue;
        const row = rows.find((r) => r.id === e.item.assetId);
        if (row && (row.status === "PROCESSING" || row.status === "UPLOADING")) continue;
        if (row && (row.status === "ACTIVE" || row.status === "IN_REVIEW")) {
          this.patch(e, { state: "done", progress: 100, thumbUrl: row.thumbUrl });
        } else {
          this.patch(e, { state: "failed", error: row?.processingError || UPLOAD_FAILED_MESSAGE });
        }
        this.settle(e);
      }
    }
    if ([...this.entries.values()].some((e) => e.item.state === "processing")) this.schedulePoll();
  }
}

/**
 * Envio em lote direto ao storage: 3 arquivos por vez, partes com novas tentativas, pausa sem
 * rede, retomada depois de recarregar e acompanhamento até o processamento terminar.
 * `baseUrl` é a rota-base do envio (`MEDIA_BASE` no painel; a pública nas etapas 2 e 5).
 */
export function useMediaUpload(baseUrl: string, options?: UseMediaUploadOptions): UseMediaUpload {
  const [items, setItems] = useState<MediaUploadItem[]>([]);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  const [queue] = useState(() => new UploadQueue({ baseUrl, options }, setItems, setOnline));

  useEffect(() => {
    queue.config = { baseUrl, options };
  });
  useEffect(() => queue.attach(), [queue]);

  const add = useCallback((files: File[]) => queue.add(files), [queue]);
  const cancel = useCallback((localId: string) => queue.cancel(localId), [queue]);
  const retry = useCallback((localId: string) => queue.retry(localId), [queue]);
  const clearFinished = useCallback(() => queue.clearFinished(), [queue]);

  const busy = items.some((i) => i.state === "queued" || i.state === "uploading" || i.state === "paused");
  return { items, add, cancel, retry, clearFinished, online, busy };
}
