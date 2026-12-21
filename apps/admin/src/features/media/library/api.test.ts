import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { describe, expect, it, vi } from "vitest";

// Só o cliente HTTP é falso; o tradutor geral de erros é o de verdade.
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import { getApiErrorMessage } from "@/lib/api";
import { libraryErrorMessage, retryUnlessClientError, toAssetPatchBody } from "./api";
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

/** Erro do axios com a resposta da API. */
function httpError(status: number, data: unknown): AxiosError {
  const config = { headers: new AxiosHeaders() };
  const response = { status, statusText: "", data, headers: {}, config } as AxiosResponse;
  return new AxiosError(`Request failed with status code ${status}`, "ERR_BAD_REQUEST", config, undefined, response);
}

describe("libraryErrorMessage", () => {
  it("409 e 403 mostram a frase da própria API, mesmo sem acento", () => {
    const conflict = "O arquivo foi alterado por outra pessoa. Recarregue e tente de novo.";
    expect(libraryErrorMessage(httpError(409, { statusCode: 409, message: conflict }))).toBe(conflict);
    expect(libraryErrorMessage(httpError(409, { message: '"Culto de domingo" passaria de 20 etiquetas.' }))).toBe(
      '"Culto de domingo" passaria de 20 etiquetas.',
    );
    expect(libraryErrorMessage(httpError(403, { statusCode: 403, message: "Arquivo restrito à coordenação." }))).toBe(
      "Arquivo restrito à coordenação.",
    );
  });

  it("sem frase útil, 400 e 500 ficam com a tradução geral", () => {
    for (const err of [
      httpError(403, { message: "" }),
      httpError(403, { message: "Forbidden resource" }),
      httpError(409, {}),
      httpError(400, { message: ["sortOrder must not be greater than 1000000"] }),
      httpError(500, { message: "Internal server error" }),
    ]) {
      expect(libraryErrorMessage(err)).toBe(getApiErrorMessage(err));
    }
    expect(libraryErrorMessage(httpError(403, { message: "" }))).toBe("Você não tem permissão para realizar esta ação.");
    expect(libraryErrorMessage(httpError(500, { message: "Internal server error" }))).toBe(
      "Erro interno do servidor. Tente novamente em instantes.",
    );
  });
});

describe("retryUnlessClientError (link de tocar)", () => {
  it("não repete 403, 404 e 409; repete rede e 500 até 3 vezes", () => {
    expect([403, 404, 409].map((s) => retryUnlessClientError(0, httpError(s, {})))).toEqual([false, false, false]);
    const offline = new AxiosError("Network Error", "ERR_NETWORK");
    expect([retryUnlessClientError(0, httpError(500, {})), retryUnlessClientError(2, offline), retryUnlessClientError(3, offline)]).toEqual([
      true,
      true,
      false,
    ]);
  });
});
