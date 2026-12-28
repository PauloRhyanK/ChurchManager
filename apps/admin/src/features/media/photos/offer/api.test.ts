import { beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { closeWarning } from "../labels";
import { offerApi } from "./api";

const post = vi.spyOn(api, "post");
beforeEach(() => void post.mockReset().mockResolvedValue({ data: {} }));

it("cada corpo é montado campo a campo", async () => {
  const base = "/admin/tenants/me/media";
  await offerApi.publish("alb-1");
  expect(post).toHaveBeenLastCalledWith(`${base}/albums/alb-1/publish`, { confirm: true });
  await offerApi.setFree("alb-1", true);
  expect(post).toHaveBeenLastCalledWith(`${base}/albums/alb-1/free`, { free: true });
  await offerApi.courtesy("alb-1", "pkg-1", "  Família do pastor ");
  expect(post).toHaveBeenLastCalledWith(`${base}/albums/alb-1/packages/pkg-1/release`, { note: "Família do pastor" });
  await offerApi.resendNotice("alb-1", "pkg-1");
  expect(post).toHaveBeenLastCalledWith(`${base}/albums/alb-1/packages/pkg-1/resend-notice`);
  await offerApi.approveEnrollment("enr-1");
  expect(post).toHaveBeenLastCalledWith(`${base}/face-enrollments/enr-1/approve`);
  await offerApi.rejectEnrollment("enr-1", " Foto escura ");
  expect(post).toHaveBeenLastCalledWith(`${base}/face-enrollments/enr-1/reject`, { reason: "Foto escura" });
});

it("encerrar um álbum publicado não promete apagar o que já foi entregue", () => {
  const counts = { photos: 412, highlights: 24 };
  expect(closeWarning(counts)).toBe("Encerrar apaga 388 fotos do álbum. Os 24 destaques continuam no acervo. Não tem volta.");
  expect(closeWarning(counts, true)).toBe(
    "Encerrar apaga as fotos que não são destaque nem foram liberadas. Os 24 destaques continuam no acervo. Os pacotes liberados continuam para baixar; os só oferecidos deixam de valer. Não tem volta.",
  );
});
