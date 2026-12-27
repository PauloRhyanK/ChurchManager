import { expect, it } from "vitest";
import { parseLinkUrl, toBatchReviewBody, toUploadLinkBody } from "./api";
import type { UploadLinkForm } from "./types";

const form: UploadLinkForm = { collectionId: "c1", title: " Fotos do retiro ", message: "", consentText: "Texto", acceptVideo: true, maxFilesPerSender: 200, expiresOn: "2027-01-30", notifyEmails: ["midia@exemplo.org"] };
it("corpo do link é montado campo a campo e a validade é o fim do dia em Brasília", () => {
  expect(toUploadLinkBody(form, "create")).toEqual({ collectionId: "c1", title: "Fotos do retiro", message: null, consentText: "Texto", acceptVideo: true, maxFilesPerSender: 200, expiresAt: "2027-01-31T02:59:59.000Z", notifyEmails: ["midia@exemplo.org"] });
  const upd = toUploadLinkBody({ ...form, expiresOn: "" }, "update");
  expect(upd.expiresAt).toBeNull();
  for (const k of ["collectionId", "id", "state", "url", "counts", "collection", "createdBy", "createdAt", "revokedAt"]) expect(upd).not.toHaveProperty(k);
});

it("igreja e token do cartaz saem do endereço público do link", () => {
  expect(parseLinkUrl("https://painel.exemplo.org/p/igreja-exemplo/enviar/tok-1")).toEqual({ slug: "igreja-exemplo", token: "tok-1" });
  expect(parseLinkUrl("https://painel.exemplo.org/outra")).toBeNull();
});

it("a revisão do lote leva só o que foi preenchido", () => {
  expect(toBatchReviewBody({ decision: "APPROVE", collectionId: "", usage: "", tagNames: [], reason: "x" })).toEqual({ decision: "APPROVE" });
  expect(toBatchReviewBody({ decision: "APPROVE", collectionId: "c1", usage: "PUBLISHABLE", tagNames: ["Retiro"], reason: "" })).toEqual({
    decision: "APPROVE",
    collectionId: "c1",
    usage: "PUBLISHABLE",
    tagNames: ["Retiro"],
  });
  expect(toBatchReviewBody({ decision: "REJECT", collectionId: "c1", usage: "", tagNames: ["a"], reason: " Fora de foco " })).toEqual({
    decision: "REJECT",
    reason: "Fora de foco",
  });
});
