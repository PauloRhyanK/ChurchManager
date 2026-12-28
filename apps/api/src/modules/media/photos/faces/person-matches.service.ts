import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { MediaAlbumStatus, MediaPersonMatchSource, MediaPersonMatchStatus, Prisma } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../../../common/pagination';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService } from '../../../audit/audit.service';
import type { Actor } from '../../../members/members.shared';
import { PrivateStorageService } from '../../../storage/private-storage.service';
import { ALBUM_NOT_FOUND, lockAlbum } from '../album-lock';
import { notAllowedIn } from '../album-rules';
import { ALBUM_TX } from '../photos.constants';
import type { DecideMatchesDto, ListMatchesQueryDto, TagPersonDto } from './dto/faces.dto';
import type { EngineFace } from './engine/face-engine';
import { REFERENCE_URL_SECONDS } from './face-constants';
import { isAdult, similarityBand } from './face-rules';

/** Lado maior da versão web da foto (`WEB_SIDE` em `processing/image-variants.ts`). */
const WEB_SIDE = 1600;
const TAG_STATUSES: MediaAlbumStatus[] = ['CURATION', 'READY', 'PUBLISHED'];
const LINKED: MediaPersonMatchStatus[] = ['PENDING', 'CONFIRMED'];
const PHOTO_NOT_FOUND = 'Foto não encontrada.';

const REFUSED = { status: 'REJECTED', rejectedBy: 'REVIEWER' } as const;
type DecidedBy = { decidedById: string; decidedByName: string | null; decidedAt: Date };

const PERSON = { id: true, fullName: true, socialName: true } as const;
const PERSON_WITH_FACE = { ...PERSON, mediaFaceEnrollment: { select: { photoKey: true } } } as const;
const BOX = { id: true, boxLeft: true, boxTop: true, boxWidth: true, boxHeight: true } as const;

type Person = { id: string; fullName: string; socialName: string | null };
type PersonRef = { id: string; name: string };
const personRef = (m: Person): PersonRef => ({ id: m.id, name: m.socialName || m.fullName });
type BoxRow = { boxLeft: number; boxTop: number; boxWidth: number; boxHeight: number };
const toBox = (f: BoxRow): EngineFace['box'] => ({ left: f.boxLeft, top: f.boxTop, width: f.boxWidth, height: f.boxHeight });

export type PhotoPersonDto = { id: string; status: MediaPersonMatchStatus; source: MediaPersonMatchSource; member: PersonRef };
export type PhotoFacesDto = {
  faces: { id: string; box: EngineFace['box']; minor: boolean; people: PhotoPersonDto[] }[];
  /** Ligações sem caixa. */
  others: PhotoPersonDto[];
};
export interface MatchItemDto {
  id: string;
  status: MediaPersonMatchStatus;
  source: MediaPersonMatchSource;
  similarityBand: 'HIGH' | 'MEDIUM' | null;
  member: PersonRef & { referenceUrl: string | null };
  photo: { id: string; webUrl: string | null; width: number | null; height: number | null };
  face: { id: string; box: EngineFace['box'] } | null;
  /** Outras pessoas ligadas ao mesmo rosto. */
  conflictWith: { id: string; member: PersonRef }[];
}

