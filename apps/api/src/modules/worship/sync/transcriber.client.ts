import type { TranscriptWord } from './lyrics-aligner';

/** Tempo máximo de uma transcrição (10 minutos). */
export const TRANSCRIBE_TIMEOUT_MS = 600_000;

/** O transcritor não respondeu (fora do ar, reiniciando, rede). */
export class TranscriberUnavailable extends Error {
  constructor(detail: string) {
    super(`Transcritor indisponível: ${detail}`);
    this.name = 'TranscriberUnavailable';
  }
}

/** A transcrição passou do tempo máximo. */
export class TranscriberTimeout extends Error {
  constructor() {
    super(`Transcrição passou de ${TRANSCRIBE_TIMEOUT_MS / 1000} s`);
    this.name = 'TranscriberTimeout';
  }
}

export interface Transcription {
  words: TranscriptWord[];
  durationSeconds: number;
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Palavras bem formadas da resposta; o resto é descartado. */
function parseWords(input: unknown): TranscriptWord[] {
  if (!Array.isArray(input)) return [];
  const out: TranscriptWord[] = [];
  for (const w of input) {
    if (!w || typeof w !== 'object') continue;
    const { word, start, end } = w as Record<string, unknown>;
    if (typeof word === 'string' && isNumber(start) && isNumber(end)) out.push({ word, start, end });
  }
  return out;
}

/** Cliente HTTP do serviço interno de transcrição (apps/transcriber). */
export class TranscriberClient {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly token: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async transcribe(audio: Buffer, prompt: string): Promise<Transcription> {
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(audio)]), 'audio');
    form.append('prompt', prompt);

    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/transcribe`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}` },
        body: form,
        signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
      });
    } catch (err) {
      if ((err as Error)?.name === 'TimeoutError') throw new TranscriberTimeout();
      throw new TranscriberUnavailable((err as Error)?.message ?? String(err));
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new TranscriberUnavailable(`HTTP ${res.status}`);
    }
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`Transcritor respondeu HTTP ${res.status}: ${body}`);
    }
    let json: Record<string, unknown>;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch (err) {
      if ((err as Error)?.name === 'TimeoutError') throw new TranscriberTimeout();
      throw err;
    }
    return {
      words: parseWords(json?.words),
      durationSeconds: isNumber(json?.durationSeconds) ? json.durationSeconds : 0,
    };
  }
}
