import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, expect, it, vi } from "vitest";
import { httpError, renderMediaRoutesAt } from "../../settings/test-utils";
import type { Album, AlbumPhoto } from "../types";
import type { MatchItem, Recognition } from "./types";

const perms = vi.hoisted(() => ({ modules: {} as Record<string, "VIEW" | "EDIT" | null> }));
const photosApi = vi.hoisted(() => ({ get: vi.fn(), photos: vi.fn(), batch: vi.fn(), list: vi.fn() }));
const api = vi.hoisted(() => ({
  engine: vi.fn(),
  term: vi.fn(),
  lookup: vi.fn(),
  enrollments: vi.fn(),
  enroll: vi.fn(),
  replacePhoto: vi.fn(),
  revoke: vi.fn(),
  recognition: vi.fn(),
  retry: vi.fn(),
  purge: vi.fn(),
  people: vi.fn(),
  matches: vi.fn(),
  decide: vi.fn(),
  faces: vi.fn(),
  tag: vi.fn(),
  untag: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("../../upload/useMediaUpload", () => ({
  useMediaUpload: () => ({ items: [], busy: false, add: vi.fn(), cancel: vi.fn(), retry: vi.fn(), clearFinished: vi.fn(), online: true }),
}));
vi.mock("../api", async (orig) => ({ ...(await orig<typeof import("../api")>()), photosApi }));
vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), facesApi: api }));
vi.mock("../offer/api", () => ({ offerApi: { pendingEnrollments: async () => ({ items: [], total: 0, page: 1, limit: 1 }) } }));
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

const album = (over: Partial<Album> = {}): Album => ({
  id: "a1",
  title: "Culto de domingo",
  date: "2026-12-20",
  source: null,
  status: "READY",
  displayState: "READY",
  coverUrl: null,
  counts: { photos: 3, uploading: 0, processing: 0, failed: 0, highlights: 0, excluded: 0 },
  uploadsClosedAt: null,
  readyAt: null,
  closesAt: null,
  closedAt: null,
  closeStats: null,
  recognition: { status: "DONE", people: 2, pending: 3 },
  freeRelease: false,
  offer: null,
  createdBy: null,
  createdAt: "2026-12-20T12:00:00.000Z",
  permissions: { canUpload: false, canCurate: false, canExclude: false, canDeletePhotos: false, canSettleRemovals: false, canPublish: false, canClose: true },
  ...over,
});
const photo = (id: string, over: Partial<AlbumPhoto> = {}) =>
  ({
    id,
    highlight: false,
    excluded: false,
    excludeReason: null,
    autoExcluded: false,
    faces: 1,
    people: 0,
    watermarkUrl: null,
    asset: { id: `as-${id}`, title: `Foto ${id}`, originalName: `${id}.jpg`, status: "ACTIVE", urls: { thumb: null, web: `https://img.test/${id}.jpg` } },
    ...over,
  }) as AlbumPhoto;
const recognition = (over: Partial<Recognition> = {}): Recognition => ({
  status: "DONE",
  engine: "fake",
  photos: { total: 3, indexed: 3, failed: 0 },
  faces: { indexed: 4, minorsSkipped: 0 },
  members: { total: 2, searched: 2 },
  people: 2,
  pending: 3,
  autoExcluded: 0,
  engineCalls: 5,
  startedAt: "2026-12-20T12:00:00.000Z",
  finishedAt: "2026-12-20T12:01:00.000Z",
  indexExpiresAt: "2027-02-18T12:00:00.000Z",
  purgedAt: null,
  purgeReason: null,
  ...over,
});
const match = (id: string, memberId: string, name: string, conflictWith: MatchItem["conflictWith"] = []): MatchItem => ({
  id,
  status: "PENDING",
  source: "ENGINE",
  similarityBand: "MEDIUM",
  member: { id: memberId, name, referenceUrl: null },
  photo: { id: `p-${id}`, webUrl: `https://img.test/${id}.jpg`, width: 1600, height: 1000 },
  face: { id: `f-${id}`, box: { left: 0.4, top: 0.4, width: 0.1, height: 0.2 } },
  conflictWith,
});
const paged = <T,>(items: T[]) => ({ items, total: items.length, page: 1, limit: 100 });
const person = (id: string, name: string, over = {}) => ({ id, name, photoUrl: null, isMinor: false, hasBirthDate: true, enrollmentStatus: null, ...over });
const press = (k: string) => act(() => void fireEvent.keyDown(window, { key: k }));