/** Quem está em cada foto: conferir o que o motor achou e marcar à mão. */
@Injectable()
export class PersonMatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly audit: AuditService,
  ) {}

  async people(
    tenantId: string,
    albumId: string,
  ): Promise<{ items: { member: PersonRef & { referenceUrl: string | null }; confirmed: number; pending: number }[] }> {
    await this.assertAlbum(tenantId, albumId);
    const groups = await this.prisma.mediaPersonMatch.groupBy({
      by: ['memberId', 'status'],
      where: { tenantId, albumId, status: { in: LINKED }, albumPhoto: { excluded: false } },
      _count: { _all: true },
    });
    const members = await this.prisma.member.findMany({
      where: { tenantId, id: { in: [...new Set(groups.map((g) => g.memberId))] } },
      select: PERSON_WITH_FACE,
    });
    const count = (memberId: string, status: MediaPersonMatchStatus) =>
      groups.find((g) => g.memberId === memberId && g.status === status)?._count._all ?? 0;
    const items = await Promise.all(
      members.map(async (m) => ({
        member: { ...personRef(m), referenceUrl: await this.referenceUrl(m) },
        confirmed: count(m.id, 'CONFIRMED'),
        pending: count(m.id, 'PENDING'),
      })),
    );
    return { items: items.sort((a, b) => a.member.name.localeCompare(b.member.name, 'pt-BR')) };
  }

  async list(
    tenantId: string,
    albumId: string,
    q: Pick<ListMatchesQueryDto, 'page' | 'limit' | 'status' | 'memberId'>,
  ): Promise<Paged<MatchItemDto>> {
    await this.assertAlbum(tenantId, albumId);
    const where: Prisma.MediaPersonMatchWhereInput = { tenantId, albumId, status: q.status, memberId: q.memberId, albumPhoto: { excluded: false } };
    const [rows, total] = await Promise.all([
      this.prisma.mediaPersonMatch.findMany({
        where,
        include: {
          member: { select: PERSON_WITH_FACE },
          albumPhoto: { select: { id: true, asset: { select: { webKey: true, width: true, height: true } } } },
          face: { select: BOX },
        },
        orderBy: [{ member: { fullName: 'asc' } }, { memberId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        ...pageArgs(q),
      }),
      this.prisma.mediaPersonMatch.count({ where }),
    ]);
    const others = await this.prisma.mediaPersonMatch.findMany({
      where: { tenantId, faceId: { in: rows.flatMap((r) => (r.faceId ? [r.faceId] : [])) }, status: { in: LINKED } },
      select: { id: true, faceId: true, member: { select: PERSON } },
    });
    const items = await Promise.all(
      rows.map(async (r): Promise<MatchItemDto> => {
        const { webKey, width, height } = r.albumPhoto.asset;
        const scale = width && height ? Math.min(1, WEB_SIDE / Math.max(width, height)) : null;
        return {
          id: r.id,
          status: r.status,
          source: r.source,
          similarityBand: similarityBand(r.similarity),
          member: { ...personRef(r.member), referenceUrl: await this.referenceUrl(r.member) },
          photo: {
            id: r.albumPhoto.id,
            webUrl: webKey ? await this.storage.getStableSignedUrl(webKey).catch(() => null) : null,
            width: scale ? Math.round(width! * scale) : null,
            height: scale ? Math.round(height! * scale) : null,
          },
          face: r.face ? { id: r.face.id, box: toBox(r.face) } : null,
          conflictWith: r.faceId
            ? others.filter((o) => o.faceId === r.faceId && o.id !== r.id).map((o) => ({ id: o.id, member: personRef(o.member) }))
            : [],
        };
      }),
    );
    return toPaged(items, total, q);
  }

  /** Tudo ou nada: se uma das ligações já foi respondida, nenhuma muda. */
  async decide(tenantId: string, actor: Actor, albumId: string, dto: DecideMatchesDto): Promise<{ updated: number }> {
    const { ids, decision } = dto;
    return this.prisma.$transaction(async (tx) => {
      await lockAlbum(tx, tenantId, albumId);
      const rows = await tx.mediaPersonMatch.findMany({ where: { id: { in: ids }, albumId, tenantId }, select: { id: true, faceId: true } });
      if (rows.length !== ids.length) throw new NotFoundException('Alguma ligação não existe mais. Atualize a lista.');
      const faceIds = rows.flatMap((r) => (r.faceId ? [r.faceId] : []));
      if (decision === 'CONFIRM' && new Set(faceIds).size !== faceIds.length) {
        throw new ConflictException('Duas pessoas para o mesmo rosto. Confirme uma por vez.');
      }
      const by = await this.decidedBy(tx, actor);
      const { count } = await tx.mediaPersonMatch.updateMany({
        where: { id: { in: ids }, status: 'PENDING' },
        data: decision === 'CONFIRM' ? { ...by, status: 'CONFIRMED' } : { ...by, ...REFUSED },
      });
      if (count !== ids.length) throw new ConflictException('Alguma ligação já foi respondida. Atualize a lista.');
      if (decision === 'CONFIRM') await this.claimFaces(tx, tenantId, faceIds, ids, by);
      await this.record(tx, tenantId, actor, albumId, 'DECIDE', { decision, count });
      return { updated: count };
    }, ALBUM_TX);
  }

  /** O rosto é de uma pessoa só: as outras sugestões dele são recusadas, e uma já confirmada barra. */
  private async claimFaces(tx: Prisma.TransactionClient, tenantId: string, faceIds: string[], keep: string[], by: DecidedBy): Promise<void> {
    const others = { tenantId, faceId: { in: faceIds }, id: { notIn: keep } };
    const taken = await tx.mediaPersonMatch.findFirst({ where: { ...others, status: 'CONFIRMED' }, select: { member: { select: PERSON } } });
    if (taken) throw new ConflictException(`Este rosto já está confirmado para ${personRef(taken.member).name}. Tire a marcação antes.`);
    await tx.mediaPersonMatch.updateMany({ where: { ...others, status: 'PENDING' }, data: { ...by, ...REFUSED } });
  }

  async faces(tenantId: string, albumId: string, photoId: string): Promise<PhotoFacesDto> {
    await this.photoOrThrow(this.prisma, tenantId, albumId, photoId);
    const where = { tenantId, albumPhotoId: photoId };
    const [faces, matches] = await Promise.all([
      this.prisma.mediaFace.findMany({ where, select: { ...BOX, minor: true }, orderBy: [{ boxLeft: 'asc' }, { id: 'asc' }] }),
      this.prisma.mediaPersonMatch.findMany({
        where: { ...where, status: { in: LINKED } },
        select: { id: true, status: true, source: true, faceId: true, member: { select: PERSON } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      faces: faces.map((f) => ({ id: f.id, box: toBox(f), minor: f.minor, people: matches.filter((m) => m.faceId === f.id).map(toPhotoPerson) })),
      others: matches.filter((m) => !m.faceId).map(toPhotoPerson),
    };
  }

  /** Uma pessoa reconhecendo outra: não usa o motor nem exige cadastro de rosto. */
  async tag(tenantId: string, actor: Actor, albumId: string, photoId: string, dto: TagPersonDto): Promise<PhotoPersonDto> {
    const { memberId, faceId } = dto;
    return this.prisma.$transaction(async (tx) => {
      const { status } = await lockAlbum(tx, tenantId, albumId);
      if (!TAG_STATUSES.includes(status)) throw notAllowedIn(status);
      const photo = await this.photoOrThrow(tx, tenantId, albumId, photoId);
      if (photo.excluded) throw new ConflictException('A foto está fora da oferta.');
      if (faceId && (await tx.mediaFace.count({ where: { id: faceId, albumPhotoId: photoId, tenantId } })) === 0) {
        throw new NotFoundException('Rosto não encontrado.');
      }
      const member = await tx.member.findFirst({
        where: { id: memberId, tenantId },
        select: { ...PERSON, birthDate: true, archivedAt: true, status: true },
      });
      if (!member) throw new NotFoundException('Pessoa não encontrada.');
      if (member.archivedAt || member.status === 'DECEASED') {
        throw new UnprocessableEntityException('Pessoa arquivada ou falecida não pode ser marcada.');
      }
      if (member.birthDate && !isAdult(member.birthDate)) {
        throw new UnprocessableEntityException('Menor de idade: marque o responsável.');
      }

      const old = await tx.mediaPersonMatch.findFirst({ where: { tenantId, albumPhotoId: photoId, memberId } });
      if (old?.status === 'CONFIRMED') throw new ConflictException('Pessoa já marcada nesta foto.');
      const by = await this.decidedBy(tx, actor);
      if (faceId) await this.claimFaces(tx, tenantId, [faceId], old ? [old.id] : [], by);
      const confirmed = { ...by, status: 'CONFIRMED', rejectedBy: null, ...(faceId ? { faceId } : {}) } as const;
      const match = old
        ? await tx.mediaPersonMatch.update({
            where: { id: old.id },
            data: { ...confirmed, source: old.status === 'PENDING' ? old.source : 'MANUAL' },
          })
        : await tx.mediaPersonMatch.create({
            data: { ...confirmed, tenantId, albumId, albumPhotoId: photoId, memberId, source: 'MANUAL' },
          });
      await this.record(tx, tenantId, actor, match.id, 'TAG', { albumId, photoId, memberId });
      return toPhotoPerson({ ...match, member });
    }, ALBUM_TX);
  }

  /** A feita à mão some; a do motor fica recusada, para não ser sugerida de novo. */
  async untag(tenantId: string, actor: Actor, albumId: string, photoId: string, matchId: string): Promise<{ id: string }> {
    return this.prisma.$transaction(async (tx) => {
      const { status } = await lockAlbum(tx, tenantId, albumId);
      if (!TAG_STATUSES.includes(status)) throw notAllowedIn(status);
      const match = await tx.mediaPersonMatch.findFirst({ where: { id: matchId, albumPhotoId: photoId, albumId, tenantId } });
      if (!match) throw new NotFoundException('Ligação não encontrada.');
      if (match.source === 'MANUAL') await tx.mediaPersonMatch.deleteMany({ where: { id: matchId } });
      else {
        await tx.mediaPersonMatch.update({
          where: { id: matchId },
          data: { ...(await this.decidedBy(tx, actor)), ...REFUSED },
        });
      }
      await this.record(tx, tenantId, actor, matchId, 'UNTAG', { albumId, photoId, memberId: match.memberId });
      return { id: matchId };
    }, ALBUM_TX);
  }

  /** Rostos e pessoas confirmadas de cada foto. */
  async photoCounts(tenantId: string, photoIds: string[]): Promise<Map<string, { faces: number; people: number }>> {
    const where = { tenantId, albumPhotoId: { in: photoIds } };
    const [faces, people] = await Promise.all([
      this.prisma.mediaFace.groupBy({ by: ['albumPhotoId'], where, _count: { _all: true } }),
      this.prisma.mediaPersonMatch.groupBy({ by: ['albumPhotoId'], where: { ...where, status: 'CONFIRMED' }, _count: { _all: true } }),
    ]);
    const of = (groups: { albumPhotoId: string; _count: { _all: number } }[], id: string) =>
      groups.find((g) => g.albumPhotoId === id)?._count._all ?? 0;
    return new Map(photoIds.map((id) => [id, { faces: of(faces, id), people: of(people, id) }]));
  }

  private async assertAlbum(tenantId: string, albumId: string): Promise<void> {
    if ((await this.prisma.mediaAlbum.count({ where: { id: albumId, tenantId } })) === 0) throw new NotFoundException(ALBUM_NOT_FOUND);
  }

  private async photoOrThrow(db: Prisma.TransactionClient, tenantId: string, albumId: string, photoId: string) {
    const photo = await db.mediaAlbumPhoto.findFirst({ where: { id: photoId, albumId, tenantId }, select: { excluded: true } });
    if (!photo) throw new NotFoundException(PHOTO_NOT_FOUND);
    return photo;
  }

  private async referenceUrl(m: { mediaFaceEnrollment: { photoKey: string } | null }): Promise<string | null> {
    if (!m.mediaFaceEnrollment) return null;
    return this.storage.getSignedUrl(m.mediaFaceEnrollment.photoKey, REFERENCE_URL_SECONDS).catch(() => null);
  }

  private async decidedBy(tx: Prisma.TransactionClient, actor: Actor): Promise<DecidedBy> {
    const user = await tx.adminUser.findUnique({ where: { id: actor.id }, select: { name: true, email: true } });
    return { decidedById: actor.id, decidedByName: user?.name || user?.email || null, decidedAt: new Date() };
  }

  private record(
    tx: Prisma.TransactionClient,
    tenantId: string,
    actor: Actor,
    entityId: string,
    action: 'DECIDE' | 'TAG' | 'UNTAG',
    meta: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({ tenantId, actor, module: 'media', entityType: 'MediaPersonMatch', entityId, action, meta }, tx);
  }
}

function toPhotoPerson(m: { id: string; status: MediaPersonMatchStatus; source: MediaPersonMatchSource; member: Person }): PhotoPersonDto {
  return { id: m.id, status: m.status, source: m.source, member: personRef(m.member) };
}
