import { act, renderHook } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { MediaAssetStatusItem, MediaUploadBegin, MediaUploadPart } from "../types";
import { createTransport, putToStorage, type MediaUploadTransport } from "./upload-client";
import { fileIdentity, resumeScope, saveResume } from "./resume-store";
import { useMediaUpload, type UseMediaUploadOptions } from "./useMediaUpload";

vi.mock("./upload-client", () => ({ createTransport: vi.fn(), putToStorage: vi.fn() }));
vi.mock("./file-probe", () => ({ probeFile: vi.fn(async () => ({})) }));

const BASE = "/admin/tenants/me/media";
const MB = 1024 * 1024;
const EXPIRES = "2026-12-20T12:00:00.000Z";
const MULTIPART_3: MediaUploadBegin = { assetId: "as1", mode: "multipart", partSizeBytes: 16 * MB, partCount: 3, expiresAt: EXPIRES };

/** `File` com `size` declarado, sem alocar os bytes. */
function sized(name: string, size: number, type: string): File {
  const file = new File([], name, { type, lastModified: 1_700_000_000_000 });
  Object.defineProperty(file, "size", { value: size });
  return file;
}
const big = () => sized("culto.mp4", 40 * MB, "video/mp4");
const small = (n: number) => sized(`foto-${n}.jpg`, 2 * MB, "image/jpeg");

type PutArgs = [string, Blob, string, (sent: number) => void, AbortSignal];

const partOf = (url: string) => Number(/part-(\d+)/.exec(url)?.[1] ?? 0);
const countPart = (put: Mock, n: number) => put.mock.calls.filter((c) => partOf((c as PutArgs)[0]) === n).length;

const flush = () => act(() => vi.advanceTimersByTimeAsync(0));
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

interface SetupOpts {
  begin?: MediaUploadBegin | ((n: number) => Promise<MediaUploadBegin>);
  uploaded?: MediaUploadPart[];
  putFailsPart?: number;
  put?: (...args: PutArgs) => Promise<{ etag: string | null }>;
  status?: (ids: string[]) => Promise<MediaAssetStatusItem[]>;
  options?: UseMediaUploadOptions;
}

function setup(opts: SetupOpts = {}) {
  let begins = 0;
  let urlTry = 0;
  const transport = {
    begin: vi.fn(async () => {
      begins += 1;
      if (typeof opts.begin === "function") return opts.begin(begins);
      return opts.begin ?? { assetId: `as${begins}`, mode: "single" as const, uploadUrl: `https://r2.test/as${begins}`, expiresAt: EXPIRES };
    }),
    parts: vi.fn(async (_assetId: string, numbers: number[]) => {
      urlTry += 1;
      return {
        urls: numbers.map((n) => ({ number: n, url: `https://r2.test/as1/part-${n}?try=${urlTry}` })),
        uploaded: opts.uploaded ?? [],
      };
    }),
    complete: vi.fn(async () => undefined),
    poster: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    status: vi.fn(opts.status ?? (async () => [] as MediaAssetStatusItem[])),
  } satisfies MediaUploadTransport;
  vi.mocked(createTransport).mockReturnValue(transport);
  const put = vi.mocked(putToStorage) as unknown as Mock;
  put.mockImplementation(
    opts.put ??
      (async (url: string) => {
        const n = partOf(url);
        if (opts.putFailsPart && n === opts.putFailsPart) throw new Error("falha de rede");
        return { etag: n ? `e${n}` : '"etag"' };
      }),
  );
  const { result, unmount } = renderHook(() => useMediaUpload(BASE, opts.options));
  return { result, transport, put, unmount };
}

/** `PUT` que só termina quando o sinal é abortado. */
const hangingPut = (...[, , , , signal]: PutArgs) =>
  new Promise<{ etag: string | null }>((_, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("Abortado", "AbortError")), { once: true });
  });

/** `localStorage` em memória (o do Node recente encobre o do jsdom). */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

