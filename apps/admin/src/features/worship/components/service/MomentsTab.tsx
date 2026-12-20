import { AlertTriangle, BookOpen, Music, Radio } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { PonteAction, PonteCatalogState, ServiceMoment, ServicePlan } from "../../api/worship-api";
import { actionsError, presentationActions, sameActions } from "../../lib/actions";
import { formatClock, formatWhen } from "../../lib/format";
import { MOOD_META, situationOf } from "../../lib/labels";
import { MAX_MOMENTS } from "../../lib/moments";
import { ActionChips } from "./actions/ActionChips";
import { Hint } from "./actions/Hint";
import { MomentActionsPanel } from "./actions/MomentActionsPanel";
import { useWideScreen } from "./actions/use-wide-screen";
import { MomentsEditor, type MomentDraft } from "./MomentsEditor";
import { SermonPreviewDialog } from "./SermonPreviewDialog";

export type { MomentDraft } from "./MomentsEditor";

interface MomentsTabProps {
  service: ServicePlan;
  canEdit: boolean;
  saving: boolean;
  /** Grava o roteiro inteiro. Devolve o culto salvo (para achar o momento recém-criado). */
  onSave: (moments: MomentDraft[]) => Promise<unknown> | void;
  /** "+ Música": escolher uma música para pôr no fim do roteiro. */
  onAddSong: () => void;
  /** Escolher a música de um espaço reservado. */
  onChooseSong: (momentId: string) => void;
  /** Bloco Louvor de antes, ainda sem músicas: escolher as músicas que entram no lugar dele. */
  onFillWorship: () => void;
  /** Catálogo da igreja enviado pela Ponte; undefined enquanto carrega. */
  catalog?: PonteCatalogState;
  /** Chave da Ponte: se está ligada e quando ela leu o roteiro pela última vez. */
  ponte?: { active: boolean; lastUsedAt: string | null } | null;
}

/** Ações mexidas e ainda não salvas de um momento, com a versão de quando começou a mexer. */
interface PendingActions {
  actions: PonteAction[] | null;
  base: string | null | undefined;
}

const toDraft = (m: ServiceMoment): MomentDraft => ({
  id: m.id,
  name: m.name,
  kind: m.kind,
  durationMinutes: m.durationMinutes,
  songId: m.songId,
});

/** Tom, bpm e compasso, quando houver. */
function ficha(song: NonNullable<ServiceMoment["song"]>) {
  return [song.musicalKey ? `Tom ${song.musicalKey}` : null, song.bpm ? `${song.bpm} bpm` : null].filter(Boolean).join(" · ");
}

/** A linha de uma música no roteiro: faixa roxa, tom, bpm, clima e duração. */
function SongItem({
  moment,
  canEdit,
  saving,
  onChoose,
}: {
  moment: ServiceMoment;
  canEdit: boolean;
  saving: boolean;
  onChoose: () => void;
}) {
  const song = moment.song;
  const icon = (
    <span aria-hidden="true" className="flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-primary text-primary-foreground">
      <Music className="h-4 w-4" />
    </span>
  );
  if (!song) {
    return (
      <>
        {icon}
        <span className="min-w-0 flex-1 text-[15px] font-semibold text-muted-foreground">Música a escolher</span>
        {canEdit && (
          <Button variant="outline" size="sm" disabled={saving} onClick={onChoose}>
            Escolher música
          </Button>
        )}
        <span className="w-14 flex-none text-right text-sm tabular-nums text-muted-foreground">{moment.effectiveMinutes} min</span>
      </>
    );
  }
  const mood = song.mood ? MOOD_META[song.mood] : null;
  const situation = situationOf(song.status, song.pending);
  const info = ficha(song);
  return (
    <>
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <Link to={`/cultos/musicas/${song.id}`} className="truncate text-[15px] font-semibold hover:underline">
          {song.title}
        </Link>
        {info && <span className="text-xs text-muted-foreground">{info}</span>}
      </span>
      {song.status !== "READY" && (
        <span
          title={situation.label}
          className="hidden flex-none items-center gap-1 rounded-md bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200 sm:inline-flex"
        >
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          {situation.label}
        </span>
      )}
      {mood && (
        <span className="inline-flex flex-none items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold">
          <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: mood.color }} />
          {mood.label}
        </span>
      )}
      <span className="w-14 flex-none text-right text-sm tabular-nums text-muted-foreground">
        {song.audio?.durationSeconds ? formatClock(song.audio.durationSeconds) : `${moment.effectiveMinutes} min`}
      </span>
    </>
  );
}

type SaveResult = { ok: true; plan: ServicePlan | null } | { ok: false; plan: null };

/**
 * Aba "Culto inteiro": o roteiro na ordem, com momentos e músicas intercalados,
 * e o que cada momento faz na Ponte (luz, vídeo, câmera, telão, som…).
 */
