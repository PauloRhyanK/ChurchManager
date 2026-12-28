import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, expect, it, vi } from "vitest";
import { httpError, renderMediaRoutesAt } from "../../settings/test-utils";
import type { Album, AlbumPhoto } from "../types";
import type { AlbumOfferSummary, PackageRow } from "./types";

const perms = vi.hoisted(() => ({ modules: {} as Record<string, "VIEW" | "EDIT" | null> }));
const photosApi = vi.hoisted(() => ({ get: vi.fn(), photos: vi.fn(), batch: vi.fn(), list: vi.fn() }));
const facesApi = vi.hoisted(() => ({ engine: vi.fn(), enrollments: vi.fn() }));
const api = vi.hoisted(() => ({
  publish: vi.fn(),
  setFree: vi.fn(),
  summary: vi.fn(),
  packages: vi.fn(),
  courtesy: vi.fn(),
  resendNotice: vi.fn(),
  pendingEnrollments: vi.fn(),
  approveEnrollment: vi.fn(),
  rejectEnrollment: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("../../upload/useMediaUpload", () => ({
  useMediaUpload: () => ({ items: [], busy: false, add: vi.fn(), cancel: vi.fn(), retry: vi.fn(), clearFinished: vi.fn(), online: true }),
}));
vi.mock("../api", async (orig) => ({ ...(await orig<typeof import("../api")>()), photosApi }));
vi.mock("../faces/api", async (orig) => ({ ...(await orig<typeof import("../faces/api")>()), facesApi }));
vi.mock("./api", () => ({ offerApi: api }));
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

const NOTHING = { canUpload: false, canCurate: false, canExclude: false, canDeletePhotos: false, canSettleRemovals: false, canPublish: false, canClose: false };
const album = (over: Partial<Album> = {}): Album => ({
  id: "a1",
  title: "Culto de domingo",
  date: "2026-12-20",
  source: null,
  status: "PUBLISHED",
  displayState: "PUBLISHED",
  coverUrl: null,
  counts: { photos: 3, uploading: 0, processing: 0, failed: 0, highlights: 0, excluded: 0 },
  uploadsClosedAt: null,
  readyAt: null,
  closesAt: "2027-02-18T15:00:00.000Z",
  closedAt: null,
  closeStats: null,
  recognition: { status: "DONE", people: 2, pending: 3 },
  freeRelease: false,
  offer: { packages: 2, viewed: 1, released: 1, removalRequests: 0 },
  createdBy: null,
  createdAt: "2026-12-20T12:00:00.000Z",
  permissions: { ...NOTHING, canExclude: true, canDeletePhotos: true, canSettleRemovals: true, canClose: true },
  ...over,
});
const summary = (over: Partial<AlbumOfferSummary> = {}): AlbumOfferSummary => ({
  people: 5,
  toNotify: 4,
  packages: 2,
  viewed: 1,
  released: { PAID: 1, FREE_ALBUM: 0, COURTESY: 0 },
  removalRequests: 0,
  duplicatePayments: 0,
  undelivered: 0,
  refunded: 0,
  totalCents: 2500,
  ...over,
});
const row = (over: Partial<PackageRow> = {}): PackageRow => ({
  id: "k1",
  member: { id: "m1", name: "Pessoa Um" },
  photos: 7,
  status: "OFFERED",
  releaseReason: null,
  date: "2026-12-21T12:00:00.000Z",
  noticeSentAt: null,
  firstViewedAt: null,
  payment: null,
  ...over,
});
const paged = <T,>(items: T[]) => ({ items, total: items.length, page: 1, limit: 20 });

beforeEach(() => {
  vi.clearAllMocks();
  perms.modules = { MEDIA_PHOTOS: "EDIT", MEDIA_ADMIN: "EDIT" };
  photosApi.get.mockResolvedValue(album());
  photosApi.photos.mockResolvedValue(paged([]));
  facesApi.engine.mockResolvedValue({ engine: "fake", enabled: true });
  facesApi.enrollments.mockResolvedValue(paged([]));
  api.summary.mockResolvedValue(summary());
  api.packages.mockResolvedValue(
    paged([
      row(),
      row({ id: "k2", member: { id: "m2", name: "Pessoa Dois" }, status: "RELEASED", releaseReason: "PAID", payment: { state: "PAID", duplicate: true, amountCents: 2500 } }),
    ]),
  );
  api.pendingEnrollments.mockResolvedValue(paged([]));
});

const ready = () =>
  album({ status: "READY", displayState: "READY", offer: null, permissions: { ...NOTHING, canPublish: true, canClose: true } });

it("publicar: diz quem será avisado, o que falta conferir e o prazo, e só publica ao confirmar", async () => {
  photosApi.get.mockResolvedValue(ready());
  api.publish.mockResolvedValue(album());
  renderMediaRoutesAt("/fotos/a1");
  expect(screen.queryByRole("tab", { name: "Oferta" })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Publicar" }));
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByText("4 de 5 pessoas recebem o aviso por e-mail");
  expect(dialog).toHaveTextContent("3 ligações ainda esperam conferência");
  expect(dialog).toHaveTextContent("Oferta até 18/02/2027");
  expect(api.publish).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Publicar" }));
  await waitFor(() => expect(api.publish).toHaveBeenCalledWith("a1"));
  expect(api.setFree).not.toHaveBeenCalled();
});

it("publicar sem custo: marca antes de publicar, para ninguém ser cobrado; recusa aparece", async () => {
  photosApi.get.mockResolvedValue(ready());
  const order: string[] = [];
  api.setFree.mockImplementation(async () => void order.push("free"));
  api.publish.mockImplementation(async () => {
    order.push("publish");
    throw httpError(409, { message: "O reconhecimento ainda está rodando." });
  });
  renderMediaRoutesAt("/fotos/a1");
  fireEvent.click(await screen.findByRole("button", { name: "Publicar" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("switch", { name: "Álbum sem custo" }));
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "Publicar" })).toBeEnabled());
  fireEvent.click(within(dialog).getByRole("button", { name: "Publicar" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O reconhecimento ainda está rodando."));
  expect(order).toEqual(["free", "publish"]);
});

it("oferta: a coordenação vê o dinheiro e os avisos; a equipe das fotos, não", async () => {
  api.summary.mockResolvedValue(summary({ removalRequests: 1, duplicatePayments: 1, undelivered: 1, refunded: 2 }));
  const view = renderMediaRoutesAt("/fotos/a1?aba=oferta");
  expect(await screen.findByText("Total")).toBeInTheDocument();
  expect((await screen.findAllByText(/25,00/)).length).toBeGreaterThan(0);
  expect(await screen.findByText("1 pedido de retirada de foto")).toBeInTheDocument();
  expect(screen.getByText("1 pagamento em dobro")).toBeInTheDocument();
  expect(screen.getByText("1 pagamento sem foto para entregar: devolva o valor")).toBeInTheDocument();
  expect(screen.getByText("2 contribuições devolvidas")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Ver fotos" })).toHaveAttribute("href", expect.stringContaining("filtro=removalRequested"));
  view.unmount();

  perms.modules = { MEDIA_PHOTOS: "EDIT" };
  const { totalCents: _omit, ...withoutTotal } = summary();
  api.summary.mockResolvedValue(withoutTotal);
  api.packages.mockResolvedValue(paged([row({ payment: { state: "PENDING", duplicate: false } })]));
  renderMediaRoutesAt("/fotos/a1?aba=oferta");
  expect((await screen.findAllByRole("button", { name: "Reenviar o aviso" })).length).toBeGreaterThan(0);
  expect(screen.queryByText("Total")).toBeNull();
  expect(screen.queryByText("Valor")).toBeNull();
  expect(screen.queryByRole("button", { name: "Liberar por cortesia" })).toBeNull();
  expect(screen.queryByRole("switch", { name: "Álbum sem custo" })).toBeNull();
});

it("cortesia pede o motivo; sem custo diz quantos pacotes libera", async () => {
  api.courtesy.mockResolvedValue(row({ status: "RELEASED" }));
  api.setFree.mockResolvedValue(album({ freeRelease: true }));
  renderMediaRoutesAt("/fotos/a1?aba=oferta");
  fireEvent.click((await screen.findAllByRole("button", { name: "Liberar por cortesia" }))[0]);
  const sheet = await screen.findByRole("dialog");
  fireEvent.click(within(sheet).getByRole("button", { name: "Liberar" }));
  await within(sheet).findByText("Informe o motivo.");
  expect(api.courtesy).not.toHaveBeenCalled();
  fireEvent.change(within(sheet).getByLabelText("Motivo"), { target: { value: "Família do batismo" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "Liberar" }));
  await waitFor(() => expect(api.courtesy).toHaveBeenCalledWith("a1", "k1", "Família do batismo"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  api.packages.mockResolvedValue({ ...paged([row()]), total: 12 });
  fireEvent.click(screen.getByRole("switch", { name: "Álbum sem custo" }));
  const confirm = await screen.findByRole("alertdialog");
  await within(confirm).findByText(/12 pacotes serão liberados agora/);
  expect(api.setFree).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole("button", { name: "Liberar sem custo" }));
  await waitFor(() => expect(api.setFree).toHaveBeenCalledWith("a1", true));
});

it("álbum publicado: dá para tirar da oferta e ver quem pediu; destaque não, e apagar só a coordenação", async () => {
  photosApi.photos.mockResolvedValue(
    paged([
      {
        id: "p1", highlight: false, excluded: true, excludeReason: "OTHER", autoExcluded: false, faces: 0, people: 0, curatedBy: null, curatedAt: null, watermarkUrl: null,
        removalRequest: { at: "2026-12-22T12:00:00.000Z", by: "Pessoa Um", note: "Prefiro não aparecer" },
        asset: { id: "as1", title: "Foto p1", originalName: "p1.jpg", status: "ACTIVE", urls: { thumb: "https://img.test/t.jpg", web: "https://img.test/w.jpg" } },
      } as unknown as AlbumPhoto,
    ]),
  );
  const view = renderMediaRoutesAt("/fotos/a1?aba=curadoria&filtro=removalRequested");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Selecionar Foto p1" }));
  expect(photosApi.photos).toHaveBeenCalledWith("a1", expect.objectContaining({ view: "removalRequested" }));
  expect(screen.queryByRole("button", { name: "Destaque" })).toBeNull();
  expect(screen.getByRole("button", { name: "Voltar à oferta" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Apagar" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Abrir" }));
  expect(await screen.findByText(/Pessoa Um pediu a retirada: Prefiro não aparecer/)).toBeInTheDocument();
  view.unmount();

  perms.modules = { MEDIA_PHOTOS: "EDIT" };
  photosApi.get.mockResolvedValue(album({ permissions: { ...NOTHING, canExclude: true } }));
  renderMediaRoutesAt("/fotos/a1?aba=curadoria");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Selecionar Foto p1" }));
  expect(screen.getByRole("button", { name: "Fora da oferta" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Apagar" })).toBeNull();
});

it("encerrado com pacotes: os destaques continuam e a oferta fica para consulta", async () => {
  photosApi.get.mockResolvedValue(album({ status: "CLOSED", displayState: "CLOSED", permissions: NOTHING }));
  renderMediaRoutesAt("/fotos/a1?aba=oferta");
  expect((await screen.findAllByText("Pessoa Dois")).length).toBeGreaterThan(0);
  expect(screen.getByRole("tab", { name: "Destaques" })).toBeInTheDocument();
  expect(screen.queryByRole("switch", { name: "Álbum sem custo" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Liberar por cortesia" })).toBeNull();
});

const requested = (over = {}) =>
  ({
    id: "p1", highlight: true, excluded: false, excludeReason: null, autoExcluded: false, faces: 0, people: 0, curatedBy: null, curatedAt: null, watermarkUrl: null,
    removalRequest: { at: "2026-12-22T12:00:00.000Z", by: "Pessoa Um", note: null },
    asset: { id: "as1", title: "Foto p1", originalName: "p1.jpg", status: "ACTIVE", urls: { thumb: "https://img.test/t.jpg", web: "https://img.test/w.jpg" } },
    ...over,
  }) as unknown as AlbumPhoto;

it("encerrado com pedido de retirada: a coordenação tira o destaque, dispensa ou apaga", async () => {
  const closed = (removalRequests: number, canSettleRemovals = true) =>
    album({ status: "CLOSED", displayState: "CLOSED", offer: { packages: 2, viewed: 1, released: 1, removalRequests }, permissions: { ...NOTHING, canSettleRemovals } });
  photosApi.get.mockResolvedValue(closed(1));
  photosApi.photos.mockResolvedValue(paged([requested()]));
  photosApi.batch.mockResolvedValue({ updated: 1 });
  api.summary.mockResolvedValue(summary({ removalRequests: 1 }));
  const view = renderMediaRoutesAt("/fotos/a1?aba=oferta");
  expect(await screen.findByRole("link", { name: "Ver fotos" })).toHaveAttribute("href", expect.stringContaining("aba=retiradas"));
  view.unmount();

  const tab = renderMediaRoutesAt("/fotos/a1?aba=retiradas");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Selecionar Foto p1" }));
  expect(photosApi.photos).toHaveBeenCalledWith("a1", expect.objectContaining({ view: "removalRequested" }));
  expect(screen.queryByRole("group", { name: "Filtrar fotos" })).toBeNull();
  expect(screen.getByRole("button", { name: "Tirar destaque" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Apagar" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Dispensar o pedido" }));
  await waitFor(() => expect(photosApi.batch).toHaveBeenCalledWith("a1", ["p1"], "RESTORE", undefined));
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Selecionar Foto p1" })).toBeNull());
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 foto atualizada.", undefined));
  tab.unmount();

  for (const none of [closed(0), closed(1, false)]) {
    photosApi.get.mockResolvedValue(none);
    const v = renderMediaRoutesAt("/fotos/a1?aba=oferta");
    await screen.findByRole("tab", { name: "Oferta" });
    expect(screen.queryByRole("tab", { name: /Pedidos de retirada/ })).toBeNull();
    v.unmount();
  }
});

const enrollment = (id: string, name: string) => ({
  id, member: { id: `m-${id}`, name, photoUrl: "https://img.test/ficha.jpg" }, source: "SITE", status: "PENDING_REVIEW",
  referenceUrl: `https://img.test/${id}.jpg`, consent: null, capturedBy: null, createdAt: "2026-12-20T12:00:00.000Z", updatedAt: "2026-12-20T12:00:00.000Z",
});

it("cadastros a conferir: um por vez; recusar pede o motivo; fila vazia não aparece", async () => {
  api.pendingEnrollments.mockResolvedValueOnce({ ...paged([enrollment("e1", "Pessoa Um")]), total: 2 });
  api.pendingEnrollments.mockResolvedValueOnce(paged([enrollment("e2", "Pessoa Dois")]));
  api.approveEnrollment.mockResolvedValue({});
  api.rejectEnrollment.mockResolvedValue({});
  renderMediaRoutesAt("/fotos/pessoas");
  const queue = await screen.findByRole("region", { name: /Cadastros a conferir/ });
  expect(within(queue).getByRole("img", { name: "Enviada pelo site" })).toHaveAttribute("src", "https://img.test/e1.jpg");
  expect(within(queue).getByText("Pessoa Um")).toBeInTheDocument();
  fireEvent.click(within(queue).getByRole("button", { name: "É a pessoa" }));
  await waitFor(() => expect(api.approveEnrollment).toHaveBeenCalledWith("e1"));
  await within(queue).findByText("Pessoa Dois");
  fireEvent.click(within(queue).getByRole("button", { name: "Recusar" }));
  const sheet = await screen.findByRole("dialog");
  expect(sheet).toHaveTextContent("A pessoa vê o motivo e pode enviar outra foto.");
  expect(sheet).not.toHaveTextContent("apagada");
  fireEvent.change(within(sheet).getByLabelText("Motivo"), { target: { value: "Foto escura" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "Recusar" }));
  await waitFor(() => expect(api.rejectEnrollment).toHaveBeenCalledWith("e2", "Foto escura"));
  await waitFor(() => expect(screen.queryByRole("region", { name: /Cadastros a conferir/ })).toBeNull());
});
