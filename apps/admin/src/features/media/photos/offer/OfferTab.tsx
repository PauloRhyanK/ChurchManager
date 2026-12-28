import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Eye, Gift, HandCoins, Mail, Package, PackageCheck } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import {
  ConfirmDialog,
  DataTable,
  FilterBar,
  IconButton,
  StatGrid,
  StatusBadge,
  statusProps,
  usePagedQuery,
  type DataTableColumn,
} from "@/components/kit";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatCents, formatDate } from "@/lib/format";
import { useMediaAccess } from "../../access";
import { photosErrorMessage } from "../api";
import { photoKeys, type Album } from "../types";
import { offerApi } from "./api";
import { CourtesyDialog } from "./CourtesyDialog";
import { PACKAGE_STATUS_LABEL, PAYMENT_STATE_LABEL, plural, RELEASE_REASON_LABEL } from "./labels";
import { offerKeys, type AlbumOfferSummary, type PackageRow, type PackageStatus } from "./types";

const STATUS_OPTIONS = (Object.keys(PACKAGE_STATUS_LABEL) as PackageStatus[]).map((value) => ({
  value,
  label: PACKAGE_STATUS_LABEL[value].label,
}));

/** O que foi oferecido a cada pessoa e o que já foi liberado. Dinheiro, só para a coordenação. */
export function OfferTab({ album }: { album: Album }) {
  const qc = useQueryClient();
  const { isPhotos, isAdmin } = useMediaAccess();
  const published = album.status === "PUBLISHED";
  const [courtesy, setCourtesy] = useState<PackageRow | null>(null);
  const summary = useQuery({ queryKey: offerKeys.summary(album.id), queryFn: () => offerApi.summary(album.id) });
  const list = usePagedQuery({
    queryKey: offerKeys.packages(album.id),
    queryFn: (params) => offerApi.packages(album.id, params),
    filters: ["status"] as const,
    paramPrefix: "oferta_",
  });
  const changed = () => {
    void qc.invalidateQueries({ queryKey: offerKeys.album(album.id) });
    void qc.invalidateQueries({ queryKey: photoKeys.album(album.id) });
  };
  const resend = useMutation({
    mutationFn: (row: PackageRow) => offerApi.resendNotice(album.id, row.id),
    onSuccess: () => toast.success("Aviso na fila de envio."),
    onError: (err) => toast.error(photosErrorMessage(err)),
    onSettled: changed,
  });

  const columns: DataTableColumn<PackageRow>[] = [
    { id: "member", header: "Pessoa", primary: true, cell: ({ member }) => <span className="font-medium">{member.name}</span> },
    { id: "photos", header: "Fotos", align: "right", cell: ({ photos }) => photos.toLocaleString("pt-BR") },
    {
      id: "status",
      header: "Situação",
      cell: ({ status, releaseReason, payment }) => {
        const detail = [releaseReason && RELEASE_REASON_LABEL[releaseReason], payment && payment.state !== "PAID" && PAYMENT_STATE_LABEL[payment.state]]
          .filter(Boolean)
          .join(" · ");
        return (
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge {...statusProps(PACKAGE_STATUS_LABEL, status)} />
            {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
          </span>
        );
      },
    },
    { id: "date", header: "Data", cell: ({ date }) => formatDate(date) },
  ];
  if (isAdmin) {
    columns.push({
      id: "amount",
      header: "Valor",
      align: "right",
      cell: ({ payment }) =>
        payment?.amountCents === undefined ? (
          "—"
        ) : (
          <span className={payment.state === "PAID" ? "tabular-nums" : "tabular-nums text-muted-foreground"}>
            {formatCents(payment.amountCents)}
            {payment.duplicate && <span className="ml-1 text-xs">(em dobro)</span>}
          </span>
        ),
    });
  }
  if (isPhotos || isAdmin) {
    columns.push({
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      align: "right",
      cell: (row) => {
        const offered = row.status === "OFFERED" && published;
        return (
          <span className="inline-flex gap-1">
            {(offered || row.status === "RELEASED") && (
              <IconButton icon={Mail} label="Reenviar o aviso" disabled={resend.isPending} onClick={() => resend.mutate(row)} />
            )}
            {offered && isAdmin && <IconButton icon={Gift} label="Liberar por cortesia" onClick={() => setCourtesy(row)} />}
          </span>
        );
      },
    });
  }

  return (
    <div className="space-y-6">
      <Numbers summary={summary.data} loading={summary.isPending} />
      {summary.isError && (
        <p role="alert" className="text-sm text-destructive">
          {photosErrorMessage(summary.error)}
        </p>
      )}
      {summary.data && <Warnings summary={summary.data} photosLink={album.permissions.canSettleRemovals && !published ? "?aba=retiradas" : published ? "?aba=curadoria&filtro=removalRequested" : null} />}
      {published && isAdmin && <FreeSwitch album={album} onChanged={changed} />}
      <div className="space-y-4">
        <FilterBar
          search={{ value: list.search, onChange: list.setSearch, placeholder: "Buscar pessoa…" }}
          selects={[
            {
              key: "status",
              label: "Situação",
              value: list.filters.status,
              onChange: (value) => list.setFilter("status", value),
              allLabel: "Todas as situações",
              options: STATUS_OPTIONS,
            },
          ]}
          onClear={list.reset}
          hasActiveFilters={list.hasActiveFilters}
        />
        <DataTable
          {...list.tableProps}
          columns={columns}
          rowKey={(row) => row.id}
          empty={{ icon: Package, title: list.hasActiveFilters ? "Ninguém com esses filtros" : "Ninguém reconhecido nas fotos ainda" }}
        />
      </div>
      <CourtesyDialog albumId={album.id} row={courtesy} onClose={() => setCourtesy(null)} onDone={changed} />
    </div>
  );
}

function Numbers({ summary, loading }: { summary: AlbumOfferSummary | undefined; loading: boolean }) {
  const n = (value: number | undefined) => (value ?? 0).toLocaleString("pt-BR");
  if (!summary && !loading) return null;
  const released = summary && summary.released.PAID + summary.released.FREE_ALBUM + summary.released.COURTESY;
  const total = summary?.totalCents;
  return (
    <StatGrid
      loading={loading}
      columns={total === undefined ? 3 : 4}
      items={[
        { title: "Pacotes", value: n(summary?.packages), icon: Package },
        { title: "Vistos", value: n(summary?.viewed), icon: Eye },
        { title: "Liberados", value: n(released), icon: PackageCheck },
        ...(total === undefined ? [] : [{ title: "Total", value: formatCents(total), icon: HandCoins, hint: "Sem as contribuições devolvidas." }]),
      ]}
    />
  );
}

function Warnings({ summary, photosLink }: { summary: AlbumOfferSummary; photosLink: string | null }) {
  const items: { key: string; text: string; action?: ReactNode }[] = [];
  if (summary.removalRequests > 0) {
    items.push({
      key: "removal",
      text: plural(summary.removalRequests, "pedido de retirada de foto", "pedidos de retirada de foto"),
      action: photosLink && (
        <Link to={photosLink} className="font-medium underline underline-offset-4">
          Ver fotos
        </Link>
      ),
    });
  }
  if (summary.duplicatePayments > 0) {
    items.push({ key: "duplicate", text: plural(summary.duplicatePayments, "pagamento em dobro", "pagamentos em dobro") });
  }
  if (summary.undelivered > 0) {
    items.push({
      key: "undelivered",
      text: `${plural(summary.undelivered, "pagamento sem foto para entregar", "pagamentos sem foto para entregar")}: devolva o valor`,
    });
  }
  if (summary.refunded > 0) {
    items.push({ key: "refunded", text: plural(summary.refunded, "contribuição devolvida", "contribuições devolvidas") });
  }
  if (items.length === 0) return null;
  return (
    <ul className="space-y-2 rounded-xl border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
      {items.map(({ key, text, action }) => (
        <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <AlertTriangle className="h-4 w-4 flex-none" aria-hidden="true" />
          <span>{text}</span>
          {action}
        </li>
      ))}
    </ul>
  );
}

/** Ligar libera os oferecidos; desligar só vale para os pacotes que ainda vão nascer. */
function FreeSwitch({ album, onChanged }: { album: Album; onChanged: () => void }) {
  const [asking, setAsking] = useState<boolean | null>(null);
  const offered = useQuery({
    queryKey: offerKeys.offered(album.id),
    queryFn: () => offerApi.packages(album.id, { status: "OFFERED", limit: 1 }),
    enabled: asking === true,
    staleTime: 0,
  });
  const count = offered.isFetching ? undefined : offered.data?.total;
  const turningOn = asking === true;
  const description = !turningOn
    ? "O que já foi liberado continua liberado. Os próximos pacotes pedem contribuição."
    : `${
        count === undefined
          ? "Os pacotes oferecidos serão liberados agora"
          : count === 0
            ? "Nenhum pacote espera liberação"
            : `${plural(count, "pacote será liberado", "pacotes serão liberados")} agora, com aviso à pessoa`
      }. Os próximos já nascem liberados. Liberar não tem volta.`;
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border bg-card p-4">
      <Label htmlFor="album-sem-custo">Álbum sem custo</Label>
      <Switch id="album-sem-custo" checked={album.freeRelease} onCheckedChange={setAsking} />
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        title={turningOn ? "Liberar o álbum sem custo?" : "Voltar a pedir contribuição?"}
        description={description}
        confirmLabel={turningOn ? "Liberar sem custo" : "Voltar a pedir"}
        onConfirm={async () => {
          try {
            await offerApi.setFree(album.id, turningOn);
          } catch (err) {
            throw new Error(photosErrorMessage(err));
          } finally {
            onChanged();
          }
        }}
      />
    </div>
  );
}
