import axios from "axios";

/**
 * Erros 400 do `ValidationPipe` por campo: cada frase `"<caminho> <texto>"` vira `{ [caminho]: texto }`
 * (caminho em `[\w.]+`, ex.: `requester.phone`, `items.0.quantity`). Outro status ou formato: `{}`.
 */
export function briefingFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!axios.isAxiosError(err) || err.response?.status !== 400) return out;
  const message = (err.response.data as { message?: unknown } | undefined)?.message;
  const list = Array.isArray(message) ? message : typeof message === "string" ? [message] : [];
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    const match = /^([\w.]+)\s+(.+)$/.exec(raw.trim());
    if (match && !(match[1] in out)) out[match[1]] = match[2];
  }
  return out;
}
