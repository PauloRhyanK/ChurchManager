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
] as const;
type Table = (typeof TABLES)[number];
type Tables = Record<Table, Row[]>;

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
    const got = row[key];
    if (!isFilter(want)) return eq(got, want);
    if ('path' in want) return eq((got as Row | null)?.[want.path[0]], want.equals);
    return Object.entries(want).every(([op, v]) => {
      if (v === undefined || op === 'mode') return true;
      switch (op) {
        case 'in':
          return (v as unknown[]).some((x) => eq(got, x));
        case 'not':
          return !eq(got, v);
        case 'lt':
          return got != null && got < (v as Date);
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
  }),
  mediaCollection: () => ({ parentId: null, refId: null, coverAssetId: null }),
  mediaPhotoSettings: () => ({
    watermarkText: null,
    watermarkAssetId: null,
    watermarkOpacity: 30,
    offerDays: 60,
    notifyEmails: [],
  }),
  mediaJob: () => ({ status: 'QUEUED', payload: null, assetId: null }),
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

function pushPhoto(t: Tables, seed: PhotoSeed, albumId: string, tenantId: string): void {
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
};

export function build(seed: Seed = {}) {
  const t = Object.fromEntries(TABLES.map((name) => [name, [] as Row[]])) as Tables;
  const fill = (table: Table, row: Row): Row => ({
    id: randomUUID(),
    tenantId: TENANT,
    ...DEFAULTS[table]?.(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...row,
  });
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

  const log: string[] = [];
  let lastFindMany: Row = {};

  const delegate = (table: Table) => {
    const hit = (where?: Row) => t[table].filter((r) => matches(t, table, r, where));
    const out = (row: Row | undefined): Row | null => {
      if (!row) return null;
      const asset = related(t, table, row, 'asset');
      return asset ? { ...row, asset: asset[1] } : { ...row };
    };
    const drop = (rows: Row[]) => {
      t[table] = t[table].filter((r) => !rows.includes(r));
      if (table === 'mediaAsset') {
        const ids = rows.map((r) => r.id);
        t.mediaAlbumPhoto = t.mediaAlbumPhoto.filter((p) => !ids.includes(p.assetId));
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
      const row = fill(table, data);
      t[table].push(row);
      return row;
    };
    const change = (rows: Row[], data: Row) => {
      const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
      for (const r of rows) Object.assign(r, clean);
      if (table === 'mediaAsset' && rows.length) log.push('db.update');
    };
    return {
      findFirst: async ({ where }: Row) => out(hit(where)[0]),
      findUnique: async ({ where }: Row) => out(hit(where)[0]),
      findMany: async (args: Row = {}) => {
        if (table === 'mediaAlbumPhoto') lastFindMany = args;
        const rows = hit(args.where).slice(args.skip ?? 0);
        return rows.slice(0, args.take ?? rows.length).map((r) => out(r));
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
    if (!options?.maxWait || !options?.timeout) throw new Error('Transação de álbum sem ALBUM_TX.');
    const before = structuredClone(t);
    try {
      return await (work as (tx: Row) => Promise<unknown>)(prisma);
    } catch (err) {
      Object.assign(t, before);
      throw err;
    }
  };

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
  const albums = make(AlbumsService, prisma, storage, audit, upload);
  const uploads = make(AlbumUploadsService, prisma, upload, albums);
  const eraser = make(AlbumPhotoEraser, prisma, storage);
  const albumCollections = make(AlbumCollectionService, prisma, collections);
  const photos = make(AlbumPhotosService, prisma, albums, assets, albumCollections, eraser, storage, jobs, audit, upload);
  const notices = make(AlbumNoticesService, prisma, settings, mail, config);
  const lifecycle = make(AlbumLifecycleService, prisma, albums, settings, notices, jobs, audit);
  const closer = make(CloseAlbumProcessor, prisma, eraser, jobs);
  const routine = make(AlbumRoutine, prisma, notices, jobs);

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
      return lastFindMany;
    },
  };

  return { db, prisma, storage, jobs, mail, upload, collections, log, settings, assets, albums, uploads, photos, lifecycle, closer, routine };
}

export const job = (over: Row): MediaJob => ({ id: 'j1', tenantId: TENANT, type: 'X', payload: null, assetId: null, ...over }) as MediaJob;
