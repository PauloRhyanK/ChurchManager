import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Ban, Copy, FolderOpen, Link2, Pencil, Plus, QrCode, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import {
  ConfirmDialog,
  DataTable,
  FilterBar,
  IconButton,
  PageShell,
  StatusBadge,
  statusProps,
  usePagedQuery,
  type DataTableColumn,
  type StatusMap,
} from "@/components/kit";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { useMediaAccess } from "../access";
import { libraryErrorMessage } from "../library/api";
import { AcervoTabs } from "./AcervoTabs";
import { uploadLinkKeys, uploadLinksApi } from "./api";
import type { UploadLink, UploadLinkState } from "./types";
import { UploadLinkQrDialog } from "./UploadLinkQrDialog";
import { UploadLinkSheet } from "./UploadLinkSheet";

const LINK_STATES: StatusMap<UploadLinkState> = {
  ACTIVE: { label: "Ativo", tone: "success" },
  EXPIRED: { label: "Vencido", tone: "warning" },
  REVOKED: { label: "Revogado", tone: "neutral" },
};

async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    toast.success("Link copiado.");
  } catch {
    toast.error("Não foi possível copiar o link.");
  }
}

/** `/midia/acervo/links`: endereços para quem não tem conta mandar fotos e vídeos. */
export default function UploadLinksPage() {
  const { isTeam } = useMediaAccess();
  const qc = useQueryClient();
  const table = usePagedQuery<UploadLink, "state">({
    queryKey: uploadLinkKeys.links,
    queryFn: uploadLinksApi.list,
    filters: ["state"],
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  // O link fica guardado depois de fechar: o painel e o diálogo não piscam vazios na saída.
  const [editing, setEditing] = useState<UploadLink | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrLink, setQrLink] = useState<UploadLink | null>(null);
  const [revoking, setRevoking] = useState<UploadLink | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: uploadLinkKeys.links });

  const openSheet = (link: UploadLink | null) => {
    setEditing(link);
    setSheetOpen(true);
  };
  const reactivate = async (link: UploadLink) => {
    try {
      await uploadLinksApi.reactivate(link.id);
      refresh();
      toast.success("Link reativado.");
    } catch (err) {
      toast.error(libraryErrorMessage(err));
    }
  };
  const newLink = (
    <Button onClick={() => openSheet(null)}>
      <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
      Novo link
    </Button>
  );

  const columns: DataTableColumn<UploadLink>[] = [
    { id: "title", header: "Título", primary: true, cell: (l) => <span className="font-medium">{l.title}</span> },
    { id: "collection", header: "Coleção", cell: (l) => l.collection.name },
    { id: "state", header: "Situação", cell: (l) => <StatusBadge {...statusProps(LINK_STATES, l.state)} /> },
    { id: "expiresAt", header: "Validade", cell: (l) => (l.expiresAt ? formatDate(l.expiresAt) : "Sem validade") },
    { id: "files", header: "Recebidos", align: "right", cell: (l) => l.counts.files.toLocaleString("pt-BR") },
    {
      id: "inReview",
      header: "Em moderação",
      align: "right",
      cell: (l) =>
        l.counts.inReview > 0 ? (
          <Link
            to={`/midia/acervo/recebidos?uploadLinkId=${l.id}&pending=true`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {l.counts.inReview.toLocaleString("pt-BR")}
          </Link>
        ) : (
          "0"
        ),
    },
    {
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      align: "right",
      cell: (l) => (
        <div className="flex justify-end">
          <IconButton icon={Copy} label="Copiar link" onClick={() => void copyLink(l.url)} />
          <IconButton
            icon={QrCode}
            label="QR Code"
            onClick={() => {
              setQrLink(l);
              setQrOpen(true);
            }}
          />
          {isTeam && (
            <>
              <IconButton icon={Pencil} label="Editar" onClick={() => openSheet(l)} />
              {l.state === "REVOKED" ? (
                <IconButton icon={RotateCcw} label="Reativar" onClick={() => void reactivate(l)} />
              ) : (
                <IconButton icon={Ban} label="Revogar" onClick={() => setRevoking(l)} />
              )}
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <PageShell title="Acervo" icon={FolderOpen} actions={isTeam ? newLink : undefined}>
      <AcervoTabs active="links" />
      <FilterBar
        search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar por título" }}
        selects={[
          {
            key: "state",
            label: "Situação",
            value: table.filters.state,
            onChange: (v) => table.setFilter("state", v),
            options: Object.entries(LINK_STATES).map(([value, s]) => ({ value, label: s.label })),
          },
        ]}
        hasActiveFilters={table.hasActiveFilters}
        onClear={table.reset}
      />
      <DataTable
        {...table.tableProps}
        columns={columns}
        rowKey={(l) => l.id}
        empty={
          table.hasActiveFilters
            ? { icon: Link2, title: "Nenhum link com esses filtros" }
            : { icon: Link2, title: "Nenhum link de envio ainda", action: isTeam ? newLink : undefined }
        }
      />

      <UploadLinkSheet open={sheetOpen} onOpenChange={setSheetOpen} link={editing} />
      <UploadLinkQrDialog link={qrLink} open={qrOpen} onOpenChange={setQrOpen} />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={revoking ? `Revogar ${revoking.title}?` : "Revogar link?"}
        description="Ninguém mais consegue enviar por ele, nem quem está no meio de um envio. O que já chegou continua aqui."
        confirmLabel="Revogar"
        destructive
        onConfirm={async () => {
          if (!revoking) return;
          try {
            await uploadLinksApi.revoke(revoking.id);
          } catch (err) {
            throw new Error(libraryErrorMessage(err));
          }
          refresh();
          toast.success("Link revogado.");
        }}
      />
    </PageShell>
  );
}
