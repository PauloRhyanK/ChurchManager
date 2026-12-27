import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ENGINE_OFF_MESSAGE } from '../face-constants';
import type { FaceEngine } from './face-engine';
import { FakeFaceEngine } from './fake-face-engine';
import { RekognitionFaceEngine } from './rekognition-face-engine';
import { ThrottledFaceEngine } from './throttled-face-engine';

export type FaceEngineConfig = {
  engine: 'rekognition' | 'fake' | 'off';
  region: string;
  prefix: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** Por que o motor pedido não ligou. Vai para o log; nunca leva o valor de uma chave. */
  problem?: string;
};

/** Configuração incompleta não derruba a API: o motor fica desligado e `problem` diz o que falta. */
export function readFaceEngineConfig(env: Record<string, string | undefined>): FaceEngineConfig {
  const value = (key: string) => env[key]?.trim() || undefined;
  const asked = value('MEDIA_FACE_ENGINE') ?? 'off';
  const region = value('MEDIA_FACE_AWS_REGION') ?? 'sa-east-1';
  const prefix = value('MEDIA_FACE_COLLECTION_PREFIX');
  const off = { engine: 'off', region, prefix: prefix ?? '' } as const;
  if (asked === 'off') return off;
  if (asked === 'fake') return { engine: 'fake', region, prefix: prefix ?? 'cm-fake' };
  if (asked !== 'rekognition') return { ...off, problem: 'MEDIA_FACE_ENGINE aceita rekognition, fake ou off.' };
  const required = ['MEDIA_FACE_COLLECTION_PREFIX', 'MEDIA_FACE_AWS_ACCESS_KEY_ID', 'MEDIA_FACE_AWS_SECRET_ACCESS_KEY'];
  const missing = required.filter((key) => !value(key));
  if (missing.length > 0) return { ...off, problem: `Faltam variáveis do motor de reconhecimento: ${missing.join(', ')}.` };
  return {
    engine: 'rekognition',
    region,
    prefix: prefix!,
    accessKeyId: value('MEDIA_FACE_AWS_ACCESS_KEY_ID'),
    secretAccessKey: value('MEDIA_FACE_AWS_SECRET_ACCESS_KEY'),
  };
}

export function buildFaceEngine(cfg: FaceEngineConfig): FaceEngine | null {
  if (cfg.engine === 'off') return null;
  if (cfg.engine === 'fake') return new ThrottledFaceEngine(new FakeFaceEngine());
  return new ThrottledFaceEngine(
    new RekognitionFaceEngine({ region: cfg.region, accessKeyId: cfg.accessKeyId!, secretAccessKey: cfg.secretAccessKey! }),
  );
}

/** O motor, se estiver ligado, e os nomes de coleção desta instalação. */
@Injectable()
export class FaceEngineGate {
  readonly name: FaceEngineConfig['engine'];
  readonly enabled: boolean;
  readonly prefix: string;

  constructor(
    private readonly engine: FaceEngine | null,
    cfg: FaceEngineConfig,
  ) {
    this.enabled = engine !== null;
    this.name = engine ? cfg.engine : 'off';
    this.prefix = cfg.prefix;
  }

  require(): FaceEngine {
    if (!this.engine) throw new ServiceUnavailableException(ENGINE_OFF_MESSAGE);
    return this.engine;
  }

  collectionId(albumId: string): string {
    return `${this.prefix}-${albumId}`;
  }
}
