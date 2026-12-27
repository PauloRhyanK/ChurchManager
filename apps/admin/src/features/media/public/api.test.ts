import { describe, expect, it } from "vitest";
import { getApiErrorMessage } from "@/lib/api";
import { httpError } from "../settings/test-utils";
import { publicErrorMessage } from "./api";

describe("publicErrorMessage", () => {
  it("429 do throttler (texto em inglês) cai no texto genérico em pt-BR", () => {
    const err = httpError(429, { message: "ThrottlerException: Too Many Requests" });
    expect(publicErrorMessage(err)).toBe(getApiErrorMessage(err));
    expect(publicErrorMessage(err)).toMatch(/Muitas requisições/);
  });

  it("frases em pt-BR escritas pela API passam como vieram (409, 410, 429)", () => {
    expect(publicErrorMessage(httpError(409, { message: "Este pedido não aceita mais mensagens." }))).toBe(
      "Este pedido não aceita mais mensagens.",
    );
    expect(publicErrorMessage(httpError(410, { message: "Formulário expirado. Recarregue a página." }))).toBe(
      "Formulário expirado. Recarregue a página.",
    );
    expect(publicErrorMessage(httpError(429, { message: "Você já tem 5 pedidos abertos. Aguarde a resposta da equipe." }))).toBe(
      "Você já tem 5 pedidos abertos. Aguarde a resposta da equipe.",
    );
  });
});
