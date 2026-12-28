import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { MediaJob, MediaPhotoPackage } from '@prisma/client';
import { Readable } from 'node:stream';
import { ZipFile } from 'yazl';
import { PrismaService } from '../../../../prisma/prisma.service';
import { fmtDay } from '../../../ledger/core/ledger-dates';
import { PrivateStorageService } from '../../../storage/private-storage.service';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { lockAlbumRow } from '../album-lock';
import { ALBUM_PHOTO_ORDER } from '../album-rules';
import { ALBUM_TX } from '../photos.constants';
import { MediaPhotoPackagesService } from './media-photo-packages.service';
import { JOB_BUILD_PHOTO_ZIP, JOB_DROP_PHOTO_ZIP, PHOTO_ZIP_FOLDER, PHOTO_ZIP_KEEP_DAYS } from './photo-offer.constants';

/** O R2 exige partes de tamanho igual, menos a última. */
export const ZIP_PART_BYTES = 16 * 1024 * 1024;
/** Provisório até a medição com fotos reais. */
export const ZIP_JOB_TIMEOUT_MS = 15 * 60_000;
/** Folga para a montagem terminar antes de a limpeza de segurança rodar. */
const DROP_AFTER_MS = 60 * 60_000;

/** Parte que não anda não pode segurar o worker até o limite do job. */
const PART_TIMEOUT_MS = 3 * 60_000;

export type ZipStatus = 'NONE' | 'BUILDING' | 'READY';
const keepSince = (now: Date) => new Date(now.getTime() - PHOTO_ZIP_KEEP_DAYS * 86_400_000);

