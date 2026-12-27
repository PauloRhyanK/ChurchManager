import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiStatus, publicErrorMessage } from "../api";
import { createBatch } from "./api";
import type { BatchSession } from "./batch-session";

export interface IdentityStepProps {
  slug: string;
  token: string;
  consentText: string;
  initial: { name: string; contact: string };
  /** Por que a pessoa voltou para cá. */
  notice?: string;
  onStart: (session: BatchSession) => void;
  onClosed: () => void;
}

/** Passo 1: quem envia e o aceite, com o texto inteiro à vista. A caixa nunca vem marcada. */
export function IdentityStep({ slug, token, consentText, initial, notice, onStart, onClosed }: IdentityStepProps) {
  const [name, setName] = useState(initial.name);
  const [contact, setContact] = useState(initial.contact);
  const [accepted, setAccepted] = useState(false);
  const [website, setWebsite] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = name.trim().length >= 2 && accepted;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    try {
      const { batchToken } = await createBatch(slug, token, { name, contact, accepted, website });
      onStart({ batchToken, name: name.trim(), contact: contact.trim(), startedAt: Date.now() });
    } catch (err) {
      if (apiStatus(err) === 410) return onClosed();
      setError(publicErrorMessage(err));
      setSending(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-5 rounded-xl border bg-card p-5" noValidate>
      {notice && (
        <p role="status" className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          {notice}
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="upload-name">Seu nome</Label>
        <Input id="upload-name" value={name} maxLength={255} autoComplete="name" onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="upload-contact">WhatsApp ou e-mail (opcional)</Label>
        <Input id="upload-contact" value={contact} maxLength={255} onChange={(e) => setContact(e.target.value)} />
      </div>
      {/* Armadilha para robôs: fora da tela, do Tab, do leitor de tela e do preenchimento automático. */}
      <input
        type="text"
        name="website"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="absolute -left-[9999px] h-px w-px opacity-0"
      />
      <div className="space-y-3 rounded-lg bg-muted/60 p-4">
        <p id="upload-consent" className="whitespace-pre-line text-sm">
          {consentText}
        </p>
        <div className="flex items-center gap-3">
          <Checkbox
            id="upload-accept"
            className="h-5 w-5"
            checked={accepted}
            aria-describedby="upload-consent"
            onCheckedChange={(v) => setAccepted(v === true)}
          />
          <Label htmlFor="upload-accept" className="flex-1 cursor-pointer py-1">
            Li e aceito
          </Label>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={!ready || sending}>
        {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
        Continuar
      </Button>
    </form>
  );
}
