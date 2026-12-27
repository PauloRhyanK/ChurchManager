import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderMediaRoutesAt } from "../settings/test-utils";
import { overviewLinks } from "./overview-links";
import type { Overview, OverviewTask } from "./types";

const perms = vi.hoisted(() => ({ modules: [] as string[] }));
const get = vi.hoisted(() => vi.fn());

vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), overviewApi: { get } }));
vi.mock("../settings/api", async (orig) => ({
  ...(await orig<typeof import("../settings/api")>()),
  mediaSettingsApi: { workflow: vi.fn().mockResolvedValue({ briefingUrl: "https://site.exemplo.org/briefing" }), team: vi.fn().mockResolvedValue([]), pieceTypes: vi.fn().mockResolvedValue([]) },
}));
vi.mock("@/features/church/api/church-api", () => ({ fetchMinistries: vi.fn().mockResolvedValue([]) }));
vi.mock("@/features/events/api/tenant-events-api", () => ({ fetchEvents: vi.fn().mockResolvedValue([]) }));
vi.mock("@/components/layout/DashboardLayout", () => ({
  DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/features/access/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: (module: string) => perms.modules.includes(module) }),
}));

const TASK: OverviewTask = {
  id: "t1",
  number: 112,
  title: "Arte do culto",
  status: "IN_PROGRESS",
  dueDate: "2026-12-21",
  dueState: "DUE_SOON",
  urgent: false,
  assignee: { id: "u1", name: "Ana de Teste" },
};
const FULL: Overview = {
  generatedAt: "2026-12-20T15:04:00.000Z",
  failed: [],
  counters: { inbox: 3, inboxNeedsInfo: 1, inProduction: 7, waitingApproval: 2, late: 1 },
  upcoming: [TASK],
  mine: { total: 0, items: [] },
  toApprove: {
    total: 1,
    items: [{ taskId: "t2", deliverableId: "d2", number: 108, title: "Vídeo do retiro", version: 2, dueAt: null, overdue: true }],
  },
  photos: { albums: [{ id: "a1", title: "Domingo à noite", date: "2026-12-20", displayState: "READY", photoCount: 412 }], month: null },
  uploads: { inReview: 14 },
  attention: [{ kind: "RULES_DISABLED", count: 1 }],
};

function renderHome(data: Partial<Overview>) {
  get.mockResolvedValue({ ...FULL, ...data });
  return renderMediaRoutesAt("");
}

beforeEach(() => vi.clearAllMocks());

it("sem MEDIA_ADMIN a aba Indicadores não existe e o voluntário só vê os blocos dele", async () => {
  perms.modules = ["MEDIA"];
  renderHome({ counters: null, upcoming: null, photos: null, uploads: null, attention: null, mine: { total: 1, items: [TASK] }, toApprove: { total: 0, items: [] }, failed: [] });
  expect(await screen.findByText("Minhas demandas")).toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Indicadores" })).not.toBeInTheDocument();
  expect(screen.queryByText("Próximas entregas")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Link do briefing" })).not.toBeInTheDocument();
});

it('com MEDIA_ADMIN a aba aparece, o bloco que falhou mostra "Tentar de novo" e cada número leva à lista filtrada', async () => {
  perms.modules = ["MEDIA", "MEDIA_ADMIN"];
  renderHome({ upcoming: null, failed: ["upcoming"] });
  expect(await screen.findByText("Não foi possível carregar")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Indicadores" })).toBeInTheDocument();
  expect([overviewLinks.inbox, overviewLinks.late, overviewLinks.RULES_DISABLED]).toEqual([
    "/midia/pedidos?status=RECEIVED",
    "/midia/demandas/lista?dueState=LATE",
    "/midia/configuracoes?aba=regras",
  ]);
  const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
  for (const href of [overviewLinks.inbox, overviewLinks.inProduction, overviewLinks.waitingApproval, overviewLinks.late, overviewLinks.RULES_DISABLED])
    expect(hrefs).toContain(href);
  expect(hrefs).toContain("/midia/demandas/t2/versao/d2");
  expect(hrefs).toContain(overviewLinks.uploads);
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
});

it("quem só tem fotos vê só os álbuns", async () => {
  perms.modules = ["MEDIA_PHOTOS"];
  renderHome({ counters: null, upcoming: null, mine: null, toApprove: null, uploads: null, attention: null });
  expect(await screen.findByText("Domingo à noite")).toBeInTheDocument();
  expect(screen.queryByText("Minhas demandas")).not.toBeInTheDocument();
});

it("coordenação sem o módulo Mídia vê os números, sem link nem botão para o que a API recusaria", async () => {
  perms.modules = ["MEDIA_ADMIN"];
  renderHome({ attention: [{ kind: "JOBS_FAILED", count: 2 }], mine: { total: 1, items: [TASK] } });
  expect((await screen.findAllByText("Arte do culto")).length).toBeGreaterThan(0);
  expect(screen.getByText(/2 processamentos falharam/)).toBeInTheDocument();
  const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href") ?? "");
  expect(hrefs).toContain(overviewLinks.inbox);
  expect(hrefs.filter((h) => /^\/midia\/(demandas|acervo)/.test(h))).toEqual([]);
  expect(screen.queryByRole("button", { name: "Nova demanda" })).not.toBeInTheDocument();
});
