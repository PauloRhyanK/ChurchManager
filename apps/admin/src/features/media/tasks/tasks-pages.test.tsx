import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { httpError, renderMediaRoutesAt } from "../settings/test-utils";
import { BOARD_COLUMNS } from "./board-state";
import type { TaskBoard, TaskCard } from "./types";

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
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock("sonner", () => ({ toast }));
vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), tasksApi: api }));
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
