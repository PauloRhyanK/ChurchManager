import { FileMusic, Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { importYoutube, type SongAudio } from "../api/worship-api";
import { AudioDropField } from "./AudioDropField";
import { CifraSearchDialog } from "./CifraSearchDialog";
import { YoutubeSearchDialog } from "./YoutubeSearchDialog";

export interface NewSongDraft {
  title: string;
  rawLyrics: string;
  file: File | null;
  audio?: SongAudio | null;
}

interface NewSongFormProps {
  draft: NewSongDraft;
  onChange: (draft: NewSongDraft) => void;
  onOrganize: () => void;
  /** Botões à esquerda do "Organizar" (Cancelar, Só adicionar ao roteiro…). */
  secondary: ReactNode;
  busy?: boolean;
  idPrefix: string;
}

/** Nome, letra e áudio opcional: o formulário de música nova, na página e no modal do roteiro. */
export function NewSongForm({ draft, onChange, onOrganize, secondary, busy, idPrefix }: NewSongFormProps) {
  const [youtubeOpen, setYoutubeOpen] = useState(false);
  const [cifraOpen, setCifraOpen] = useState(false);
  const [pendingCifra, setPendingCifra] = useState<string | null>(null);
  const ready = draft.title.trim().length > 0 && draft.rawLyrics.trim().length > 0;

  async function handleImportYoutube(urlOrId: string) {
    const res = await importYoutube(urlOrId);
    onChange({
      ...draft,
      title: draft.title.trim() ? draft.title : res.title,
      rawLyrics: draft.rawLyrics.trim() ? draft.rawLyrics : res.lyrics ?? "",
      audio: res.audio,
      file: null,
    });
    toast.success("Áudio e informações importados do YouTube!");
  }

  function applyCifra(rawLyrics: string) {
    onChange({ ...draft, rawLyrics });
    toast.success("Letra e partes importadas da cifra!");
  }

  function handlePickCifra(rawLyrics: string) {
    if (draft.rawLyrics.trim()) setPendingCifra(rawLyrics);
    else applyCifra(rawLyrics);
  }

  return (
    <>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onOrganize();
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${idPrefix}-nome`} className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Nome da música
          </Label>
          <Input
            id={`${idPrefix}-nome`}
            value={draft.title}
            maxLength={255}
            onChange={(e) => onChange({ ...draft, title: e.target.value })}
            placeholder="Como a equipe chama esta música"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${idPrefix}-letra`} className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Letra
          </Label>
          <Textarea
            id={`${idPrefix}-letra`}
            value={draft.rawLyrics}
            maxLength={20000}
            onChange={(e) => onChange({ ...draft, rawLyrics: e.target.value })}
            placeholder="Cole do jeito que veio, com os recados da banda."
            className="min-h-[220px] resize-y rounded-xl px-5 py-4 text-base leading-relaxed"
          />
          <div>
            <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => setCifraOpen(true)}>
              <FileMusic className="h-4 w-4" />
              Buscar cifra
            </Button>
          </div>
          <p className="text-[13px] text-muted-foreground">
            Linha em branco separa as partes. <code>//</code> é recado para a banda e <code>(2x)</code> repete a linha.
          </p>
        </div>
        <AudioDropField
          file={draft.file}
          remoteAudio={draft.audio}
          onChange={(file) => onChange({ ...draft, file, audio: file ? null : draft.audio })}
          onClearRemoteAudio={() => onChange({ ...draft, audio: null })}
          onOpenYoutube={() => setYoutubeOpen(true)}
          onInvalid={(message) => toast.error(message)}
          disabled={busy}
        />
        <div className="flex flex-wrap justify-end gap-2.5">
          {secondary}
          <Button type="submit" disabled={!ready || busy} className="gap-2">
            <Sparkles className="h-4 w-4" />
            Organizar
          </Button>
        </div>
      </form>

      <YoutubeSearchDialog
        open={youtubeOpen}
        onOpenChange={setYoutubeOpen}
        initialQuery={draft.title}
        onImport={handleImportYoutube}
      />
      <CifraSearchDialog
        open={cifraOpen}
        onOpenChange={setCifraOpen}
        initialQuery={draft.title}
        onPick={handlePickCifra}
      />

      <AlertDialog open={pendingCifra !== null} onOpenChange={(open) => !open && setPendingCifra(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Substituir a letra atual pela da cifra?</AlertDialogTitle>
            <AlertDialogDescription>O texto que já está no campo Letra será trocado.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingCifra !== null) applyCifra(pendingCifra);
                setPendingCifra(null);
              }}
            >
              Substituir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
