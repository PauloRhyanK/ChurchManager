import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import CheckinPage from "./CheckinPage";

const ops = vi.hoisted(() => ({ checkinEvents: vi.fn(), checkinList: vi.fn(), checkinMark: vi.fn(), checkinByMember: vi.fn() }));
const perms = vi.hoisted(() => ({ denied: [] as string[] }));
const face = vi.hoisted(() => ({ manual: false, candidates: [] as string[] }));

vi.mock("../shared/ops-api", () => ({ opsApi: ops }));
vi.mock("@/components/layout/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/features/access/hooks/use-permissions", () => ({ usePermissions: () => ({ can: (m: string) => !perms.denied.includes(m) }) }));
// A câmera não existe no jsdom: o diálogo falso devolve a pessoa como o de verdade.
vi.mock("@/features/members/face", () => ({
  FaceIdentifyDialog: (p: { open: boolean; candidates: string[]; onIdentified: (m: object, i: object) => Promise<void> }) => {
    face.candidates = p.candidates;
    return p.open ? (
      <button onClick={() => void p.onIdentified({ id: "ana", name: "Ana", score: face.manual ? 0 : 0.82 }, { manual: face.manual, confirmed: face.manual })}>
        câmera
      </button>
    ) : null;
  },
}));

const row = (memberId: string, status: string) => ({
  id: `v-${memberId}`, memberId, name: memberId, ministryName: "Mídia", roleName: "Som", status, checkinAt: null, checkoutAt: null,
});

function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <MemoryRouter>
          <CheckinPage />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  perms.denied = [];
  face.manual = false;
  ops.checkinEvents.mockResolvedValue({ date: "2027-01-03", items: [{ id: "ev", name: "Culto", time: "19:00", total: 2, present: 0, checkedOut: 0 }] });
  ops.checkinList.mockResolvedValue({ event: { id: "ev", name: "Culto", date: "2027-01-03", time: "19:00" }, items: [row("ana", "CONFIRMED"), row("beto", "NOT_NOTIFIED")] });
  ops.checkinByMember.mockReset().mockResolvedValue({ ok: true, count: 1, alreadyPresent: false });
});

describe("CheckinPage: rosto", () => {
  it("só procura entre quem tem escala ativa e manda a pontuação uma vez", async () => {
    open();
    const button = await screen.findByRole("button", { name: "Identificar pelo rosto" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.click(screen.getByText("câmera"));
    await waitFor(() => expect(ops.checkinByMember).toHaveBeenCalledTimes(1));
    expect(ops.checkinByMember).toHaveBeenCalledWith("ev", "ana", { score: 0.82, confirmed: false });
    expect(face.candidates).toEqual(["ana"]);
  });

  it("pessoa escolhida pelo nome marca presença sem contar como uso do rosto", async () => {
    face.manual = true;
    open();
    const button = await screen.findByRole("button", { name: "Identificar pelo rosto" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.click(screen.getByText("câmera"));
    await waitFor(() => expect(ops.checkinByMember).toHaveBeenCalledWith("ev", "ana", undefined));
  });

  it("sem permissão para editar Pessoas o rosto fica desligado e a marcação manual continua", async () => {
    perms.denied = ["MEMBERS"];
    open();
    expect(await screen.findByRole("button", { name: /exige permissão para editar Pessoas/ })).toBeDisabled();
    const manual = await screen.findAllByRole("button", { name: "Marcar presença" });
    expect(manual[0]).toBeEnabled();
  });
});
