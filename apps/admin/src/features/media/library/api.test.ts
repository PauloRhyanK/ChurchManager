import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));

import { toAssetPatchBody } from "./api";
import { canOpenFull } from "./library-rules";
import type { AssetFormValues } from "./types";

// Valores como saem do formulário do detalhe (texto vazio = limpar).
const FORM_VALUES: AssetFormValues = {
  title: " Culto de domingo ",
  description: "",
  kind: "PHOTO",
  usage: "INTERNAL",
  collectionId: "",
  ministryId: "",
  eventId: "",
  creditName: "Equipe de mídia",
  capturedAt: "2026-12-20",
};

describe("API do acervo", () => {
  it("PATCH vai campo a campo; restrito só abre para a coordenação", () => {
    expect(Object.keys(toAssetPatchBody(FORM_VALUES)).sort()).toEqual(["capturedAt", "collectionId", "creditName", "description", "eventId", "kind", "ministryId", "title", "usage"]);
    expect([canOpenFull({ usage: "RESTRICTED" }, { isAdmin: false }), canOpenFull({ usage: "RESTRICTED" }, { isAdmin: true }), canOpenFull({ usage: "INTERNAL" }, { isAdmin: false })]).toEqual([false, true, true]);
  });
});
