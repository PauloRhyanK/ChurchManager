import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderMediaRoutesAt } from "../settings/test-utils";
import { buildAcceptBody } from "./accept-body";
import type { RequestDetail, RequestListItem, TaskListItem } from "./types";

const perms = vi.hoisted(() => ({ modules: {} as Record<string, "VIEW" | "EDIT" | null> }));
const api = vi.hoisted(() => ({
  list: vi.fn(),
  stats: vi.fn(),
  form: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  requestInfo: vi.fn(),
  sendMessage: vi.fn(),
  accept: vi.fn(),
  reject: vi.fn(),
  tasks: vi.fn(),
}));
const team = vi.hoisted(() => vi.fn());

vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), mediaRequestsApi: api }));
vi.mock("../settings/api", async (orig) => ({
  ...(await orig<typeof import("../settings/api")>()),
  mediaSettingsApi: { team },
}));
vi.mock("@/components/layout/DashboardLayout", () => ({
  DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/features/access/hooks/use-permissions", () => ({
  usePermissions: () => ({
    can: (module: string, level: string) => {
      const granted = perms.modules[module] ?? null;
      return granted === "EDIT" || (granted === "VIEW" && level === "VIEW");
    },
  }),
}));

/** `@testing-library/user-event` não está nas dependências: eventos diretos bastam aqui. */
const user = {
  click: (el: Element) => act(async () => void fireEvent.click(el)),
  type: (el: Element, text: string) => act(async () => void fireEvent.change(el, { target: { value: text } })),
};

const LIST_ITEM: RequestListItem = {
  id: "11111111-1111-4111-8111-111111111111",
  number: 41,
  title: "Retiro de teste",
  status: "RECEIVED",
  urgent: true,
  requesterName: "Fulano de Teste",
  ministry: { id: "m1", name: "Louvor" },
  ministryOther: null,
  dueDate: "2026-12-30",
  createdAt: "2026-12-19T12:00:00.000Z",
  items: [
    { pieceTypeName: "Arte para redes", quantity: 1 },
    { pieceTypeName: "Story", quantity: 2 },
  ],
};

const DETAIL: RequestDetail = {
  id: LIST_ITEM.id,
  number: 41,
  status: "RECEIVED",
  origin: "PUBLIC",
  urgent: true,
  urgentReason: "Evento em cima da hora",
  requesterName: "Fulano de Teste",
  requesterPhone: "11999990000",
  requesterEmail: "fulano@exemplo.org",
  ministryId: "m1",
  ministryOther: null,
  eventId: null,
  title: "Retiro de teste",
  objective: "Divulgar o retiro",
  audience: null,
  mandatoryText: null,
  referenceLinks: [],
  channels: ["INSTAGRAM"],
  campaignStartDate: null,
  dueDate: "2026-12-30",
  approverName: null,
  approverPhone: null,
  approverEmail: null,
  triagedById: null,
  triagedByName: null,
  triagedAt: null,
  rejectReason: null,
  createdAt: "2026-12-19T12:00:00.000Z",
  updatedAt: "2026-12-19T12:00:00.000Z",
  ministry: { id: "m1", name: "Louvor" },
  event: null,
  items: [
    {
      id: "i1",
      pieceTypeId: "t1",
      pieceTypeName: "Arte para redes",
      minLeadDays: 7,
      lateByDays: 3,
      quantity: 1,
      notes: null,
      answers: [{ label: "Formato", value: "Feed" }],
      task: null,
    },
    {
      id: "i2",
      pieceTypeId: "t2",
      pieceTypeName: "Story",
      minLeadDays: 5,
      lateByDays: 0,
      quantity: 2,
      notes: null,
      answers: [],
      task: null,
    },
  ],
  attachments: [],
  messages: [{ author: "REQUESTER", authorName: "Fulano de Teste", body: "Tem como ser rápido?", createdAt: "2026-12-19T13:00:00.000Z" }],
  trackingUrl: "https://site.exemplo.org/pedido/abc",
  whatsappUrl: "https://wa.me/5511999990000",
};

const TASK: TaskListItem = {
  id: "t-1",
  number: 7,
  title: "Arte · Retiro",
  pieceTypeName: "Arte para redes",
  status: "TODO",
  urgent: false,
  assignee: { id: "u1", name: "Ciclano de Teste" },
  dueDate: "2026-12-30",
  request: { id: LIST_ITEM.id, number: 41 },
};

const page = <T,>(items: T[]) => ({ items, page: 1, limit: 20, total: items.length });

beforeEach(() => {
  vi.clearAllMocks();
  perms.modules = {};
  api.list.mockResolvedValue(page([LIST_ITEM]));
  api.stats.mockResolvedValue({ RECEIVED: 2, NEEDS_INFO: 1, ACCEPTED: 5, REJECTED: 1, CANCELED: 0, urgentOpen: 1 });
  api.form.mockResolvedValue({
    ministries: [{ id: "m1", name: "Louvor" }],
    events: [],
    pieceTypes: [],
    channels: ["INSTAGRAM"],
    limits: { maxItems: 8, maxAttachments: 10, maxAttachmentBytes: 20_971_520 },
  });
  api.get.mockResolvedValue(DETAIL);
  api.tasks.mockResolvedValue(page([TASK]));
  team.mockResolvedValue([{ id: "u1", name: "Ciclano de Teste", email: "ciclano@exemplo.org" }]);
});