/** Nome do arquivo sem caminho; repetido vira `nome-2.ext`. */
function entryName(originalName: string, used: Set<string>): string {
  const clean = originalName.replace(/[\\/:\u0000-\u001f]/g, '-').trim() || 'foto.jpg';
  const dot = clean.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
  let name = clean;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base}-${n}${ext}`;
  used.add(name.toLowerCase());
  return name;
}

/** Arquivo único com os originais de um pacote liberado, montado sob pedido e guardado por poucos dias. */
@Injectable()
export class MediaPhotoZipService {
  private readonly logger = new Logger(MediaPhotoZipService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly packages: MediaPhotoPackagesService,
    private readonly jobs: MediaJobsService,
    private readonly storage: PrivateStorageService,
  ) {}

  async state(pkg: Pick<MediaPhotoPackage, 'id' | 'tenantId' | 'zipKey' | 'zipBuiltAt'>, db: Pick<PrismaService, 'mediaJob'> = this.prisma): Promise<ZipStatus> {
    if (pkg.zipKey && pkg.zipBuiltAt && pkg.zipBuiltAt > keepSince(new Date())) return 'READY';
    const live = await db.mediaJob.count({
      where: {
        tenantId: pkg.tenantId,
        type: JOB_BUILD_PHOTO_ZIP,
        status: { in: ['QUEUED', 'RUNNING'] },
        payload: { path: ['packageId'], equals: pkg.id },
      },
    });
    return live > 0 ? 'BUILDING' : 'NONE';
  }

  /** Quem chama já conferiu que o pacote é da pessoa, está liberado e no prazo. */
  async request(pkg: Pick<MediaPhotoPackage, 'id' | 'tenantId' | 'albumId'>): Promise<{ status: 'BUILDING' | 'READY'; url?: string }> {
    const { ready, date } = await this.prisma.$transaction(async (tx) => {
      // Dois cliques ao mesmo tempo não montam dois arquivos.
      await lockAlbumRow(tx, pkg.albumId);
      const fresh = await tx.mediaPhotoPackage.findFirst({ where: { id: pkg.id }, include: { album: { select: { date: true } } } });
      if (!fresh || (await this.packages.photoIds(fresh, tx)).length === 0) throw new NotFoundException('Fotos não encontradas.');
      const status = await this.state(fresh, tx as never);
      if (status === 'NONE') {
        await this.packages.discardZip(tx, [pkg.id]);
        await this.jobs.enqueue({ tenantId: pkg.tenantId, type: JOB_BUILD_PHOTO_ZIP, payload: { packageId: pkg.id } }, tx);
      }
      return { ready: status === 'READY' ? fresh.zipKey : null, date: fmtDay(fresh.album.date)! };
    }, ALBUM_TX);
    if (!ready) return { status: 'BUILDING' };
    return { status: 'READY', url: await this.storage.getDownloadUrl(ready, `fotos-${date}.zip`) };
  }

  /**
   * Job. A limpeza do arquivo entra na fila antes de ele existir e só sai quando o pacote passa a
   * apontar para ele: se o processo cair no meio, nada fica no storage sem dono.
   */
  async build(job: Pick<MediaJob, 'tenantId' | 'payload'>): Promise<void> {
    const { tenantId } = job;
    const { packageId } = job.payload as { packageId: string };
    const pkg = await this.prisma.mediaPhotoPackage.findFirst({ where: { id: packageId, tenantId, status: 'RELEASED' } });
    if (!pkg || !pkg.downloadUntil || pkg.downloadUntil <= new Date() || (await this.state(pkg)) === 'READY') return;
    const ids = await this.packages.photoIds(pkg);
    if (ids.length === 0) return;
    const photos = await this.prisma.mediaAlbumPhoto.findMany({
      where: { id: { in: ids }, tenantId },
      orderBy: ALBUM_PHOTO_ORDER,
      select: { asset: { select: { storageKey: true, originalName: true } } },
    });

    const { key, uploadId } = await this.storage.createMultipartUpload({ tenantId, folder: PHOTO_ZIP_FOLDER, ext: 'zip', contentType: 'application/zip' });
    let dropJobId: string;
    try {
      dropJobId = (
        await this.jobs.enqueue({ tenantId, type: JOB_DROP_PHOTO_ZIP, payload: { key }, runAfter: new Date(Date.now() + DROP_AFTER_MS) })
      ).id;
      const parts = await this.upload(key, uploadId, this.zipOf(photos.map((p) => p.asset)));
      await this.storage.completeMultipartUpload(key, uploadId, parts);
    } catch (err) {
      await this.storage.abortMultipartUpload(key, uploadId).catch((e: Error) => this.logger.error(`Envio de ${key} não cancelado: ${e.message}`));
      throw err;
    }
    await this.publish(pkg, key, dropJobId, ids);
  }

  /** Rotina: arquivos vencidos, e os apagamentos que tinham desistido. */
  async cleanup(now = new Date()): Promise<{ deleted: number }> {
    const rows = await this.prisma.mediaPhotoPackage.findMany({
      where: { zipKey: { not: null }, OR: [{ zipBuiltAt: null }, { zipBuiltAt: { lt: keepSince(now) } }] },
      select: { id: true },
    });
    if (rows.length > 0) await this.prisma.$transaction((tx) => this.packages.discardZip(tx, rows.map((r) => r.id)), ALBUM_TX);
    await this.packages.resumeZipDrops();
    return { deleted: rows.length };
  }

  /** O pacote pode ter mudado enquanto o arquivo era montado: aí ele nasce velho e outro é pedido. */
  private async publish(pkg: MediaPhotoPackage, key: string, dropJobId: string, builtWith: string[]): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockAlbumRow(tx, pkg.albumId);
      const fresh = await tx.mediaPhotoPackage.findFirst({ where: { id: pkg.id, status: 'RELEASED' } });
      const now = fresh ? await this.packages.photoIds(fresh, tx) : [];
      const same = now.length === builtWith.length && now.every((id, i) => id === builtWith[i]);
      if (fresh && same && !fresh.zipKey && (await this.jobs.cancel(dropJobId, tx))) {
        await tx.mediaPhotoPackage.update({ where: { id: pkg.id }, data: { zipKey: key, zipBuiltAt: new Date() } });
        return;
      }
      await tx.mediaJob.updateMany({ where: { id: dropJobId, status: 'QUEUED' }, data: { runAfter: new Date() } });
      if (now.length > 0 && !same) {
        await this.jobs.enqueue({ tenantId: pkg.tenantId, type: JOB_BUILD_PHOTO_ZIP, payload: { packageId: pkg.id } }, tx);
      }
    }, ALBUM_TX);
  }

  /** Cada original só é lido depois que o anterior saiu inteiro pelo fluxo. */
  private zipOf(assets: { storageKey: string; originalName: string }[]): Readable {
    const zip = new ZipFile();
    const out = zip.outputStream as Readable;
    zip.on('error', (err: Error) => out.destroy(err));
    const used = new Set<string>();
    for (const { storageKey, originalName } of assets) {
      zip.addReadStreamLazy(entryName(originalName, used), { compress: false }, (cb) => {
        this.storage.getPrivateObject(storageKey).then(
          (body) => (body ? cb(null, Readable.from([body])) : out.destroy(new Error(`original ausente: ${storageKey}`))),
          (err: Error) => out.destroy(err),
        );
      });
    }
    zip.end();
    return out;
  }

  private async upload(key: string, uploadId: string, zip: Readable): Promise<{ number: number; etag: string }[]> {
    const parts: { number: number; etag: string }[] = [];
    const buffer = Buffer.allocUnsafe(ZIP_PART_BYTES);
    let filled = 0;
    const send = async () => {
      const number = parts.length + 1;
      const res = await fetch(await this.storage.signUploadPart(key, uploadId, number), { method: 'PUT', body: buffer.subarray(0, filled), signal: AbortSignal.timeout(PART_TIMEOUT_MS) });
      const etag = res.headers.get('etag');
      if (!res.ok || !etag) throw new Error(`parte ${number} recusada pelo storage (${res.status})`);
      parts.push({ number, etag });
      filled = 0;
    };
    for await (const chunk of zip as AsyncIterable<Buffer>) {
      for (let at = 0; at < chunk.length; ) {
        const n = chunk.copy(buffer, filled, at);
        filled += n;
        at += n;
        if (filled === ZIP_PART_BYTES) await send();
      }
    }
    if (filled > 0) await send();
    return parts;
  }
}
