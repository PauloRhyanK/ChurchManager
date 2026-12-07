import { OPENAI_TRANSCRIBE_MODEL, OpenAiTranscriberClient } from './openai-transcriber.client';
import { Transcriber, TranscriberClient, TranscriberUnavailable, type Transcription } from './transcriber.client';
import type { WorshipSyncConfig } from './worship-sync.service';

/** Sem provedor configurado: a sincronização fica desligada e o worker nem roda. */
export class DisabledTranscriber extends Transcriber {
  async transcribe(_audio: Buffer, _prompt: string): Promise<Transcription> {
    throw new TranscriberUnavailable('nenhum provedor de transcrição configurado');
  }
}

/** OpenAI se houver OPENAI_API_KEY; senão o transcritor próprio (TRANSCRIBER_URL); senão desligado. */
export function createTranscriber(config: WorshipSyncConfig, fetchFn: typeof fetch = fetch): Transcriber {
  if (config.provider === 'openai' && config.openAiApiKey) return new OpenAiTranscriberClient(config.openAiApiKey, fetchFn);
  if (config.provider === 'self-hosted' && config.transcriberUrl) {
    return new TranscriberClient(config.transcriberUrl, config.transcriberToken, fetchFn);
  }
  return new DisabledTranscriber();
}

/** Só o host (e a porta) da URL: sem usuário, senha, caminho ou query no log. */
function hostOf(url: string | null): string {
  try {
    return new URL(url ?? '').host || 'URL inválida';
  } catch {
    return 'URL inválida';
  }
}

/** Linha de log do boot: diz o provedor, nunca a chave. */
export function describeTranscriber(config: WorshipSyncConfig): string {
  if (config.provider === 'openai') return `Sincronização automática: ligada (OpenAI ${OPENAI_TRANSCRIBE_MODEL}).`;
  if (config.provider === 'self-hosted') return `Sincronização automática: ligada (transcritor próprio em ${hostOf(config.transcriberUrl)}).`;
  return 'Sincronização automática: desligada.';
}
