import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { MembersService } from '../members.service';
import { MembersTimelineService } from '../members-timeline.service';
import { Actor, MODULE, STATUS_LABEL, dateOnlyToString } from '../members.shared';
import { stripAccents } from '../import/import-rows';
import { moveCellLinks, movePhotoLinks, movePhotoPackages, moveScheduleLinks } from './members-merge-links';
import { cancelPendingChanges, lockMember } from '../site/site-rules';
import { ListDuplicatesQueryDto, MergeDto } from './members-duplicates.dto';

/** Campos que a tela de mesclagem deixa escolher, na ordem em que aparecem. */
export const MERGE_FIELDS = [
  'fullName', 'socialName', 'cpf', 'rg', 'birthDate', 'sex', 'maritalStatus', 'weddingDate', 'email', 'phone',
  'phoneIsWhatsapp', 'zipCode', 'street', 'streetNumber', 'complement', 'district', 'city', 'state', 'branchId',
  'titleId', 'status', 'conversionDate', 'waterBaptismDate', 'waterBaptismChurch', 'holySpiritBaptismDate',
  'membershipDate', 'admissionType', 'originChurch', 'occupation', 'education', 'howFoundChurch', 'adminNotes',
  'photoKey', 'legacyUserId',
] as const;

type M = Prisma.MemberGetPayload<object>;

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

export function nameSimilarity(a: string, b: string): number {
  const x = stripAccents(a).replace(/\s+/g, ' ');
  const y = stripAccents(b).replace(/\s+/g, ' ');
  if (!x || !y) return 0;
  if (x === y) return 1;
  const sorted = (s: string) => s.split(' ').sort().join(' ');
  const sx = sorted(x);
  const sy = sorted(y);
  if (sx === sy) return 0.95;
  return 1 - levenshtein(sx, sy) / Math.max(sx.length, sy.length);
}

