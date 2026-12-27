import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { api as http } from "@/lib/api";
import { loadBatchFiles, loadBatchSession, saveBatchFiles, saveBatchSession } from "./batch-session";
import UploadPage from "./UploadPage";

const api = vi.hoisted(() => ({ fetchUploadPage: vi.fn(), createBatch: vi.fn(), batchStatus: vi.fn(), finishBatch: vi.fn() }));
vi.mock("./api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./api")>()), ...api }));
vi.mock("../../upload/file-probe", () => ({ probeFile: async () => ({}) }));

const PAGE = {
  church: { name: "Igreja Exemplo", logoUrl: null },
  title: "Fotos do retiro",
  message: null,
  consentText: "Ao enviar, declaro…",
  acceptVideo: false,
  maxFiles: 2,
  limits: { imageBytes: 1000, videoBytes: 2000 },
  expiresAt: null,
};
const httpError = (status: number, message?: string) =>
  new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, { status, data: { message } } as AxiosResponse);

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/p/igreja-exemplo/enviar/tok"]}>
          <Routes>
            <Route path="/p/:slug/enviar/:token" element={<UploadPage />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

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
  vi.stubGlobal("localStorage", memoryStorage());
  Object.values(api).forEach((f) => f.mockReset());
  api.fetchUploadPage.mockResolvedValue(PAGE);
  api.batchStatus.mockResolvedValue({ files: [], remaining: 2 });
});

it("o aceite nunca vem marcado; Continuar só libera com nome e aceite; a armadilha fica fora do tab", async () => { // UploadPage.test.tsx
  const { container } = renderPage();
  expect(await screen.findByText("Ao enviar, declaro…")).toBeInTheDocument();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  fireEvent.change(screen.getByLabelText("Seu nome"), { target: { value: "Paula Ribeiro" } });
  expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByRole("button", { name: "Continuar" })).toBeEnabled();
  const trap = container.querySelector('input[name="website"]')!;
  expect([trap.getAttribute("tabindex"), trap.getAttribute("autocomplete"), trap.getAttribute("aria-hidden")]).toEqual(["-1", "off", "true"]);
});

it("link encerrado ou desconhecido mostra só a mensagem, sem formulário", async () => {
  api.fetchUploadPage.mockRejectedValueOnce(httpError(410));
  const first = renderPage();
  expect(await screen.findByText("Este link de envio foi encerrado.")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  first.unmount();
  api.fetchUploadPage.mockRejectedValueOnce(httpError(404));
  renderPage();
  expect(await screen.findByText("Link não encontrado.")).toBeInTheDocument();
});

const saved = () => saveBatchSession("tok", { batchToken: "b", name: "Paula Ribeiro", contact: "", startedAt: Date.now() });

it("com sessão guardada abre nos arquivos e diz quantos já chegaram; concluir limpa a sessão e agradece", async () => {
  saved();
  api.batchStatus.mockResolvedValue({
    files: [
      { assetId: "a1", status: "IN_REVIEW", processingError: null },
      { assetId: "a2", status: "FAILED", processingError: "x" },
    ],
    remaining: 0,
  });
  api.finishBatch.mockResolvedValue({ received: 1 });
  renderPage();
  expect(await screen.findByText("1 arquivo já chegou")).toBeInTheDocument();
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Concluir envio" })));
  expect(await screen.findByText("Recebemos 1 arquivo.")).toBeInTheDocument();
  expect(loadBatchSession("tok")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Enviar mais" }));
  expect(screen.getByLabelText("Seu nome")).toHaveValue("Paula Ribeiro");
  expect(screen.getByRole("checkbox")).not.toBeChecked();
});

it("sessão recusada volta ao começo com o aviso e o nome preenchido", async () => {
  saved();
  api.batchStatus.mockRejectedValue(httpError(403));
  renderPage();
  expect(await screen.findByText("Sua sessão de envio terminou. Comece de novo.")).toBeInTheDocument();
  expect(screen.getByLabelText("Seu nome")).toHaveValue("Paula Ribeiro");
  expect(loadBatchSession("tok")).toBeNull();
});

it("arquivo fora do formato, grande demais ou além do máximo não entra na fila, e a página diz por quê", async () => {
  saved();
  api.batchStatus.mockResolvedValue({ files: [], remaining: 0 });
  const { container } = renderPage();
  await waitFor(() => expect(api.batchStatus).toHaveBeenCalled());
  await screen.findByText("Este envio chegou ao máximo de 2 arquivos.");
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input.accept).toBe("image/jpeg,image/png,image/webp");
  const file = (name: string, type: string, size: number) => new File(["x".repeat(size)], name, { type });
  await act(async () => {
    fireEvent.change(input, {
      target: { files: [file("a.heic", "image/heic", 1), file("b.jpg", "image/jpeg", 1001), file("c.jpg", "image/jpeg", 5)] },
    });
  });
  expect(screen.getByText("a.heic: envie em JPEG, PNG ou WebP.")).toBeInTheDocument();
  expect(screen.getByText("b.jpg: passa do tamanho máximo.")).toBeInTheDocument();
  expect(screen.getByText("c.jpg: passou do máximo de 2 arquivos.")).toBeInTheDocument();
  expect(container.querySelectorAll("li[data-upload]")).toHaveLength(0);
});

it("releitura da página que falha no meio do envio não derruba a tela", async () => {
  saved();
  const { client } = renderPage();
  await screen.findByRole("button", { name: "Concluir envio" });
  api.fetchUploadPage.mockRejectedValue(httpError(503));
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["media-public-upload"] });
    await new Promise((r) => setTimeout(r, 100)); // a consulta avisa a tela na volta seguinte
  });
  expect(api.fetchUploadPage).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "Concluir envio" })).toBeInTheDocument();
});