let pending: MatchItem[];
beforeEach(() => {
  vi.clearAllMocks();
  // O jsdom não tem as duas.
  URL.createObjectURL = vi.fn(() => "blob:rosto");
  URL.revokeObjectURL = vi.fn();
  perms.modules = { MEDIA_PHOTOS: "EDIT", MEDIA_ADMIN: "EDIT" };
  pending = [
    match("1", "m1", "Ana Exemplo"),
    match("2", "m1", "Ana Exemplo"),
    match("3", "m2", "Bia Exemplo", [{ id: "9", member: { id: "m3", name: "Caio Exemplo" } }]),
  ];
  photosApi.get.mockResolvedValue(album());
  photosApi.photos.mockResolvedValue(paged([photo("p1", { people: 2 }), photo("p2")]));
  api.engine.mockResolvedValue({ engine: "fake", enabled: true });
  api.term.mockResolvedValue({ version: "1", text: "Texto do termo." });
  api.lookup.mockResolvedValue([
    person("m1", "Ana Exemplo"),
    person("m4", "Davi Exemplo", { isMinor: true }),
    person("m5", "Eva Exemplo", { hasBirthDate: false }),
  ]);
  api.enrollments.mockResolvedValue(paged([]));
  api.recognition.mockResolvedValue(recognition());
  api.people.mockResolvedValue([
    { member: { id: "m1", name: "Ana Exemplo", referenceUrl: null }, confirmed: 1, pending: 2 },
    { member: { id: "m2", name: "Bia Exemplo", referenceUrl: null }, confirmed: 0, pending: 1 },
  ]);
  api.matches.mockImplementation(async (_a: string, q: { status: string; memberId?: string }) =>
    paged(q.status === "PENDING" ? pending.filter((m) => !q.memberId || m.member.id === q.memberId) : [match("7", "m1", "Ana Exemplo")]),
  );
  api.decide.mockImplementation(async (_a: string, ids: string[]) => {
    pending = pending.filter((m) => !ids.includes(m.id));
    return { updated: ids.length };
  });
  api.faces.mockResolvedValue({
    faces: [
      { id: "f1", box: { left: 0.1, top: 0.1, width: 0.1, height: 0.1 }, minor: false, people: [] },
      { id: "f2", box: { left: 0.5, top: 0.1, width: 0.1, height: 0.1 }, minor: true, people: [] },
    ],
    others: [{ id: "t1", status: "CONFIRMED", source: "MANUAL", member: { id: "m2", name: "Bia Exemplo" } }],
  });
  api.tag.mockResolvedValue({ id: "t2", status: "CONFIRMED", source: "MANUAL", member: { id: "m1", name: "Ana Exemplo" } });
  api.untag.mockResolvedValue({ id: "t1" });
});

it("conferência: S confirma, espaço pula, N recusa, e o conflito mostra a outra pessoa", async () => {
  renderMediaRoutesAt("/fotos/a1?aba=pessoas");
  await screen.findByText(/Ana Exemplo · 2 fotos a conferir/);
  expect(screen.getByText("Semelhança média")).toBeInTheDocument();
  press("s");
  await waitFor(() => expect(api.decide).toHaveBeenLastCalledWith("a1", ["1"], "CONFIRM"));
  await screen.findByText(/Ana Exemplo · 1 foto a conferir/);
  press(" ");
  await screen.findByText(/Bia Exemplo · 1 foto a conferir/);
  expect(screen.getByText("Também sugerido para Caio Exemplo")).toBeInTheDocument();
  press("n");
  await waitFor(() => expect(api.decide).toHaveBeenLastCalledWith("a1", ["3"], "REJECT"));
  await screen.findByText(/Ana Exemplo · 1 foto a conferir/);
});

it("confirmar todas manda só as da pessoa; 409 recarrega a lista sem erro na tela", async () => {
  api.decide.mockRejectedValueOnce(httpError(409, { message: "Alguma ligação já foi respondida." }));
  renderMediaRoutesAt("/fotos/a1?aba=pessoas");
  await screen.findByText(/Ana Exemplo · 2 fotos/);
  const calls = api.matches.mock.calls.length;
  press("s");
  await waitFor(() => expect(api.matches.mock.calls.length).toBeGreaterThan(calls));
  expect(screen.queryByText(/já foi respondida/)).toBeNull();
  await screen.findByText(/Ana Exemplo · 2 fotos/);
  fireEvent.click(screen.getByRole("button", { name: "Confirmar todas" }));
  await waitFor(() => expect(api.decide).toHaveBeenLastCalledWith("a1", ["1", "2"], "CONFIRM"));
  await screen.findByText(/Bia Exemplo · 1 foto a conferir/);
});

