/**
 * Mundo de teste do reconhecimento: banco, storage, fila e motor em memória, com os serviços reais
 * por cima. Uma transação por vez; toda chamada ao motor e ao storage anota se havia transação
 * aberta. Só teste, e nenhum dado ou foto de pessoa real.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { MediaAlbumRecognition, MediaJob, MediaPersonMatch } from '@prisma/client';
import { MembersConsentsService } from '../../../../members/members-consents.service';
import { MembersSettingsService } from '../../../../members/members-settings.service';
import { MembersTimelineService } from '../../../../members/members-timeline.service';
import { MediaJobRegistry } from '../../../worker/media-job.registry';
import { MediaRoutineRegistry } from '../../../worker/media-routine.registry';
import { AlbumNoticesService } from '../../album-notices.service';
import { PhotoSettingsService } from '../../photo-settings.service';
import { ALBUM, emptyTables, memoryPrisma, OTHER_TENANT, pushPhoto, TENANT, USER_ID, type Row, type Table } from '../../testing';
import { AlbumRecognitionService } from '../album-recognition.service';
import type { EngineFace } from '../engine/face-engine';
import { FaceEngineGate } from '../engine/face-engine.provider';
import { FakeFaceEngine, fakeImage, type FakeFaceScript } from '../engine/fake-face-engine';
import { FACE_JOB_ATTEMPTS } from '../face-constants';
import { FaceEnrollmentsService } from '../face-enrollments.service';
import { FaceJobs } from '../face-jobs';
import { FacePurgeService } from '../face-purge.service';
import { PersonMatchesService } from '../person-matches.service';
import { ReferencePhotosService } from '../reference-photos.service';

export { ALBUM };
export const TENANT_A = TENANT;
export const TENANT_B = OTHER_TENANT;
export const ACTOR = { id: USER_ID };
export const M1 = '10000000-0000-4000-8000-000000000001';
export const M2 = '10000000-0000-4000-8000-000000000002';
export const M9 = '10000000-0000-4000-8000-000000000009';
export const ALBUM_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
export const COL = `cm-fake-${ALBUM}`;
export const KEY_1 = refKey(TENANT_A, 'e-1');

const DAY = 86_400_000;
export const yesterday = () => new Date(Date.now() - DAY);
export const tomorrow = () => new Date(Date.now() + DAY);
export function yearsAgo(n: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear() - n, now.getUTCMonth(), now.getUTCDate()));
}
export const adult = (id: string): Row => ({ id, birthDate: yearsAgo(30) });

export type FacePhoto = { id: string; faces?: FakeFaceScript[]; [field: string]: unknown };
/** Uma foto na oferta, com estes rostos na versão web. */
export const p = (id: string, faces: FakeFaceScript[] = [], over: Row = {}): FacePhoto => ({ id, faces, ...over });

export type FacesSeed = {
  engineOff?: boolean;
  /** Nome do motor desta instalação; os reconhecimentos nascem com `fake`. */
  engineName?: 'fake' | 'rekognition';
  albums?: Row[];
  members?: Row[];
  consents?: Row[];
  enrollments?: Row[];
  photos?: FacePhoto[];
  /** Ids das fotos cujos rostos já estão no índice. */
  indexed?: string[];
  recognitions?: Row[];
  matches?: Row[];
  settings?: Row;
};

function refKey(tenantId: string, enrollmentId: string): string {
  return `tenants/${tenantId}/media/face-ref/${enrollmentId}.jpg`;
}

/** Álbum `READY` com estas fotos. */
export const album = (photos: FacePhoto[], extra: FacesSeed = {}): FacesSeed => ({ photos, ...extra });

export const rec = (albumId: string, over: Row = {}): Row => ({
  albumId,
  status: 'DONE',
  collectionId: `cm-fake-${albumId}`,
  indexExpiresAt: tomorrow(),
  ...over,
});

/** Álbum com reconhecimento `DONE`, coleção viva e os rostos das fotos no índice. */
export const indexedAlbum = (photos: FacePhoto[] = [p('p1', [{ person: 'r1' }]), p('p2', [{ person: 'r2' }])]): FacesSeed => ({
  photos,
  indexed: photos.map((x) => x.id),
  recognitions: [rec(ALBUM)],
});

