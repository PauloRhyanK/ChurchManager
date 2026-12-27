import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { photosErrorMessage } from "../api";
import { facesApi } from "./api";
import { PersonLookup } from "./PersonLookup";
import { faceKeys, type FaceBox, type PhotoPerson } from "./types";

export interface PhotoPeopleConfig {
  albumId: string;
  /** Marcar e desmarcar; sem isto, as caixas são só leitura. */
  canTag: boolean;
  /** Pessoas confirmadas na foto depois da mudança. */
  onChanged: (photoId: string, people: number) => void;
}

/** Rostos e pessoas da foto aberta. */
export function usePhotoPeople({ albumId, onChanged }: PhotoPeopleConfig, photoId: string) {
  const qc = useQueryClient();
  const key = faceKeys.photo(albumId, photoId);
  const query = useQuery({ queryKey: key, queryFn: () => facesApi.faces(albumId, photoId) });
  const people = [...(query.data?.faces ?? []).flatMap((f) => f.people), ...(query.data?.others ?? [])];
  const settle = async () => {
    void qc.invalidateQueries({ queryKey: faceKeys.people(albumId) });
    void qc.invalidateQueries({ queryKey: faceKeys.matches(albumId) });
    await qc.invalidateQueries({ queryKey: key });
  };
  const confirmed = (list: PhotoPerson[]) => list.filter((p) => p.status === "CONFIRMED").length;
  const onError = (err: unknown) => toast.error(photosErrorMessage(err));
  const tag = useMutation({
    mutationFn: (input: { memberId: string; faceId?: string }) => facesApi.tag(albumId, photoId, input),
    onSuccess: (added) => onChanged(photoId, confirmed([...people.filter((p) => p.id !== added.id), added])),
    onError,
    onSettled: settle,
  });
  const untag = useMutation({
    mutationFn: (matchId: string) => facesApi.untag(albumId, photoId, matchId),
    onSuccess: (_, matchId) => onChanged(photoId, confirmed(people.filter((p) => p.id !== matchId))),
    onError,
    onSettled: settle,
  });
  return { query, people, tag, untag };
}
export type PhotoPeople = ReturnType<typeof usePhotoPeople>;

type Asking = { faceId?: string; box: Pick<FaceBox, "left" | "top"> & Partial<FaceBox> };

/**
 * Caixas sobre a foto; ocupa exatamente a área da imagem. Clicar numa caixa, ou num ponto sem caixa,
 * pergunta "quem é?".
 */
export function FaceBoxes({ data, canTag }: { data: PhotoPeople; canTag: boolean }) {
  const [asking, setAsking] = useState<Asking | null>(null);
  const place = (box: Asking["box"]) => ({
    left: `${box.left * 100}%`,
    top: `${box.top * 100}%`,
    width: `${(box.width ?? 0) * 100}%`,
    height: `${(box.height ?? 0) * 100}%`,
  });

  return (
    <div
      className={cn("absolute inset-0", canTag && "cursor-crosshair")}
      onClick={(e) => {
        if (!canTag || asking) return;
        const area = e.currentTarget.getBoundingClientRect();
        if (area.width === 0 || area.height === 0) return;
        setAsking({ box: { left: (e.clientX - area.left) / area.width, top: (e.clientY - area.top) / area.height } });
      }}
    >
      {(data.query.data?.faces ?? []).map((face) => {
        const names = face.people.map((p) => p.member.name).join(", ");
        const label = face.minor ? "Menor de idade" : names || "Rosto sem nome";
        return (
          <button
            key={face.id}
            type="button"
            aria-label={label}
            title={label}
            disabled={!canTag}
            onClick={(e) => {
              e.stopPropagation();
              setAsking({ faceId: face.id, box: face.box });
            }}
            style={place(face.box)}
            className={cn(
              "absolute rounded border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
              face.minor ? "border-dashed border-white/80" : names ? "border-emerald-400" : "border-amber-300",
            )}
          >
            {names && (
              <span className="absolute left-0 top-full mt-0.5 max-w-40 truncate rounded bg-black/70 px-1 text-xs text-white">{names}</span>
            )}
          </button>
        );
      })}
      <Popover open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        {asking && (
          <PopoverAnchor asChild>
            <span className="pointer-events-none absolute" style={place(asking.box)} />
          </PopoverAnchor>
        )}
        <PopoverContent className="w-72 p-0" collisionPadding={8} onClick={(e) => e.stopPropagation()}>
          <p className="px-3 pt-3 text-sm font-medium">Quem é?</p>
          <PersonLookup
            onPick={(person) => {
              data.tag.mutate({ memberId: person.id, ...(asking?.faceId ? { faceId: asking.faceId } : {}) });
              setAsking(null);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** As pessoas ligadas à foto, embaixo dela. */
export function PhotoPeopleBar({ data, canTag }: { data: PhotoPeople; canTag: boolean }) {
  if (data.query.isError) return <p className="px-4 text-center text-xs text-white/70">{photosErrorMessage(data.query.error)}</p>;
  if (data.people.length === 0) return null;
  return (
    <ul aria-label="Pessoas na foto" className="flex max-h-24 flex-none flex-wrap justify-center gap-1.5 overflow-y-auto px-4 pt-2">
      {data.people.map((p) => (
        <li key={p.id} className="flex items-center gap-1 rounded-full bg-white/15 py-0.5 pl-3 pr-1 text-xs">
          {p.member.name}
          {p.status === "PENDING" && <span className="text-white/70">· a conferir</span>}
          {canTag ? (
            <button
              type="button"
              aria-label={`Tirar ${p.member.name} desta foto`}
              title="Tirar desta foto"
              disabled={data.untag.isPending}
              onClick={() => data.untag.mutate(p.id)}
              className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/20"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : (
            <span className="w-2" />
          )}
        </li>
      ))}
    </ul>
  );
}