const phoneKey = (p: string | null) => {
  const d = (p ?? '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-9) : null;
};

@Injectable()
export class MembersDuplicatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly members: MembersService,
    private readonly timeline: MembersTimelineService,
    private readonly storage: PrivateStorageService,
  ) {}

  /** Procura pares e grava os novos como pendentes. Pares já resolvidos não voltam. */
  async scan(tenantId: string, actor: Actor) {
    const all = await this.prisma.member.findMany({
      where: { tenantId, archivedAt: null },
      select: { id: true, fullName: true, email: true, phone: true, birthDate: true },
    });
    const pairs = new Map<string, { a: string; b: string; score: number; reasons: Set<string> }>();
    const add = (x: string, y: string, score: number, reason: string) => {
      const [a, b] = x < y ? [x, y] : [y, x];
      const k = `${a}|${b}`;
      const cur = pairs.get(k) ?? { a, b, score: 0, reasons: new Set<string>() };
      cur.score = Math.max(cur.score, score) + (cur.reasons.size && !cur.reasons.has(reason) ? 5 : 0);
      cur.reasons.add(reason);
      pairs.set(k, cur);
    };
    const group = (keyOf: (m: (typeof all)[number]) => string | null) => {
      const g = new Map<string, string[]>();
      for (const m of all) {
        const k = keyOf(m);
        if (k) g.set(k, [...(g.get(k) ?? []), m.id]);
      }
      return [...g.values()].filter((v) => v.length > 1 && v.length <= 20);
    };
    for (const ids of group((m) => m.email?.trim().toLowerCase() ?? null))
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) add(ids[i], ids[j], 70, 'Mesmo e-mail');
    for (const ids of group((m) => phoneKey(m.phone)))
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) add(ids[i], ids[j], 50, 'Mesmo telefone');
    const byId = new Map(all.map((m) => [m.id, m]));
    for (const ids of group((m) => dateOnlyToString(m.birthDate)))
      for (let i = 0; i < ids.length; i++)
        for (let j = i + 1; j < ids.length; j++) {
          const sim = nameSimilarity(byId.get(ids[i])!.fullName, byId.get(ids[j])!.fullName);
          if (sim >= 0.85) add(ids[i], ids[j], Math.round(60 + sim * 35), 'Nome parecido e mesma data de nascimento');
        }

    // Pendentes que deixaram de valer (ficha arquivada ou fundida).
    await this.prisma.$executeRaw`
      DELETE FROM member_duplicate_candidates c WHERE c.tenant_id = ${tenantId}::uuid AND c.status = 'PENDING'
      AND EXISTS (SELECT 1 FROM members m WHERE m.id IN (c.member_a_id, c.member_b_id) AND m.archived_at IS NOT NULL)`;
    const existing = await this.prisma.memberDuplicateCandidate.findMany({
      where: { tenantId },
      select: { memberAId: true, memberBId: true },
    });
    const have = new Set(existing.map((e) => `${e.memberAId}|${e.memberBId}`));
    const fresh = [...pairs.values()].filter((p) => !have.has(`${p.a}|${p.b}`));
    if (fresh.length) {
      await this.prisma.memberDuplicateCandidate.createMany({
        data: fresh.map((p) => ({
          tenantId,
          memberAId: p.a,
          memberBId: p.b,
          score: Math.min(100, p.score),
          reason: [...p.reasons].join(' · ').slice(0, 255),
        })),
        skipDuplicates: true,
      });
    }
    await this.audit.record({
      tenantId, actor, module: MODULE, entityType: 'MemberDuplicateCandidate', entityId: tenantId, action: 'CREATE',
      meta: { scan: true, found: fresh.length },
    });
    return { found: fresh.length, pending: await this.prisma.memberDuplicateCandidate.count({ where: { tenantId, status: 'PENDING' } }) };
  }

  private brief(m: M) {
    return {
      id: m.id, fullName: m.fullName, cpf: m.cpf, email: m.email, phone: m.phone,
      birthDate: dateOnlyToString(m.birthDate), status: m.status, registrationNumber: m.registrationNumber,
      archivedAt: m.archivedAt,
    };
  }

  async list(tenantId: string, q: ListDuplicatesQueryDto) {
    const where: Prisma.MemberDuplicateCandidateWhereInput = { tenantId, status: q.status ?? 'PENDING' };
    const [rows, total] = await Promise.all([
      this.prisma.memberDuplicateCandidate.findMany({ where, orderBy: [{ score: 'desc' }, { createdAt: 'desc' }], ...pageArgs(q) }),
      this.prisma.memberDuplicateCandidate.count({ where }),
    ]);
    const ms = await this.prisma.member.findMany({
      where: { tenantId, id: { in: rows.flatMap((r) => [r.memberAId, r.memberBId]) } },
    });
    const byId = new Map(ms.map((m) => [m.id, m]));
    const items = rows.flatMap((r) => {
      const a = byId.get(r.memberAId);
      const b = byId.get(r.memberBId);
      if (!a || !b) return [];
      return [{ id: r.id, score: r.score, reason: r.reason, status: r.status, createdAt: r.createdAt, a: this.brief(a), b: this.brief(b) }];
    });
    return toPaged(items, total, q);
  }

  /** Os dois lados completos, com o que cada ficha tem ligado a ela. */
  async detail(tenantId: string, id: string) {
    const c = await this.candidate(tenantId, id);
    const side = async (memberId: string) => {
      const m = await this.prisma.member.findFirstOrThrow({ where: { id: memberId, tenantId } });
      const [relationships, ministries, timeline, consents, payers, registrations, entries] = await Promise.all([
        this.prisma.memberRelationship.count({ where: { OR: [{ memberId }, { relatedMemberId: memberId }] } }),
        this.prisma.memberMinistry.count({ where: { memberId } }),
        this.prisma.memberTimelineEvent.count({ where: { memberId } }),
        this.prisma.memberConsent.count({ where: { memberId } }),
        this.prisma.financialPayerProfile.count({ where: { memberId } }),
        this.prisma.eventRegistration.count({ where: { memberId } }),
        this.prisma.ledgerEntry.count({ where: { memberId } }),
      ]);
      const fields: Record<string, string | boolean | null> = {};
      for (const f of MERGE_FIELDS) {
        const v = (m as Record<string, unknown>)[f];
        fields[f] =
          v instanceof Date ? dateOnlyToString(v)
          : f === 'photoKey' ? (v ? 'Foto cadastrada' : null)
          : f === 'legacyUserId' ? (v ? 'Conta ligada' : null)
          : (v as string | boolean | null);
      }
      return { id: m.id, fields, links: { relationships, ministries, timeline, consents, payers, registrations, entries } };
    };
    return { id: c.id, score: c.score, reason: c.reason, status: c.status, a: await side(c.memberAId), b: await side(c.memberBId) };
  }

  private async candidate(tenantId: string, id: string) {
    const c = await this.prisma.memberDuplicateCandidate.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('Par não encontrado.');
    return c;
  }

  async dismiss(tenantId: string, actor: Actor, id: string) {
    const c = await this.candidate(tenantId, id);
    if (c.status !== 'PENDING') throw new ConflictException('Este par já foi resolvido.');
    await this.prisma.$transaction(async (tx) => {
      await tx.memberDuplicateCandidate.update({
        where: { id }, data: { status: 'DISMISSED', resolvedById: actor.id, resolvedAt: new Date() },
      });
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'MemberDuplicateCandidate', entityId: id, action: 'UPDATE', meta: { dismissed: true } },
        tx,
      );
    });
    return { ok: true };
  }

  async merge(tenantId: string, actor: Actor, id: string, dto: MergeDto) {
    const c = await this.candidate(tenantId, id);
    if (c.status !== 'PENDING') throw new ConflictException('Este par já foi resolvido.');
    if (![c.memberAId, c.memberBId].includes(dto.survivorId)) throw new BadRequestException('A ficha escolhida não faz parte do par.');
    const otherId = dto.survivorId === c.memberAId ? c.memberBId : c.memberAId;
    for (const k of Object.keys(dto.pick ?? {})) {
      if (!(MERGE_FIELDS as readonly string[]).includes(k)) throw new BadRequestException(`Campo desconhecido: ${k}.`);
    }
    await this.prisma.$transaction(async (tx) => {
      // Sem a trava, uma conta do site ligada ou desligada durante a junção seria sobrescrita.
      for (const id of [dto.survivorId, otherId].sort()) await lockMember(tx, tenantId, id);
      const [s, o] = await Promise.all([
        tx.member.findFirst({ where: { id: dto.survivorId, tenantId } }),
        tx.member.findFirst({ where: { id: otherId, tenantId } }),
      ]);
      if (!s || !o) throw new NotFoundException('Pessoa não encontrada.');
      if (s.archivedAt || o.archivedAt) throw new ConflictException('Uma das fichas já está arquivada.');
      if (s.legacyUserId && o.legacyUserId && s.legacyUserId !== o.legacyUserId) {
        throw new ConflictException({
          code: 'TWO_SITE_ACCOUNTS',
          message: 'As duas fichas têm contas do site diferentes. Desligue uma delas na aba Privacidade antes de juntar.',
        });
      }
      const sv = s as Record<string, unknown>;
      const ov = o as Record<string, unknown>;
      const data: Record<string, unknown> = {};
      for (const f of MERGE_FIELDS) {
        const pickOther = dto.pick?.[f] === 'other';
        let v = pickOther ? ov[f] : sv[f];
        if (v === null || v === undefined) v = pickOther ? sv[f] : ov[f];
        if (v !== sv[f]) data[f] = v;
      }
      // Libera os campos únicos da ficha que sai antes de gravar na que fica.
      await tx.member.update({
        where: { id: o.id },
        data: { cpf: null, registrationNumber: null, legacyUserId: null, siteLinkedAt: null, archivedAt: new Date() },
      });
      if (data.legacyUserId) data.siteLinkedAt = o.siteLinkedAt;
      await cancelPendingChanges(tx, tenantId, o.id);
      if (s.registrationNumber == null && o.registrationNumber != null) data.registrationNumber = o.registrationNumber;
      if (data.status && data.status !== s.status) data.statusChangedAt = new Date();
      if (Object.keys(data).length) await tx.member.update({ where: { id: s.id }, data: data as Prisma.MemberUncheckedUpdateInput });

      // Família: tira vínculos entre os dois e repete o que a ficha que fica já tem.
      await tx.memberRelationship.deleteMany({
        where: { OR: [{ memberId: o.id, relatedMemberId: s.id }, { memberId: s.id, relatedMemberId: o.id }] },
      });
      const sRels = await tx.memberRelationship.findMany({ where: { memberId: s.id } });
      const oRels = await tx.memberRelationship.findMany({ where: { memberId: o.id } });
      for (const r of oRels) {
        const dup = sRels.some((x) => x.type === r.type && (x.relatedMemberId ? x.relatedMemberId === r.relatedMemberId : x.relatedName === r.relatedName));
        if (dup) await tx.memberRelationship.delete({ where: { id: r.id } });
        else await tx.memberRelationship.update({ where: { id: r.id }, data: { memberId: s.id } });
      }
      const sIn = await tx.memberRelationship.findMany({ where: { relatedMemberId: s.id } });
      for (const r of await tx.memberRelationship.findMany({ where: { relatedMemberId: o.id } })) {
        const dup = sIn.some((x) => x.type === r.type && x.memberId === r.memberId);
        if (dup) await tx.memberRelationship.delete({ where: { id: r.id } });
        else await tx.memberRelationship.update({ where: { id: r.id }, data: { relatedMemberId: s.id } });
      }
      // Ministérios, campos personalizados, sugestões: só o que a ficha que fica não tem.
      const sMin = new Set((await tx.memberMinistry.findMany({ where: { memberId: s.id } })).map((x) => x.ministryId));
      for (const m of await tx.memberMinistry.findMany({ where: { memberId: o.id } })) {
        if (sMin.has(m.ministryId)) await tx.memberMinistry.delete({ where: { id: m.id } });
        else await tx.memberMinistry.update({ where: { id: m.id }, data: { memberId: s.id } });
      }
      const sFields = new Set((await tx.memberFieldValue.findMany({ where: { memberId: s.id } })).map((x) => x.fieldId));
      for (const v of await tx.memberFieldValue.findMany({ where: { memberId: o.id } })) {
        if (sFields.has(v.fieldId)) await tx.memberFieldValue.delete({ where: { id: v.id } });
        else await tx.memberFieldValue.update({ where: { id: v.id }, data: { memberId: s.id } });
      }
      const sSug = new Set(
        (await tx.memberLinkSuggestion.findMany({ where: { memberId: s.id } })).map((x) => `${x.sourceType}|${x.sourceId}`),
      );
      for (const x of await tx.memberLinkSuggestion.findMany({ where: { memberId: o.id } })) {
        if (sSug.has(`${x.sourceType}|${x.sourceId}`)) await tx.memberLinkSuggestion.delete({ where: { id: x.id } });
        else await tx.memberLinkSuggestion.update({ where: { id: x.id }, data: { memberId: s.id } });
      }
      await tx.memberTimelineEvent.updateMany({ where: { memberId: o.id }, data: { memberId: s.id } });
      await tx.memberConsent.updateMany({ where: { memberId: o.id }, data: { memberId: s.id } });
      const sFace = await tx.memberFaceProfile.findUnique({ where: { memberId: s.id }, select: { id: true } });
      let facePhotos: string[] = [];
      if (!sFace) await tx.memberFaceProfile.updateMany({ where: { memberId: o.id }, data: { memberId: s.id } });
      else {
        facePhotos = (await tx.memberFaceSample.findMany({ where: { faceProfile: { memberId: o.id } }, select: { photoKey: true } })).map((x) => x.photoKey);
        await tx.memberFaceProfile.deleteMany({ where: { memberId: o.id } });
      }
      const sUser = await tx.adminUser.findFirst({ where: { memberId: s.id }, select: { id: true } });
      if (!sUser) await tx.adminUser.updateMany({ where: { memberId: o.id }, data: { memberId: s.id } });
      // Pagadores, inscrições e livro-caixa.
      await tx.financialPayerProfile.updateMany({ where: { memberId: o.id }, data: { memberId: s.id } });
      await tx.eventRegistration.updateMany({ where: { memberId: o.id }, data: { memberId: s.id } });
      await tx.ledgerEntry.updateMany({ where: { memberId: o.id }, data: { memberId: s.id } });
      await tx.$executeRaw`UPDATE ledger_contacts SET member_id = ${s.id}::uuid WHERE member_id = ${o.id}::uuid`;
      await tx.$executeRaw`UPDATE ledger_cash_count_lines SET member_id = ${s.id}::uuid WHERE member_id = ${o.id}::uuid`;
      await moveScheduleLinks(tx, tenantId, o.id, s.id);
      await moveCellLinks(tx, tenantId, o.id, s.id);
      facePhotos.push(...(await movePhotoLinks(tx, tenantId, o.id, s.id)));
      await movePhotoPackages(tx, tenantId, o.id, s.id);
      // Outros pares que citavam a ficha que saiu perdem o sentido.
      await tx.memberDuplicateCandidate.deleteMany({
        where: { tenantId, id: { not: id }, status: 'PENDING', OR: [{ memberAId: o.id }, { memberBId: o.id }] },
      });
      await tx.memberDuplicateCandidate.update({
        where: { id }, data: { status: 'MERGED', resolvedById: actor.id, resolvedAt: new Date() },
      });
      await this.timeline.add(tx, tenantId, s.id, actor, {
        kind: 'MERGED',
        title: `Ficha mesclada com “${o.fullName}”`,
        description: `A ficha duplicada foi arquivada. Situação dela: ${STATUS_LABEL[o.status]}.`,
        meta: { mergedFrom: o.id },
      });
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'Member', entityId: s.id, action: 'UPDATE', meta: { mergedFrom: o.id, fields: Object.keys(data) } },
        tx,
      );
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'Member', entityId: o.id, action: 'ARCHIVE', meta: { mergedInto: s.id } },
        tx,
      );
      // Por último: se uma foto do rosto não puder ser apagada, a mesclagem inteira volta atrás.
      await Promise.all(facePhotos.map((key) => this.storage.deletePrivateObject(key)));
    }, { timeout: 20_000 });
    return this.members.getDetail(tenantId, dto.survivorId, { canEdit: true });
  }
}
