/**
 * Apoio dos specs dos álbuns do culto. Só teste: nada aqui é registrado no `MediaModule`.
 * Banco em memória com as tabelas que a etapa usa e a relação foto ↔ arquivo ↔ álbum; a transação
 * que lança devolve as linhas ao que eram. Filtro que o banco falso não conhece lança erro.
 * Nada de dado real.
 */
import { randomUUID } from 'node:crypto';
import { AdminUserRole, AdminUserStatus, Prisma, type MediaJob } from '@prisma/client';
import type { PermissionMap } from '../../access/permissions';
import type { AuthUser } from '../../auth/auth-user';
import { MediaAssetsService } from '../assets/media-assets.service';
import { AlbumCollectionService } from './album-collection.service';
import { AlbumLifecycleService } from './album-lifecycle.service';
import { AlbumNoticesService } from './album-notices.service';
import { AlbumPhotoEraser } from './album-photo-eraser.service';
import { AlbumPhotosService } from './album-photos.service';
import { AlbumUploadsService } from './album-uploads.service';
import { AlbumsService } from './albums.service';
import { AlbumRecognitionService } from './faces/album-recognition.service';
import { FaceEngineGate } from './faces/engine/face-engine.provider';
import { FakeFaceEngine } from './faces/engine/fake-face-engine';
import { FacePurgeService } from './faces/face-purge.service';
import { PersonMatchesService } from './faces/person-matches.service';
import { PhotoSettingsService } from './photo-settings.service';
import { AlbumRoutine } from './worker/album-routine';
import { CloseAlbumProcessor } from './worker/close-album.processor';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export const TENANT = '11111111-1111-4111-8111-111111111111';
export const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
export const ALBUM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const OTHER_ALBUM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const USER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

export function viewer(permissions: PermissionMap, tenantId = TENANT): AuthUser {
  return {
    userId: USER_ID,
    tenantId,
    tenantSlug: 'igreja-teste',
    email: 'fotos@exemplo.org',
    role: AdminUserRole.TENANT_MEMBER,
    status: AdminUserStatus.ACTIVE,
    permissions,
  };
}
export const USER = viewer({ MEDIA_PHOTOS: 'EDIT' });

const TABLES = [
  'mediaAlbum',
  'mediaAlbumPhoto',
  'mediaAsset',
  'mediaCollection',
  'mediaJob',
  'mediaPhotoSettings',
  'mediaTaskAsset',
  'mediaDeliverableFile',
  'worshipService',
  'event',
  'adminUser',
  'tenant',
  'auditLog',
  'member',
  'memberConsent',
  'memberConsentTerm',
  'memberTimelineEvent',
  'mediaFaceEnrollment',
  'mediaAlbumRecognition',
  'mediaFace',
  'mediaPersonMatch',
  'mediaPhotoPackage',
  'mediaPhotoPackageItem',
] as const;
export type Table = (typeof TABLES)[number];
export type Tables = Record<Table, Row[]>;
export const emptyTables = () => Object.fromEntries(TABLES.map((name) => [name, [] as Row[]])) as Tables;

const eq = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : (a ?? null) === (b ?? null);
const isFilter = (v: unknown): v is Row => typeof v === 'object' && v !== null && !(v instanceof Date);

