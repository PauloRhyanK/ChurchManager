import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import GridPage from "./GridPage";

const api = vi.hoisted(() => ({ ministries: vi.fn(), grid: vi.fn() }));
vi.mock("../shared/api", () => ({ schedulesApi: api }));
vi.mock("@/components/layout/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/features/access/hooks/use-permissions", () => ({ usePermissions: () => ({ can: () => true }) }));

const volunteer = (name: string, status: string) => ({ id: name, memberId: name, name, status, warnings: [], autoAssigned: false });

function open(volunteers: ReturnType<typeof volunteer>[]) {
  api.grid.mockResolvedValue({
    ministry: { id: "m", name: "Mídia" },
    settings: { autoConfirm: false },
    rows: [{ roleId: "som", name: "Som", areaName: null, isGeneric: false }],
    events: [
      {
        id: "ev", name: "Culto", date: "2027-01-03", time: "19:00", startsAt: "2027-01-03T22:00:00.000Z",
        worshipServiceId: null, seriesId: null, scheduleId: null, notifiedAt: null,
        cells: { som: { slotId: "s", min: 1, max: 1, volunteers } },
      },
    ],
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/escalas/montar?ministerio=m&eventos=ev"]}>
          <GridPage />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => api.ministries.mockResolvedValue([]));

describe("Montar escala: vaga de quem recusou", () => {
  it("quem recusou não ocupa a vaga: falta gente e dá para escalar outra pessoa", async () => {
    open([volunteer("Ana", "DECLINED")]);
    expect(await screen.findByText("faltam 1")).toBeInTheDocument();
    expect(screen.getByLabelText("Escalar em Som")).toBeInTheDocument();
  });

  it("vaga cheia não oferece escalar mais ninguém", async () => {
    open([volunteer("Ana", "PENDING")]);
    expect(await screen.findByText("Ana")).toBeInTheDocument();
    expect(screen.queryByLabelText("Escalar em Som")).not.toBeInTheDocument();
    expect(screen.queryByText(/faltam/)).not.toBeInTheDocument();
  });
});