describe("useMediaUpload", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", memoryStorage());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.mocked(putToStorage).mockReset();
  });

  it("em partes: envia o que falta e conclui com os etags", async () => {
    const { result, transport, put } = setup({ begin: MULTIPART_3, uploaded: [{ number: 1, etag: "e1" }] });
    act(() => result.current.add([big()]));
    await flush();
    expect(put).toHaveBeenCalledTimes(2);
    expect(transport.complete).toHaveBeenCalledWith("as1", [{ number: 1, etag: "e1" }, { number: 2, etag: "e2" }, { number: 3, etag: "e3" }]);
  });

  it("parte que falha: 3 tentativas com 1 s e 3 s, pedindo URL nova; depois o arquivo falha com motivo", async () => {
    const { result, transport, put } = setup({ begin: MULTIPART_3, putFailsPart: 2 });
    act(() => result.current.add([big()]));
    await flush(); expect(countPart(put, 2)).toBe(1);
    await advance(1000); expect(countPart(put, 2)).toBe(2);
    await advance(3000); expect(countPart(put, 2)).toBe(3);
    expect(transport.parts).toHaveBeenCalledWith("as1", [2]);
    expect(result.current.items[0]).toMatchObject({ state: "failed", error: expect.stringContaining("enviar") });
  });

  it("envia no máximo 3 arquivos por vez", async () => {
    const { result } = setup({ put: hangingPut });
    act(() => result.current.add([1, 2, 3, 4, 5].map(small)));
    await flush();
    expect(result.current.items.map((i) => i.state)).toEqual(["uploading", "uploading", "uploading", "queued", "queued"]);
  });

  it("sem rede pausa sem gastar tentativa e retoma ao voltar", async () => {
    const { result, put } = setup({ put: hangingPut });
    act(() => result.current.add([small(1)]));
    await flush();
    expect(put).toHaveBeenCalledTimes(1);
    act(() => void window.dispatchEvent(new Event("offline")));
    await flush();
    expect(result.current.online).toBe(false);
    expect(result.current.items[0].state).toBe("paused");
    await advance(10_000);
    expect(put).toHaveBeenCalledTimes(1);
    expect(result.current.items[0].state).toBe("paused");
    act(() => void window.dispatchEvent(new Event("online")));
    await flush();
    expect(result.current.online).toBe(true);
    expect(result.current.items[0].state).toBe("uploading");
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("depois de recarregar, o mesmo arquivo reaproveita o assetId e não abre outro envio", async () => {
    const file = big();
    saveResume(resumeScope(BASE), fileIdentity(file), "as1");
    const { result, transport } = setup({ begin: MULTIPART_3, uploaded: [{ number: 1, etag: "e1" }] });
    act(() => result.current.add([file]));
    await flush();
    expect(transport.begin).not.toHaveBeenCalled();
    expect(transport.parts).toHaveBeenCalledWith("as1", [1, 2, 3]);
    expect(transport.complete).toHaveBeenCalledWith("as1", [{ number: 1, etag: "e1" }, { number: 2, etag: "e2" }, { number: 3, etag: "e3" }]);
  });

  it.each([
    ["coleção", { beginFields: { collectionId: "col-x" } }, { beginFields: { collectionId: "col-y" } }],
    ["token", { tokenFields: { batchToken: "lote-a" } }, { tokenFields: { batchToken: "lote-b" } }],
  ])("retomada só vale para o mesmo destino (%s diferente abre outro envio)", async (_, before: UseMediaUploadOptions, now: UseMediaUploadOptions) => {
    // Primeiro envio interrompido (página fechada) com um destino; o mesmo arquivo volta com outro.
    const first = setup({ begin: (n) => Promise.resolve({ ...MULTIPART_3, assetId: `as${n}` }), put: hangingPut, options: before });
    act(() => first.result.current.add([big()]));
    await flush();
    first.unmount();
    const second = renderHook(() => useMediaUpload(BASE, now));
    act(() => second.result.current.add([big()]));
    await flush();
    expect(first.transport.begin).toHaveBeenCalledTimes(2);
    expect(first.transport.parts.mock.calls.filter(([id]) => id === "as1")).toHaveLength(1);
    expect(second.result.current.items[0].assetId).toBe("as2");
  });

  it("mesmo destino (coleção e token iguais) continua retomando, sem o token em texto puro", async () => {
    const file = big();
    const options: UseMediaUploadOptions = { beginFields: { collectionId: "col-x" }, tokenFields: { batchToken: "lote-a" } };
    saveResume(resumeScope(BASE, { collectionId: "col-x" }, { batchToken: "lote-a" }), fileIdentity(file), "as1");
    for (let i = 0; i < localStorage.length; i += 1) expect(localStorage.getItem(localStorage.key(i)!)).not.toContain("lote-a");
    const { result, transport } = setup({ begin: MULTIPART_3, options });
    act(() => result.current.add([file]));
    await flush();
    expect(transport.begin).not.toHaveBeenCalled();
    expect(transport.parts).toHaveBeenCalledWith("as1", [1, 2, 3]);
  });

  it("o mesmo arquivo solto de novo enquanto envia abre envio próprio, e cancelar não apaga o primeiro", async () => {
    const { result, transport } = setup({
      begin: (n) => Promise.resolve({ ...MULTIPART_3, assetId: `as${n}` }),
      put: hangingPut,
    });
    act(() => result.current.add([big()]));
    await flush();
    act(() => result.current.add([big()]));
    await flush();
    expect(transport.begin).toHaveBeenCalledTimes(2);
    expect(transport.parts.mock.calls.filter(([id]) => id === "as1")).toHaveLength(1);
    expect(result.current.items.map((i) => i.assetId)).toEqual(["as1", "as2"]);
    act(() => result.current.cancel(result.current.items[1].localId));
    await flush();
    expect(transport.cancel).toHaveBeenCalledWith("as2");
    expect(transport.cancel).not.toHaveBeenCalledWith("as1");
    expect(result.current.items[0].state).toBe("uploading");
  });

  it("recusa da API ao abrir vira falha com a mensagem e a fila segue", async () => {
    const refusal = new AxiosError("Bad Request", "ERR_BAD_REQUEST", undefined, undefined, {
      status: 400,
      data: { message: "Formato de arquivo não aceito." },
    } as AxiosResponse);
    const { result } = setup({
      begin: (n) =>
        n === 1
          ? Promise.reject(refusal)
          : Promise.resolve({ assetId: `as${n}`, mode: "single", uploadUrl: `https://r2.test/as${n}`, expiresAt: EXPIRES }),
      put: hangingPut,
    });
    act(() => result.current.add([small(1), small(2)]));
    await flush();
    expect(result.current.items[0]).toMatchObject({ state: "failed", error: "Formato de arquivo não aceito." });
    expect(result.current.items[1].state).toBe("uploading");
  });

  it("acompanha a situação até sair de PROCESSING", async () => {
    const onSettled = vi.fn();
    const status = vi
      .fn()
      .mockResolvedValueOnce([{ id: "as1", status: "PROCESSING", thumbUrl: null, processingError: null }])
      .mockResolvedValueOnce([{ id: "as1", status: "ACTIVE", thumbUrl: "https://r2.test/thumb.webp", processingError: null }]);
    const { result, transport } = setup({ status, options: { onSettled } });
    act(() => result.current.add([small(1)]));
    await flush();
    expect(transport.complete).toHaveBeenCalledWith("as1");
    expect(result.current.items[0].state).toBe("processing");
    await advance(2000);
    expect(status).toHaveBeenCalledWith(["as1"]);
    expect(result.current.items[0].state).toBe("processing");
    await advance(2000);
    expect(result.current.items[0]).toMatchObject({ state: "done", thumbUrl: "https://r2.test/thumb.webp", progress: 100 });
    expect(onSettled).toHaveBeenCalledTimes(1);
    await advance(10_000);
    expect(status).toHaveBeenCalledTimes(2);
  });
});