/** Relação de uma linha: um registro, `null` ou uma lista. `undefined` = o campo não é relação. */
function related(t: Tables, table: Table, row: Row, field: string): [Table, Row | Row[] | null] | undefined {
  switch (`${table}.${field}`) {
    case 'mediaAlbumPhoto.asset':
      return ['mediaAsset', t.mediaAsset.find((a) => a.id === row.assetId) ?? null];
    case 'mediaAsset.albumPhoto':
      return ['mediaAlbumPhoto', t.mediaAlbumPhoto.find((p) => p.assetId === row.id) ?? null];
    case 'mediaAlbum.photos':
      return ['mediaAlbumPhoto', t.mediaAlbumPhoto.filter((p) => p.albumId === row.id)];
    case 'mediaAlbumPhoto.faces':
      return ['mediaFace', t.mediaFace.filter((f) => f.albumPhotoId === row.id)];
    case 'mediaAlbumPhoto.personMatches':
      return ['mediaPersonMatch', t.mediaPersonMatch.filter((m) => m.albumPhotoId === row.id)];
    case 'mediaAlbumPhoto.packageItems':
      return ['mediaPhotoPackageItem', t.mediaPhotoPackageItem.filter((i) => i.albumPhotoId === row.id)];
    case 'mediaPhotoPackageItem.package':
      return ['mediaPhotoPackage', t.mediaPhotoPackage.find((p) => p.id === row.packageId) ?? null];
    case 'mediaFace.albumPhoto':
    case 'mediaPersonMatch.albumPhoto':
      return ['mediaAlbumPhoto', t.mediaAlbumPhoto.find((p) => p.id === row.albumPhotoId) ?? null];
    case 'mediaFace.matches':
      return ['mediaPersonMatch', t.mediaPersonMatch.filter((m) => m.faceId === row.id)];
    case 'mediaPersonMatch.face':
      return ['mediaFace', t.mediaFace.find((f) => f.id === row.faceId) ?? null];
    case 'mediaPersonMatch.member':
    case 'mediaFaceEnrollment.member':
      return ['member', t.member.find((m) => m.id === row.memberId) ?? null];
    case 'member.mediaFaceEnrollment':
      return ['mediaFaceEnrollment', t.mediaFaceEnrollment.find((e) => e.memberId === row.id) ?? null];
    case 'mediaAlbumRecognition.album':
      return ['mediaAlbum', t.mediaAlbum.find((a) => a.id === row.albumId) ?? null];
    case 'mediaCollection.assets':
      return ['mediaAsset', t.mediaAsset.filter((a) => a.collectionId === row.id)];
    case 'mediaCollection.children':
      return ['mediaCollection', t.mediaCollection.filter((c) => c.parentId === row.id)];
    case 'mediaCollection.uploadLinks':
      return ['mediaCollection', []];
    default:
      return undefined;
  }
}

function matches(t: Tables, table: Table, row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true;
    if (key === 'AND') return (want as Row[]).every((w) => matches(t, table, row, w));
    if (key === 'OR') return (want as Row[]).some((w) => matches(t, table, row, w));
    const rel = related(t, table, row, key);
    if (rel) {
      const [other, value] = rel;
      if (want === null) return value === null;
      if (Array.isArray(value)) {
        if ('some' in want) return value.some((r) => matches(t, other, r, want.some));
        if ('none' in want) return !value.some((r) => matches(t, other, r, want.none));
        throw new Error(`banco falso: filtro de lista desconhecido em ${key}`);
      }
      return value !== null && matches(t, other, value, want);
    }
    // Chave única composta, como `tenantId_purpose`.
    if (key.includes('_')) return matches(t, table, row, want as Row);
    const got = row[key];
    if (!isFilter(want)) return eq(got, want);
    if ('path' in want) return eq((got as Row | null)?.[want.path[0]], want.equals);
    return Object.entries(want).every(([op, v]) => {
      if (v === undefined || op === 'mode') return true;
      switch (op) {
        case 'in':
          return (v as unknown[]).some((x) => eq(got, x));
        case 'notIn':
          return !(v as unknown[]).some((x) => eq(got, x));
        case 'not':
          return !eq(got, v);
        case 'lt':
          return got != null && got < (v as Date);
        case 'gt':
          return got != null && got > (v as Date);
        case 'lte':
          return got != null && got <= (v as Date);
        case 'gte':
          return got != null && got >= (v as Date);
        case 'contains':
          return String(got).toLowerCase().includes(String(v).toLowerCase());
        case 'equals':
          return String(got).toLowerCase() === String(v).toLowerCase();
        default:
          throw new Error(`banco falso: filtro desconhecido ${key}.${op}`);
      }
    });
  });
}

