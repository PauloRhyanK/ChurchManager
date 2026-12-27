import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { loadDraft, saveDraft, type BriefingDraft } from "../requests/form/briefing-draft";
import { emptyBriefingValues } from "../requests/form/briefing-schema";
import type { BriefingConfig, TrackingView } from "../requests/types";
import { httpError } from "../settings/test-utils";
import MediaPublicRoutes from "../public-routes";

const api = vi.hoisted(() => ({
  uploadBase: "/public/tenants/igreja-teste/media/briefing/uploads",
  briefing: vi.fn(),
  submitBriefing: vi.fn(),
  tracking: vi.fn(),
  sendMessage: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  publicMediaApi: () => api,
}));

/** `@testing-library/user-event` não está nas dependências: eventos diretos bastam aqui. */
const user = {
  click: (el: Element) => act(async () => void fireEvent.click(el)),
  type: (el: Element, text: string) => act(async () => void fireEvent.change(el, { target: { value: text } })),
};

const NOW = new Date("2026-12-20T15:00:00Z");
const DRAFT_KEY = "media-briefing:igreja-teste";

const CONFIG: BriefingConfig = {
  formToken: "token-novo",
  church: { name: "Igreja Teste", logoUrl: null },
  intro: null,
  ministries: [{ id: "m1", name: "Louvor" }],
  events: [],
  pieceTypes: [
    {
      id: "a",
      name: "Arte para redes",
      description: null,
      minLeadDays: 7,
      extraQuestions: [{ key: "formato", label: "Formato", type: "SELECT", options: ["Feed", "Story"], required: true }],
    },
    { id: "s", name: "Story", description: null, minLeadDays: 5, extraQuestions: [] },
  ],
  channels: ["INSTAGRAM", "SCREEN"],
  limits: { maxItems: 8, maxAttachments: 10, maxAttachmentBytes: 20_971_520 },
};

function view(over: Partial<TrackingView> = {}): TrackingView {
  return {
    number: 41,
    status: "RECEIVED",
    title: "Retiro de teste",
    createdAt: "2026-12-19T12:00:00.000Z",
    dueDate: "2026-12-30",
    urgent: false,
    rejectReason: null,
    canReply: true,
    canCancel: true,
    items: [{ pieceType: "Arte para redes", quantity: 1, task: null }],
    messages: [],
    ...over,
  };
}

function draftAtLastStep(): BriefingDraft {
  return {
    values: {
      ...emptyBriefingValues(),
      requester: { name: "Fulano de Teste", phone: "27999990000", email: "fulano@exemplo.org" },
      ministryId: "m1",
      title: "Retiro de teste",
      objective: "Divulgar o retiro",
      dueDate: "2026-12-30",
      items: [{ pieceTypeId: "a", quantity: 1, answers: { formato: "Feed" }, notes: "" }],
    },
    step: 3,
    formToken: "token-antigo",
    formTokenAt: NOW.getTime() - 60_000,
    attachments: [{ assetId: "as1", name: "cartaz.jpg" }],
  };
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter initialEntries={[`/p${path}`]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes>
              <Route path="/p/*" element={<MediaPublicRoutes />} />
            </Routes>
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    ),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  Object.values(api).forEach((v) => typeof v === "function" && v.mockReset());
});
afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
});