describe("buildAcceptBody", () => {
  it("aceite: corpo campo a campo; peça desmarcada vai só com create false; vazio não vai", () => {
    expect(
      buildAcceptBody(
        [
          { requestItemId: "a", create: true, title: "Arte · Retiro", assigneeId: "", dueDate: "2026-12-23" },
          { requestItemId: "b", create: false, title: "Story · Retiro", assigneeId: "u1", dueDate: "2026-12-23" },
        ],
        " Story sai junto. ",
      ),
    ).toEqual({
      items: [
        { requestItemId: "a", create: true, title: "Arte · Retiro", dueDate: "2026-12-23" },
        { requestItemId: "b", create: false },
      ],
      note: "Story sai junto.",
    });
  });
  it("nota vazia não vai", () => {
    expect(buildAcceptBody([{ requestItemId: "a", create: true, title: " ", assigneeId: "u1", dueDate: "" }], "  ")).toEqual({
      items: [{ requestItemId: "a", create: true, assigneeId: "u1" }],
    });
  });
});

describe("rotas", () => {
  it("só com MEDIA: /midia/pedidos não abre e /midia/demandas abre com a lista, sem link do pedido", async () => {
    perms.modules = { MEDIA: "VIEW" };
    renderMediaRoutesAt("/pedidos").unmount();
    expect(api.list).not.toHaveBeenCalled();
    renderMediaRoutesAt("/demandas");
    expect((await screen.findAllByText("Arte · Retiro")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /#41/ })).not.toBeInTheDocument();
  });

  it("com MEDIA_ADMIN a demanda leva ao pedido de origem", async () => {
    perms.modules = { MEDIA: "VIEW", MEDIA_ADMIN: "VIEW" };
    renderMediaRoutesAt("/demandas");
    const links = await screen.findAllByRole("link", { name: /#41/ });
    expect(links[0]).toHaveAttribute("href", `/midia/pedidos/${LIST_ITEM.id}`);
  });

  it("?requestId= filtra as demandas pelo pedido", async () => {
    perms.modules = { MEDIA: "VIEW" };
    renderMediaRoutesAt(`/demandas?requestId=${LIST_ITEM.id}`);
    await screen.findAllByText("Arte · Retiro");
    expect(api.tasks).toHaveBeenCalledWith(expect.objectContaining({ requestId: LIST_ITEM.id }));
  });
});

describe("lista de pedidos", () => {
  it("mostra a fila de entrada com contagens, as peças e o selo; trocar a situação refaz a busca", async () => {
    perms.modules = { MEDIA_ADMIN: "VIEW" };
    renderMediaRoutesAt("/pedidos");
    expect((await screen.findAllByText(/Retiro de teste/)).length).toBeGreaterThan(0);
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ status: "RECEIVED,NEEDS_INFO" }));
    expect(screen.getAllByText("Arte para redes, Story ×2").length).toBeGreaterThan(0);
    expect(screen.getAllByText("urgente").length).toBeGreaterThan(0);
    expect(await screen.findByRole("button", { name: /Na entrada\s*3/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Aceitos\s*5/ }));
    await waitFor(() => expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ status: "ACCEPTED" })));
  });

  it("'Novo pedido' só com permissão de edição", async () => {
    perms.modules = { MEDIA_ADMIN: "VIEW" };
    renderMediaRoutesAt("/pedidos").unmount();
    expect(screen.queryByRole("button", { name: /Novo pedido/ })).not.toBeInTheDocument();
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    renderMediaRoutesAt("/pedidos");
    expect(await screen.findByRole("button", { name: /Novo pedido/ })).toBeInTheDocument();
  });
});