/** Uma pessoa com o cadastro `e-1`, o consentimento `c-1` e a foto em `KEY_1`. */
export const enrolled = (memberId: string): FacesSeed => ({
  members: [adult(memberId)],
  consents: [{ id: 'c-1', memberId, purpose: 'PHOTO_SEARCH' }],
  enrollments: [{ id: 'e-1', memberId, consentId: 'c-1' }],
  photos: ['p1', 'p2', 'p3', 'p4'].map((id) => p(id)),
});

export const engineMatch = (memberId: string, albumPhotoId: string, status: MediaPersonMatch['status'], over: Row = {}): Row => ({
  memberId,
  albumPhotoId,
  status,
  source: 'ENGINE',
  similarity: 98,
  ...over,
});
export const manualMatch = (memberId: string, albumPhotoId: string, over: Row = {}): Row => ({
  memberId,
  albumPhotoId,
  status: 'CONFIRMED',
  source: 'MANUAL',
  decidedById: ACTOR.id,
  decidedAt: new Date(),
  ...over,
});

class WorldEngine extends FakeFaceEngine {
  readonly calls: { method: string; inTx: boolean }[] = [];
  readonly sent: string[] = [];
  private readonly failing: string[] = [];
  /** Roda logo depois de o motor ler a foto, antes de o serviço gravar. */
  afterIndex: () => Promise<void> = async () => {};

  constructor(private readonly tx: { open: boolean }) {
    super();
  }
  /** `externalId` das fotos lidas, na ordem. */
  indexed = () => [...this.sent];
  failNext = (method: string, times = 1) => void this.failing.push(...Array<string>(times).fill(method));

  private enter(method: string): void {
    this.calls.push({ method, inTx: this.tx.open });
    const i = this.failing.indexOf(method);
    if (i >= 0) {
      this.failing.splice(i, 1);
      throw new Error(`motor fora do ar: ${method}`);
    }
  }
  override async createCollection(id: string) {
    this.enter('createCollection');
    return super.createCollection(id);
  }
  override async deleteCollection(id: string) {
    this.enter('deleteCollection');
    return super.deleteCollection(id);
  }
  override async indexImage(id: string, image: Buffer, externalId: string, maxFaces: number): Promise<EngineFace[]> {
    this.enter('indexImage');
    const faces = await super.indexImage(id, image, externalId, maxFaces);
    this.sent.push(externalId);
    await this.afterIndex();
    return faces;
  }
  override async deleteFaces(id: string, faceIds: string[]) {
    this.enter('deleteFaces');
    return super.deleteFaces(id, faceIds);
  }
  override async searchByImage(id: string, image: Buffer, min: number) {
    this.enter('searchByImage');
    return super.searchByImage(id, image, min);
  }
  override async inspect(image: Buffer) {
    this.enter('inspect');
    return super.inspect(image);
  }
}

type Job = Pick<MediaJob, 'tenantId'> & { type?: string; payload: Row };