describe("acompanhamento do pedido", () => {
  it("pedido recusado: mostra o motivo e não oferece responder nem cancelar", async () => {
    api.tracking.mockResolvedValue(view({ status: "REJECTED", rejectReason: "Fora do calendário da igreja", canReply: false, canCancel: false }));
    renderAt("/igreja-teste/pedido/tok");
    expect(await screen.findByText("Fora do calendário da igreja")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar pedido" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Sua resposta")).not.toBeInTheDocument();
  });

  it("peça que virou demanda mostra a situação dela; a outra, que não entrou na produção; a página sai com noindex e sem referrer", async () => {
    api.tracking.mockResolvedValue(
      view({
        status: "ACCEPTED",
        items: [
          { pieceType: "Arte para redes", quantity: 1, task: { number: 112, status: "IN_PROGRESS", dueDate: "2026-12-23", approvalUrl: null } },
          { pieceType: "Banner", quantity: 1, task: { number: 113, status: "IN_APPROVAL", dueDate: null, approvalUrl: "https://painel.exemplo.org/p/igreja-teste/aprovacao/t" } },
          { pieceType: "Cartaz", quantity: 1, task: { number: 114, status: "IN_APPROVAL", dueDate: null, approvalUrl: null } },
          { pieceType: "Story", quantity: 1, task: null },
        ],
      }),
    );
    const { unmount } = renderAt("/igreja-teste/pedido/tok");
    expect(await screen.findByText("Em produção")).toBeInTheDocument();
    expect(screen.getByText("Não entrou na produção")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Aprovar" })).toHaveAttribute("href", "https://painel.exemplo.org/p/igreja-teste/aprovacao/t");
    expect(screen.getAllByText("Aguardando aprovação")).toHaveLength(1);
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toContain("noindex");
    expect(document.head.querySelector('meta[name="referrer"]')?.getAttribute("content")).toBe("no-referrer");
    unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.head.querySelector('meta[name="referrer"]')).toBeNull();
  });

  it("sem tarefa: aguardando enquanto decide; recusado, cancelado ou não aceito, fora da produção", async () => {
    const noTask = [{ pieceType: "Story", quantity: 1, task: null }];
    api.tracking.mockResolvedValue(view({ status: "NEEDS_INFO", items: noTask }));
    const first = renderAt("/igreja-teste/pedido/tok");
    expect(await screen.findByText("Aguardando a equipe")).toBeInTheDocument();
    first.unmount();
    for (const status of ["ACCEPTED", "REJECTED", "CANCELED"] as const) {
      api.tracking.mockResolvedValue(view({ status, items: noTask, canReply: false, canCancel: false }));
      const r = renderAt("/igreja-teste/pedido/tok");
      expect(await screen.findByText("Não entrou na produção")).toBeInTheDocument();
      expect(screen.queryByText("Aguardando a equipe")).not.toBeInTheDocument();
      r.unmount();
    }
  });

  it("pedido que não existe mostra a frase de não encontrado", async () => {
    api.tracking.mockRejectedValue(httpError(404, { message: "Pedido não encontrado." }));
    renderAt("/igreja-teste/pedido/inventado");
    expect(await screen.findByText("Pedido não encontrado.")).toBeInTheDocument();
  });

  it("resposta e cancelamento gravam a visão devolvida pela API", async () => {
    api.tracking.mockResolvedValue(view());
    const reply = view({ messages: [{ author: "REQUESTER", authorName: "Fulano de Teste", body: "Segue o cartaz", createdAt: "2026-12-20T15:00:00.000Z" }] });
    api.sendMessage.mockResolvedValue(reply);
    api.cancel.mockResolvedValue(view({ status: "CANCELED", canReply: false, canCancel: false }));
    const { client } = renderAt("/igreja-teste/pedido/tok");

    await user.type(await screen.findByLabelText("Sua resposta"), "Segue o cartaz");
    await user.click(screen.getByRole("button", { name: "Enviar resposta" }));
    expect(await screen.findByText("Segue o cartaz")).toBeInTheDocument();
    expect(api.sendMessage).toHaveBeenCalledWith("tok", "Segue o cartaz");
    expect(client.getQueryData(["media-public-tracking", "igreja-teste", "tok"])).toEqual(reply);

    await user.click(screen.getByRole("button", { name: "Cancelar pedido" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancelar pedido" }));
    expect(await screen.findByText("Cancelado")).toBeInTheDocument();
    expect(api.cancel).toHaveBeenCalledWith("tok");
    expect(screen.queryByLabelText("Sua resposta")).not.toBeInTheDocument();
  });
});

describe("formulário de briefing", () => {
  it("igreja que não recebe pedidos: mostra a frase", async () => {
    api.briefing.mockRejectedValue(httpError(404, { message: "Igreja não encontrada." }));
    renderAt("/igreja-teste/briefing");
    expect(await screen.findByText("Esta igreja não está recebendo pedidos por aqui.")).toBeInTheDocument();
  });

  it("formulário aberto há mais de 2 horas: pede token novo, mantém o texto e manda reenviar os anexos", async () => {
    api.briefing.mockResolvedValue(CONFIG);
    api.submitBriefing.mockRejectedValueOnce(httpError(410, { message: "Formulário expirado. Recarregue a página." }));
    saveDraft(DRAFT_KEY, draftAtLastStep());
    renderAt("/igreja-teste/briefing");
    await user.click(await screen.findByRole("button", { name: "Enviar pedido" }));
    expect(await screen.findByText(/Envie os anexos de novo/)).toBeInTheDocument();
    expect(api.briefing).toHaveBeenCalledTimes(2);
    const kept = loadDraft(DRAFT_KEY)!;
    expect([kept.values.title, kept.attachments]).toEqual(["Retiro de teste", []]);
    expect(kept.formToken).toBe("token-novo");
  });

  it("envio: manda os campos do contrato com token, anexos e armadilha vazia; mostra o número e apaga o rascunho", async () => {
    api.briefing.mockResolvedValue(CONFIG);
    api.submitBriefing.mockResolvedValue({ number: 41, urgent: false, trackingUrl: "https://painel.exemplo.org/p/igreja-teste/pedido/tok" });
    saveDraft(DRAFT_KEY, draftAtLastStep());
    renderAt("/igreja-teste/briefing");
    await user.click(await screen.findByRole("button", { name: "Enviar pedido" }));
    expect(await screen.findByText(/Pedido nº 41/)).toBeInTheDocument();
    expect(screen.getByText("https://painel.exemplo.org/p/igreja-teste/pedido/tok")).toBeInTheDocument();
    const body = api.submitBriefing.mock.calls[0][0];
    expect(body).toMatchObject({
      formToken: "token-antigo",
      attachmentIds: ["as1"],
      website: "",
      title: "Retiro de teste",
      requester: { name: "Fulano de Teste", phone: "27999990000", email: "fulano@exemplo.org" },
    });
    expect(loadDraft(DRAFT_KEY)).toBeNull();
  });

  it("a armadilha fica fora da vista e o aviso de urgência usa a frase do contrato", async () => {
    api.briefing.mockResolvedValue(CONFIG);
    saveDraft(DRAFT_KEY, { ...draftAtLastStep(), values: { ...draftAtLastStep().values, dueDate: "2026-12-24" } });
    const { container } = renderAt("/igreja-teste/briefing");
    expect(
      await screen.findByText("Arte para redes pede 7 dias. Este pedido entra como urgente e depende de aceite da coordenação."),
    ).toBeInTheDocument();
    const trap = container.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.getAttribute("autocomplete")).toBe("off");
    expect(trap.closest("[aria-hidden='true']")).not.toBeNull();
    // Sem justificativa, o envio é barrado no passo.
    await user.click(screen.getByRole("button", { name: "Enviar pedido" }));
    expect(await screen.findByText("Explique por que a data ficou curta.")).toBeInTheDocument();
    expect(api.submitBriefing).not.toHaveBeenCalled();
  });

  it("erro 400 do servidor cai no campo e leva ao passo dele", async () => {
    api.briefing.mockResolvedValue(CONFIG);
    api.submitBriefing.mockRejectedValueOnce(httpError(400, { message: ["requester.phone deve ser um telefone válido"] }));
    saveDraft(DRAFT_KEY, draftAtLastStep());
    renderAt("/igreja-teste/briefing");
    await user.click(await screen.findByRole("button", { name: "Enviar pedido" }));
    expect(await screen.findByText("deve ser um telefone válido")).toBeInTheDocument();
    expect(screen.getByLabelText("WhatsApp")).toBeInTheDocument();
  });

  it("erro 400 em campo que nenhum passo desenha aparece no topo", async () => {
    api.briefing.mockResolvedValue(CONFIG);
    api.submitBriefing.mockRejectedValueOnce(httpError(400, { message: ["items.0.pieceTypeId tipo de peça indisponível"] }));
    saveDraft(DRAFT_KEY, draftAtLastStep());
    renderAt("/igreja-teste/briefing");
    await user.click(await screen.findByRole("button", { name: "Enviar pedido" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/tipos de peça escolhidos não está mais disponível/);
  });

  it("rascunho com peça que a igreja não oferece mais perde esse item", async () => {
    api.briefing.mockResolvedValue(CONFIG);
    const d = draftAtLastStep();
    saveDraft(DRAFT_KEY, {
      ...d,
      values: { ...d.values, items: [...d.values.items, { pieceTypeId: "sumiu", quantity: 1, answers: {}, notes: "" }] },
    });
    api.submitBriefing.mockResolvedValue({ number: 9, urgent: false, trackingUrl: "https://painel.exemplo.org/p/igreja-teste/pedido/t9" });
    renderAt("/igreja-teste/briefing");
    await user.click(await screen.findByRole("button", { name: "Enviar pedido" }));
    expect(await screen.findByText(/Pedido nº 9/)).toBeInTheDocument();
    expect(api.submitBriefing.mock.calls[0][0].items.map((i: { pieceTypeId: string }) => i.pieceTypeId)).toEqual(["a"]);
  });

  it("escolher evento não troca o título que a pessoa já digitou; título vindo de evento acompanha a troca", async () => {
    api.briefing.mockResolvedValue({
      ...CONFIG,
      events: [
        { id: "e1", title: "Evento Um", startsAt: "2027-01-15T19:00:00-03:00", location: null },
        { id: "e2", title: "Evento Dois", startsAt: "2027-01-22T19:00:00-03:00", location: null },
      ],
    });
    renderAt("/igreja-teste/briefing");
    await user.type(await screen.findByLabelText(/Evento/), "e1");
    await user.click(screen.getByRole("button", { name: "Continuar" })); // vazio → erros, fica no passo 0
    await user.type(screen.getByLabelText("Seu nome"), "Fulano de Teste");
    await user.type(screen.getByLabelText("WhatsApp"), "27999990000");
    await user.type(screen.getByLabelText("Ministério"), "m1");
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    await user.click(await screen.findByRole("checkbox", { name: /Story/ }));
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByLabelText("Título do pedido")).toHaveValue("Evento Um");
    await user.type(screen.getByLabelText("Título do pedido"), "Meu título");
    await user.click(screen.getByRole("button", { name: "Voltar" }));
    await user.click(screen.getByRole("button", { name: "Voltar" }));
    await user.type(screen.getByLabelText(/Evento/), "e2");
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByLabelText("Título do pedido")).toHaveValue("Meu título");
  });

  it("evento escolhido e depois trocado: o título que veio do evento anterior acompanha", async () => {
    api.briefing.mockResolvedValue({
      ...CONFIG,
      events: [
        { id: "e1", title: "Evento Um", startsAt: "2027-01-15T19:00:00-03:00", location: null },
        { id: "e2", title: "Evento Dois", startsAt: "2027-01-22T19:00:00-03:00", location: null },
      ],
    });
    renderAt("/igreja-teste/briefing");
    await user.type(await screen.findByLabelText(/Evento/), "e1");
    await user.type(screen.getByLabelText(/Evento/), "e2");
    await user.type(screen.getByLabelText("Seu nome"), "Fulano de Teste");
    await user.type(screen.getByLabelText("WhatsApp"), "27999990000");
    await user.type(screen.getByLabelText("Ministério"), "m1");
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    await user.click(await screen.findByRole("checkbox", { name: /Story/ }));
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByLabelText("Título do pedido")).toHaveValue("Evento Dois");
  });

  it("passo a passo do zero: valida cada passo, 'Outro' ministério e o evento preenche título e texto obrigatório", async () => {
    api.briefing.mockResolvedValue({
      ...CONFIG,
      events: [{ id: "e1", title: "Retiro de teste", startsAt: "2027-01-15T19:00:00-03:00", location: "Sítio de Teste" }],
    });
    api.submitBriefing.mockResolvedValue({ number: 7, urgent: false, trackingUrl: "https://painel.exemplo.org/p/igreja-teste/pedido/t7" });
    renderAt("/igreja-teste/briefing");

    await user.click(await screen.findByRole("button", { name: "Continuar" }));
    expect(await screen.findByText("Informe o seu nome.")).toBeInTheDocument();
    expect(screen.getByLabelText("Seu nome")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Seu nome"), "Fulano de Teste");
    await user.type(screen.getByLabelText("WhatsApp"), "27999990000");
    await user.type(screen.getByLabelText("Ministério"), "__other");
    await user.type(await screen.findByLabelText("Qual ministério?"), "Jovens");
    await user.type(screen.getByLabelText(/Evento/), "e1");
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    await user.click(await screen.findByRole("checkbox", { name: /Story/ }));
    expect(screen.getByText("mín. 5 dias")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(await screen.findByLabelText("Título do pedido")).toHaveValue("Retiro de teste");
    expect((screen.getByLabelText(/Texto obrigatório/) as HTMLTextAreaElement).value).toMatch(/ · Sítio de Teste$/);
    await user.type(screen.getByLabelText("Objetivo"), "Divulgar o retiro");
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    await user.type(await screen.findByLabelText("Data pedida"), "2027-01-20");
    await user.click(screen.getByRole("button", { name: "Enviar pedido" }));
    expect(await screen.findByText(/Pedido nº 7/)).toBeInTheDocument();
    expect(api.submitBriefing.mock.calls[0][0]).toMatchObject({
      ministryId: null,
      ministryOther: "Jovens",
      eventId: "e1",
      dueDate: "2027-01-20",
      approver: null,
      items: [{ pieceTypeId: "s", quantity: 1, answers: {}, notes: null }],
    });
  });
});