describe("painel lateral", () => {
  it("recusar sem motivo não chama a API", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    renderMediaRoutesAt(`/pedidos/${DETAIL.id}`);
    await user.click(await screen.findByRole("button", { name: "Recusar" }));
    await user.click(screen.getByRole("button", { name: "Confirmar recusa" }));
    expect(api.reject).not.toHaveBeenCalled();
    expect(await screen.findByText("Explique o motivo da recusa.")).toBeInTheDocument();
  });

  it("recusar com motivo troca o detalhe pelo que a API devolve", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    api.reject.mockResolvedValue({ ...DETAIL, status: "REJECTED", rejectReason: "Fora do prazo" });
    renderMediaRoutesAt(`/pedidos/${DETAIL.id}`);
    await user.click(await screen.findByRole("button", { name: "Recusar" }));
    await user.type(screen.getByLabelText("Motivo da recusa"), "  Fora do prazo ");
    await user.click(screen.getByRole("button", { name: "Confirmar recusa" }));
    await waitFor(() => expect(api.reject).toHaveBeenCalledWith(DETAIL.id, "Fora do prazo"));
    expect(await screen.findByText("Recusado")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Recusar" })).not.toBeInTheDocument();
  });

  it("mostra o resumo: atraso da peça, respostas e a conversa", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    renderMediaRoutesAt(`/pedidos/${DETAIL.id}`);
    expect(await screen.findByText("Divulgar o retiro")).toBeInTheDocument();
    expect(screen.getByText(/faltaram 3 dias para o prazo mínimo/)).toBeInTheDocument();
    expect(screen.getByText("Feed")).toBeInTheDocument();
    expect(screen.getByText("Tem como ser rápido?")).toBeInTheDocument();
  });

  it("fora da triagem sobram WhatsApp, copiar link e mensagem", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    api.get.mockResolvedValue({ ...DETAIL, status: "ACCEPTED" });
    renderMediaRoutesAt(`/pedidos/${DETAIL.id}`);
    await screen.findByText("Divulgar o retiro");
    for (const name of ["Aceitar", "Pedir informação", "Recusar", "Corrigir"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.getByRole("link", { name: "Abrir WhatsApp" })).toHaveAttribute("href", DETAIL.whatsappUrl);
    expect(screen.getByRole("button", { name: "Copiar link do pedido" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    await user.type(screen.getByLabelText("Mensagem"), " Já está em produção. ");
    api.sendMessage.mockResolvedValue({ ...DETAIL, status: "ACCEPTED" });
    await user.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(DETAIL.id, "Já está em produção."));
  });

  it("sem permissão de edição não há ação de escrita, só WhatsApp e copiar link", async () => {
    perms.modules = { MEDIA_ADMIN: "VIEW" };
    renderMediaRoutesAt(`/pedidos/${DETAIL.id}`);
    await screen.findByText("Divulgar o retiro");
    for (const name of ["Aceitar", "Pedir informação", "Recusar", "Corrigir", "Enviar mensagem"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.getByRole("link", { name: "Abrir WhatsApp" })).toBeInTheDocument();
  });

  it("pedir informação envia a mensagem", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    api.requestInfo.mockResolvedValue({ ...DETAIL, status: "NEEDS_INFO" });
    renderMediaRoutesAt(`/pedidos/${DETAIL.id}`);
    await user.click(await screen.findByRole("button", { name: "Pedir informação" }));
    await user.type(screen.getByLabelText("Mensagem"), "Qual a data do retiro?");
    await user.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(api.requestInfo).toHaveBeenCalledWith(DETAIL.id, "Qual a data do retiro?"));
  });

  it("aceitar: desmarcar uma peça, enviar o corpo e mostrar as demandas criadas", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    const accepted: RequestDetail = {
      ...DETAIL,
      status: "ACCEPTED",
      items: [
        {
          ...DETAIL.items[0],
          task: { id: "t-1", number: 7, title: "Arte para redes · Retiro de teste", status: "TODO", dueDate: "2026-12-30", assignee: null },
        },
        DETAIL.items[1],
      ],
    };
    api.accept.mockResolvedValue(accepted);
    renderMediaRoutesAt(`/pedidos/${DETAIL.id}`);
    await user.click(await screen.findByRole("button", { name: "Aceitar" }));
    const section = await screen.findByRole("region", { name: "Aceitar pedido" });
    expect(within(section).getByDisplayValue("Arte para redes · Retiro de teste")).toBeInTheDocument();
    await user.click(within(section).getByRole("checkbox", { name: /Criar demanda: Story/ }));
    await user.type(within(section).getByLabelText("Nota para o solicitante"), "Story sai junto.");
    await user.click(within(section).getByRole("button", { name: "Confirmar aceite" }));
    await waitFor(() =>
      expect(api.accept).toHaveBeenCalledWith(DETAIL.id, {
        items: [
          { requestItemId: "i1", create: true, title: "Arte para redes · Retiro de teste", dueDate: "2026-12-30" },
          { requestItemId: "i2", create: false },
        ],
        note: "Story sai junto.",
      }),
    );
    expect(await screen.findByText("Aceito")).toBeInTheDocument();
    expect(screen.getByText(/Demanda #7/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Aceitar pedido" })).not.toBeInTheDocument();
  });

  it("corrigir só o título de pedido com data já vencida manda só o título", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    api.get.mockResolvedValue({ ...DETAIL, dueDate: "2020-01-10" });
    api.update.mockResolvedValue({ ...DETAIL, title: "Retiro de teste 2" });
    renderMediaRoutesAt(`/pedidos/${DETAIL.id}`);
    await user.click(await screen.findByRole("button", { name: "Corrigir" }));
    await user.type(screen.getByLabelText("Título"), " Retiro de teste 2 ");
    await user.click(screen.getByRole("button", { name: "Salvar correção" }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(DETAIL.id, { title: "Retiro de teste 2" }));
  });

  it("corrigir a data manda a data", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    api.update.mockResolvedValue(DETAIL);
    renderMediaRoutesAt(`/pedidos/${DETAIL.id}`);
    await user.click(await screen.findByRole("button", { name: "Corrigir" }));
    await user.type(screen.getByLabelText("Data pedida"), "2027-01-15");
    await user.click(screen.getByRole("button", { name: "Salvar correção" }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(DETAIL.id, { dueDate: "2027-01-15" }));
  });
});
