import { createHash, randomUUID } from 'node:crypto';
import { byAreaDesc, type EngineFace, type FaceEngine } from './face-engine';

export type FakeFaceScript = {
  person: string;
  ageLow?: number;
  ageHigh?: number;
  box?: EngineFace['box'];
  confidence?: number;
  sharpness?: number;
  brightness?: number;
  /** Semelhança deste rosto com quem for buscado, por pessoa. */
  similarTo?: Record<string, number>;
};

const MARK = 'FAKE-FACES\n';
const sha = (data: Buffer | string) => createHash('sha256').update(data);

/** Imagem de roteiro: diz ao motor falso quais rostos ela tem. */
export function fakeImage(faces: FakeFaceScript[]): Buffer {
  return Buffer.from(MARK + JSON.stringify({ faces }));
}

type FakeFace = { face: EngineFace; person: string; similarTo?: Record<string, number>; scripted: boolean };

function read(image: Buffer): FakeFace[] {
  const scripted = image.subarray(0, MARK.length).toString('latin1') === MARK;
  const faces: FakeFaceScript[] = scripted
    ? (JSON.parse(image.subarray(MARK.length).toString('utf8')) as { faces: FakeFaceScript[] }).faces
    : [{ person: sha(image).digest('hex').slice(0, 16) }];
  return faces
    .map((f) => ({
      person: f.person,
      similarTo: f.similarTo,
      scripted,
      face: {
        box: f.box ?? { left: 0.35, top: 0.2, width: 0.3, height: 0.4 },
        confidence: f.confidence ?? 99,
        sharpness: f.sharpness ?? 90,
        brightness: f.brightness ?? 90,
        ageLow: f.ageLow ?? 25,
        ageHigh: f.ageHigh ?? 35,
      },
    }))
    .sort((a, b) => byAreaDesc(a.face, b.face));
}

function similarity(person: string, indexed: FakeFace): number {
  const fixed = indexed.similarTo?.[person];
  if (fixed !== undefined) return fixed;
  if (indexed.person === person) return 99;
  if (indexed.scripted) return 0;
  // Foto comum: poucas ligações diretas, algumas a conferir, sempre as mesmas para o mesmo par.
  const byte = sha(`${person}|${indexed.person}`).digest()[0];
  return byte < 8 ? 98 : byte < 26 ? 90 : 60;
}

/**
 * Motor de mentira para dev, qa e testes: previsível, sem rede e sem olhar o rosto de ninguém.
 * O índice vive na memória do processo, então só serve com o worker dentro da API
 * (`MEDIA_WORKER_INLINE=true`), e reiniciar a API apaga o que foi indexado.
 */
export class FakeFaceEngine implements FaceEngine {
  readonly name = 'fake' as const;
  private readonly collections = new Map<string, Map<string, FakeFace>>();

  async createCollection(collectionId: string): Promise<void> {
    if (!this.collections.has(collectionId)) this.collections.set(collectionId, new Map());
  }

  async deleteCollection(collectionId: string): Promise<void> {
    this.collections.delete(collectionId);
  }

  async listCollections(prefix: string): Promise<string[]> {
    return [...this.collections.keys()].filter((id) => id.startsWith(prefix));
  }

  async indexImage(collectionId: string, image: Buffer, _externalId: string, maxFaces: number): Promise<EngineFace[]> {
    const index = this.open(collectionId);
    return read(image)
      .slice(0, maxFaces)
      .map((f) => {
        const faceId = randomUUID();
        index.set(faceId, f);
        return { faceId, ...f.face };
      });
  }

  async deleteFaces(collectionId: string, faceIds: string[]): Promise<void> {
    for (const id of faceIds) this.collections.get(collectionId)?.delete(id);
  }

  async searchByImage(collectionId: string, image: Buffer, minSimilarity: number): Promise<{ faceId: string; similarity: number }[]> {
    const index = this.open(collectionId);
    const [biggest] = read(image);
    if (!biggest) throw new Error('Não há rosto na imagem buscada.');
    return [...index]
      .map(([faceId, f]) => ({ faceId, similarity: similarity(biggest.person, f) }))
      .filter((h) => h.similarity >= minSimilarity)
      .sort((a, b) => b.similarity - a.similarity);
  }

  async inspect(image: Buffer): Promise<EngineFace[]> {
    return read(image).map((f) => f.face);
  }

  /** Só para os testes. */
  faceCount(collectionId: string): number {
    return this.collections.get(collectionId)?.size ?? 0;
  }

  private open(collectionId: string): Map<string, FakeFace> {
    const index = this.collections.get(collectionId);
    if (!index) throw new Error('A coleção não existe no motor falso.');
    return index;
  }
}
