import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { httpError, renderMediaRoutesAt } from "../test-utils";
import type { Rule } from "./types";

const perms = vi.hoisted(() => ({ level: "EDIT" }));
const rules = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), reorder: vi.fn(), preview: vi.fn(), runs: vi.fn() }));

vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), rulesApi: rules }));
vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  mediaSettingsApi: { team: vi.fn().mockResolvedValue([{ id: "u1", name: "Léo", email: "leo@exemplo.org" }]), pieceTypes: vi.fn().mockResolvedValue([]) },
}));
vi.mock("@/features/church/api/church-api", () => ({ fetchMinistries: vi.fn().mockResolvedValue([]) }));
vi.mock("@/features/events/api/tenant-events-api", () => ({ fetchEvents: vi.fn().mockResolvedValue([]) }));
vi.mock("@/components/layout/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/features/access/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: (module: string, level: string) => module === "MEDIA_ADMIN" && (level === "VIEW" || perms.level === "EDIT") }),
}));

const RULE: Rule = {
  id: "r1",
  name: "Vídeo vai para o Léo",
  trigger: "TASK_CREATED",
  toStatus: null,
  staleStatus: null,
  days: null,
  daysBefore: null,
  pieceTypes: [],
  channels: [],
  ministries: [],
  urgentOnly: false,
  action: "ASSIGN",
  assignUser: { id: "u1", name: "Léo", inTeam: true },
  overwrite: false,
  checklistItems: [],
  notifyTo: [],
  notifyEmails: [],
  message: null,
  active: false,
  disabledReason: "A pessoa saiu da equipe.",
  sortOrder: 1000,
  lastRunAt: null,
  runsLast30Days: 0,
  createdAt: "2026-12-20T15:10:00.000Z",
};
const RUN = { id: "x1", rule: { id: "r1", name: RULE.name }, task: { id: "t1", number: null, title: null }, outcome: "APPLIED", detail: null, createdAt: "2026-12-20T15:10:00.000Z" };

beforeEach(() => {
  vi.clearAllMocks();
  perms.level = "EDIT";
  rules.list.mockResolvedValue([RULE]);
  rules.runs.mockResolvedValue({ items: [RUN], page: 1, limit: 10, total: 1 });
});

it("só com VIEW: a frase e o motivo, sem nenhuma ação", async () => {
  perms.level = "VIEW";
  renderMediaRoutesAt("/configuracoes?aba=regras");
  expect(await screen.findByText(/Desligada pelo sistema: A pessoa saiu da equipe\./)).toBeInTheDocument();
  expect((await screen.findAllByText("Demanda apagada")).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Nova regra" })).not.toBeInTheDocument();
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Arrastar|Editar|Apagar/ })).not.toBeInTheDocument();
});

it("ligar de volta manda só `active`", async () => {
  rules.update.mockResolvedValue({ ...RULE, active: true });
  renderMediaRoutesAt("/configuracoes?aba=regras");
  fireEvent.click(await screen.findByRole("switch", { name: `Ligar ${RULE.name}` }));
  await waitFor(() => expect(rules.update).toHaveBeenCalledWith("r1", { active: true }));
});

it("lista vazia oferece os modelos; a prévia e a criação levam o mesmo corpo, e a recusa fica no formulário", async () => {
  rules.list.mockResolvedValue([]);
  rules.preview.mockResolvedValue({ matchingNow: 1, sample: [{ id: "t1", number: 7, title: "Arte urgente" }] });
  rules.create.mockRejectedValue(httpError(422, { message: "A igreja já tem 30 regras." }));
  renderMediaRoutesAt("/configuracoes?aba=regras");
  const name = "Avisar a coordenação quando nascer uma demanda urgente";
  fireEvent.click(await screen.findByRole("button", { name: `Usar este: ${name}` }));
  const sheet = await screen.findByRole("dialog");
  const body = { name, trigger: "TASK_CREATED", action: "NOTIFY", urgentOnly: true, notifyTo: ["COORDINATION"] };
  fireEvent.click(within(sheet).getByRole("button", { name: "Ver em quais demandas valeria" }));
  expect(await within(sheet).findByText("#7 · Arte urgente")).toBeInTheDocument();
  expect(rules.preview).toHaveBeenCalledWith(body);
  // Mudou a regra: a prévia antiga não vale mais.
  fireEvent.click(within(sheet).getByRole("switch", { name: "Só urgentes" }));
  await waitFor(() => expect(within(sheet).queryByText("#7 · Arte urgente")).not.toBeInTheDocument());
  fireEvent.click(within(sheet).getByRole("switch", { name: "Só urgentes" }));
  fireEvent.click(within(sheet).getByRole("button", { name: "Salvar" }));
  expect(await within(sheet).findByText("A igreja já tem 30 regras.")).toBeInTheDocument();
  expect(rules.create).toHaveBeenCalledWith(body);
});

it("trocar para um gatilho por tempo deixa só o aviso", async () => {
  rules.list.mockResolvedValue([]);
  renderMediaRoutesAt("/configuracoes?aba=regras");
  fireEvent.click(await screen.findByRole("button", { name: "Nova regra" }));
  const sheet = await screen.findByRole("dialog");
  fireEvent.change(within(sheet).getByLabelText("Acontecimento"), { target: { value: "TASK_STALE" } });
  const action = within(sheet).getByLabelText("O que fazer");
  expect([within(action).getAllByRole("option").map((o) => o.textContent), (action as HTMLSelectElement).value]).toEqual([["Avisar por e-mail"], "NOTIFY"]);
});

it("filtro apagado continua marcado: editar a regra não a amplia", async () => {
  rules.list.mockResolvedValue([
    { ...RULE, ministries: [{ id: "m9", name: "Ministério removido" }], pieceTypes: [{ id: "p9", name: "Tipo removido", active: false }] },
  ]);
  rules.update.mockResolvedValue(RULE);
  renderMediaRoutesAt("/configuracoes?aba=regras");
  fireEvent.click(await screen.findByRole("button", { name: `Editar ${RULE.name}` }));
  const sheet = await screen.findByRole("dialog");
  expect(await within(sheet).findByRole("checkbox", { name: "Ministério removido" })).toBeChecked();
  expect(within(sheet).getByRole("checkbox", { name: /Tipo removido/ })).toBeChecked();
  fireEvent.change(within(sheet).getByLabelText("Nome da regra"), { target: { value: "Novo nome" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(rules.update).toHaveBeenCalledWith("r1", expect.objectContaining({ name: "Novo nome", ministryIds: ["m9"], pieceTypeIds: ["p9"] })));
});