export async function facesWorld(seed: FacesSeed = {}) {
  const t = emptyTables();
  const tx = { open: false };
  const { prisma, fill } = memoryPrisma(t, { requireTimeout: false });
  // Uma transação por vez, como a trava do álbum faz no banco de verdade.
  const run = prisma.$transaction as (work: unknown, options?: Row) => Promise<unknown>;
  let line: Promise<unknown> = Promise.resolve();
  prisma.$transaction = (work: unknown, options?: Row) => {
    const turn = line.then(async () => {
      tx.open = true;
      try {
        return await run(work, options);
      } finally {
        tx.open = false;
      }
    });
    line = turn.catch(() => undefined);
    return turn;
  };

  const storage = {
    objects: new Map<string, Buffer>(),
    calls: [] as { method: string; inTx: boolean }[],
    failDelete: false,
    /** Trocável: roda depois de o objeto existir e antes de quem enviou saber disso. */
    afterPut: async () => {},
    privateKeyFor: (input: Row) => `tenants/${input.tenantId}/${input.folder}/${randomUUID()}.${input.ext}`,
    isConfigured: () => true,
    getSignedUrl: async (key: string) => `https://r2.exemplo/${encodeURIComponent(key.split('/').pop()!)}`,
    getStableSignedUrl: async (key: string) => `https://r2.exemplo/${key}`,
    getPrivateObject: async (key: string) => {
      storage.calls.push({ method: 'getPrivateObject', inTx: tx.open });
      return storage.objects.get(key) ?? null;
    },
    putPrivateObject: async (input: Row) => {
      storage.calls.push({ method: 'putPrivateObject', inTx: tx.open });
      const key = input.key ?? storage.privateKeyFor(input);
      storage.objects.set(key, input.body);
      await storage.afterPut();
      return { key };
    },
    deletePrivateObject: async (key: string) => {
      storage.calls.push({ method: 'deletePrivateObject', inTx: tx.open });
      if (storage.failDelete) throw new Error('R2 fora do ar');
      storage.objects.delete(key);
    },
  };

  const engine = new WorldEngine(tx);
  const cfg = { engine: seed.engineOff ? ('off' as const) : (seed.engineName ?? 'fake'), region: 'x', prefix: 'cm-fake' };
  const gate = new FaceEngineGate(seed.engineOff ? null : engine, cfg);

  t.adminUser.push({ id: USER_ID, name: 'Bia', email: 'fotos@exemplo.org' });
  t.mediaPhotoSettings.push(fill('mediaPhotoSettings', { notifyEmails: ['fotos@exemplo.org'], ...seed.settings }));
  const albums = seed.albums ?? [{ id: ALBUM }];
  for (const a of albums) t.mediaAlbum.push(fill('mediaAlbum', { status: 'READY', ...a }));

  const known = (id: string) => t.member.some((m) => m.id === id);
  const addMember = (m: Row) => t.member.push(fill('member', { fullName: `Pessoa ${Number(m.id.slice(-2))}`, ...m }));
  for (const m of seed.members ?? []) addMember(m);
  for (const c of seed.consents ?? []) t.memberConsent.push(fill('memberConsent', c));
  for (const e of seed.enrollments ?? []) {
    const id = e.id ?? randomUUID();
    const tenantId = e.tenantId ?? TENANT_A;
    if (!known(e.memberId)) addMember({ ...adult(e.memberId), tenantId });
    const consentId = e.consentId ?? randomUUID();
    if (!t.memberConsent.some((c) => c.id === consentId)) {
      t.memberConsent.push(fill('memberConsent', { id: consentId, tenantId, memberId: e.memberId, purpose: 'PHOTO_SEARCH' }));
    }
    const photoKey = refKey(tenantId, id);
    storage.objects.set(photoKey, fakeImage([{ person: e.memberId }]));
    t.mediaFaceEnrollment.push(fill('mediaFaceEnrollment', { ...e, id, tenantId, consentId, photoKey }));
  }
  for (const { id, faces = [], ...over } of seed.photos ?? []) {
    pushPhoto(t, { id, asset: { width: 4000, height: 3000 }, ...over }, ALBUM, TENANT_A);
    storage.objects.set(`web/${id}`, fakeImage(faces));
  }
  for (const r of seed.recognitions ?? []) {
    const row = fill('mediaAlbumRecognition', { id: `rec-${r.albumId}`, ...r });
    t.mediaAlbumRecognition.push(row);
    if (row.collectionId) await engine.createCollection(row.collectionId);
  }
  for (const id of seed.indexed ?? []) {
    const found = await engine.indexImage(COL, storage.objects.get(`web/${id}`)!, id, 20);
    found.forEach((f, i) =>
      t.mediaFace.push(fill('mediaFace', { id: i === 0 ? `f-${id}` : `f-${id}-${i}`, albumId: ALBUM, albumPhotoId: id, engineFaceId: f.faceId })),
    );
    t.mediaAlbumPhoto.find((x) => x.id === id)!.facesIndexedAt = new Date();
  }
  engine.calls.length = 0;
  engine.sent.length = 0;
  for (const m of seed.matches ?? []) {
    if (!known(m.memberId)) addMember(adult(m.memberId));
    t.mediaPersonMatch.push(fill('mediaPersonMatch', { albumId: ALBUM, ...m }));
  }

  const audit = { records: [] as Row[], record: async (input: Row) => void audit.records.push(input) };
  const mailer = { sent: [] as Row[], send: async (message: Row) => void mailer.sent.push(message) };
  const jobs = {
    queued: [] as (Job & { type: string })[],
    ids: new Map<string, Job>(),
    enqueue: async (input: Job & { type: string }) => {
      const id = randomUUID();
      jobs.queued.push(input);
      jobs.ids.set(id, input);
      return { id };
    },
    cancel: async (id: string) => {
      const at = jobs.queued.findIndex((j) => j === jobs.ids.get(id));
      if (at >= 0) jobs.queued.splice(at, 1);
      return at >= 0;
    },
    enqueueMany: async (inputs: (Job & { type: string })[]) => void jobs.queued.push(...inputs),
  };
  const config = { get: (key: string) => (key === 'ADMIN_WEB_BASE_URL' ? 'https://painel.exemplo' : undefined) };
  const make = <T>(Service: new (...deps: never[]) => T, ...deps: unknown[]): T => new Service(...(deps as never[]));

  const timeline = make(MembersTimelineService, prisma, audit);
  const memberSettings = make(MembersSettingsService, prisma, audit);
  const consents = make(MembersConsentsService, prisma, audit, storage, timeline, memberSettings);
  const members = { photoUrl: async (key: string | null) => (key ? `https://r2.exemplo/${key}` : null) };
  const settings = make(PhotoSettingsService, prisma, audit, storage);
  const notices = make(AlbumNoticesService, prisma, settings, mailer, config);
  const purge = make(FacePurgeService, prisma, storage, gate, jobs, audit, consents, { pruneEmptyForMember: async () => ({ removed: 0 }) });
  purge.onModuleInit();
  const recognition = make(AlbumRecognitionService, prisma, gate, jobs, storage, settings, notices, purge, audit);
  const references = make(ReferencePhotosService, prisma, storage, jobs);
  const enrollments = make(FaceEnrollmentsService, prisma, gate, references, storage, consents, memberSettings, members, recognition, purge, audit);
  enrollments.prepare = async (file) => file;
  const matches = make(PersonMatchesService, prisma, storage, audit);
  const registry = new MediaJobRegistry();
  const routines = new MediaRoutineRegistry();
  make(FaceJobs, registry, routines, recognition, purge, references).onModuleInit();

  const handle = (job: Job & { type: string }, attempts = 1) =>
    registry.get(job.type)!.handler({ id: randomUUID(), assetId: null, attempts, ...job } as unknown as MediaJob);

  return {
    db: t as Record<Table, Row[]>,
    prisma,
    engine,
    storage,
    jobs,
    mailer,
    audit,
    consents,
    enrollments,
    references,
    purge,
    recognition,
    matches,
    routines,
    handlers: { match: (job: Job) => handle({ ...job, type: 'MATCH_MEMBER_ALBUM' }) },
    /** Roda a fila até esvaziar; cada job que lança volta até a última tentativa. */
    async runJobs() {
      for (let job = jobs.queued.shift(); job; job = jobs.queued.shift()) {
        for (let attempt = 1; attempt <= FACE_JOB_ATTEMPTS; attempt += 1) {
          try {
            await handle(job, attempt);
            break;
          } catch {
            // o worker tentaria de novo
          }
        }
      }
    },
    rec: (albumId = ALBUM) => t.mediaAlbumRecognition.find((r) => r.albumId === albumId) as MediaAlbumRecognition,
    photo: (id: string) => t.mediaAlbumPhoto.find((r) => r.id === id) as Row,
  };
}
export type FacesWorld = Awaited<ReturnType<typeof facesWorld>>;

/** Nada de motor ou storage com transação do banco aberta. */
export function assertNoIoInTx(w: FacesWorld): void {
  assert.deepEqual([...w.engine.calls, ...w.storage.calls].filter((c) => c.inTx), []);
}