/** A linha com as relações pedidas em `select`/`include`; o arquivo da foto vem sempre. */
function expand(t: Tables, table: Table, row: Row, args: Row): Row {
  const wanted = { ...(related(t, table, row, 'asset') ? { asset: true } : {}), ...args.include, ...args.select } as Row;
  const result: Row = { ...row };
  for (const [key, want] of Object.entries(wanted)) {
    const rel = want ? related(t, table, row, key) : undefined;
    if (!rel) continue;
    const [other, value] = rel;
    const nested = isFilter(want) ? want : {};
    result[key] = Array.isArray(value)
      ? value.filter((r) => matches(t, other, r, nested.where)).map((r) => expand(t, other, r, nested))
      : value && expand(t, other, value, nested);
  }
  return result;
}

const DEFAULTS: Partial<Record<Table, () => Row>> = {
  mediaAlbum: () => ({
    title: 'Álbum de teste',
    date: new Date('2026-12-14T00:00:00Z'),
    status: 'OPEN',
    worshipServiceId: null,
    eventId: null,
    collectionId: null,
    coverPhotoId: null,
    uploadsClosedAt: null,
    readyAt: null,
    closesAt: null,
    closeNoticeAt: null,
    publishedAt: null,
    freeRelease: false,
    closedAt: null,
    closeStats: null,
    createdById: null,
    createdByName: null,
  }),
  mediaAlbumPhoto: () => ({
    highlight: false,
    excluded: false,
    excludeReason: null,
    curatedById: null,
    curatedByName: null,
    curatedAt: null,
    facesIndexedAt: null,
    autoExcluded: false,
    minorOverride: false,
    removalRequestedAt: null,
    removalRequestedById: null,
    removalNote: null,
  }),
  mediaCollection: () => ({ parentId: null, refId: null, coverAssetId: null }),
  mediaPhotoSettings: () => ({
    watermarkText: null,
    watermarkAssetId: null,
    watermarkOpacity: 30,
    offerDays: 60,
    notifyEmails: [],
    contributionText: null,
    lastDaysNotice: 7,
  }),
  mediaJob: () => ({ status: 'QUEUED', payload: null, assetId: null }),
  member: () => ({ fullName: 'Pessoa', socialName: null, birthDate: null, status: 'MEMBER', photoKey: null, archivedAt: null }),
  memberConsent: () => ({ termVersion: '1', termText: 'termo', method: 'IN_PERSON', grantedAt: new Date(), revokedAt: null, revokedReason: null }),
  mediaFaceEnrollment: () => ({ source: 'PANEL', status: 'ACTIVE', declaredBirthDate: null, capturedById: null, capturedByName: null }),
  mediaAlbumRecognition: () => ({
    engine: 'fake',
    collectionId: null,
    status: 'INDEXING',
    ...Object.fromEntries(
      ['photosTotal', 'photosIndexed', 'photosFailed', 'facesIndexed', 'minorsSkipped', 'membersTotal', 'membersSearched', 'engineCalls'].map(
        (k) => [k, 0],
      ),
    ),
    startedAt: new Date(),
    finishedAt: null,
    purgedAt: null,
    purgeReason: null,
    error: null,
  }),
  mediaFace: () => ({ engineFaceId: null, minor: false, confidence: 99, boxLeft: 0.1, boxTop: 0.1, boxWidth: 0.1, boxHeight: 0.1 }),
  mediaPersonMatch: () => ({
    faceId: null,
    source: 'ENGINE',
    status: 'PENDING',
    similarity: null,
    decidedById: null,
    decidedByName: null,
    decidedAt: null,
    rejectedBy: null,
  }),
};

/** Chaves únicas que os testes exercitam. */
const UNIQUE: Partial<Record<Table, string[]>> = {
  mediaFaceEnrollment: ['memberId'],
  mediaAlbumRecognition: ['albumId'],
  mediaPersonMatch: ['albumPhotoId', 'memberId'],
};

export function assetRow(over: Row): Row {
  return {
    id: randomUUID(),
    tenantId: TENANT,
    kind: 'PHOTO',
    status: 'ACTIVE',
    usage: 'INTERNAL',
    source: 'ALBUM',
    inLibrary: false,
    title: 'IMG',
    description: null,
    originalName: 'IMG.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1000n,
    storageKey: 'orig/x',
    webKey: null,
    thumbKey: null,
    watermarkKey: null,
    capturedAt: null,
    cameraModel: null,
    collectionId: null,
    eventId: null,
    worshipServiceId: null,
    uploadBatchId: ALBUM,
    uploadedById: USER_ID,
    uploadedByName: 'Lucas',
    creditName: 'Lucas',
    processingError: null,
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    collection: null,
    tags: [],
    ...over,
  };
}

