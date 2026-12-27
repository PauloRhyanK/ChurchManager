import {
  CreateCollectionCommand,
  DeleteCollectionCommand,
  DeleteFacesCommand,
  DetectFacesCommand,
  IndexFacesCommand,
  ListCollectionsCommand,
  RekognitionClient,
  SearchFacesByImageCommand,
  type BoundingBox,
  type FaceDetail,
} from '@aws-sdk/client-rekognition';
import { FaceEngineBusyError, type EngineFace, type FaceEngine } from './face-engine';

type Client = { send(command: unknown): Promise<any> };

const LIMIT_ERRORS = ['ThrottlingException', 'ProvisionedThroughputExceededException'];
/** Teto da API para `MaxFaces` na busca e para `FaceIds` na exclusão. */
const SEARCH_MAX_FACES = 4096;
const DELETE_CHUNK = 1000;

const errorName = (e: unknown): string => (e as { name?: string } | null)?.name ?? '';

function toEngineFace(detail: FaceDetail, faceId?: string, box?: BoundingBox, confidence?: number): EngineFace {
  const b = box ?? detail.BoundingBox;
  return {
    ...(faceId ? { faceId } : {}),
    box: { left: b?.Left ?? 0, top: b?.Top ?? 0, width: b?.Width ?? 0, height: b?.Height ?? 0 },
    confidence: confidence ?? detail.Confidence ?? 0,
    sharpness: detail.Quality?.Sharpness ?? 0,
    brightness: detail.Quality?.Brightness ?? 0,
    ageLow: detail.AgeRange?.Low,
    ageHigh: detail.AgeRange?.High,
  };
}

/** Amazon Rekognition. Coberto só com cliente falso: ainda não foi conferido contra a AWS. */
export class RekognitionFaceEngine implements FaceEngine {
  readonly name = 'rekognition' as const;
  private readonly client: Client;

  constructor(cfg: { region: string; accessKeyId: string; secretAccessKey: string }, client?: Client) {
    this.client =
      client ??
      (new RekognitionClient({
        region: cfg.region,
        credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      }) as unknown as Client);
  }

  async createCollection(collectionId: string): Promise<void> {
    await this.send(new CreateCollectionCommand({ CollectionId: collectionId }), 'ResourceAlreadyExistsException');
  }

  async deleteCollection(collectionId: string): Promise<void> {
    await this.send(new DeleteCollectionCommand({ CollectionId: collectionId }), 'ResourceNotFoundException');
  }

  async listCollections(prefix: string): Promise<string[]> {
    const ids: string[] = [];
    let NextToken: string | undefined;
    do {
      const page = await this.send(new ListCollectionsCommand({ NextToken }));
      ids.push(...((page.CollectionIds ?? []) as string[]));
      NextToken = page.NextToken;
    } while (NextToken);
    return ids.filter((id) => id.startsWith(prefix));
  }

  async indexImage(collectionId: string, image: Buffer, externalId: string, maxFaces: number): Promise<EngineFace[]> {
    const res = await this.send(
      new IndexFacesCommand({
        CollectionId: collectionId,
        Image: { Bytes: image },
        ExternalImageId: externalId,
        MaxFaces: maxFaces,
        DetectionAttributes: ['DEFAULT', 'AGE_RANGE'],
      }),
    );
    const records = (res.FaceRecords ?? []) as {
      Face?: { FaceId?: string; BoundingBox?: BoundingBox; Confidence?: number };
      FaceDetail?: FaceDetail;
    }[];
    // Vistos e não guardados (borrados, pequenos): sem id, mas a idade deles ainda decide a oferta da foto.
    const unindexed = (res.UnindexedFaces ?? []) as { FaceDetail?: FaceDetail }[];
    return [
      ...records.map((r) => toEngineFace(r.FaceDetail ?? {}, r.Face?.FaceId, r.Face?.BoundingBox, r.Face?.Confidence)),
      ...unindexed.map((u) => toEngineFace(u.FaceDetail ?? {})),
    ];
  }

  /** Rosto ou coleção que já não existe conta como apagado: a tentativa anterior pode ter passado. */
  async deleteFaces(collectionId: string, faceIds: string[]): Promise<void> {
    for (let i = 0; i < faceIds.length; i += DELETE_CHUNK) {
      const res = await this.send(
        new DeleteFacesCommand({ CollectionId: collectionId, FaceIds: faceIds.slice(i, i + DELETE_CHUNK) }),
        'ResourceNotFoundException',
      );
      const failed = ((res.UnsuccessfulFaceDeletions ?? []) as { Reasons?: string[] }[]).filter(
        (f) => !f.Reasons?.includes('FACE_NOT_FOUND'),
      );
      if (failed.length > 0) throw new Error(`O motor não apagou ${failed.length} rosto(s) do índice.`);
    }
  }

  async searchByImage(collectionId: string, image: Buffer, minSimilarity: number): Promise<{ faceId: string; similarity: number }[]> {
    const res = await this.send(
      new SearchFacesByImageCommand({
        CollectionId: collectionId,
        Image: { Bytes: image },
        FaceMatchThreshold: minSimilarity,
        MaxFaces: SEARCH_MAX_FACES,
      }),
    );
    return ((res.FaceMatches ?? []) as { Similarity?: number; Face?: { FaceId?: string } }[]).flatMap((m) =>
      m.Face?.FaceId ? [{ faceId: m.Face.FaceId, similarity: m.Similarity ?? 0 }] : [],
    );
  }

  async inspect(image: Buffer): Promise<EngineFace[]> {
    const res = await this.send(new DetectFacesCommand({ Image: { Bytes: image }, Attributes: ['DEFAULT', 'AGE_RANGE'] }));
    return ((res.FaceDetails ?? []) as FaceDetail[]).map((d) => toEngineFace(d));
  }

  /** `accepted`: erro do motor que aqui não é erro; a resposta sai vazia. */
  private async send(command: unknown, accepted?: string): Promise<any> {
    try {
      return await this.client.send(command);
    } catch (e) {
      const name = errorName(e);
      if (name === accepted) return {};
      if (LIMIT_ERRORS.includes(name)) throw new FaceEngineBusyError(e);
      throw e;
    }
  }
}
