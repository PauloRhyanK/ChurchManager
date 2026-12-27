import { AxiosError, type AxiosResponse } from "axios";
import { beforeEach, expect, it, vi } from "vitest";
import { batchStatus, createBatch, finishBatch, linkTransport } from "./api";
import { clearBatchSession, loadBatchFiles, loadBatchSession, saveBatchFiles, saveBatchSession } from "./batch-session";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: { get: vi.fn(), post, delete: vi.fn() },
}));

const BASE = "/public/tenants/igreja-exemplo/media/upload-links/tok";
const httpError = (status: number, message?: string) =>
  new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, { status, data: { message } } as AxiosResponse);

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

beforeEach(() => {
  post.mockReset();
  vi.stubGlobal("localStorage", memoryStorage());
});

it("o batchToken vai no corpo, nunca na URL; a sessão guardada vale 12 horas", async () => { // api.test.ts
  post.mockResolvedValue({ data: { received: 3 } });
  await finishBatch("igreja-exemplo", "tok", "SEGREDO");
  expect(post).toHaveBeenCalledWith("/public/tenants/igreja-exemplo/media/upload-links/tok/batches/finish", { batchToken: "SEGREDO" });
  saveBatchSession("tok", { batchToken: "x", name: "Paula", contact: "", startedAt: 0 });
  expect([loadBatchSession("tok", 43_199_999)?.batchToken, loadBatchSession("tok", 43_200_000)]).toEqual(["x", null]);
});

it("o lote é criado campo a campo, com contato vazio como null", async () => {
  post.mockResolvedValue({ data: { batchToken: "b", remaining: 10 } });
  await createBatch("igreja-exemplo", "tok", { name: " Paula ", contact: " ", accepted: true, website: "" });
  expect(post).toHaveBeenCalledWith(`${BASE}/batches`, { name: "Paula", contact: null, accepted: true, website: "" });
});

it("concluir ou recusar a sessão apaga também a lista de arquivos guardada", () => {
  saveBatchSession("tok", { batchToken: "x", name: "Paula", contact: "", startedAt: Date.now() });
  saveBatchFiles("tok", { sent: ["a.jpg|10"], open: ["id1"], pending: [] });
  expect(loadBatchFiles("tok")).toEqual({ sent: ["a.jpg|10"], open: ["id1"], pending: [] });
  clearBatchSession("tok");
  expect(loadBatchSession("tok")).toBeNull();
  expect(loadBatchFiles("tok")).toEqual({ sent: [], open: [], pending: [] });
});

function transport() {
  const hooks = { onClosed: vi.fn(), onEnded: vi.fn(), onOpened: vi.fn(), onFinished: vi.fn() };
  const status = () => batchStatus("igreja-exemplo", "tok", "SEGREDO");
  return { hooks, t: linkTransport("igreja-exemplo", "tok", "SEGREDO", { ...hooks, status }) };
}
const BODY = { fileName: "a.jpg", contentType: "image/jpeg", sizeBytes: 1, width: null, height: null, durationSeconds: null };

it("cancelar e situação do envio usam as rotas públicas, com o batchToken no corpo", async () => {
  const { t } = transport();
  post.mockResolvedValueOnce({ data: undefined });
  await t.cancel("a1");
  expect(post).toHaveBeenLastCalledWith(`${BASE}/uploads/a1/cancel`, { batchToken: "SEGREDO" });
  post.mockResolvedValueOnce({ data: { files: [{ assetId: "a1", status: "IN_REVIEW", processingError: null }], remaining: 1 } });
  expect(await t.status(["a1"])).toEqual([{ id: "a1", status: "IN_REVIEW", thumbUrl: null, processingError: null }]);
  expect(post).toHaveBeenLastCalledWith(`${BASE}/batches/status`, { batchToken: "SEGREDO" });
});

it("link encerrado e sessão terminada saem do envio; 409 ao concluir um arquivo é só daquele arquivo", async () => {
  const { t, hooks } = transport();
  post.mockRejectedValueOnce(httpError(410));
  await expect(t.complete("a1")).rejects.toBeTruthy();
  expect(hooks.onClosed).toHaveBeenCalledTimes(1);
  post.mockRejectedValueOnce(httpError(409, "Ainda não chegou."));
  await expect(t.complete("a1")).rejects.toBeTruthy();
  expect(hooks.onEnded).not.toHaveBeenCalled();
  for (const status of [403, 404, 409]) {
    post.mockRejectedValueOnce(httpError(status));
    await expect(t.begin(BODY)).rejects.toBeTruthy();
  }
  expect(hooks.onEnded).toHaveBeenCalledTimes(3);
});

it("fila cheia mostra a frase da API na hora; o limite por IP segue como erro da API, para repetir", async () => {
  const { t } = transport();
  post.mockRejectedValueOnce(httpError(429, "Estamos com muitos envios aguardando. Tente mais tarde."));
  const full = await t.begin(BODY).catch((e) => e);
  expect([full.message, full instanceof AxiosError]).toEqual(["Estamos com muitos envios aguardando. Tente mais tarde.", false]);
  post.mockRejectedValueOnce(httpError(429, "ThrottlerException: Too Many Requests"));
  expect(await t.begin(BODY).catch((e) => e)).toBeInstanceOf(AxiosError);
});

it("arquivo concluído depois da última leitura da situação segue em processamento; se sumiu de verdade, falha", async () => {
  const { batchStatus: read } = await import("./api");
  post.mockResolvedValueOnce({ data: { files: [], remaining: 5 } });
  let latest = await read("igreja-exemplo", "tok", "SEGREDO");
  const hooks = { onClosed: vi.fn(), onEnded: vi.fn(), onOpened: vi.fn(), onFinished: vi.fn(), status: async () => latest };
  const t = linkTransport("igreja-exemplo", "tok", "SEGREDO", hooks);
  post.mockResolvedValueOnce({ data: { assetId: "a1", status: "PROCESSING" } });
  await t.complete("a1");
  expect((await t.status(["a1"])).map((r) => [r.id, r.status])).toEqual([["a1", "PROCESSING"]]);
  await new Promise((r) => setTimeout(r, 5));
  post.mockResolvedValueOnce({ data: { files: [], remaining: 5 } });
  latest = await read("igreja-exemplo", "tok", "SEGREDO");
  expect(await t.status(["a1"])).toEqual([]);
});
