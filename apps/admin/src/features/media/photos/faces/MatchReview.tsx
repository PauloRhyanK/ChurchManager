import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, CheckCheck, Loader2, Maximize2, UserX } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { EmptyState, IconButton, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { isConflict } from "../../library/api";
import { photosErrorMessage } from "../api";
import { photoCount } from "../labels";
import { isTyping } from "../album/is-typing";
import { DECIDE_MAX, facesApi } from "./api";
import { faceCrop } from "./face-crop";
import { answerForKey, chunk, groupByMember } from "./review-queue";
import { faceKeys, type MatchDecision, type MatchItem } from "./types";

const PAGE_SIZE = 100;
const BAND_LABEL = { HIGH: "Semelhança alta", MEDIUM: "Semelhança média" };

interface MatchReviewProps {
  albumId: string;
  canReview: boolean;
  /** Quantas a pessoa ainda tem a conferir, mesmo além da página carregada. */
  pendingOf: (memberId: string) => number;
}

/** Uma ligação por vez, pessoa por pessoa. `S` é a mesma · `N` não é · espaço pula. */
export function MatchReview({ albumId, canReview, pendingOf }: MatchReviewProps) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: [...faceKeys.matches(albumId), "PENDING"],
    queryFn: () => facesApi.matches(albumId, { status: "PENDING", limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  /** Respondidas nesta tela que a lista carregada ainda traz. */
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  const [saving, setSaving] = useState(false);
  const [zoomed, setZoomed] = useState<MatchItem | null>(null);

  const items = (query.data?.items ?? []).filter((m) => !answered.has(m.id));
  // As puladas voltam no fim, na ordem em que foram puladas.
  const waiting = [...items.filter((m) => !skipped.includes(m.id)), ...items.filter((m) => skipped.includes(m.id))];
  const current = waiting[0];
  const group = current && groupByMember(items).find((g) => g.member.id === current.member.id);
  // Fila maior que a página: só a contagem do álbum sabe quantas a pessoa tem.
  const truncated = (query.data?.total ?? 0) > PAGE_SIZE;
  const left = group ? Math.max(group.items.length, truncated ? pendingOf(group.member.id) : 0) : 0;

  const refresh = () => qc.invalidateQueries({ queryKey: faceKeys.album(albumId) });

  const run = async (work: () => Promise<string[]>) => {
    if (saving || !canReview) return;
    setSaving(true);
    try {
      const ids = await work();
      setAnswered((done) => new Set([...done, ...ids]));
      void refresh();
    } catch (err) {
      // 409: outra pessoa respondeu antes, ou o rosto já é de alguém. A lista nova e a frase dizem o que falta.
      if (isConflict(err)) toast.info(photosErrorMessage(err));
      else toast.error(photosErrorMessage(err));
      await refresh();
    } finally {
      setSaving(false);
    }
  };
  const answer = (decision: MatchDecision | "SKIP") => {
    if (!current) return;
    if (decision === "SKIP") {
      setSkipped((list) => [...list.filter((id) => id !== current.id), current.id]);
      return;
    }
    void run(async () => {
      await facesApi.decide(albumId, [current.id], decision);
      return [current.id];
    });
  };
  const confirmAll = () => {
    if (!current) return;
    void run(async () => {
      const ids: string[] = [];
      for (let page = 1; ; page += 1) {
        const batch = await facesApi.matches(albumId, { status: "PENDING", memberId: current.member.id, page, limit: PAGE_SIZE });
        ids.push(...batch.items.map((m) => m.id));
        if (batch.items.length === 0 || ids.length >= batch.total) break;
      }
      for (const part of chunk(ids, DECIDE_MAX)) await facesApi.decide(albumId, part, "CONFIRM");
      return ids;
    });
  };

  const onKey = (e: KeyboardEvent) => {
    if (!canReview || e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    // Com qualquer diálogo aberto a fila está escondida: a tecla não pode responder por ela.
    if (document.querySelector("[role=dialog],[role=alertdialog]")) return;
    const decision = answerForKey(e.key);
    // Espaço num botão com foco é o clique dele.
    if (!decision || (decision === "SKIP" && e.target instanceof HTMLElement && e.target.closest("button,a,[role=tab]"))) return;
    e.preventDefault();
    answer(decision);
  };
  const handler = useRef(onKey);
  useEffect(() => {
    handler.current = onKey;
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => handler.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  /** O foco não fica no botão: o próximo espaço é "pular", não repetir a resposta. */
  const click = (work: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    work();
  };

  if (query.isPending) return <Skeleton className="h-72 rounded-xl" />;
  if (query.isError && !query.data) {
    return (
      <EmptyState
        title={photosErrorMessage(query.error)}
        action={
          <Button variant="outline" onClick={() => void query.refetch()}>
            Tentar de novo
          </Button>
        }
      />
    );
  }
  if (!current || !group) {
    return query.isFetching ? <Skeleton className="h-72 rounded-xl" /> : <EmptyState compact icon={Check} title="Nada a conferir" />;
  }

  return (
    <div className="space-y-4 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {group.member.name} · {photoCount(left)} a conferir
        </h3>
        {canReview && left > 1 && (
          <Button size="sm" variant="outline" className="gap-2" disabled={saving} onClick={click(confirmAll)}>
            <CheckCheck className="h-4 w-4" aria-hidden="true" /> Confirmar todas
          </Button>
        )}
      </div>
      <div className="mx-auto grid max-w-xl grid-cols-2 gap-3">
        <figure className="space-y-1.5">
          <Square>
            {current.member.referenceUrl ? (
              <img src={current.member.referenceUrl} alt={`Referência de ${current.member.name}`} className="h-full w-full object-cover" />
            ) : (
              <span className="px-3 text-center text-xs text-muted-foreground">Sem foto de referência</span>
            )}
          </Square>
          <figcaption className="text-center text-xs text-muted-foreground">Referência</figcaption>
        </figure>
        <figure className="space-y-1.5">
          <Square>
            <FaceCutout item={current} />
            <IconButton
              icon={Maximize2}
              label="Ver a foto inteira"
              className="absolute bottom-1 right-1 h-8 w-8 bg-black/40 text-white hover:bg-black/60 hover:text-white"
              onClick={click(() => setZoomed(current))}
            />
          </Square>
          <figcaption className="text-center text-xs text-muted-foreground">Foto do culto</figcaption>
        </figure>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
        {current.similarityBand && (
          <StatusBadge label={BAND_LABEL[current.similarityBand]} tone={current.similarityBand === "HIGH" ? "success" : "warning"} />
        )}
        {current.conflictWith.length > 0 && (
          <span className="text-muted-foreground">Também sugerido para {current.conflictWith.map((c) => c.member.name).join(", ")}</span>
        )}
      </div>
      {canReview && (
        <div className="flex flex-wrap justify-center gap-2">
          <Button className="gap-2" disabled={saving} onClick={click(() => answer("CONFIRM"))}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}É a mesma
            pessoa <Key>S</Key>
          </Button>
          <Button variant="outline" className="gap-2" disabled={saving} onClick={click(() => answer("REJECT"))}>
            <UserX className="h-4 w-4" aria-hidden="true" /> Não é <Key>N</Key>
          </Button>
          <Button variant="ghost" className="gap-2" disabled={saving} onClick={click(() => answer("SKIP"))}>
            <ArrowRight className="h-4 w-4" aria-hidden="true" /> Pular <Key>espaço</Key>
          </Button>
        </div>
      )}
      <Dialog open={zoomed !== null} onOpenChange={(open) => !open && setZoomed(null)}>
        <DialogContent className="max-w-5xl">
          <DialogTitle>{zoomed?.member.name}</DialogTitle>
          <DialogDescription className="sr-only">Foto inteira com o rosto marcado</DialogDescription>
          {zoomed?.photo.webUrl && (
            <div className="relative mx-auto w-fit">
              <img src={zoomed.photo.webUrl} alt="Foto inteira" className="max-h-[75dvh] w-auto" />
              {zoomed.face && (
                <span
                  className="absolute rounded border-2 border-amber-300"
                  style={{
                    left: `${zoomed.face.box.left * 100}%`,
                    top: `${zoomed.face.box.top * 100}%`,
                    width: `${zoomed.face.box.width * 100}%`,
                    height: `${zoomed.face.box.height * 100}%`,
                  }}
                />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const Key = ({ children }: { children: string }) => (
  <kbd className="hidden rounded border border-current px-1.5 text-[10px] opacity-60 sm:inline">{children}</kbd>
);

const Square = ({ children }: { children: ReactNode }) => (
  <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-lg border bg-muted">{children}</div>
);

/** O rosto recortado no navegador, sobre a versão web da foto: nenhum arquivo de rosto é gravado. */
export function FaceCutout({ item, className }: { item: MatchItem; className?: string }) {
  const { webUrl, width, height } = item.photo;
  if (!webUrl) return <span className="text-xs text-muted-foreground">Sem prévia</span>;
  if (!item.face || !width || !height) return <img src={webUrl} alt="Foto do culto" className={cn("h-full w-full object-contain", className)} />;
  const { x, y, size } = faceCrop(item.face.box, { width, height });
  const percent = (value: number) => `${(100 * value) / size}%`;
  return (
    <img
      src={webUrl}
      alt="Rosto na foto do culto"
      className={cn("absolute max-w-none", className)}
      style={{ width: percent(width), height: percent(height), left: percent(-x), top: percent(-y) }}
    />
  );
}
