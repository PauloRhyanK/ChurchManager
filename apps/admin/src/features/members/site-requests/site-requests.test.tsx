import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PrivacyTab } from "../profile/PrivacyTab";
import type { MemberDetail } from "../shared/types";
import SiteRequestsPage from "./SiteRequestsPage";
import type { ChangeRequestItem, LinkCandidate, LinkRequestDetail, LinkRequestItem } from "./api";

configure({ asyncUtilTimeout: 8_000 });
vi.setConfig({ testTimeout: 60_000 });

const perms = vi.hoisted(() => ({ level: "EDIT" as "VIEW" | "EDIT" }));
const api = vi.hoisted(() => ({
  summary: vi.fn(), links: vi.fn(), link: vi.fn(), approveLink: vi.fn(), rejectLink: vi.fn(), changes: vi.fn(), approveChange: vi.fn(), rejectChange: vi.fn(),
}));
const members = vi.hoisted(() => ({ consents: vi.fn(), unlinkSiteAccount: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock("sonner", () => ({ toast }));
vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), siteRequestsApi: api }));
vi.mock("../shared/members-api", () => ({ membersApi: members, lookupMembers: vi.fn(async () => []) }));
vi.mock("../face/FaceCard", () => ({ FaceCard: () => null }));
vi.mock("@/components/layout/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/features/access/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: (_: string, level: string) => level === "VIEW" || perms.level === "EDIT" }),
}));

const paged = <T,>(items: T[]) => ({ items, page: 1, limit: 20, total: items.length });
const conflict = (code: string, message: string) =>
  new AxiosError("x", "ERR_BAD_REQUEST", undefined, undefined, { status: 409, data: { code, message } } as AxiosResponse);
const LINK: LinkRequestItem = {
  id: "l1", status: "PENDING", declaredName: "Ana de Teste", tooManyAttempts: true, automatic: false, member: null, verifiedBy: null,
  decisionNote: null, createdAt: "2026-12-26T12:00:00Z", decidedAt: null,
};
const candidate = (over: Partial<LinkCandidate> = {}): LinkCandidate => ({
  reasons: ["CPF"],
  member: { id: "m1", fullName: "Ana de Teste", cpf: "52998224725", birthDate: "1990-05-10", email: "outro@exemplo.org", phone: "27900000000", registrationNumber: 1 },
  compare: { name: "EQUAL", cpf: "EQUAL", birthDate: "EQUAL", email: "DIFFERENT" }, blockers: [], phoneCheckAllowed: true, ...over,
});
const detail = (candidates: LinkCandidate[]): LinkRequestDetail => ({
  id: "l1", status: "PENDING", createdAt: LINK.createdAt, tooManyAttempts: true,
  declared: { fullName: "Ana de Teste", cpf: "52998224725", birthDate: "1990-05-10", accountEmail: "ana@exemplo.org" }, candidates,
});
const CHANGE: ChangeRequestItem = {
  id: "c1", status: "PENDING", field: "cpf", fieldLabel: "CPF", member: { id: "m1", fullName: "Ana de Teste" }, currentValue: null,
  requestedValue: "52998224725", message: null, createdAt: LINK.createdAt, decidedAt: null,
};

function show(ui: ReactNode, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider><MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{ui}</MemoryRouter></TooltipProvider>
    </QueryClientProvider>,
  );
}
const click = (el: Element) => act(async () => void fireEvent.click(el));
const press = async (name: string) => click((await screen.findAllByRole("button", { name }))[0]);
async function choose(label: string, option: string) {
  const trigger = screen.getByLabelText(label);
  await act(async () => void fireEvent.keyDown(trigger, { key: "Enter" }));
  await click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  vi.clearAllMocks();
  perms.level = "EDIT";
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.hasPointerCapture ??= () => false;
  api.summary.mockResolvedValue({ pendingLinks: 1, pendingChanges: 2 });
  api.links.mockResolvedValue(paged([LINK]));
  api.changes.mockResolvedValue(paged([CHANGE]));
  api.approveLink.mockResolvedValue({ ok: true });
  api.rejectLink.mockResolvedValue({ ok: true });
  api.approveChange.mockResolvedValue({ ok: true });
  api.rejectChange.mockResolvedValue({ ok: true });
  members.consents.mockResolvedValue({ items: [] });
  members.unlinkSiteAccount.mockResolvedValue({ ok: true });
});

