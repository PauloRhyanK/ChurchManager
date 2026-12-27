import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import MediaPublicRoutes from "../../public-routes";
import { httpError } from "../../settings/test-utils";
import type { PublicApprovalView } from "./api";

configure({ asyncUtilTimeout: 8_000 });
vi.setConfig({ testTimeout: 30_000 });

const api = vi.hoisted(() => ({ get: vi.fn(), annotate: vi.fn(), removeAnnotation: vi.fn(), decide: vi.fn() }));
vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), publicApprovalApi: () => api }));

const VIEW: PublicApprovalView = {
  church: { name: "Igreja Teste", logoUrl: null },
  task: { number: 7, title: "Arte do retiro", pieceType: "Arte para redes" },
  briefing: { objective: "Divulgar o retiro", mandatoryText: null },
  step: { order: 1, count: 2, status: "OPEN", approverName: "Fulano", dueAt: "2026-12-30T15:00:00.000Z", decision: null, canDecide: true },
  version: {
    number: 2,
    notes: null,
    state: "IN_APPROVAL",
    files: [{ id: "f1", label: "Feed", media: "IMAGE", width: 400, height: 500, url: "https://arquivos.exemplo/f1", thumbUrl: null, annotations: [] }],
  },
  previous: null,
};
const click = (el: Element, at?: object) => act(async () => void fireEvent.click(el, at));
const type = (el: Element, value: string) => act(async () => void fireEvent.change(el, { target: { value } }));

function open(view: PublicApprovalView | Error) {
  if (view instanceof Error) api.get.mockRejectedValue(view);
  else api.get.mockResolvedValue(view);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/igreja-teste/aprovacao/tok"]}>
          <MediaPublicRoutes />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

it("tocar na imagem marca o ponto e abre o texto; o comentário vai com a fração da imagem", async () => {
  api.annotate.mockResolvedValue({
    id: "a1", authorName: "Fulano", body: "Trocar a data", posX: 0.25, posY: 0.5, timeSeconds: null, mine: true, createdAt: "2026-12-27T12:00:00.000Z",
  });
  open(VIEW);
  const image = await screen.findByRole("img", { name: "Feed" });
  image.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 500 }) as DOMRect;
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  await click(image, { clientX: 100, clientY: 250 });
  // A caixa não pode abrir atrás do rodapé fixo.
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  await type(screen.getByLabelText("Comentário"), "Trocar a data");
  await click(screen.getByRole("button", { name: "Comentar" }));
  expect(api.annotate).toHaveBeenCalledWith("tok", "f1", { body: "Trocar a data", posX: 0.25, posY: 0.5 });
  expect(await screen.findByText("Trocar a data")).toBeInTheDocument();
});

it("tocar na imagem com o texto começado só muda o ponto; o texto fica", async () => {
  api.annotate.mockRejectedValue(httpError(500));
  open(VIEW);
  const image = await screen.findByRole("img", { name: "Feed" });
  image.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 500 }) as DOMRect;
  await click(image, { clientX: 100, clientY: 250 });
  await type(screen.getByLabelText("Comentário"), "Trocar a data");
  await click(image, { clientX: 200, clientY: 100 });
  expect(screen.getByLabelText("Comentário")).toHaveValue("Trocar a data");
  await click(screen.getByRole("button", { name: "Comentar" }));
  expect(api.annotate).toHaveBeenCalledWith("tok", "f1", { body: "Trocar a data", posX: 0.5, posY: 0.2 });
});

it("pedir ajustes sem dizer o quê fica bloqueado; respondido, some o rodapé e vira só leitura", async () => {
  api.decide.mockResolvedValue({
    ...VIEW,
    step: { ...VIEW.step, status: "DECIDED", decision: "CHANGES_REQUESTED", canDecide: false },
    version: { ...VIEW.version, state: "CHANGES_REQUESTED" },
  });
  open(VIEW);
  await click(await screen.findByRole("button", { name: "Pedir ajustes" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("button", { name: "Pedir ajustes" })).toBeDisabled();
  await type(dialog.getByLabelText("O que ajustar"), "Falta o horário");
  await click(dialog.getByRole("button", { name: "Pedir ajustes" }));
  expect(api.decide).toHaveBeenCalledWith("tok", { decision: "CHANGES_REQUESTED", note: "Falta o horário" });
  expect(await screen.findByText("Resposta enviada")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Aprovar" })).not.toBeInTheDocument();
});

it("resposta que chega tarde (409) relê a página", async () => {
  api.decide.mockRejectedValue(httpError(409, { message: "Esta etapa já foi respondida." }));
  open(VIEW);
  await click(await screen.findByRole("button", { name: "Aprovar" }));
  await click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Aprovar" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("Esta etapa já foi respondida.")).toBeInTheDocument();
});

it.each([
  ["substituída", { version: { ...VIEW.version, state: "SUPERSEDED" }, step: { ...VIEW.step, status: "SKIPPED", canDecide: false } }, "Esta versão foi substituída. Você vai receber um novo link."],
  ["encerrada pela equipe", { step: { ...VIEW.step, canDecide: false } }, "A equipe encerrou esta aprovação."],
  ["já respondida", { step: { ...VIEW.step, status: "DECIDED", decision: "APPROVED", canDecide: false } }, "Você já respondeu: aprovou."],
])("versão %s: só leitura, com o aviso", async (_name, over, text) => {
  open({ ...VIEW, ...over } as PublicApprovalView);
  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Pedir ajustes" })).not.toBeInTheDocument();
});

it.each([
  [404, "Link inválido."],
  [410, "Este link expirou."],
])("%i mostra o motivo", async (status, text) => {
  open(httpError(status, { message: "x" }));
  expect(await screen.findByText(text)).toBeInTheDocument();
});