it("andamento, tentar de novo e apagar o índice só para a coordenação", async () => {
  api.recognition.mockResolvedValue(recognition({ status: "FAILED", photos: { total: 3, indexed: 1, failed: 2 } }));
  api.retry.mockResolvedValue(recognition());
  api.purge.mockResolvedValue(recognition({ status: "PURGED" }));
  perms.modules = { MEDIA_PHOTOS: "EDIT" };
  const { unmount } = renderMediaRoutesAt("/fotos/a1?aba=pessoas");
  fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));
  await waitFor(() => expect(api.retry).toHaveBeenCalledWith("a1"));
  expect(screen.queryByRole("button", { name: /Apagar índice agora/ })).toBeNull();
  unmount();
  perms.modules = { MEDIA_ADMIN: "EDIT" };
  renderMediaRoutesAt("/fotos/a1?aba=pessoas");
  fireEvent.click(await screen.findByRole("button", { name: /Apagar índice agora/ }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Apagar" }));
  await waitFor(() => expect(api.purge).toHaveBeenCalledWith("a1"));
});

it("lendo as fotos: a faixa mostra o andamento; sem reconhecimento, diz quando começa", async () => {
  photosApi.get.mockResolvedValue(album({ displayState: "RECOGNIZING", recognition: { status: "INDEXING", people: 0, pending: 0 } }));
  api.recognition.mockResolvedValue(recognition({ status: "INDEXING", photos: { total: 368, indexed: 320, failed: 0 } }));
  const { unmount } = renderMediaRoutesAt("/fotos/a1?aba=pessoas");
  await screen.findByText("Lendo as fotos 320 de 368");
  expect(screen.getByText("Reconhecendo")).toBeInTheDocument();
  unmount();
  photosApi.get.mockResolvedValue(album({ status: "CURATION", displayState: "CURATION", recognition: null }));
  api.recognition.mockResolvedValue(null);
  renderMediaRoutesAt("/fotos/a1?aba=pessoas");
  await screen.findByText("O reconhecimento começa quando a curadoria é concluída.");
});

