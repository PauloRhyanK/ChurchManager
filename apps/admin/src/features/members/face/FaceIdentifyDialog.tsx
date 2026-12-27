import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FaceIdentifyPanel, type FaceIdentifyPanelProps } from "./FaceIdentifyPanel";

export interface FaceIdentifyDialogProps extends Omit<FaceIdentifyPanelProps, "onFinished" | "className"> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
}

/**
 * Identifica uma pessoa pelo rosto. Uso:
 * `<FaceIdentifyDialog open={o} onOpenChange={setO} candidates={ids} onIdentified={(m, info) => ...} />`
 * `candidates` restringe a busca; `continuous` mantém aberto para um atrás do outro.
 */
export function FaceIdentifyDialog({ open, onOpenChange, title = "Reconhecer rosto", description, continuous, ...panel }: FaceIdentifyDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[95vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description ?? "A câmera roda neste aparelho; nenhuma imagem é guardada."}</DialogDescription>
        </DialogHeader>
        {/* Só monta com o diálogo aberto: a câmera liga e desliga junto. */}
        {open && <FaceIdentifyPanel {...panel} continuous={continuous} onFinished={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