export function pushPhoto(t: Tables, seed: PhotoSeed, albumId: string, tenantId: string): void {
  const { id, assetStatus = 'ACTIVE', highlight = false, asset, ...over } = seed;
  t.mediaAsset.push(
    assetRow({
      id: `a-${id}`,
      tenantId,
      status: assetStatus,
      inLibrary: highlight,
      collectionId: highlight ? 'col-antiga' : null,
      uploadBatchId: albumId,
      originalName: `${id}.jpg`,
      storageKey: `orig/${id}`,
      webKey: `web/${id}`,
      thumbKey: `thumb/${id}`,
      watermarkKey: `wm/${id}`,
      ...asset,
    }),
  );
  t.mediaAlbumPhoto.push({
    ...DEFAULTS.mediaAlbumPhoto!(),
    id,
    tenantId,
    albumId,
    assetId: `a-${id}`,
    highlight,
    createdAt: new Date(),
    ...over,
  });
}

export type PhotoSeed = { id: string; assetStatus?: string; highlight?: boolean; excluded?: boolean; asset?: Row };
/** `photo('p1')`: arquivo `a-p1`, com as chaves `orig/p1`, `web/p1`, `thumb/p1` e `wm/p1`. */
export const photo = (id: string, over: Omit<PhotoSeed, 'id'> = {}): PhotoSeed => ({ id, ...over });
let manySeq = 0;
export const many = (n: number, over: Omit<PhotoSeed, 'id'> = {}): PhotoSeed[] =>
  Array.from({ length: n }, () => photo(`m${(manySeq += 1)}`, over));

export type Seed = {
  album?: Row;
  albums?: Row[];
  services?: Row[];
  events?: Row[];
  photos?: PhotoSeed[];
  otherAlbumPhotos?: PhotoSeed[];
  otherTenantPhotos?: PhotoSeed[];
  /** Arquivos do álbum sem `MediaAlbumPhoto`. */
  assets?: Row[];
  /** Ids de foto cujo arquivo está anexado a uma demanda. */
  inUse?: string[];
  settings?: Row;
  jobsInQueue?: Row[];
  mailFails?: boolean;
  failDeleteOf?: string;
  userName?: string;
  /** Liga o motor de rostos falso; sem isto, reconhecimento desligado. */
  faceEngine?: boolean;
  recognition?: Row;
  faces?: Row[];
  personMatches?: Row[];
};

