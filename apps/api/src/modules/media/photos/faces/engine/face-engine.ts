export type EngineFace = {
  faceId?: string;
  /** De 0 a 1, em relação à largura e à altura da imagem. */
  box: { left: number; top: number; width: number; height: number };
  confidence: number;
  sharpness: number;
  brightness: number;
  ageLow?: number;
  ageHigh?: number;
};

export interface FaceEngine {
  readonly name: 'rekognition' | 'fake';
  /** Não falha se a coleção já existe. */
  createCollection(collectionId: string): Promise<void>;
  /** Não falha se a coleção já não existe. */
  deleteCollection(collectionId: string): Promise<void>;
  listCollections(prefix: string): Promise<string[]>;
  /** Detecta e guarda no índice os rostos de uma foto do álbum. Sem `faceId` = visto, mas não guardado. */
  indexImage(collectionId: string, image: Buffer, externalId: string, maxFaces: number): Promise<EngineFace[]>;
  deleteFaces(collectionId: string, faceIds: string[]): Promise<void>;
  /** Procura no índice o maior rosto da imagem. Não guarda a imagem. */
  searchByImage(collectionId: string, image: Buffer, minSimilarity: number): Promise<{ faceId: string; similarity: number }[]>;
  /** Só olha: quantos rostos há e a qualidade de cada um. Não guarda nada. */
  inspect(image: Buffer): Promise<EngineFace[]>;
}

/** Token de injeção. O valor é `FaceEngine | null`; `null` = reconhecimento desligado. */
export const FACE_ENGINE = Symbol('FACE_ENGINE');

/** O motor recusou por excesso de chamadas: o job volta à fila. */
export class FaceEngineBusyError extends Error {
  constructor(cause?: unknown) {
    super('O motor de reconhecimento está no limite de chamadas.', { cause });
    this.name = 'FaceEngineBusyError';
  }
}

export const faceArea = (f: Pick<EngineFace, 'box'>): number => f.box.width * f.box.height;
export const byAreaDesc = (a: Pick<EngineFace, 'box'>, b: Pick<EngineFace, 'box'>): number => faceArea(b) - faceArea(a);
