import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PieceType, WorkflowSettings } from "./api";
import { httpError, renderMediaRoutesAt } from "./test-utils";

const perms = vi.hoisted(() => ({ modules: {} as Record<string, "VIEW" | "EDIT" | null> }));
const api = vi.hoisted(() => ({
  workflow: vi.fn(),
  saveWorkflow: vi.fn(),
  pieceTypes: vi.fn(),
  createPieceType: vi.fn(),
  updatePieceType: vi.fn(),
  removePieceType: vi.fn(),
  reorderPieceTypes: vi.fn(),
  team: vi.fn(),
}));

vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), mediaSettingsApi: api }));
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

const type = (over: Partial<PieceType>): PieceType => ({
  id: "t1",
  name: "Arte para redes",
  description: null,
  minLeadDays: 7,
  extraQuestions: [],
  defaultChecklist: [],
  approvalChain: [{ type: "REQUESTER" }, { type: "COORDINATION" }],
  showInBriefing: true,
  active: true,
  sortOrder: 0,
  ...over,
});
const workflow: WorkflowSettings = {
  briefingEnabled: true,
  briefingIntro: "Olá!",
  notifyEmails: ["midia@exemplo.org"],
  approvalDueDays: 3,
  maxRoundsBeforeAlert: 3,
  briefingUrl: "https://site.exemplo.org/briefing",
};

beforeEach(() => {
  vi.clearAllMocks();
  perms.modules = {};
  api.pieceTypes.mockResolvedValue([type({}), type({ id: "t2", name: "Story", sortOrder: 1, approvalChain: [{ type: "COORDINATION" }] })]);
  api.team.mockResolvedValue([]);
  api.workflow.mockResolvedValue(workflow);
  api.saveWorkflow.mockResolvedValue(workflow);
  api.reorderPieceTypes.mockResolvedValue([]);
});

describe("/midia/configuracoes", () => {
  it("só com MEDIA, /midia/configuracoes não abre", () => {
    perms.modules = { MEDIA: "EDIT" };
    renderMediaRoutesAt("/configuracoes");
    expect(screen.queryByText("Tipos de peça")).not.toBeInTheDocument();
    expect(api.pieceTypes).not.toHaveBeenCalled();
  });

  it("MEDIA_ADMIN VIEW abre as duas abas e não vê ações de escrita", async () => {
    perms.modules = { MEDIA_ADMIN: "VIEW" };
    renderMediaRoutesAt("/configuracoes");
    // DataTable desenha tabela e cartão do celular: o nome aparece nos dois.
    expect((await screen.findAllByText("Arte para redes")).length).toBeGreaterThan(0);
    expect(screen.getByRole("tab", { name: "Briefing" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Novo tipo de peça" })).not.toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: "Apagar Arte para redes" })).toHaveLength(0);
  });

  it("mostra prazo e cadeia, e subir manda a lista inteira na ordem nova", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    renderMediaRoutesAt("/configuracoes");
    expect(await screen.findByText("Solicitante → Coordenação")).toBeInTheDocument();
    expect(screen.getAllByText("7 dias").length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Subir Story" })[0]);
    await waitFor(() => expect(api.reorderPieceTypes).toHaveBeenCalledWith(["t2", "t1"]));
  });

  it("409 ao apagar mostra a frase da API e oferece Desativar", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    api.removePieceType.mockRejectedValue(httpError(409, { message: "Este tipo está em uso por 3 pedidos. Desative-o em vez de apagar." }));
    api.updatePieceType.mockResolvedValue(type({ active: false }));
    renderMediaRoutesAt("/configuracoes");
    fireEvent.click((await screen.findAllByRole("button", { name: "Apagar Arte para redes" }))[0]);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Apagar" }));
    expect(await screen.findByText("Este tipo está em uso por 3 pedidos. Desative-o em vez de apagar.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Desativar" }));
    await waitFor(() => expect(api.updatePieceType).toHaveBeenCalledWith("t1", { active: false }));
  });

  it("Briefing salva só os três campos permitidos", async () => {
    perms.modules = { MEDIA_ADMIN: "EDIT" };
    renderMediaRoutesAt("/configuracoes?aba=briefing");
    const emails = await screen.findByLabelText("E-mails avisados");
    await waitFor(() => expect(emails).toHaveValue("midia@exemplo.org"));
    fireEvent.change(emails, { target: { value: "midia@exemplo.org\n outro@exemplo.org " } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() =>
      expect(api.saveWorkflow).toHaveBeenCalledWith({
        briefingEnabled: true,
        briefingIntro: "Olá!",
        notifyEmails: ["midia@exemplo.org", "outro@exemplo.org"],
      }),
    );
  });

  it("Briefing sem isAdmin não tem Salvar", async () => {
    perms.modules = { MEDIA_ADMIN: "VIEW" };
    renderMediaRoutesAt("/configuracoes?aba=briefing");
    expect(await screen.findByDisplayValue("https://site.exemplo.org/briefing")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Salvar" })).not.toBeInTheDocument();
  });
});