/** Prisma falso sobre as tabelas. `requireTimeout`: recusa transação sem `ALBUM_TX`. */
export function memoryPrisma(t: Tables, { log = [], requireTimeout = true }: { log?: string[]; requireTimeout?: boolean } = {}) {
  const fill = (table: Table, row: Row): Row => ({
    id: randomUUID(),
    tenantId: TENANT,
    ...DEFAULTS[table]?.(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...row,
  });
  let lastFindMany: Row = {};

  const delegate = (table: Table) => {
    const hit = (where?: Row) => t[table].filter((r) => matches(t, table, r, where));
    const out = (row: Row | undefined, args: Row = {}): Row | null => (row ? expand(t, table, row, args) : null);
    const drop = (rows: Row[]) => {
      t[table] = t[table].filter((r) => !rows.includes(r));
      if (table === 'mediaAsset') {
        const ids = rows.map((r) => r.id);
        const photos = t.mediaAlbumPhoto.filter((p) => ids.includes(p.assetId)).map((p) => p.id);
        t.mediaAlbumPhoto = t.mediaAlbumPhoto.filter((p) => !photos.includes(p.id));
        t.mediaFace = t.mediaFace.filter((f) => !photos.includes(f.albumPhotoId));
        t.mediaPersonMatch = t.mediaPersonMatch.filter((m) => !photos.includes(m.albumPhotoId));
      }
      if (table === 'mediaFace') {
        const ids = rows.map((r) => r.id);
        for (const m of t.mediaPersonMatch) if (ids.includes(m.faceId)) m.faceId = null;
      }
    };
    const insert = (data: Row): Row => {
      if (
        table === 'mediaAlbum' &&
        data.worshipServiceId &&
        t.mediaAlbum.some((a) => a.tenantId === data.tenantId && a.worshipServiceId === data.worshipServiceId)
      ) {
        throw new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'teste' });
      }
      const unique = UNIQUE[table];
      if (unique && t[table].some((r) => unique.every((k) => r[k] === data[k]))) {
        throw new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'teste' });
      }
      const row = fill(table, data);
      t[table].push(row);
      return row;
    };
    const change = (rows: Row[], data: Row) => {
      const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
      for (const r of rows) {
        for (const [k, v] of Object.entries(clean)) {
          r[k] = isFilter(v) && 'increment' in v ? r[k] + v.increment : isFilter(v) && 'decrement' in v ? r[k] - v.decrement : v;
        }
      }
      if (table === 'mediaAsset' && rows.length) log.push('db.update');
    };
    return {
      findFirst: async (args: Row) => out(hit(args.where)[0], args),
      findUnique: async (args: Row) => out(hit(args.where)[0], args),
      findMany: async (args: Row = {}) => {
        if (table === 'mediaAlbumPhoto') lastFindMany = args;
        const rows = hit(args.where).slice(args.skip ?? 0);
        return rows.slice(0, args.take ?? rows.length).map((r) => out(r, args));
      },
      count: async ({ where }: Row = {}) => hit(where).length,
      create: async ({ data }: Row) => ({ ...insert(data) }),
      createMany: async ({ data }: Row) => {
        let count = 0;
        for (const d of data as Row[]) {
          if (table === 'mediaAlbumPhoto' && t.mediaAlbumPhoto.some((p) => p.assetId === d.assetId)) continue;
          insert(d);
          count += 1;
        }
        return { count };
      },
      upsert: async ({ where, create, update }: Row) => {
        const found = hit(where)[0];
        if (found) change([found], update);
        return { ...(found ?? insert(create)) };
      },
      update: async ({ where, data }: Row) => {
        const rows = hit(where);
        if (!rows.length) throw new Error('registro não encontrado');
        change(rows.slice(0, 1), data);
        return out(rows[0]);
      },
      updateMany: async ({ where, data }: Row) => {
        const rows = hit(where);
        change(rows, data);
        return { count: rows.length };
      },
      deleteMany: async ({ where }: Row) => {
        const rows = hit(where);
        drop(rows);
        return { count: rows.length };
      },
      groupBy: async ({ by, where }: Row) => {
        const groups = new Map<string, Row>();
        for (const row of hit(where)) {
          const key = by.map((f: string) => String(row[f])).join('|');
          const g = groups.get(key) ?? { ...Object.fromEntries(by.map((f: string) => [f, row[f]])), _count: { _all: 0 } };
          g._count._all += 1;
          groups.set(key, g);
        }
        return [...groups.values()];
      },
    };
  };

  const prisma: Row = Object.fromEntries(TABLES.map((name) => [name, delegate(name)]));
  prisma.$executeRaw = async () => 1;
  prisma.$transaction = async (work: unknown, options?: Row) => {
    if (Array.isArray(work)) return Promise.all(work);
    // O disco da VPS trava por segundos: com o prazo padrão do Prisma a transação cai com P2028.
    if (requireTimeout && (!options?.maxWait || !options?.timeout)) throw new Error('Transação de álbum sem ALBUM_TX.');
    const before = structuredClone(t);
    try {
      return await (work as (tx: Row) => Promise<unknown>)(prisma);
    } catch (err) {
      Object.assign(t, before);
      throw err;
    }
  };

  return { prisma, fill, lastFindMany: () => lastFindMany };
}