export function MomentsTab({
  service,
  canEdit,
  saving,
  onSave,
  onAddSong,
  onChooseSong,
  onFillWorship,
  catalog,
  ponte,
}: MomentsTabProps) {
  const firstSermon = service.moments.find((m) => m.kind === "SERMON")?.id;
  const firstWorship = service.moments.find((m) => m.kind === "WORSHIP")?.id;
  const sermon = service.sermon;
  const [previewOpen, setPreviewOpen] = useState(false);
  const drafts = service.moments.map(toDraft);
  const songCount = service.moments.filter((m) => m.kind === "SONG").length;
  const byId = new Map(service.moments.map((m) => [m.id, m]));

  const wide = useWideScreen();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, PendingActions>>({});
  const cat = catalog?.catalog ?? null;

  const saved = (m: ServiceMoment) => m.actions ?? null;
  const actionsOf = (m: ServiceMoment) => (pending[m.id] ? pending[m.id].actions : saved(m));
  const dirtyIds = service.moments.filter((m) => pending[m.id] && !sameActions(pending[m.id].actions, saved(m))).map((m) => m.id);
  const dirty = new Set(dirtyIds);
  const pendingError =
    dirtyIds
      .map((id) => {
        const error = actionsError(pending[id].actions);
        return error ? `${byId.get(id)?.name}: ${error}` : null;
      })
      .find(Boolean) ?? null;
  // Tela larga: sempre há um momento à direita. Estreita: o editor abre embaixo do momento tocado.
  const selected = (selectedId ? byId.get(selectedId) : undefined) ?? (wide ? service.moments[0] : undefined);

  // Sair da página com ações não salvas pede confirmação ao navegador.
  useEffect(() => {
    if (!dirtyIds.length) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyIds.length]);

  /** Grava sem deixar a falha escapar (o erro já aparece no aviso da página). */
  const save = (list: MomentDraft[]): Promise<SaveResult> =>
    Promise.resolve(onSave(list)).then(
      (plan) => ({ ok: true as const, plan: (plan as ServicePlan | undefined) ?? null }),
      () => ({ ok: false as const, plan: null }),
    );

  const setActions = (m: ServiceMoment, next: PonteAction[] | null) =>
    setPending((p) => ({ ...p, [m.id]: { actions: next, base: p[m.id] ? p[m.id].base : m.actionsVersion } }));

  const forget = (ids: string[]) =>
    setPending((p) => {
      const next = { ...p };
      ids.forEach((id) => delete next[id]);
      return next;
    });

  // Só os momentos mexidos levam `actions`: nos outros o campo fica fora e a API mantém o que está lá.
  const saveActions = async () => {
    if (!dirtyIds.length || pendingError) return;
    const ids = [...dirtyIds];
    const result = await save(service.moments.map((m) => (dirty.has(m.id) ? { ...toDraft(m), actions: pending[m.id].actions } : toDraft(m))));
    if (!result.ok) return;
    forget(ids);
    toast.success(ids.length === 1 ? "Ações salvas." : `Ações de ${ids.length} momentos salvas.`);
  };

  const addPresentation = async () => {
    const before = new Set(service.moments.map((m) => m.id));
    const result = await save([...drafts, { name: "Apresentação", kind: "PRESENTATION", durationMinutes: 10 }]);
    const created = result.plan?.moments?.find((m) => !before.has(m.id));
    if (!created) return;
    setPending((p) => ({ ...p, [created.id]: { actions: presentationActions(cat), base: created.actionsVersion } }));
    setSelectedId(created.id);
  };

  const panel = (m: ServiceMoment, inline: boolean) => {
    const mine = pending[m.id];
    const movedMeanwhile = !!mine && mine.base !== undefined && m.actionsVersion !== undefined && mine.base !== m.actionsVersion;
    return (
      <MomentActionsPanel
        key={m.id}
        name={m.name}
        actions={actionsOf(m)}
        catalog={catalog}
        canEdit={canEdit}
        busy={saving}
        onChange={(next) => setActions(m, next)}
        changedOnPonte={m.actionsSource === "ponte" && !dirty.has(m.id)}
        changedOnPonteAt={m.actionsUpdatedAt}
        onClose={inline ? () => setSelectedId(null) : undefined}
        className={inline ? "mt-2 cursor-auto" : undefined}
        notice={
          movedMeanwhile && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <span>
                Este momento mudou {m.actionsSource === "ponte" ? "na Ponte" : "em outro lugar"} enquanto você editava. Salvar troca
                pelo que está aqui.
              </span>
              <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => forget([m.id])}>
                Ver o atual
              </Button>
            </div>
          )
        }
      />
    );
  };

  return (
    <TooltipProvider delayDuration={200}>
    <div className="flex flex-col gap-4">
      {ponte?.active && (
        <Hint label="Última vez que a Ponte do Culto leu o roteiro (atualiza a cada 5 minutos)">
          <p className="inline-flex items-center gap-1.5 self-start text-xs text-muted-foreground">
            <Radio className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            {ponte.lastUsedAt ? `A Ponte leu o roteiro ${formatWhen(ponte.lastUsedAt)}` : "A Ponte ainda não leu o roteiro"}
          </p>
        </Hint>
      )}
      {sermon && !firstSermon && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-200 bg-purple-50 px-4 py-3 text-sm dark:border-purple-900 dark:bg-purple-950/40">
          <span>Este culto tem uma palavra, mas o roteiro não tem o momento Palavra.</span>
          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              disabled={saving || service.moments.length >= MAX_MOMENTS}
              onClick={() => void save([...drafts, { name: "Palavra", kind: "SERMON", durationMinutes: 40 }])}
            >
              Adicionar o momento Palavra
            </Button>
          )}
        </div>
      )}
      <div className={wide ? "grid grid-cols-[minmax(0,1fr)_minmax(380px,460px)] items-start gap-5" : "flex flex-col gap-4"}>
      <MomentsEditor
        moments={service.moments}
        canEdit={canEdit}
        saving={saving}
        onSave={(list) => void save(list)}
        selectedId={selected?.id ?? null}
        onSelect={setSelectedId}
        rowBelow={(moment) => {
          const full = byId.get(moment.id);
          return full ? (
            <ActionChips
              actions={actionsOf(full)}
              catalog={cat}
              changedOnPonte={full.actionsSource === "ponte" && !dirty.has(full.id)}
              changedOnPonteAt={full.actionsUpdatedAt}
              dirty={dirty.has(full.id)}
            />
          ) : null;
        }}
        rowDetail={
          wide
            ? undefined
            : (moment) => {
                const full = byId.get(moment.id);
                return full && full.id === selected?.id ? panel(full, true) : null;
              }
        }
        onAddPresentation={canEdit ? () => void addPresentation() : undefined}
        emptyText="Este culto ainda não tem nada no roteiro."
        footer={`${service.moments.length} ${service.moments.length === 1 ? "item" : "itens"} · ${songCount} ${songCount === 1 ? "música" : "músicas"} · termina às ${service.endsAt}`}
        onAddSong={canEdit ? onAddSong : undefined}
        renderSong={(moment) => {
          const full = byId.get(moment.id);
          return full ? (
            <SongItem
              moment={full}
              canEdit={canEdit}
              saving={saving}
              onChoose={() => onChooseSong(moment.id)}
            />
          ) : null;
        }}
        durationNote={(moment) =>
          moment.id === firstSermon && sermon && sermon.estimatedMinutes >= 1 ? (
            <span className="whitespace-nowrap">· palavra estimada em {sermon.estimatedMinutes}</span>
          ) : null
        }
        rowExtra={(moment) => (
          <>
            {moment.id === firstWorship && songCount === 0 && canEdit && (
              <button
                type="button"
                onClick={onFillWorship}
                className="inline-flex flex-none items-center gap-1.5 rounded-lg bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary hover:bg-primary/15"
              >
                <Music className="h-4 w-4" aria-hidden="true" />
                Escolher as músicas
              </button>
            )}
            {moment.id === firstSermon && sermon && (
              <button
                type="button"
                title={`Palavra de ${sermon.preacherName}`}
                onClick={() => setPreviewOpen(true)}
                className="inline-flex min-w-0 max-w-[40%] flex-none items-center gap-1.5 rounded-lg bg-purple-100 px-3 py-1.5 text-sm font-semibold text-purple-700 hover:bg-purple-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-purple-950/50 dark:text-purple-200"
              >
                <BookOpen className="h-4 w-4 flex-none" aria-hidden="true" />
                <span className="truncate">{sermon.title}</span>
              </button>
            )}
          </>
        )}
      />
      {wide && selected && <div className="sticky top-4">{panel(selected, false)}</div>}
      </div>
      {canEdit && dirtyIds.length > 0 && (
        <div
          role="status"
          className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 shadow-lg dark:border-amber-800 dark:bg-amber-950/80"
        >
          <span className={`text-sm ${pendingError ? "text-destructive" : "text-amber-900 dark:text-amber-200"}`}>
            {pendingError ??
              `${dirtyIds.length === 1 ? "1 momento" : `${dirtyIds.length} momentos`} com ações não salvas`}
          </span>
          <span className="flex gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => forget(dirtyIds)}>
              Descartar
            </Button>
            <Button type="button" size="sm" disabled={saving || !!pendingError} onClick={() => void saveActions()}>
              Salvar ações
            </Button>
          </span>
        </div>
      )}
      {sermon && <SermonPreviewDialog serviceId={service.id} open={previewOpen} onOpenChange={setPreviewOpen} />}
    </div>
    </TooltipProvider>
  );
}
