import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api", () => ({ api: { post: calls.post } }));
vi.mock("../../upload/upload-client", () => ({ putToStorage: calls.put }));

import { checkAttachment, uploadBriefingAttachment } from "./uploadBriefingAttachment";

const BASE = "/public/tenants/igreja-teste/media/briefing/uploads";
const MB = 1_048_576;

function sized(name: string, size: number, type: string): File {
  const file = new File([], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

beforeEach(() => {
  calls.post.mockReset();
  calls.put.mockReset();
});

describe("anexo do briefing público", () => {
  it("abre com o formToken no corpo, envia ao storage e conclui com o formToken no corpo, sem token na URL", async () => {
    const order: string[] = [];
    calls.post.mockImplementation(async (url: string) => {
      order.push(`post ${url}`);
      return { data: { assetId: "as1", uploadUrl: "https://storage.exemplo.org/put?assinatura=x" } };
    });
    calls.put.mockImplementation(async () => void order.push("put"));
    const file = sized("cartaz.jpg", 2 * MB, "image/jpeg");
    const progress = vi.fn();
    const controller = new AbortController();

    await expect(uploadBriefingAttachment(BASE, "tok-form", file, progress, controller.signal)).resolves.toEqual({ assetId: "as1" });

    expect(order).toEqual([`post ${BASE}`, "put", `post ${BASE}/as1/complete`]);
    expect(calls.post.mock.calls[0]).toEqual([
      BASE,
      { fileName: "cartaz.jpg", contentType: "image/jpeg", sizeBytes: 2 * MB, formToken: "tok-form" },
    ]);
    expect(calls.post.mock.calls[1]).toEqual([`${BASE}/as1/complete`, { formToken: "tok-form" }]);
    expect(calls.put).toHaveBeenCalledWith("https://storage.exemplo.org/put?assinatura=x", file, "image/jpeg", progress, controller.signal);
    for (const [url] of calls.post.mock.calls) expect(url).not.toContain("?");
  });

  it("falha do storage não conclui o anexo", async () => {
    calls.post.mockResolvedValue({ data: { assetId: "as1", uploadUrl: "https://storage.exemplo.org/put" } });
    calls.put.mockRejectedValue(new Error("Falha de rede no envio."));
    await expect(
      uploadBriefingAttachment(BASE, "tok", sized("a.png", MB, "image/png"), vi.fn(), new AbortController().signal),
    ).rejects.toThrow("Falha de rede no envio.");
    expect(calls.post).toHaveBeenCalledTimes(1);
  });

  it("confere tipo e tamanho antes de subir: imagem ou PDF de até 20 MB", () => {
    const max = 20 * MB;
    expect(checkAttachment(sized("a.jpg", MB, "image/jpeg"), max)).toBeNull();
    expect(checkAttachment(sized("a.pdf", max, "application/pdf"), max)).toBeNull();
    expect(checkAttachment(sized("a.pdf", max + 1, "application/pdf"), max)).toMatch(/passa de 20 MB/);
    expect(checkAttachment(sized("a.mp4", MB, "video/mp4"), max)).toMatch(/imagem ou um PDF/);
    expect(checkAttachment(sized("a.jpg", 0, "image/jpeg"), max)).toMatch(/vazio/);
  });
});
