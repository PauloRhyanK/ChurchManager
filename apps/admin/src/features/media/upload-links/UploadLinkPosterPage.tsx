import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { Skeleton } from "@/components/ui/skeleton";
import { PrintOverlay } from "@/features/ledger/tithes/PrintOverlay";
import { libraryErrorMessage, retryUnlessClientError } from "../library/api";
import { apiStatus } from "../public/api";
import { fetchUploadPage } from "../public/upload/api";
import { parseLinkUrl, uploadLinkKeys, uploadLinksApi } from "./api";

/** Nome da igreja como na página pública: nenhuma resposta do painel o traz. */
async function fetchChurchName(url: string): Promise<string> {
  const target = parseLinkUrl(url);
  if (!target) throw new Error("Endereço do link inválido.");
  return (await fetchUploadPage(target.slug, target.token)).church.name;
}

/** `/midia/acervo/links/:id/cartaz`: folha A4 para imprimir, com o QR Code do link. */
export default function UploadLinkPosterPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const link = useQuery({ queryKey: [...uploadLinkKeys.links, id], queryFn: () => uploadLinksApi.get(id), retry: retryUnlessClientError });
  const qr = useQuery({ queryKey: [...uploadLinkKeys.qr, id], queryFn: () => uploadLinksApi.qr(id), retry: retryUnlessClientError });
  const url = link.data?.url;
  const church = useQuery({
    queryKey: [...uploadLinkKeys.church, id],
    queryFn: () => fetchChurchName(url!),
    enabled: Boolean(url),
    retry: retryUnlessClientError,
  });
  const closed = (link.data && link.data.state !== "ACTIVE") || apiStatus(church.error) === 410;
  const error = link.error ?? qr.error ?? church.error;

  return (
    <PrintOverlay onClose={() => navigate("/midia/acervo/links")}>
      <section className="flex min-h-[260mm] flex-col items-center justify-center gap-10 bg-white p-6 text-center text-black shadow-sm sm:p-10 print:p-0 print:shadow-none">
        {closed ? (
          <p className="text-xl">Este link de envio foi encerrado.</p>
        ) : error ? (
          <p role="alert" className="text-lg">
            {libraryErrorMessage(error)}
          </p>
        ) : !link.data || !qr.data || !church.data ? (
          <Skeleton className="aspect-square w-full max-w-md" />
        ) : (
          <>
            <p className="text-2xl font-medium">{church.data}</p>
            <h1 className="max-w-full break-words text-4xl font-bold leading-tight sm:text-5xl">{link.data.title}</h1>
            <img
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.data.svg)}`}
              alt="QR Code da página de envio"
              className="w-full max-w-[120mm]"
            />
            <p className="text-2xl">Aponte a câmera do celular e envie suas fotos</p>
          </>
        )}
      </section>
    </PrintOverlay>
  );
}
