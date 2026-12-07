import { useEffect, useState } from "react";
import { ExternalLink, FileMusic, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getApiErrorMessage } from "@/lib/api";
import { parseCifraText, searchCifras, type CifraSearchResult } from "../api/worship-api";

interface CifraSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialQuery?: string;
  /** Recebe a letra já no formato do organizador (partes entre colchetes). */
  onPick: (rawLyrics: string) => void;
}

const CIFRA_URL = /^https:\/\/(www\.)?cifraclub\.com\.br\//;

/**
 * O Cifra Club bloqueia leitura pelo servidor (403): a pessoa abre a cifra numa aba,
 * copia e cola aqui, e a API transforma o texto em letra com partes.
 */
export function CifraSearchDialog({ open, onOpenChange, initialQuery = "", onPick }: CifraSearchDialogProps) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<CifraSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [pasted, setPasted] = useState("");
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // O diálogo fica montado no formulário: a cada abertura, volta a sugerir o nome atual da música.
  useEffect(() => {
    if (open) setQuery(initialQuery);
  }, [open, initialQuery]);

  async function handleSearch(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const q = query.trim();
    if (q.length < 2) return;
    setSearching(true);
    setError(null);
    try {
      const items = await searchCifras(q);
      setResults(items.filter((item) => CIFRA_URL.test(item.url)));
      if (items.length === 0) toast.info("Nenhuma cifra encontrada para esta busca.");
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSearching(false);
    }
  }

  async function handleUse() {
    const text = pasted.trim();
    if (!text) return;
    setParsing(true);
    setError(null);
    try {
      const { rawLyrics } = await parseCifraText(text);
      onPick(rawLyrics);
      onOpenChange(false);
      setResults([]);
      setPasted("");
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setParsing(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (parsing ? undefined : onOpenChange(next))}>
      <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-2xl flex max-h-[85vh] flex-col overflow-y-auto p-6 gap-4">
        <DialogHeader className="shrink-0 text-left">
          <DialogTitle className="flex items-center gap-2">
            <FileMusic className="h-5 w-5 text-primary shrink-0" />
            Buscar cifra
          </DialogTitle>
          <DialogDescription>
            Abra a cifra, selecione da primeira parte até o fim da música, copie e cole aqui. Os acordes são removidos e
            as partes (refrão, ponte…) viram partes do louvor.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSearch} className="flex gap-2 shrink-0">
          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ex: Gratidão Felipe Rodrigues…"
              aria-label="Nome da música"
              className="pl-9 w-full"
              disabled={searching || parsing}
            />
          </div>
          <Button type="submit" disabled={query.trim().length < 2 || searching || parsing} className="shrink-0 gap-2">
            {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : "Buscar"}
          </Button>
        </form>

        {results.length > 0 && (
          <div className="flex flex-col gap-2 shrink-0">
            <span className="text-xs font-semibold text-muted-foreground">Resultados encontrados:</span>
            {results.map((item) => (
              <div
                key={item.url}
                className="flex items-center justify-between gap-3 rounded-xl border bg-card p-3.5"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <b className="truncate text-sm leading-tight" title={item.title}>
                    {item.title}
                  </b>
                  <span className="truncate text-xs text-muted-foreground">{item.artist}</span>
                </div>
                <Button asChild size="sm" variant="outline" className="shrink-0 gap-1.5">
                  <a href={item.url} target="_blank" rel="noopener noreferrer">
                    Abrir no Cifra Club
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </Button>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2 shrink-0">
          <Label htmlFor="cifra-colada" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Cole aqui a cifra copiada da página
          </Label>
          <Textarea
            id="cifra-colada"
            value={pasted}
            maxLength={20000}
            onChange={(e) => setPasted(e.target.value)}
            disabled={parsing}
            className="min-h-[160px] resize-y"
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-destructive shrink-0">
            {error}
          </p>
        )}

        <div className="flex justify-end shrink-0">
          <Button onClick={handleUse} disabled={!pasted.trim() || parsing} className="gap-2">
            {parsing && <Loader2 className="h-4 w-4 animate-spin" />}
            Usar esta cifra
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
