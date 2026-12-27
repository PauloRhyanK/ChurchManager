import { describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { albumUploadBase, photosApi, toBatchBody, toCreateAlbumBody, toPhotoSettingsBody } from "./api";
import type { AlbumSource } from "./types";

const culto: AlbumSource = { type: "WORSHIP_SERVICE", id: "c1", title: "Culto de domingo", date: "2026-12-14", startTime: "19:00", albumId: null };

describe("corpos de escrita montados campo a campo", () => {
  it("novo álbum manda só a origem", () => {
    expect(toCreateAlbumBody(culto)).toEqual({ worshipServiceId: "c1" });
    expect(toCreateAlbumBody({ ...culto, type: "EVENT", id: "e1" })).toEqual({ eventId: "e1" });
    expect(toCreateAlbumBody({ title: " Batismo na praia ", date: "2026-12-14" })).toEqual({ title: "Batismo na praia", date: "2026-12-14" });
  });
  it("lote só leva motivo ao tirar da oferta; configurações não reenviam o que veio do servidor", () => {
    expect(toBatchBody(["p1"], "EXCLUDE", "MINOR")).toEqual({ ids: ["p1"], action: "EXCLUDE", reason: "MINOR" });
    expect(toBatchBody(["p1"], "HIGHLIGHT", "MINOR")).toEqual({ ids: ["p1"], action: "HIGHLIGHT" });
    const lido = { id: "s1", tenantId: "t1", updatedAt: "…", watermarkText: "", watermarkAssetId: null, watermarkOpacity: 30, offerDays: 60, notifyEmails: [" a@exemplo.org ", ""], contributionText: "  ", lastDaysNotice: 7 };
    expect(toPhotoSettingsBody(lido)).toEqual({ watermarkText: null, watermarkAssetId: null, watermarkOpacity: 30, offerDays: 60, notifyEmails: ["a@exemplo.org"], contributionText: null, lastDaysNotice: 7 });
  });
  it("a rota-base do envio é a do álbum (o transporte acrescenta /uploads)", () => {
    expect(albumUploadBase("a1")).toBe("/admin/tenants/me/media/albums/a1");
  });
  it("lote e reprocessar são rotas do álbum", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({ data: {} });
    await photosApi.batch("a1", ["p1"], "DELETE");
    await photosApi.reprocess("a1", "p1");
    const base = "/admin/tenants/me/media/albums/a1/photos";
    expect(post.mock.calls).toEqual([[`${base}/batch`, { ids: ["p1"], action: "DELETE" }], [`${base}/p1/reprocess`]]);
    post.mockRestore();
  });
});
