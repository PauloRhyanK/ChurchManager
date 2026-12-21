import { FolderOpen, Lock } from "lucide-react";
import { EmptyState, PageShell } from "@/components/kit";
import { useMediaAccess } from "../access";
import { MEDIA_BASE } from "../api";
import { MediaUploader } from "./MediaUploader";

/** Acervo nesta etapa: só o envio de arquivos e a lista do que acabou de ser enviado. */
export default function LibraryUploadPage() {
  const { isTeam, isPhotos } = useMediaAccess();
  return (
    <PageShell title="Acervo" icon={FolderOpen}>
      {isTeam || isPhotos ? (
        <MediaUploader baseUrl={MEDIA_BASE} />
      ) : (
        <EmptyState icon={Lock} title="Você não tem permissão para enviar arquivos." />
      )}
    </PageShell>
  );
}
