import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { httpError } from "../settings/test-utils";
import { InsightsTab } from "./InsightsTab";
import type { ApprovalsInsights, TasksInsights } from "./types";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), api: { get } }));

const base = { period: { from: "2026-09-21", to: "2026-12-20", days: 91 }, previous: null };
const few = { n: 0, avgDays: null, medianDays: null };
const TASKS: TasksInsights = {
  ...base,
  delivered: { value: 48, previous: 39 },
  leadTime: { ...few },
  productionTime: { ...few },
  onTime: { n: 0, count: 0, rate: null },
  published: 41,
  canceled: 3,
  openNow: { total: 10, late: 1, approvedNotPublished: 2 },
  timeInColumn: [{ status: "TODO", avgDays: 2.1 }],
  byPieceType: [],
  byAssignee: [
    { userId: "u1", name: "Ana de Teste", openNow: 1, lateNow: 0, delivered: 2 },
    { userId: "u2", name: "Beto de Teste", openNow: 9, lateNow: 1, delivered: 30 },
  ],
  monthly: [],
};
const APPROVALS: ApprovalsInsights = {
  ...base,
  rounds: { n: 0, avg: null, median: null, one: 0, two: 0, threeOrMore: 0 },
  firstTime: { count: 0, rate: null },
  noApproval: 4,
  versionsSent: { value: 0 },
  responseTime: { ...few },
  onTime: { n: 0, count: 0, rate: null },
  decisions: { approved: 0, approvedWithNotes: 0, changesRequested: 0 },
  onBehalf: 0,
  byApproverType: [],
};

function renderTab(search = "") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[`/midia${search}`]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <InsightsTab />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  get.mockImplementation((url: string) => {
    if (url.endsWith("/requests")) return Promise.reject(httpError(400, { message: "Escolha um período de até 366 dias." }));
    return Promise.resolve({ data: url.endsWith("/tasks") ? TASKS : APPROVALS });
  });
});

it("um bloco que falha mostra o motivo e não esconde os outros; a equipe fica na ordem da API", async () => {
  renderTab("?from=2026-09-21&to=2026-12-20&compare=true");
  expect(await screen.findByText("+9 sobre o período anterior")).toBeInTheDocument();
  expect(await screen.findByText("Escolha um período de até 366 dias.")).toBeInTheDocument();
  const tasks = screen.getByRole("region", { name: "Demandas" });
  const names = within(tasks).getAllByText(/de Teste$/).map((n) => n.textContent);
  expect(names).toEqual(["Ana de Teste", "Beto de Teste"]);
  expect(get).toHaveBeenCalledWith("/admin/tenants/me/media/insights/tasks", { params: { from: "2026-09-21", to: "2026-12-20", compare: true } });
});

it("trocar o atalho e ligar a comparação refazem a consulta", async () => {
  renderTab();
  await screen.findByRole("region", { name: "Aprovação" });
  fireEvent.click(screen.getByRole("button", { name: "Este ano" }));
  fireEvent.click(screen.getByRole("switch", { name: "Comparar com o período anterior" }));
  await waitFor(() => {
    const { params } = get.mock.calls[get.mock.calls.length - 1][1];
    expect([params.from.slice(4), params.compare]).toEqual(["-01-01", true]);
  });
});
