import { useQuery } from "@tanstack/react-query";
import { Download, FileText } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { CopyLinkButton } from "@/features/access/components/CopyLinkButton";
import { libraryErrorMessage } from "../library/api";
import { uploadLinkKeys, uploadLinksApi } from "./api";
import type { UploadLink } from "./types";

export interface UploadLinkQrDialogProps {
  link: UploadLink | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** QR Code do link: mostrar na tela, copiar o endereço, baixar o PNG ou abrir o cartaz. */
export function UploadLinkQrDialog({ link, open, onOpenChange }: UploadLinkQrDialogProps) {
  const qr = useQuery({
    queryKey: [...uploadLinkKeys.qr, link?.id],
    queryFn: () => uploadLinksApi.qr(link!.id),
    enabled: open && Boolean(link),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="pr-6">{link?.title}</DialogTitle>
          <DialogDescription>Aponte a câmera do celular para abrir a página de envio.</DialogDescription>
        </DialogHeader>
        {qr.data ? (
          <img src={qr.data.pngDataUrl} alt={`QR Code de ${link?.title}`} className="mx-auto w-full max-w-72 rounded-lg bg-white" />
        ) : qr.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {libraryErrorMessage(qr.error)}
          </p>
        ) : (
          <Skeleton className="mx-auto aspect-square w-full max-w-72" />
        )}
        {link && (
          <div className="flex flex-wrap justify-center gap-2">
            <CopyLinkButton value={link.url} />
            {qr.data && (
              <Button asChild variant="outline" size="sm" className="gap-2">
                <a href={qr.data.pngDataUrl} download="qr-code-envio.png">
                  <Download className="h-4 w-4" aria-hidden="true" />
                  Baixar PNG
                </a>
              </Button>
            )}
            <Button asChild variant="outline" size="sm" className="gap-2">
              <Link to={`/midia/acervo/links/${link.id}/cartaz`}>
                <FileText className="h-4 w-4" aria-hidden="true" />
                Cartaz
              </Link>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
