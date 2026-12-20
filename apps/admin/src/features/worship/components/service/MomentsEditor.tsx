import { Music, Plus, Theater, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { MomentKind, PonteAction } from "../../api/worship-api";
import {
  MAX_MOMENTS,
  MOMENT_KINDS,
  MOMENT_KIND_LABEL,
} from "../../lib/moments";
import { SortableList } from "./SortableList";

export interface MomentDraft {
  id?: string;
  name: string;
  kind: MomentKind;
  durationMinutes: number;
  /** Só em SONG: a música; nula = espaço reservado. */
  songId?: string | null;
  /** Só quando as ações deste momento mudaram; ausente = a API mantém as que ele tem. */
  actions?: PonteAction[] | null;
}

/** Um momento na tela: o que se edita mais o horário já calculado. */
export interface EditorMoment {
  id: string;
  name: string;
  kind: MomentKind;
  durationMinutes: number;
  startsAt: string;
  /** Diferente de `durationMinutes` quando a duração é calculada (música pelo áudio). */
  effectiveMinutes: number;
  songId?: string | null;
}

interface MomentsEditorProps {
  moments: EditorMoment[];
  canEdit: boolean;
  /** Trava a lista enquanto uma alteração está sendo gravada. */
  saving?: boolean;
  /** Recebe a lista inteira, na ordem, a cada alteração. */
  onSave: (moments: MomentDraft[]) => void;
  /** Mostra o seletor de tipo em cada linha (modelos). */
  showKind?: boolean;
  /** Texto depois da duração de uma linha (ex.: a palavra estimada). */
  durationNote?: (moment: EditorMoment) => ReactNode;
  /** Botões à direita de uma linha, antes do remover (ex.: "4 músicas"). */
  rowExtra?: (moment: EditorMoment) => ReactNode;
  emptyText: string;
  /** Rodapé à direita (ex.: "7 momentos · termina às 20:17"). */
  footer: ReactNode;
  /**
   * Como desenhar um item de música (roteiro do culto). Sem isto, a música é
   * uma linha como as outras (o espaço reservado dos modelos).
   */
  renderSong?: (moment: EditorMoment, index: number) => ReactNode;
  /** Mostra "+ Música" ao lado de "+ Momento". */
  onAddSong?: () => void;
  /** Mostra "+ Apresentação" (momento já com vídeo, luz do palco e luzes do templo). */
  onAddPresentation?: () => void;
  /** Momento escolhido (fica destacado) e como escolher outro. */
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Linha abaixo do nome (ex.: as etiquetas das ações). */
  rowBelow?: (moment: EditorMoment) => ReactNode;
  /** Bloco abaixo da linha (ex.: o editor de ações na tela estreita). */
  rowDetail?: (moment: EditorMoment) => ReactNode;
}

const toDraft = (m: EditorMoment): MomentDraft => ({
  id: m.id,
  name: m.name,
  kind: m.kind,
  durationMinutes: m.durationMinutes,
  songId: m.songId ?? null,
});

/** A faixa roxa das músicas no roteiro. */
const SONG_ROW = "bg-primary/[0.03] shadow-[inset_3px_0_0_hsl(var(--primary))]";
/** O momento escolhido para ver as ações. */
const SELECTED_ROW = "bg-primary/[0.06] ring-2 ring-inset ring-primary/40";

/** Nome e duração de um momento: confirma ao sair do campo, se mudou e é válido. */
function MomentFields({
  moment,
  canEdit,
  note,
  onCommit,
}: {
  moment: EditorMoment;
  canEdit: boolean;
  note: ReactNode;
  onCommit: (patch: Partial<MomentDraft>) => void;
}) {
  const [name, setName] = useState(moment.name);
  const [minutes, setMinutes] = useState(String(moment.durationMinutes));
  useEffect(() => setName(moment.name), [moment.name]);
  useEffect(
    () => setMinutes(String(moment.durationMinutes)),
    [moment.durationMinutes],
  );

  const computed = moment.effectiveMinutes !== moment.durationMinutes;
  return (
    <>
      <input
        aria-label={`Nome do momento ${moment.name}`}
        value={name}
        maxLength={120}
        disabled={!canEdit}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => {
          const next = name.trim();
          if (!next) setName(moment.name);
          else if (next !== moment.name) onCommit({ name: next });
        }}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1.5 text-[15px] font-semibold hover:border-input focus:border-input focus:outline-none focus:ring-2 focus:ring-ring"
      />
      {computed ? (
        <span
          className="flex-none text-sm tabular-nums text-muted-foreground"
          title="Soma dos áudios das músicas"
        >
          {moment.effectiveMinutes} min
        </span>
      ) : (
        <label className="flex flex-none items-center gap-1.5 text-sm text-muted-foreground">
          <input
            aria-label={`Duração de ${moment.name} em minutos`}
            inputMode="numeric"
            value={minutes}
            disabled={!canEdit}
            onChange={(e) =>
              setMinutes(e.target.value.replace(/\D/g, "").slice(0, 3))
            }
            onBlur={() => {
              const next = Number(minutes);
              if (!Number.isInteger(next) || next < 1 || next > 600)
                setMinutes(String(moment.durationMinutes));
              else if (next !== moment.durationMinutes)
                onCommit({ durationMinutes: next });
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            className="w-12 rounded-md border border-transparent bg-transparent px-1.5 py-1.5 text-right tabular-nums text-foreground hover:border-input focus:border-input focus:outline-none focus:ring-2 focus:ring-ring"
          />
          min
          {note}
        </label>
      )}
    </>
  );
}

/**
 * A lista de momentos de um culto ou de um modelo: acrescentar, renomear,
 * mudar duração (e tipo, nos modelos), remover e arrastar para reordenar.
 */
export function MomentsEditor({
  moments,
  canEdit,
  saving = false,
  onSave,
  showKind = false,
  durationNote,
  rowExtra,
  emptyText,
  footer,
  renderSong,
  onAddSong,
  onAddPresentation,
  selectedId,
  onSelect,
  rowBelow,
  rowDetail,
}: MomentsEditorProps) {
  const drafts = moments.map(toDraft);
  const items = moments.map((m) => ({ ...m, key: m.id }));
  const patch = (index: number, change: Partial<MomentDraft>) =>
    onSave(drafts.map((d, i) => (i === index ? { ...d, ...change } : d)));
  const selectable = !!(onSelect || rowBelow || rowDetail);

  return (
    <div className="flex flex-col gap-4">
      {items.length === 0 ? (
        <p className="rounded-xl border px-5 py-8 text-center text-sm text-muted-foreground">
          {emptyText}
        </p>
      ) : (
        <SortableList
          items={items}
          disabled={!canEdit || saving}
          labelOf={(m) => m.name}
          onReorder={(next) => onSave(next.map(toDraft))}
          rowClassName={(moment) =>
            `${moment.kind === "SONG" ? SONG_ROW : ""} ${moment.id === selectedId ? SELECTED_ROW : ""}`
          }
          renderItem={(moment, index) => {
            const line = (
            <>
              <span className="w-12 flex-none text-sm font-semibold tabular-nums">
                {moment.startsAt}
              </span>
              {moment.kind === "SONG" && renderSong ? (
                renderSong(moment, index)
              ) : (
                <MomentFields
                  moment={moment}
                  canEdit={canEdit && !saving}
                  note={durationNote?.(moment)}
                  onCommit={(change) => patch(index, change)}
                />
              )}
              {showKind && (
                <select
                  aria-label={`Tipo de ${moment.name}`}
                  value={moment.kind}
                  disabled={!canEdit || saving}
                  onChange={(e) =>
                    patch(index, { kind: e.target.value as MomentKind })
                  }
                  className="h-9 flex-none rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {MOMENT_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {MOMENT_KIND_LABEL[kind]}
                    </option>
                  ))}
                </select>
              )}
              {rowExtra?.(moment)}
              {canEdit && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remover ${moment.name}`}
                  disabled={saving}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSave(drafts.filter((_, i) => i !== index));
                  }}
                  className="flex-none text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </>
            );
            if (!selectable) return line;
            const below = rowBelow?.(moment);
            return (
              // Tocar (ou focar) em qualquer parte da linha escolhe o momento.
              <div
                className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1"
                onClick={() => onSelect?.(moment.id)}
                onFocus={() => onSelect?.(moment.id)}
              >
                <div className="flex min-w-0 items-center gap-3">{line}</div>
                {below && <div className="pl-[3.75rem]">{below}</div>}
                {rowDetail?.(moment)}
              </div>
            );
          }}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {canEdit ? (
          <span className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              className="gap-2"
              disabled={saving || drafts.length >= MAX_MOMENTS}
              onClick={() =>
                onSave([
                  ...drafts,
                  { name: "Novo momento", kind: "GENERIC", durationMinutes: 5 },
                ])
              }
            >
              <Plus className="h-4 w-4" />
              Momento
            </Button>
            {onAddSong && (
              <Button
                type="button"
                variant="outline"
                className="gap-2"
                disabled={saving || drafts.length >= MAX_MOMENTS}
                onClick={onAddSong}
              >
                <Music className="h-4 w-4" />
                Música
              </Button>
            )}
            {onAddPresentation && (
              <Button
                type="button"
                variant="outline"
                className="gap-2"
                disabled={saving || drafts.length >= MAX_MOMENTS}
                onClick={onAddPresentation}
              >
                <Theater className="h-4 w-4" />
                Apresentação
              </Button>
            )}
          </span>
        ) : (
          <span />
        )}
        <span className="text-sm text-muted-foreground">{footer}</span>
      </div>
    </div>
  );
}
