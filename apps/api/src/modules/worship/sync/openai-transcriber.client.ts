import { detectAudioType } from '../../storage/storage.service';
import {
  AudioTooLargeForTranscription,
  TRANSCRIBE_TIMEOUT_MS,
  Transcriber,
  TranscriberAuthError,
  TranscriberQuotaExceeded,
  TranscriberTimeout,
  TranscriberUnavailable,
  isNumber,
  parseWords,
  type Transcription,
} from './transcriber.client';

export const OPENAI_TRANSCRIPTIONS_URL = 'https://api.openai.com/v1/audio/transcriptions';
export const OPENAI_TRANSCRIBE_MODEL = 'whisper-1';
/** A API da OpenAI recusa arquivos maiores que isso (25 MB). */
export const OPENAI_MAX_AUDIO_BYTES = 25 * 1024 * 1024;
/** O Whisper guarda só os últimos ~224 tokens do prompt: cortar curto mantém o começo da letra inteiro. */
export const OPENAI_MAX_PROMPT = 600;

/**
 * Cliente da transcrição da OpenAI (`whisper-1`, palavras com tempo).
 * A chave nunca entra em mensagens de erro nem em logs.
 */
export class OpenAiTranscriberClient extends Transcriber {
  override readonly maxAudioBytes = OPENAI_MAX_AUDIO_BYTES;

  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    super();
  }

  /** Tira a chave (e qualquer `sk-...`) de um texto que vai para erro ou log. */
  private redact(text: string): string {
    let out = text;
    if (this.apiKey) out = out.split(this.apiKey).join('[chave omitida]');
    return out.replace(/sk-[A-Za-z0-9_*.-]{4,}/g, '[chave omitida]');
  }

  async transcribe(audio: Buffer, prompt: string): Promise<Transcription> {
    if (audio.length > OPENAI_MAX_AUDIO_BYTES) throw new AudioTooLargeForTranscription(audio.length);

    const form = new FormData();
    // A OpenAI decide o formato pela extensão e pelo tipo; sem formato reconhecido, vai como MP3.
    const type = detectAudioType(audio) ?? { mime: 'audio/mpeg', extension: '.mp3' };
    form.append('file', new Blob([new Uint8Array(audio)], { type: type.mime }), `audio${type.extension}`);
    form.append('model', OPENAI_TRANSCRIBE_MODEL);
    form.append('language', 'pt');
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('prompt', prompt.slice(0, OPENAI_MAX_PROMPT));

    let res: Response;
    try {
      res = await this.fetchFn(OPENAI_TRANSCRIPTIONS_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
      });
    } catch (err) {
      if ((err as Error)?.name === 'TimeoutError') throw new TranscriberTimeout();
      throw new TranscriberUnavailable(this.redact((err as Error)?.message ?? String(err)));
    }

    if (res.status === 401 || res.status === 403) throw new TranscriberAuthError(res.status);
    if (res.status === 429) throw new TranscriberQuotaExceeded();
    if (res.status === 413) throw new AudioTooLargeForTranscription(audio.length);
    if (res.status >= 500) throw new TranscriberUnavailable(`OpenAI HTTP ${res.status}`);
    if (!res.ok) {
      const body = this.redact((await res.text().catch(() => '')).slice(0, 200));
      throw new Error(`OpenAI respondeu HTTP ${res.status}: ${body}`);
    }

    let json: Record<string, unknown>;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch (err) {
      if ((err as Error)?.name === 'TimeoutError') throw new TranscriberTimeout();
      throw new Error(`Resposta inválida da OpenAI: ${this.redact((err as Error)?.message ?? String(err))}`);
    }
    return {
      words: parseWords(json?.words),
      durationSeconds: isNumber(json?.duration) ? json.duration : 0,
    };
  }
}