export function build(seed: Seed = {}) {
  const t = emptyTables();
  const log: string[] = [];
  const { prisma, fill, lastFindMany } = memoryPrisma(t, { log });
  t.tenant.push({ id: TENANT, name: 'Igreja Teste' });
  t.adminUser.push({ id: USER_ID, name: seed.userName ?? 'Bia', email: 'fotos@exemplo.org' });
  for (const a of seed.albums ?? (seed.album ? [seed.album] : [])) t.mediaAlbum.push(fill('mediaAlbum', { id: ALBUM, ...a }));
  for (const s of seed.services ?? []) t.worshipService.push(fill('worshipService', s));
  for (const e of seed.events ?? []) t.event.push(fill('event', { timeStart: null, ...e }));
  for (const p of seed.photos ?? []) pushPhoto(t, p, ALBUM, TENANT);
  for (const p of seed.otherAlbumPhotos ?? []) pushPhoto(t, p, OTHER_ALBUM, TENANT);
  for (const p of seed.otherTenantPhotos ?? []) pushPhoto(t, p, ALBUM, OTHER_TENANT);
  for (const a of seed.assets ?? []) t.mediaAsset.push(assetRow(a));
  for (const id of seed.inUse ?? []) t.mediaTaskAsset.push({ tenantId: TENANT, taskId: 't1', assetId: `a-${id}` });
  for (const j of seed.jobsInQueue ?? []) t.mediaJob.push(fill('mediaJob', j));
  if (seed.settings) t.mediaPhotoSettings.push(fill('mediaPhotoSettings', seed.settings));
  if (seed.recognition) {
    t.mediaAlbumRecognition.push(
      fill('mediaAlbumRecognition', { albumId: ALBUM, collectionId: `cm-fake-${ALBUM}`, indexExpiresAt: new Date(Date.now() + 86_400_000), ...seed.recognition }),
    );
  }
  for (const f of seed.faces ?? []) t.mediaFace.push(fill('mediaFace', { albumId: ALBUM, ...f }));
  for (const m of seed.personMatches ?? []) t.mediaPersonMatch.push(fill('mediaPersonMatch', { albumId: ALBUM, ...m }));

  const storage = {
    deleted: [] as string[],
    read: [] as string[],
    failDeleteOf: seed.failDeleteOf ?? (null as string | null),
    getStableSignedUrl: async (key: string) => `https://r2.exemplo/${key}`,
    getPrivateObject: async (key: string) => (storage.read.push(key), log.push('get'), Buffer.from(key)),
    putPrivateObject: async () => (log.push('put'), { key: `wm/nova-${randomUUID()}` }),
    deletePrivateObject: async (key: string) => {
      if (key === storage.failDeleteOf) throw new Error('R2 fora do ar');
      storage.deleted.push(key);
      log.push(`delete:${key}`);
    },
  };

  const jobs = {
    calls: [] as Row[],
    enqueue: async (input: Row) => {
      jobs.calls.push(input);
      return { id: randomUUID() };
    },
    enqueueMany: async (inputs: Row[]) => void jobs.calls.push(...inputs),
  };

  const audit = {
    record: async (input: Row) => {
      t.auditLog.push(input);
    },
  };

  const mail = {
    attempts: 0,
    sent: [] as Row[],
    send: async (message: Row) => {
      mail.attempts += 1;
      if (seed.mailFails) throw new Error('E-mail fora do ar');
      mail.sent.push(message);
    },
  };

  const upload = {
    calls: { begin: [] as Row[][], complete: [] as Row[], cancel: [] as string[] },
    uploader: async (user: AuthUser) => ({ id: user.userId, name: seed.userName ?? 'Bia' }),
    begin: async (ctx: Row, file: Row) => {
      upload.calls.begin.push([ctx, file]);
      return { assetId: 'novo', mode: 'single', uploadUrl: 'https://r2.exemplo/put', expiresAt: '' };
    },
    /** Troque para simular o que acontece enquanto a API fala com o storage. */
    duringComplete: async () => {},
    complete: async (ctx: Row, assetId: string) => {
      upload.calls.complete.push(ctx);
      await upload.duringComplete();
      const row = t.mediaAsset.find((a) => a.id === assetId)!;
      row.status = 'PROCESSING';
      return { ...row };
    },
    parts: async () => ({ urls: [], uploaded: [] }),
    cancel: async (_ctx: Row, assetId: string) => {
      upload.calls.cancel.push(assetId);
      t.mediaAsset = t.mediaAsset.filter((a) => a.id !== assetId);
    },
  };

  const collections = {
    calls: [] as unknown[][],
    ensureSystemCollection: async (tenantId: string, input: Row) => {
      collections.calls.push([tenantId, input]);
      const parentId = input.parentId ?? null;
      const found = t.mediaCollection.find((c) =>
        input.refId ? c.refId === input.refId : c.type === input.type && c.parentId === parentId && c.name === input.name,
      );
      if (found) return { id: found.id };
      const row = fill('mediaCollection', { ...input, tenantId, parentId, refId: input.refId ?? null });
      t.mediaCollection.push(row);
      return { id: row.id };
    },
  };

  const config = { get: (key: string) => (key === 'ADMIN_WEB_BASE_URL' ? 'https://painel.exemplo' : undefined) };
  const make = <T>(Service: new (...deps: never[]) => T, ...deps: unknown[]): T => new Service(...(deps as never[]));

  const assets = make(MediaAssetsService, prisma, storage, jobs, audit);
  const settings = make(PhotoSettingsService, prisma, audit, storage);
  const notices = make(AlbumNoticesService, prisma, settings, mail, config);
  const engine = new FakeFaceEngine();
  const gate = new FaceEngineGate(seed.faceEngine ? engine : null, { engine: seed.faceEngine ? 'fake' : 'off', region: 'x', prefix: 'cm-fake' });
  const purge = make(FacePurgeService, prisma, storage, gate, jobs, audit, null, { pruneEmptyForMember: async () => ({ removed: 0 }) });
  const recognition = make(AlbumRecognitionService, prisma, gate, jobs, storage, settings, notices, purge, audit);
  const matches = make(PersonMatchesService, prisma, storage, audit);
  const albums = make(AlbumsService, prisma, storage, audit, upload, recognition);
  const uploads = make(AlbumUploadsService, prisma, upload, albums);
  /** A oferta tem os próprios testes, no Postgres. */
  const packages = {
    syncAlbum: async () => ({ created: 0, itemsAdded: 0 }),
    discardZipForPhotos: async () => {},
    expireOffered: async () => {},
  };
  const eraser = make(AlbumPhotoEraser, prisma, storage, packages);
  const albumCollections = make(AlbumCollectionService, prisma, collections);
  const photos = make(AlbumPhotosService, prisma, albums, assets, albumCollections, eraser, storage, jobs, audit, upload, purge, matches, packages);
  const lifecycle = make(AlbumLifecycleService, prisma, albums, settings, notices, jobs, audit, recognition, packages);
  const closer = make(CloseAlbumProcessor, prisma, eraser, jobs, purge);
  const routine = make(AlbumRoutine, prisma, jobs);

  const byId = (table: Table, id: string) => t[table].find((r) => r.id === id) as Row;
  const db = {
    rows: t,
    album: () => t.mediaAlbum[0],
    photo: (id: string) => byId('mediaAlbumPhoto', id),
    photos: () => t.mediaAlbumPhoto,
    asset: (photoId: string) => byId('mediaAsset', `a-${photoId}`),
    assetIds: () => t.mediaAsset.map((a) => a.id),
    collection: (id: string) => byId('mediaCollection', id),
    collectionPath: (id: string | null): string[] => {
      const row = id ? byId('mediaCollection', id) : null;
      return row ? [...db.collectionPath(row.parentId), row.name] : [];
    },
    audit: () => t.auditLog,
    get lastFindMany() {
      return lastFindMany();
    },
  };

  return { db, prisma, storage, jobs, mail, upload, collections, log, settings, assets, albums, uploads, photos, lifecycle, closer, routine, engine, recognition };
}

export const job = (over: Row): MediaJob => ({ id: 'j1', tenantId: TENANT, type: 'X', payload: null, assetId: null, ...over }) as MediaJob;
