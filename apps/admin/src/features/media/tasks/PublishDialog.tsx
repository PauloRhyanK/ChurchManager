import { useId, useState } from "react";
import { DateField } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { toDateInputValue } from "@/lib/format";
import { ActionDialog } from "./ActionDialog";
import type { PublishBody } from "./api";

const LINK = /^https?:\/\/\S+\.\S+$/i;

interface PublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (body: PublishBody) => Promise<unknown>;
}

/** Data (hoje, já preenchida) e link opcional da publicação. */
export function PublishDialog({ open, onOpenChange, onConfirm }: PublishDialogProps) {
  const id = useId();
  const [day, setDay] = useState("");
  const [link, setLink] = useState("");
  const url = link.trim();
  const badLink = url !== "" && !LINK.test(url);

  function confirm() {
    const now = new Date();
    // Só o dia é escolhido: meio-dia local, para nenhum fuso o virar no dia vizinho.
    const at = day === toDateInputValue(now) ? now : new Date(`${day}T12:00:00`);
    return onConfirm({ publishedAt: at.toISOString(), publishedUrl: url || null });
  }

  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      onOpened={() => {
        setDay(toDateInputValue(new Date()));
        setLink("");
      }}
      title="Publicar demanda"
      confirmLabel="Publicar"
      disabled={!day || badLink}
      onConfirm={confirm}
    >
      <div className="space-y-1.5">
        <label htmlFor={`${id}-day`} className="text-sm font-medium">
          Data da publicação
        </label>
        <DateField id={`${id}-day`} value={day} onChange={setDay} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${id}-link`} className="text-sm font-medium">
          Link (opcional)
        </label>
        <Input id={`${id}-link`} type="url" maxLength={500} placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} />
        {badLink && <p className="text-xs text-destructive">O link começa com http:// ou https://.</p>}
      </div>
    </ActionDialog>
  );
}