it("encontradas: abrir a pessoa mostra as fotos dela, com tirar desta foto", async () => {
  renderMediaRoutesAt("/fotos/a1?aba=pessoas");
  fireEvent.click(await screen.findByRole("button", { name: /Ana Exemplo.*1 foto/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Tirar desta foto" }));
  await waitFor(() => expect(api.untag).toHaveBeenCalledWith("a1", "p-7", "7"));
});

it("visualizador: R mostra as caixas; clicar numa caixa pergunta quem é e marca com o rosto", async () => {
  renderMediaRoutesAt("/fotos/a1?aba=curadoria");
  await screen.findByRole("img", { name: "2 pessoas" });
  fireEvent.click((await screen.findAllByRole("button", { name: "Abrir" }))[0]);
  expect(api.faces).not.toHaveBeenCalled();
  press("r");
  fireEvent.load(await screen.findByRole("img", { name: "Foto p1" }));
  await screen.findByRole("button", { name: "Menor de idade" });
  fireEvent.click(screen.getByRole("button", { name: "Rosto sem nome" }));
  fireEvent.click(await screen.findByRole("option", { name: /Ana Exemplo/ }));
  await waitFor(() => expect(api.tag).toHaveBeenCalledWith("a1", "p1", { memberId: "m1", faceId: "f1" }));
  fireEvent.click(screen.getByRole("button", { name: "Tirar Bia Exemplo desta foto" }));
  await waitFor(() => expect(api.untag).toHaveBeenCalledWith("a1", "p1", "t1"));
});

it("motor desligado: a página Pessoas mostra só o aviso", async () => {
  api.engine.mockResolvedValue({ engine: "off", enabled: false });
  renderMediaRoutesAt("/fotos/pessoas");
  await screen.findByText("Reconhecimento desligado neste ambiente");
  expect(screen.queryByRole("button", { name: /Cadastrar rosto/ })).toBeNull();
  expect(api.enrollments).not.toHaveBeenCalled();
});

it("cadastrar rosto: menor não dá para escolher, sem data pede a data, e a recusa da foto fica no passo 3", async () => {
  api.enroll.mockRejectedValueOnce(httpError(422, { code: "BLURRY", message: "A foto está tremida." }));
  renderMediaRoutesAt("/fotos/pessoas");
  fireEvent.click(await screen.findByRole("button", { name: /Cadastrar rosto/ }));
  expect(await screen.findByRole("option", { name: /Davi Exemplo.*Menor de 18/ })).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(screen.getByRole("option", { name: /Eva Exemplo/ }));
  const next = () => screen.getByRole("button", { name: "Continuar" });
  expect(next()).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Data de nascimento"), { target: { value: "1990-05-01" } });
  fireEvent.click(next());
  await screen.findByText("Texto do termo.");
  expect(next()).toBeDisabled();
  fireEvent.click(screen.getByRole("radio", { name: "Presencial" }));
  fireEvent.click(next());
  const file = new File(["x"], "rosto.jpg", { type: "image/jpeg" });
  fireEvent.change(await screen.findByLabelText("Arquivo da foto"), { target: { files: [file] } });
  fireEvent.click(await screen.findByRole("button", { name: "Cadastrar" }));
  await screen.findByText("A foto está tremida.");
  expect(api.enroll).toHaveBeenCalledWith({ memberId: "m5", method: "IN_PERSON", birthDate: "1990-05-01", file });
  api.enroll.mockRejectedValueOnce(httpError(409, { message: "Esta pessoa já tem rosto cadastrado." }));
  fireEvent.click(screen.getByRole("button", { name: "Cadastrar" }));
  await screen.findByText("Esta pessoa já tem rosto cadastrado.");
  expect(screen.getByRole("option", { name: /Ana Exemplo/ })).toBeInTheDocument();
});

it("revogar é só da coordenação, exige motivo e avisa o que se perde", async () => {
  const row = {
    id: "e1",
    member: { id: "m1", name: "Ana Exemplo", photoUrl: null },
    source: "PANEL",
    status: "ACTIVE",
    referenceUrl: null,
    consent: null,
    capturedBy: null,
    createdAt: "2026-12-20T12:00:00.000Z",
    updatedAt: "2026-12-20T12:00:00.000Z",
  };
  api.enrollments.mockResolvedValue(paged([row]));
  api.revoke.mockResolvedValue(undefined);
  perms.modules = { MEDIA_PHOTOS: "EDIT" };
  const { unmount } = renderMediaRoutesAt("/fotos/pessoas");
  expect((await screen.findAllByRole("button", { name: "Trocar a foto" })).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Revogar" })).toBeNull();
  unmount();
  perms.modules = { MEDIA_ADMIN: "EDIT" };
  renderMediaRoutesAt("/fotos/pessoas");
  fireEvent.click((await screen.findAllByRole("button", { name: "Revogar" }))[0]);
  const sheet = within(await screen.findByRole("dialog"));
  expect(sheet.getByText(/Não tem volta/)).toBeInTheDocument();
  fireEvent.click(sheet.getByRole("button", { name: "Revogar" }));
  await sheet.findByText("Informe o motivo.");
  expect(api.revoke).not.toHaveBeenCalled();
  fireEvent.change(sheet.getByLabelText(/Motivo/), { target: { value: "Pediu para sair" } });
  fireEvent.click(sheet.getByRole("button", { name: "Revogar" }));
  await waitFor(() => expect(api.revoke).toHaveBeenCalledWith("e1", "Pediu para sair"));
});

it("com um diálogo aberto, os atalhos da conferência não respondem por trás dele", async () => {
  renderMediaRoutesAt("/fotos/a1?aba=pessoas");
  await screen.findByText(/Ana Exemplo · 2 fotos a conferir/);
  fireEvent.click(screen.getByRole("button", { name: /Apagar índice agora/ }));
  await screen.findByRole("alertdialog");
  press("s");
  press("n");
  await act(async () => {});
  expect(api.decide).not.toHaveBeenCalled();
});

it("ligação recusada pela API: a frase dela aparece, porque diz o que fazer", async () => {
  api.decide.mockRejectedValueOnce(httpError(409, { message: "Este rosto já está confirmado para Caio Exemplo. Tire a marcação antes." }));
  renderMediaRoutesAt("/fotos/a1?aba=pessoas");
  await screen.findByText(/Ana Exemplo · 2 fotos a conferir/);
  press("s");
  await waitFor(() => expect(toast.info).toHaveBeenCalledWith("Este rosto já está confirmado para Caio Exemplo. Tire a marcação antes."));
});

it("trocar de pessoa no cadastro apaga a autorização e a foto da anterior", async () => {
  api.lookup.mockResolvedValue([person("m1", "Ana Exemplo"), person("m6", "Gil Exemplo")]);
  renderMediaRoutesAt("/fotos/pessoas");
  fireEvent.click(await screen.findByRole("button", { name: /Cadastrar rosto/ }));
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  fireEvent.click(await screen.findByRole("option", { name: /Ana Exemplo/ }));
  click("Continuar");
  await screen.findByText("Texto do termo.");
  fireEvent.click(screen.getByRole("radio", { name: "Presencial" }));
  click("Continuar");
  fireEvent.change(await screen.findByLabelText("Arquivo da foto"), { target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Cadastrar" })).toBeEnabled());
  click("Voltar");
  click("Voltar");
  fireEvent.click(await screen.findByRole("option", { name: /Gil Exemplo/ }));
  click("Continuar");
  await screen.findByText("Texto do termo.");
  expect(screen.getByRole("radio", { name: "Presencial" })).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
  fireEvent.click(screen.getByRole("radio", { name: "Presencial" }));
  click("Continuar");
  expect(await screen.findByRole("button", { name: "Cadastrar" })).toBeDisabled();
});