it("primeira consulta da situação que falha é repetida sozinha", async () => {
  saved();
  api.batchStatus
    .mockRejectedValueOnce(httpError(429))
    .mockResolvedValue({ files: [{ assetId: "a1", status: "IN_REVIEW", processingError: null }], remaining: 1 });
  renderPage();
  expect(await screen.findByText("1 arquivo já chegou", undefined, { timeout: 9000 })).toBeInTheDocument();
}, 15000);

it("dez arquivos que terminam juntos pedem a situação uma vez só", async () => {
  saved();
  api.fetchUploadPage.mockResolvedValue({ ...PAGE, maxFiles: 20 });
  api.batchStatus.mockResolvedValue({ files: [], remaining: 20 });
  vi.spyOn(http, "post").mockRejectedValue(httpError(422, "Arquivo recusado."));
  const { container } = renderPage();
  await screen.findByText("Até 20 arquivos.");
  const before = api.batchStatus.mock.calls.length;
  const files = Array.from({ length: 10 }, (_, n) => new File(["x"], `f${n}.jpg`, { type: "image/jpeg" }));
  await act(async () => void fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files } }));
  await waitFor(() => expect(container.querySelectorAll('li[data-upload="failed"]')).toHaveLength(10), { timeout: 5000 });
  await waitFor(() => expect(api.batchStatus.mock.calls.length).toBe(before + 1), { timeout: 6000 });
}, 15000);

it("ao voltar, diz quantos escolhidos não foram enviados, até a pessoa escolher de novo", async () => {
  saved();
  saveBatchFiles("tok", { sent: ["a.jpg|1"], open: [], pending: ["b.jpg|1", "c.jpg|1"] });
  api.batchStatus.mockResolvedValue({ files: [{ assetId: "a1", status: "IN_REVIEW", processingError: null }], remaining: 2 });
  vi.spyOn(http, "post").mockRejectedValue(httpError(422, "Arquivo recusado."));
  const { container } = renderPage();
  expect(await screen.findByText(/^2 arquivos não foram enviados\./)).toBeInTheDocument();
  await screen.findByText("1 arquivo já chegou");
  await act(async () => void fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "b.jpg", { type: "image/jpeg" })] } }));
  expect(await screen.findByText(/^1 arquivo não foi enviado\./)).toBeInTheDocument();
  expect(loadBatchFiles("tok").pending.sort()).toEqual(["b.jpg|1", "c.jpg|1"]);
});

it("envio novo não herda a lista do anterior", () => {
  saveBatchFiles("tok", { sent: ["a.jpg|1"], open: ["x"], pending: [] });
  saved();
  expect(loadBatchFiles("tok")).toEqual({ sent: [], open: [], pending: [] });
});
