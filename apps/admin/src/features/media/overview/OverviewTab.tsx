import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BadgeCheck, CalendarClock, CheckCheck, ChevronRight, Clapperboard, ClockAlert, Images, Inbox, UploadCloud, Workflow, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { EmptyState, StatGrid, StatusBadge, statusProps, type StatItem } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { errorText } from "@/features/members/shared/helpers";
import { formatDate } from "@/lib/format";
import { EVEN_CARDS } from "../stat-cards";
import { ALBUM_STATE, photoCount } from "../photos/labels";
import { MEDIA_TASK_STATUS } from "../tasks/labels";
import { TASKS_PATH } from "../tasks/paths";
import { DueBadge, UrgentBadge } from "../tasks/TaskCard";
import { overviewApi, overviewKey } from "./api";
import { overviewLinks } from "./overview-links";
import type { AttentionKind, Overview, OverviewTask } from "./types";

const REFRESH_MS = 60_000;

const ATTENTION: Record<AttentionKind, { icon: LucideIcon; text: (n: number) => string }> = {
  JOBS_FAILED: { icon: AlertTriangle, text: (n) => (n === 1 ? "1 processamento falhou nas últimas 24 horas" : `${n} processamentos falharam nas últimas 24 horas`) },
  RULES_DISABLED: { icon: Workflow, text: (n) => (n === 1 ? "1 regra automática foi desligada" : `${n} regras automáticas foram desligadas`) },
  ALBUMS_OVERDUE: { icon: Images, text: (n) => (n === 1 ? "1 álbum passou do prazo de encerrar" : `${n} álbuns passaram do prazo de encerrar`) },
};

