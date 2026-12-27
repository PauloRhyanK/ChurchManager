import { act, configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { httpError, renderMediaRoutesAt } from "../settings/test-utils";
import { BOARD_COLUMNS } from "./board-state";
import type { TaskBoard, TaskCard, TaskDetail } from "./types";

// Telas inteiras: máquina carregada passa de 1 s para mostrar a primeira resposta.
configure({ asyncUtilTimeout: 8_000 });
vi.setConfig({ testTimeout: 60_000 });

const perms = vi.hoisted(() => ({ modules: {} as Record<string, "VIEW" | "EDIT" | null> }));
const api = vi.hoisted(() => ({
  board: vi.fn(),
  list: vi.fn(),
  calendar: vi.fn(),
  get: vi.fn(),
  activity: vi.fn(),
  move: vi.fn(),
  publish: vi.fn(),
  update: vi.fn(),
}));
const approvals = vi.hoisted(() => ({ list: vi.fn(), pending: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock("sonner", () => ({ toast }));
vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), tasksApi: api }));
vi.mock("../approvals/api", async (orig) => ({ ...(await orig<typeof import("../approvals/api")>()), approvalsApi: approvals }));
vi.mock("./use-task-options", () => ({
  useTaskOptions: () => ({ team: [{ value: "u1", label: "Ciclano de Teste" }], ministries: null, events: null, pieceTypes: null }),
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

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const CARD: TaskCard = {
  id: "t-1",
  number: 7,
  title: "Arte · Retiro",
  pieceTypeName: "Arte para redes",
  status: "TODO",
  position: 1000,
  urgent: true,
  dueDate: "2026-12-30",
  dueState: "ON_TIME",
  assignee: { id: "u1", name: "Ciclano de Teste" },
  thumbUrl: null,
  checklist: { done: 1, total: 3 },
  commentCount: 0,
  approval: null,
  request: { id: REQUEST_ID, number: 41 },
  ministryId: null,
  canAct: true,
};
const boardWith = (card: TaskCard): TaskBoard => ({
  columns: BOARD_COLUMNS.map((status) => {
    const cards = card.status === status ? [card] : [];
    return { status, total: cards.length, cards };
  }),
});
const column = (name: string) => within(screen.getByRole("region", { name }));
const click = (el: Element) => act(async () => void fireEvent.click(el));

/** Tela de toque: o cartão ganha "Mover para…" no lugar do arraste. */
async function moveTo(label: string) {
  await act(async () => void fireEvent.keyDown(screen.getByRole("button", { name: "Mover para…" }), { key: "Enter" }));
  await click(await screen.findByRole("menuitem", { name: label }));
}

beforeEach(() => {
  vi.clearAllMocks();
  perms.modules = { MEDIA: "EDIT" };
  window.matchMedia = ((query: string) => ({
    matches: query.includes("coarse"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  api.board.mockResolvedValue(boardWith(CARD));
});

describe("quadro", () => {
  it("quem só tem VIEW: 'Só as minhas' ligada e travada, sem 'Nova demanda'", async () => {
    perms.modules = { MEDIA: "VIEW" };
    renderMediaRoutesAt("/demandas");
    await screen.findByText("Arte · Retiro");
    const mine = screen.getByRole("switch", { name: "Só as minhas" });
    expect(mine).toBeChecked();
    expect(mine).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Nova demanda" })).not.toBeInTheDocument();
  });

  it("os filtros da URL vão para a API com o mesmo nome", async () => {
    renderMediaRoutesAt("/demandas?assigneeId=me&urgent=true&q=retiro");
    await screen.findByText("Arte · Retiro");
    expect(api.board).toHaveBeenCalledWith(expect.objectContaining({ assigneeId: "me", urgent: "true", q: "retiro" }));
  });

  it("movimento recusado: o cartão volta e o motivo aparece", async () => {
    let refuse: (err: unknown) => void = () => undefined;
    api.move.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    renderMediaRoutesAt("/demandas");
    await screen.findByText("Arte · Retiro");
    await moveTo("Em produção");
    await waitFor(() => expect(column("Em produção").getByText("Arte · Retiro")).toBeInTheDocument());
    expect(api.move).toHaveBeenCalledWith("t-1", { toStatus: "IN_PROGRESS", afterTaskId: null });
    await act(async () => refuse(httpError(409, { message: "Esta demanda não pode ir para lá." })));
    await waitFor(() => expect(column("A fazer").getByText("Arte · Retiro")).toBeInTheDocument());
    expect(toast.error).toHaveBeenCalledWith("Esta demanda não pode ir para lá.");
  });

  it("à força pede o motivo antes; Aprovado que a API recusa por falta de motivo pede e repete", async () => {
    perms.modules = { MEDIA: "EDIT", MEDIA_ADMIN: "EDIT" };
    api.board.mockResolvedValue(boardWith({ ...CARD, status: "IN_PROGRESS" }));
    api.move.mockRejectedValueOnce(httpError(400, { message: "Este movimento é à força: informe o motivo." }));
    api.move.mockResolvedValue({ ...CARD, status: "APPROVED" });
    renderMediaRoutesAt("/demandas");
    await screen.findByText("Arte · Retiro");
    await moveTo("Aprovado");
    await act(async () => void fireEvent.change(await screen.findByLabelText("Motivo"), { target: { value: "aprovado em reunião" } }));
    await click(screen.getByRole("button", { name: "Mover" }));
    await waitFor(() =>
      expect(api.move).toHaveBeenLastCalledWith("t-1", { toStatus: "APPROVED", afterTaskId: null, reason: "aprovado em reunião" }),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("soltar em Publicado abre a data e o link, e publica", async () => {
    api.board.mockResolvedValue(boardWith({ ...CARD, status: "APPROVED" }));
    api.publish.mockResolvedValue({ ...CARD, status: "PUBLISHED" });
    renderMediaRoutesAt("/demandas");
    await screen.findByText("Arte · Retiro");
    await moveTo("Publicado");
    await act(async () => void fireEvent.change(await screen.findByLabelText("Data da publicação"), { target: { value: "2026-12-10" } }));
    await click(screen.getByRole("button", { name: "Publicar" }));
    await waitFor(() => expect(api.publish).toHaveBeenCalled());
    const [id, body] = api.publish.mock.calls[0];
    expect([id, new Date(body.publishedAt).getDate(), body.publishedUrl]).toEqual(["t-1", 10, null]);
    expect(api.move).not.toHaveBeenCalled();
  });
});

describe("arraste pelo teclado", () => {
  /** jsdom não tem layout: cada coluna e cada cartão ganham uma caixa pela posição. */
  function layout() {
    const box = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const columns = [...document.querySelectorAll("section[aria-label]")];
      const at = columns.findIndex((el) => el.contains(this));
      if (at === -1) return box(8, 50, 200, 80);
      if (this === columns[at]) return box(at * 240, 0, 220, 600);
      const cards = [...columns[at].querySelectorAll('[role="group"]')];
      return box(at * 240 + 8, 50 + Math.max(0, cards.indexOf(this)) * 100, 200, 80);
    });
  }
  const press = async (code: string) => {
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { code, key: code });
      await new Promise((done) => setTimeout(done, 50));
    });
  };

  beforeEach(() => {
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView ??= () => undefined;
    layout();
  });
  afterEach(() => void vi.restoreAllMocks());

  it("espaço, seta, espaço: o cartão vai para a coluna onde a última seta parou", async () => {
    const board = boardWith(CARD);
    board.columns[1].cards = [{ ...CARD, id: "t-2", number: 8, title: "Cartaz", status: "IN_PROGRESS" }];
    api.board.mockResolvedValue(board);
    api.move.mockResolvedValue({ ...CARD, status: "IN_PROGRESS" });
    renderMediaRoutesAt("/demandas");
    (await screen.findByRole("group", { name: /Arte · Retiro/ })).focus();
    await press("Space");
    await press("ArrowRight");
    await press("Space");
    await waitFor(() => expect(api.move).toHaveBeenCalledWith("t-1", { toStatus: "IN_PROGRESS", afterTaskId: null }));
  });
});

describe("lista", () => {
  const page = (items: TaskCard[]) => ({ items, page: 1, limit: 20, total: items.length });
  beforeEach(() => void api.list.mockResolvedValue(page([CARD])));

  it("só com MEDIA o pedido de origem não é link; com MEDIA_ADMIN leva ao pedido", async () => {
    const first = renderMediaRoutesAt("/demandas/lista");
    expect((await screen.findAllByText("Arte · Retiro")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /#41/ })).not.toBeInTheDocument();
    first.unmount();
    perms.modules = { MEDIA: "VIEW", MEDIA_ADMIN: "VIEW" };
    renderMediaRoutesAt("/demandas/lista");
    const links = await screen.findAllByRole("link", { name: /#41/ });
    expect(links[0]).toHaveAttribute("href", `/midia/pedidos/${REQUEST_ID}`);
  });

  it("?requestId= (link do pedido aceito) abre a lista filtrada; por prazo, da mais próxima", async () => {
    renderMediaRoutesAt(`/demandas?requestId=${REQUEST_ID}`);
    await screen.findAllByText("Arte · Retiro");
    expect(api.list.mock.calls[0][0]).toMatchObject({ requestId: REQUEST_ID, sort: "due", order: "asc" });
    expect(api.board).not.toHaveBeenCalled();
  });
});

describe("calendário", () => {
  it("dezembro de 2026 vai de 29/11 a 02/01; a demanda aparece no prazo e na publicação", async () => {
    api.calendar.mockResolvedValue([{ ...CARD, publishDate: "2026-12-31" }]);
    renderMediaRoutesAt("/demandas/calendario?mes=2026-12");
    const chips = await screen.findAllByRole("button", { name: /Arte · Retiro/ });
    expect(api.calendar).toHaveBeenCalledWith("2026-11-29", "2027-01-02");
    // A grade e a lista do celular estão as duas no documento; o CSS mostra uma.
    expect(chips.map((c) => c.textContent)).toEqual([
      "Prazo: Arte · Retiro",
      "Publicação: Arte · Retiro",
      "Prazo: Arte · Retiro",
      "Publicação: Arte · Retiro",
    ]);
  });
});

describe("cartão aberto", () => {
  const DETAIL: TaskDetail = {
    ...CARD,
    description: null,
    channels: ["INSTAGRAM"],
    eventId: null,
    publishDate: null,
    publishedAt: null,
    publishedUrl: null,
    approvalRound: 0,
    startedAt: null,
    approvedAt: null,
    canceledAt: null,
    cancelReason: null,
    createdBy: null,
    createdAt: "2026-12-20T12:00:00.000Z",
    briefing: null,
    checklist: [{ id: "c1", text: "Feed 1080×1350", done: false, sortOrder: 0 }],
    assets: [],
    deliverables: [],
    permissions: { canAct: true, canEdit: true, canAdmin: false },
  };
  beforeEach(() => {
    api.get.mockResolvedValue(DETAIL);
    approvals.list.mockResolvedValue([]);
    api.activity.mockResolvedValue({ items: [], page: 1, limit: 20, total: 0 });
    api.calendar.mockResolvedValue([{ ...CARD, publishDate: null }]);
  });

  it("abre por cima da visão de onde veio, e fechar volta para ela", async () => {
    renderMediaRoutesAt("/demandas/calendario?mes=2026-12");
    await click((await screen.findAllByRole("button", { name: /Arte · Retiro/ }))[0]);
    const sheet = within(await screen.findByRole("dialog"));
    expect(await sheet.findByText("Feed 1080×1350")).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Cancelar demanda" })).not.toBeInTheDocument();
    await click(sheet.getByRole("button", { name: /close|fechar/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "dezembro de 2026" })).toBeInTheDocument();
    expect(api.board).not.toHaveBeenCalled();
  });

  it("endereço aberto direto tem o quadro por baixo; 404 fecha e avisa", async () => {
    api.get.mockRejectedValue(httpError(404, { message: "Demanda não encontrada." }));
    renderMediaRoutesAt("/demandas/t-2");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Esta demanda não está mais disponível para você."));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Arte · Retiro")).toBeInTheDocument();
  });

  it("editar o título manda só o título; recusado, o texto digitado fica", async () => {
    api.update.mockRejectedValueOnce(httpError(409, { message: "Não foi possível." }));
    api.update.mockResolvedValue({ ...DETAIL, title: "Arte nova" });
    renderMediaRoutesAt("/demandas/t-1");
    await click(await screen.findByRole("button", { name: "Editar título" }));
    await act(async () => void fireEvent.change(screen.getByLabelText("Título"), { target: { value: " Arte nova " } }));
    await click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByLabelText("Título")).toHaveValue(" Arte nova ");
    await click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(screen.queryByLabelText("Título")).not.toBeInTheDocument());
    expect(api.update).toHaveBeenLastCalledWith("t-1", { title: "Arte nova" });
  });

  it("o prazo grava ao sair do campo, uma vez só", async () => {
    api.update.mockResolvedValue({ ...DETAIL, dueDate: "2026-12-28" });
    renderMediaRoutesAt("/demandas/t-1");
    // O filtro "Prazo" do quadro está por baixo.
    const due = await within(await screen.findByRole("dialog")).findByLabelText("Prazo");
    await act(async () => void fireEvent.change(due, { target: { value: "2026-12-02" } }));
    await act(async () => void fireEvent.change(due, { target: { value: "2026-12-28" } }));
    expect(api.update).not.toHaveBeenCalled();
    await act(async () => void fireEvent.blur(due));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update).toHaveBeenCalledWith("t-1", { dueDate: "2026-12-28" });
  });

  it("Esc desfaz a edição sem gravar nem fechar o cartão; sem edição, fecha", async () => {
    renderMediaRoutesAt("/demandas/t-1");
    const sheet = within(await screen.findByRole("dialog"));
    const due = await sheet.findByLabelText("Prazo");
    const esc = (el: Element) => act(async () => void fireEvent.keyDown(el, { key: "Escape" }));
    await act(async () => void fireEvent.change(due, { target: { value: "2026-12-02" } }));
    await esc(due);
    expect(due).toHaveValue("2026-12-30");
    await click(sheet.getByRole("button", { name: "Editar título" }));
    await esc(sheet.getByLabelText("Título"));
    expect(sheet.queryByLabelText("Título")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await esc(due);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.update).not.toHaveBeenCalled();
  });
});

it('"Para eu aprovar" mostra só os cartões que esperam a resposta de quem está logado; o cartão mostra versão e etapa', async () => {
  const approval = { version: 2, stepOrder: 1, stepCount: 2, roundsAlert: true };
  const cards: TaskCard[] = [
    { ...CARD, id: "t-1", title: "Espera por mim", status: "IN_APPROVAL", approval },
    { ...CARD, id: "t-2", title: "Espera por outra pessoa", status: "IN_APPROVAL" },
  ];
  api.board.mockResolvedValue({
    columns: BOARD_COLUMNS.map((status) => {
      const own = status === "IN_APPROVAL" ? cards : [];
      return { status, total: own.length, cards: own };
    }),
  });
  approvals.pending.mockResolvedValue([
    { stepId: "s-1", deliverableId: "d-1", task: { id: "t-1", number: 7, title: "Espera por mim" }, version: 2, dueAt: null, overdue: false },
    { stepId: "s-2", deliverableId: "d-2", task: { id: "t-9", number: 9, title: "Fora do meu quadro" }, version: 3, dueAt: null, overdue: false },
  ]);
  renderMediaRoutesAt("/demandas");
  expect(await screen.findByText("Espera por outra pessoa")).toBeInTheDocument();
  expect(screen.getByText("v2 · 1 de 2")).toBeInTheDocument();
  expect(screen.getByLabelText("Muitas rodadas")).toBeInTheDocument();
  expect(approvals.pending).not.toHaveBeenCalled();
  await click(screen.getByRole("switch", { name: "Para eu aprovar" }));
  await waitFor(() => expect(screen.queryByText("Espera por outra pessoa")).not.toBeInTheDocument());
  expect(await screen.findByText("Espera por mim")).toBeInTheDocument();
  // Quem só aprova não tem o cartão no quadro: chega à versão por aqui.
  expect(screen.getByRole("link", { name: /Fora do meu quadro/ })).toHaveAttribute("href", "/midia/demandas/t-9/versao/d-2");
  expect(screen.queryByRole("link", { name: /Espera por mim/ })).not.toBeInTheDocument();
});