describe("Pedidos do site", () => {
  it("quem só vê Pessoas não carrega nenhum pedido", () => {
    perms.level = "VIEW";
    show(<SiteRequestsPage />);
    expect(screen.getByText("Você não tem acesso a esta página")).toBeInTheDocument();
    expect(api.links).not.toHaveBeenCalled();
    expect(api.summary).not.toHaveBeenCalled();
  });

  it("aprovar exige escolher a ficha e dizer como conferiu", async () => {
    api.link.mockResolvedValue(detail([candidate()]));
    show(<SiteRequestsPage />);
    await press("Conferir pedido");
    expect(await screen.findByText(/Não use o e-mail nem outro contato informado no pedido/)).toHaveTextContent("muitas tentativas");
    const approve = screen.getByRole("button", { name: "Aprovar e ligar" });
    expect(approve).toBeDisabled();
    await press("Escolher a ficha de Ana de Teste");
    expect(approve).toBeDisabled();
    await choose("Como você conferiu que é a pessoa?", "Documento com foto");
    expect(approve).toBeEnabled();
    await click(approve);
    await waitFor(() => expect(api.approveLink).toHaveBeenCalledWith("l1", { memberId: "m1", verifiedBy: "DOCUMENT", note: null }));
  });

  it("ficha com impedimento não pode ser escolhida, e telefone que não prova nada some das opções", async () => {
    api.link.mockResolvedValue(
      detail([
        candidate({ blockers: [{ code: "MINOR", message: "A ficha é de menor de 18 anos." }] }),
        candidate({ member: { ...candidate().member, id: "m2", fullName: "Bia de Teste" }, phoneCheckAllowed: false }),
      ]),
    );
    show(<SiteRequestsPage />);
    await press("Conferir pedido");
    expect(await screen.findByText("A ficha é de menor de 18 anos.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Escolher a ficha de Ana de Teste" })).toBeDisabled();
    await press("Escolher a ficha de Bia de Teste");
    expect(screen.getByText(/não serve de conferência/)).toBeInTheDocument();
    await act(async () => void fireEvent.keyDown(screen.getByLabelText("Como você conferiu que é a pessoa?"), { key: "Enter" }));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Pessoalmente", "Documento com foto"]);
  });

  it("recusar a ligação pede o motivo; pedido já decidido mostra o aviso da API", async () => {
    api.link.mockResolvedValue(detail([]));
    api.rejectLink.mockRejectedValueOnce(conflict("ALREADY_DECIDED", "Este pedido já foi decidido."));
    show(<SiteRequestsPage />);
    await press("Conferir pedido");
    await press("Recusar");
    const go = screen.getByRole("button", { name: "Recusar pedido" });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motivo da recusa"), { target: { value: "  Não reconhecemos  " } });
    await click(go);
    expect(await screen.findByRole("alert")).toHaveTextContent("Este pedido já foi decidido.");
    expect(api.rejectLink).toHaveBeenCalledWith("l1", "Não reconhecemos");
  });

  it("correção: mostra o atual e o pedido, e CPF em outra ficha leva a Duplicados", async () => {
    api.approveChange.mockRejectedValueOnce(conflict("CPF_IN_USE", "Este CPF já está em outra ficha."));
    show(<SiteRequestsPage />, "/?aba=correcoes");
    expect((await screen.findAllByText("529.982.247-25")).length).toBeGreaterThan(0);
    await press("Aprovar correção");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("de “Vazio” para “529.982.247-25”");
    await click(within(dialog).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0][0]).toContain("já está em outra ficha");
    expect(toast.error.mock.calls[0][1].action.label).toBe("Abrir Duplicados");
    expect(api.changes.mock.calls.length).toBeGreaterThan(1);
  });

  it("recusar correção avisa que a pessoa vai ler o texto", async () => {
    show(<SiteRequestsPage />, "/?aba=correcoes");
    await press("Recusar correção");
    expect(await screen.findByText("A pessoa vai ler este texto.")).toBeInTheDocument();
    await press("Recusar");
    expect(await screen.findByText("Escreva a mensagem.")).toBeInTheDocument();
    expect(api.rejectChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Mensagem para a pessoa"), { target: { value: "Traga um documento." } });
    await press("Recusar");
    await waitFor(() => expect(api.rejectChange).toHaveBeenCalledWith("c1", "Traga um documento."));
  });
});

describe("Conta do site na ficha", () => {
  const member = (linked: boolean) =>
    ({ id: "m1", fullName: "Ana", linkedUser: null, siteAccount: { linked, linkedAt: linked ? "2026-12-26T12:00:00Z" : null } }) as unknown as MemberDetail;

  it("desligar pede o motivo", async () => {
    show(<PrivacyTab member={member(true)} canEdit />);
    expect(screen.getByText(/Ligada desde 26\/12\/2026/)).toBeInTheDocument();
    await press("Desligar");
    const reason = await screen.findByLabelText("Motivo");
    await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desligar" }));
    expect(await screen.findByText("Informe o motivo.")).toBeInTheDocument();
    fireEvent.change(reason, { target: { value: "A pessoa pediu" } });
    await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desligar" }));
    await waitFor(() => expect(members.unlinkSiteAccount).toHaveBeenCalledWith("m1", "A pessoa pediu"));
  });

  it("sem conta ou sem poder editar, não há o que desligar", () => {
    const { unmount } = show(<PrivacyTab member={member(false)} canEdit />);
    expect(screen.queryByRole("button", { name: "Desligar" })).not.toBeInTheDocument();
    unmount();
    show(<PrivacyTab member={member(true)} canEdit={false} />);
    expect(screen.queryByRole("button", { name: "Desligar" })).not.toBeInTheDocument();
  });
});