/** O resumo do dia. Cada pessoa recebe da API só os blocos a que tem direito. */
export function OverviewTab() {
  const { can } = usePermissions();
  // Demandas, versões e acervo pedem o módulo Mídia; a coordenação pode não ter, e aí o número aparece sem link.
  const inMedia = (to: string) => (can("MEDIA", "VIEW") ? to : undefined);
  const q = useQuery({
    queryKey: overviewKey,
    queryFn: overviewApi.get,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
  const retry = () => void q.refetch();

  if (!q.data) {
    if (q.isError) {
      return <EmptyState icon={AlertTriangle} title="Não foi possível carregar" description={errorText(q.error)} action={<RetryButton onClick={retry} />} />;
    }
    return (
      <div className="grid gap-4 lg:grid-cols-2" aria-busy="true">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  const { counters, upcoming, mine, toApprove, photos, uploads, attention } = q.data;
  const failed = (name: string) => q.data.failed.includes(name);
  const block = (name: string, title: string, value: unknown, content: () => ReactNode, link?: BlockLink) =>
    failed(name) ? (
      <Block title={title}>
        <Failed onRetry={retry} />
      </Block>
    ) : value ? (
      <Block title={title} link={link}>
        {content()}
      </Block>
    ) : null;

  return (
    <div className="space-y-6">
      {failed("counters") ? <Failed onRetry={retry} card /> : counters && <Counters counters={counters} linkTo={inMedia} />}

      {failed("attention") ? (
        <Block title="Precisa de atenção">
          <Failed onRetry={retry} />
        </Block>
      ) : (
        attention &&
        attention.length > 0 && (
          <Block title="Precisa de atenção">
            <Rows>
              {attention.map(({ kind, count }) => {
                const known = ATTENTION[kind];
                // Aviso de uma etapa mais nova da API: esta versão da tela ainda não sabe mostrar.
                if (!known) return null;
                return (
                  <Row key={kind} to={kind === "JOBS_FAILED" ? inMedia(overviewLinks[kind]) : overviewLinks[kind]}>
                    <known.icon className="h-4 w-4 flex-none text-amber-600" aria-hidden="true" />
                    <span className="min-w-0 flex-1 text-sm">{known.text(count)}</span>
                  </Row>
                );
              })}
            </Rows>
          </Block>
        )
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <div className="space-y-6 empty:hidden">
          {block("upcoming", "Próximas entregas", upcoming, () => (
            <TaskRows linkTo={inMedia} tasks={upcoming!} empty="Nenhuma entrega com prazo" showAssignee />
          ))}
          {block(
            "mine",
            "Minhas demandas",
            mine,
            () => <TaskRows linkTo={inMedia} tasks={mine!.items} empty="Nenhuma demanda com você" />,
            mine && mine.total > 0 ? { to: inMedia(overviewLinks.mine), label: `Ver todas (${mine.total})` } : undefined,
          )}
        </div>
        <div className="space-y-6 empty:hidden">
          {block(
            "toApprove",
            "Para eu aprovar",
            toApprove,
            () =>
              toApprove!.items.length === 0 ? (
                <EmptyState compact icon={CheckCheck} title="Nada esperando você" />
              ) : (
                <Rows>
                  {toApprove!.items.map((a) => (
                    <Row key={a.deliverableId} to={inMedia(`${TASKS_PATH}/${a.taskId}/versao/${a.deliverableId}`)}>
                      <RowText title={a.title} detail={`#${a.number} · versão ${a.version}`} />
                      {a.overdue ? (
                        <StatusBadge label="Atrasada" tone="danger" />
                      ) : (
                        a.dueAt && <span className="flex-none text-xs text-muted-foreground">até {formatDate(a.dueAt, "dayMonth")}</span>
                      )}
                    </Row>
                  ))}
                </Rows>
              ),
            toApprove && toApprove.total > toApprove.items.length ? { to: inMedia(overviewLinks.toApprove), label: `Ver todas (${toApprove.total})` } : undefined,
          )}
          {block(
            "photos.albums",
            "Fotos do culto",
            photos?.albums,
            () =>
              photos!.albums!.length === 0 ? (
                <EmptyState compact icon={Images} title="Nenhum álbum aberto" />
              ) : (
                <Rows>
                  {photos!.albums!.map((a) => (
                    <Row key={a.id} to={`/midia/fotos/${a.id}`}>
                      <RowText title={a.title} detail={`${formatDate(a.date)} · ${photoCount(a.photoCount)}`} />
                      <StatusBadge {...statusProps(ALBUM_STATE, a.displayState)} />
                    </Row>
                  ))}
                </Rows>
              ),
            { to: "/midia/fotos", label: "Ver álbuns" },
          )}
          {block("uploads", "Envios de voluntários", uploads, () =>
            uploads!.inReview === 0 ? (
              <EmptyState compact icon={UploadCloud} title="Nada esperando moderação" />
            ) : (
              <Rows>
                <Row to={inMedia(overviewLinks.uploads)}>
                  <UploadCloud className="h-4 w-4 flex-none text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 text-sm">
                    {uploads!.inReview === 1 ? "1 arquivo em moderação" : `${uploads!.inReview} arquivos em moderação`}
                  </span>
                </Row>
              </Rows>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

type LinkTo = (to: string) => string | undefined;

function Counters({ counters: c, linkTo }: { counters: NonNullable<Overview["counters"]>; linkTo: LinkTo }) {
  const items: StatItem[] = [
    { title: "Em produção", value: String(c.inProduction), icon: Clapperboard, href: linkTo(overviewLinks.inProduction) },
    { title: "Esperando aprovação", value: String(c.waitingApproval), icon: BadgeCheck, href: linkTo(overviewLinks.waitingApproval) },
    {
      title: "Atrasadas",
      value: String(c.late),
      icon: ClockAlert,
      iconColor: c.late > 0 ? "bg-red-500/10 text-red-600" : undefined,
      href: linkTo(overviewLinks.late),
    },
  ];
  if (c.inbox !== null) {
    items.unshift({
      title: "Pedidos na entrada",
      value: String(c.inbox),
      icon: Inbox,
      change: c.inboxNeedsInfo ? `mais ${c.inboxNeedsInfo} aguardando informação` : undefined,
      href: overviewLinks.inbox,
    });
  }
  return <StatGrid className={EVEN_CARDS} items={items} columns={items.length === 4 ? 4 : 3} />;
}

type BlockLink = { to?: string; label: string };

function Block({ title, link, children }: { title: string; link?: BlockLink; children: ReactNode }) {
  return (
    <Card className="border-0 shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
        {link?.to && (
          <Link to={link.to} className="text-sm text-primary hover:underline">
            {link.label}
          </Link>
        )}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const Rows = ({ children }: { children: ReactNode }) => <ul className="-mx-2 divide-y">{children}</ul>;

function Row({ to, children }: { to?: string; children: ReactNode }) {
  const cls = "flex items-center gap-3 px-2 py-2.5";
  return (
    <li>
      {to ? (
        <Link to={to} className={`${cls} rounded-md hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
          {children}
          <ChevronRight className="h-4 w-4 flex-none text-muted-foreground" aria-hidden="true" />
        </Link>
      ) : (
        <div className={cls}>{children}</div>
      )}
    </li>
  );
}

const RowText = ({ title, detail }: { title: string; detail: string }) => (
  <span className="min-w-0 flex-1">
    <span className="block truncate text-sm font-medium">{title}</span>
    <span className="block truncate text-xs text-muted-foreground">{detail}</span>
  </span>
);

function TaskRows({ tasks, empty, showAssignee, linkTo }: { linkTo: LinkTo; tasks: OverviewTask[]; empty: string; showAssignee?: boolean }) {
  if (tasks.length === 0) return <EmptyState compact icon={CalendarClock} title={empty} />;
  return (
    <Rows>
      {tasks.map((t) => {
        const who = showAssignee ? (t.assignee?.name ?? "sem responsável") : null;
        return (
          <Row key={t.id} to={linkTo(`${TASKS_PATH}/${t.id}`)}>
            <RowText title={t.title} detail={[`#${t.number}`, statusProps(MEDIA_TASK_STATUS, t.status).label, who].filter(Boolean).join(" · ")} />
            {t.urgent && <UrgentBadge />}
            <DueBadge dueDate={t.dueDate} dueState={t.dueState} />
          </Row>
        );
      })}
    </Rows>
  );
}

const RetryButton = ({ onClick }: { onClick: () => void }) => (
  <Button type="button" size="sm" variant="outline" onClick={onClick}>
    Tentar de novo
  </Button>
);

function Failed({ onRetry, card }: { onRetry: () => void; card?: boolean }) {
  return <EmptyState compact={!card} icon={AlertTriangle} title="Não foi possível carregar" action={<RetryButton onClick={onRetry} />} />;
}
