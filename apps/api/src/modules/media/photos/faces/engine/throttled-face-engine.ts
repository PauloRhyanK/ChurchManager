import { ENGINE_CALLS_PER_SECOND } from '../face-constants';
import type { EngineFace, FaceEngine } from './face-engine';

type Options = { perSecond?: number; sleep?: (ms: number) => Promise<void>; now?: () => number };

/** Espaça o começo das chamadas ao motor: a cota da região é baixa e vale para a instalação inteira. */
export class ThrottledFaceEngine implements FaceEngine {
  readonly name: FaceEngine['name'];
  private readonly gapMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private nextAt = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly inner: FaceEngine,
    opts: Options = {},
  ) {
    this.name = inner.name;
    this.gapMs = 1000 / (opts.perSecond ?? ENGINE_CALLS_PER_SECOND);
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? Date.now;
  }

  createCollection(collectionId: string): Promise<void> {
    return this.run(() => this.inner.createCollection(collectionId));
  }
  deleteCollection(collectionId: string): Promise<void> {
    return this.run(() => this.inner.deleteCollection(collectionId));
  }
  listCollections(prefix: string): Promise<string[]> {
    return this.run(() => this.inner.listCollections(prefix));
  }
  indexImage(collectionId: string, image: Buffer, externalId: string, maxFaces: number): Promise<EngineFace[]> {
    return this.run(() => this.inner.indexImage(collectionId, image, externalId, maxFaces));
  }
  deleteFaces(collectionId: string, faceIds: string[]): Promise<void> {
    return this.run(() => this.inner.deleteFaces(collectionId, faceIds));
  }
  searchByImage(collectionId: string, image: Buffer, minSimilarity: number): Promise<{ faceId: string; similarity: number }[]> {
    return this.run(() => this.inner.searchByImage(collectionId, image, minSimilarity));
  }
  inspect(image: Buffer): Promise<EngineFace[]> {
    return this.run(() => this.inner.inspect(image));
  }

  /** Um por vez na espera; a chamada em si não segura a fila. */
  private async run<T>(call: () => Promise<T>): Promise<T> {
    const turn = this.queue.then(async () => {
      const wait = this.nextAt - this.now();
      if (wait > 0) await this.sleep(wait);
      this.nextAt = this.now() + this.gapMs;
    });
    this.queue = turn;
    await turn;
    return call();
  }
}
