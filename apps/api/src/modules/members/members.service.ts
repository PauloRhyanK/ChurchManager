import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { MemberStatus, Prisma } from '@prisma/client';
import { maskCpfDigits } from '../../common/mask-cpf';
import { normalizeCpf } from '../../common/cpf';
import { pageArgs, Paged, toPaged } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  PRIVATE_IMAGE_TYPES,
  PrivateStorageService,
} from '../storage/private-storage.service';
import {
  ChangeStatusDto,
  CreateMemberDto,
  ListMembersQueryDto,
  LookupQueryDto,
  MemberFieldsDto,
  UpdateMemberDto,
} from './dto/member.dto';
import {
  Actor,
  ADMISSION_LABEL,
  MODULE,
  PHOTO_FOLDER,
  STATUS_LABEL,
  dateOnlyToString,
  parseDateOnly,
  personSelect,
  rethrowUnique,
} from './members.shared';
import { MembersTimelineService } from './members-timeline.service';

type Viewer = { canEdit: boolean };

const DATE_FIELDS = [
  'birthDate',
  'weddingDate',
  'conversionDate',
  'waterBaptismDate',
  'holySpiritBaptismDate',
  'membershipDate',
] as const;

const PLAIN_FIELDS = [
  'socialName',
  'rg',
  'sex',
  'maritalStatus',
  'email',
  'phone',
  'phoneIsWhatsapp',
  'zipCode',
  'street',
  'streetNumber',
  'complement',
  'district',
  'city',
  'state',
  'branchId',
  'titleId',
  'waterBaptismChurch',
  'admissionType',
  'originChurch',
  'occupation',
  'education',
  'howFoundChurch',
  'adminNotes',
] as const;

@Injectable()
export class MembersService {
  private readonly logger = new Logger(MembersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: PrivateStorageService,
    private readonly timeline: MembersTimelineService,
  ) {}

  // ---------- fotos ----------

  /** URL assinada de vida curta. Sem storage configurado devolve `null`: a tela segue sem foto. */
  async photoUrl(key: string | null | undefined): Promise<string | null> {
    if (!key || !this.storage.isConfigured()) return null;
    try {
      return await this.storage.getSignedUrl(key);
    } catch (error) {
      this.logger.warn(`Falha ao assinar foto: ${(error as Error).message}`);
      return null;
    }
  }

  // ---------- leitura ----------

  private listWhere(tenantId: string, q: ListMembersQueryDto, birthIds?: string[]): Prisma.MemberWhereInput {
    const and: Prisma.MemberWhereInput[] = [];
    if (q.q) {
      const digits = q.q.replace(/\D/g, '');
      const or: Prisma.MemberWhereInput[] = [
        { fullName: { contains: q.q, mode: 'insensitive' } },
        { socialName: { contains: q.q, mode: 'insensitive' } },
        { email: { contains: q.q, mode: 'insensitive' } },
      ];
      if (digits.length >= 3) {
        or.push({ cpf: { contains: digits } }, { phone: { contains: digits } });
      }
      and.push({ OR: or });
    }
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.titleId) and.push({ titleId: q.titleId });
    if (q.sex) and.push({ sex: q.sex });
    if (q.ministryId) and.push({ ministries: { some: { ministryId: q.ministryId } } });
    if (q.convertedSince) and.push({ conversionDate: { gte: parseDateOnly(q.convertedSince) as Date } });
    if (birthIds) and.push({ id: { in: birthIds } });
    return {
      tenantId,
      archivedAt: q.archived ? { not: null } : null,
      ...(and.length ? { AND: and } : {}),
    };
  }

  async list(tenantId: string, q: ListMembersQueryDto): Promise<Paged<unknown>> {
    let birthIds: string[] | undefined;
    if (q.birthMonth) {
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM members
        WHERE tenant_id = ${tenantId}::uuid AND birth_date IS NOT NULL
          AND EXTRACT(MONTH FROM birth_date) = ${q.birthMonth}`;
      birthIds = rows.map((r) => r.id);
    }
    const where = this.listWhere(tenantId, q, birthIds);
    const dir = q.order ?? (q.sort === 'createdAt' ? 'desc' : 'asc');
    const orderBy: Prisma.MemberOrderByWithRelationInput[] =
      q.sort === 'createdAt'
        ? [{ createdAt: dir }]
        : q.sort === 'birthDate'
          ? [{ birthDate: { sort: dir, nulls: 'last' } }, { fullName: 'asc' }]
          : q.sort === 'status'
            ? [{ status: dir }, { fullName: 'asc' }]
            : [{ fullName: dir }];
    const [rows, total] = await Promise.all([
      this.prisma.member.findMany({
        where,
        orderBy,
        ...pageArgs(q),
        select: {
          ...personSelect,
          phone: true,
          phoneIsWhatsapp: true,
          birthDate: true,
          conversionDate: true,
          registrationNumber: true,
          createdAt: true,
          archivedAt: true,
          branch: { select: { id: true, name: true } },
          title: { select: { id: true, name: true } },
        },
      }),
      this.prisma.member.count({ where }),
    ]);
    const items = await Promise.all(
      rows.map(async ({ photoKey, ...r }) => ({
        ...r,
        birthDate: dateOnlyToString(r.birthDate),
        conversionDate: dateOnlyToString(r.conversionDate),
        photoUrl: await this.photoUrl(photoKey),
      })),
    );
    return toPaged(items, total, q);
  }

  async stats(tenantId: string) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
    const base = { tenantId, archivedAt: null };
    const [byStatus, newThisMonth, visitorsLast30, convertsLast90] = await Promise.all([
      this.prisma.member.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.member.count({ where: { ...base, createdAt: { gte: monthStart } } }),
      this.prisma.member.count({
        where: { ...base, status: MemberStatus.VISITOR, createdAt: { gte: days(30) } },
      }),
      this.prisma.member.count({ where: { ...base, conversionDate: { gte: days(90) } } }),
    ]);
    const counts: Record<string, number> = {};
    for (const s of Object.values(MemberStatus)) counts[s] = 0;
    for (const row of byStatus) counts[row.status] = row._count._all;
    return {
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      byStatus: counts,
      newThisMonth,
      visitorsLast30Days: visitorsLast30,
      newConvertsLast90Days: convertsLast90,
    };
  }

  async lookup(tenantId: string, q: LookupQueryDto) {
    const where: Prisma.MemberWhereInput = { tenantId, archivedAt: null };
    if (q.ids?.length) {
      where.id = { in: q.ids.slice(0, 50) };
    } else if (q.q) {
      where.OR = [
        { fullName: { contains: q.q, mode: 'insensitive' } },
        { socialName: { contains: q.q, mode: 'insensitive' } },
      ];
    }
    const rows = await this.prisma.member.findMany({
      where,
      orderBy: { fullName: 'asc' },
      take: q.ids?.length ? 50 : 20,
      select: personSelect,
    });
    return {
      items: await Promise.all(
        rows.map(async (m) => ({
          id: m.id,
          name: m.socialName || m.fullName,
          fullName: m.fullName,
          status: m.status,
          photoUrl: await this.photoUrl(m.photoKey),
        })),
      ),
    };
  }

  async getDetail(tenantId: string, id: string, viewer: Viewer) {
    const m = await this.prisma.member.findFirst({
      where: { id, tenantId },
      include: {
        branch: { select: { id: true, name: true } },
        title: { select: { id: true, name: true } },
        ministries: {
          include: { ministry: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'asc' },
        },
        relationships: {
          include: { related: { select: personSelect } },
          orderBy: { createdAt: 'asc' },
        },
        consents: { where: { revokedAt: null }, orderBy: { grantedAt: 'desc' } },
        fieldValues: { include: { field: true } },
        faceProfile: { select: { id: true, enrolledAt: true } },
        adminUser: { select: { id: true, name: true, email: true } },
      },
    });
    if (!m) throw new NotFoundException('Pessoa não encontrada.');
    const customFields: Record<string, string | number | boolean> = {};
    for (const v of m.fieldValues) {
      customFields[v.field.key] =
        v.field.type === 'NUMBER' ? Number(v.value) : v.field.type === 'BOOLEAN' ? v.value === 'true' : v.value;
    }
    const {
      photoKey,
      fieldValues: _fv,
      consents,
      relationships,
      ministries,
      faceProfile,
      adminUser,
      legacyUserId,
      siteLinkedAt,
      ...rest
    } = m;
    void _fv;
    return {
      ...rest,
      // Só diz que há conta: nem o id nem o e-mail dela saem para o painel.
      siteAccount: { linked: !!legacyUserId, linkedAt: legacyUserId ? siteLinkedAt : null },
      cpf: rest.cpf ? (viewer.canEdit ? rest.cpf : maskCpfDigits(rest.cpf)) : null,
      cpfMasked: !viewer.canEdit,
      adminNotes: viewer.canEdit ? rest.adminNotes : null,
      birthDate: dateOnlyToString(rest.birthDate),
      weddingDate: dateOnlyToString(rest.weddingDate),
      conversionDate: dateOnlyToString(rest.conversionDate),
      waterBaptismDate: dateOnlyToString(rest.waterBaptismDate),
      holySpiritBaptismDate: dateOnlyToString(rest.holySpiritBaptismDate),
      membershipDate: dateOnlyToString(rest.membershipDate),
      photoUrl: await this.photoUrl(photoKey),
      customFields,
      ministries: ministries.map((x) => ({
        id: x.id,
        ministryId: x.ministryId,
        ministryName: x.ministry.name,
        roleName: x.roleName,
        isLeader: x.isLeader,
        joinedAt: dateOnlyToString(x.joinedAt),
      })),
      relationships: await Promise.all(
        relationships.map(async (r) => ({
          id: r.id,
          type: r.type,
          relatedName: r.related ? r.related.socialName || r.related.fullName : r.relatedName,
          related: r.related
            ? {
                id: r.related.id,
                fullName: r.related.fullName,
                status: r.related.status,
                photoUrl: await this.photoUrl(r.related.photoKey),
              }
            : null,
        })),
      ),
      consents: consents.map((c) => ({
        id: c.id,
        purpose: c.purpose,
        termVersion: c.termVersion,
        method: c.method,
        grantedAt: c.grantedAt,
        collectedBy: c.collectedBy,
      })),
      hasFaceProfile: !!faceProfile,
      linkedUser: adminUser,
    };
  }

  // ---------- escrita ----------

  private async assertRefs(tenantId: string, dto: MemberFieldsDto) {
    if (dto.branchId) {
      const ok = await this.prisma.churchBranch.findFirst({ where: { id: dto.branchId, tenantId }, select: { id: true } });
      if (!ok) throw new BadRequestException('Filial não encontrada.');
    }
    if (dto.titleId) {
      const ok = await this.prisma.memberTitle.findFirst({ where: { id: dto.titleId, tenantId }, select: { id: true } });
      if (!ok) throw new BadRequestException('Cargo não encontrado.');
    }
  }

  /** Converte `customFields` em linhas validadas pelas definições da igreja. */
  private async resolveCustomFields(
    tx: Prisma.TransactionClient,
    tenantId: string,
    input: Record<string, string | number | boolean | null> | undefined,
    requireAll: boolean,
    existingKeys: Set<string> = new Set(),
  ) {
    const defs = await tx.memberFieldDefinition.findMany({ where: { tenantId, active: true } });
    const byKey = new Map(defs.map((d) => [d.key, d]));
    const upserts: { fieldId: string; value: string }[] = [];
    const removals: string[] = [];
    for (const [key, raw] of Object.entries(input ?? {})) {
      const def = byKey.get(key);
      if (!def) throw new BadRequestException(`Campo personalizado desconhecido: ${key}.`);
      if (raw === null || raw === '') {
        removals.push(def.id);
        continue;
      }
      let value: string;
      switch (def.type) {
        case 'NUMBER': {
          const n = Number(raw);
          if (!Number.isFinite(n)) throw new BadRequestException(`“${def.label}” deve ser um número.`);
          value = String(n);
          break;
        }
        case 'BOOLEAN':
          if (typeof raw !== 'boolean' && raw !== 'true' && raw !== 'false')
            throw new BadRequestException(`“${def.label}” deve ser sim ou não.`);
          value = String(raw === true || raw === 'true');
          break;
        case 'DATE':
          if (typeof raw !== 'string' || parseDateOnly(raw) === null)
            throw new BadRequestException(`“${def.label}” deve ser uma data.`);
          parseDateOnly(raw);
          value = raw;
          break;
        case 'SELECT': {
          const opts = Array.isArray(def.options) ? (def.options as string[]) : [];
          if (!opts.includes(String(raw))) throw new BadRequestException(`“${def.label}”: opção inválida.`);
          value = String(raw);
          break;
        }
        default:
          value = String(raw).slice(0, 5000);
      }
      upserts.push({ fieldId: def.id, value });
    }
    if (requireAll) {
      const given = new Set([
        ...upserts.map((u) => u.fieldId),
        ...[...existingKeys].map((k) => byKey.get(k)?.id).filter(Boolean),
      ]);
      for (const d of defs) {
        if (d.required && !given.has(d.id) && !removals.includes(d.id)) {
          throw new BadRequestException(`Preencha “${d.label}”.`);
        }
      }
    }
    return { upserts, removals };
  }

  private buildData(dto: MemberFieldsDto & { fullName?: string }) {
    const data: Record<string, unknown> = {};
    if (dto.fullName !== undefined) data.fullName = dto.fullName;
    for (const f of PLAIN_FIELDS) {
      if (dto[f] !== undefined) data[f] = dto[f];
    }
    for (const f of DATE_FIELDS) {
      if (dto[f] !== undefined) data[f] = parseDateOnly(dto[f]);
    }
    if (dto.cpf !== undefined) {
      data.cpf = dto.cpf === null ? null : normalizeCpf(dto.cpf);
    }
    return data as Prisma.MemberUncheckedUpdateInput;
  }

  private async nextRegistrationNumber(tx: Prisma.TransactionClient, tenantId: string): Promise<number> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'members-reg-' + tenantId}))`;
    const agg = await tx.member.aggregate({ where: { tenantId }, _max: { registrationNumber: true } });
    return (agg._max.registrationNumber ?? 0) + 1;
  }

  async create(tenantId: string, actor: Actor, dto: CreateMemberDto, viewer: Viewer) {
    const id = await this.createCore(tenantId, actor, dto);
    return this.getDetail(tenantId, id, viewer);
  }

  /** Cria a ficha e devolve só o id (a importação em lote não precisa da ficha completa). */
  async createCore(tenantId: string, actor: Actor, dto: CreateMemberDto): Promise<string> {
    await this.assertRefs(tenantId, dto);
    const status = dto.status ?? MemberStatus.VISITOR;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { upserts } = await this.resolveCustomFields(tx, tenantId, dto.customFields, false);
        const data = this.buildData(dto);
        const m = await tx.member.create({
          data: {
            ...(data as Prisma.MemberUncheckedCreateInput),
            tenantId,
            fullName: dto.fullName,
            status,
            statusChangedAt: new Date(),
            createdById: actor.id,
            fieldValues: { create: upserts.map((u) => ({ ...u, tenantId })) },
          },
        });
        if (status === MemberStatus.MEMBER) {
          await tx.member.update({
            where: { id: m.id },
            data: {
              registrationNumber: await this.nextRegistrationNumber(tx, tenantId),
              membershipDate: m.membershipDate ?? new Date(),
            },
          });
        }
        await this.timeline.add(tx, tenantId, m.id, actor, {
          kind: 'CREATED',
          title: `Cadastro criado como ${STATUS_LABEL[status].toLowerCase()}`,
        });
        await this.audit.record(
          {
            tenantId,
            actor,
            module: MODULE,
            entityType: 'Member',
            entityId: m.id,
            action: 'CREATE',
            after: { fullName: m.fullName, status },
          },
          tx,
        );
        return m.id;
      });
    } catch (e) {
      rethrowUnique(e);
    }
  }

  async update(tenantId: string, actor: Actor, id: string, dto: UpdateMemberDto, viewer: Viewer) {
    await this.updateCore(tenantId, actor, id, dto);
    return this.getDetail(tenantId, id, viewer);
  }

  /** Atualiza a ficha sem reler o detalhe. `before` roda na mesma transação, antes de gravar; se lançar, nada muda. */
  async updateCore(
    tenantId: string,
    actor: Actor,
    id: string,
    dto: UpdateMemberDto,
    before?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    const current = await this.prisma.member.findFirst({ where: { id, tenantId } });
    if (!current) throw new NotFoundException('Pessoa não encontrada.');
    await this.assertRefs(tenantId, dto);
    try {
      await this.prisma.$transaction(async (tx) => {
        await before?.(tx);
        const data = this.buildData(dto);
        const existing = new Set(
          (await tx.memberFieldValue.findMany({ where: { memberId: id }, include: { field: true } })).map(
            (v) => v.field.key,
          ),
        );
        const { upserts, removals } = await this.resolveCustomFields(tx, tenantId, dto.customFields, false, existing);
        if (Object.keys(data).length) await tx.member.update({ where: { id }, data });
        for (const u of upserts) {
          await tx.memberFieldValue.upsert({
            where: { memberId_fieldId: { memberId: id, fieldId: u.fieldId } },
            create: { tenantId, memberId: id, ...u },
            update: { value: u.value },
          });
        }
        if (removals.length) await tx.memberFieldValue.deleteMany({ where: { memberId: id, fieldId: { in: removals } } });

        const after = data as Record<string, unknown>;
        const changedDate = (k: 'conversionDate' | 'waterBaptismDate' | 'membershipDate') =>
          dto[k] !== undefined && dto[k] !== null && dateOnlyToString(current[k]) !== dto[k];
        const when = (k: 'conversionDate' | 'waterBaptismDate' | 'membershipDate') =>
          parseDateOnly(dto[k]) as Date;
        if (changedDate('conversionDate'))
          await this.timeline.add(tx, tenantId, id, actor, { kind: 'CONVERSION', title: 'Conversão registrada', occurredAt: when('conversionDate') });
        if (changedDate('waterBaptismDate'))
          await this.timeline.add(tx, tenantId, id, actor, {
            kind: 'BAPTISM',
            title: 'Batismo nas águas',
            description: dto.waterBaptismChurch ?? undefined,
            occurredAt: when('waterBaptismDate'),
          });
        if (changedDate('membershipDate') || (dto.admissionType && dto.admissionType !== current.admissionType))
          await this.timeline.add(tx, tenantId, id, actor, {
            kind: 'ADMISSION',
            title: `Admissão${dto.admissionType ? `: ${ADMISSION_LABEL[dto.admissionType]}` : ''}`,
            occurredAt: dto.membershipDate ? when('membershipDate') : undefined,
          });
        await this.audit.record(
          {
            tenantId,
            actor,
            module: MODULE,
            entityType: 'Member',
            entityId: id,
            action: 'UPDATE',
            meta: { fields: [...Object.keys(after), ...(dto.customFields ? ['customFields'] : [])] },
          },
          tx,
        );
      });
    } catch (e) {
      rethrowUnique(e);
    }
  }

  async changeStatus(tenantId: string, actor: Actor, id: string, dto: ChangeStatusDto, viewer: Viewer) {
    const current = await this.prisma.member.findFirst({ where: { id, tenantId } });
    if (!current) throw new NotFoundException('Pessoa não encontrada.');
    if (current.status === dto.status) throw new ConflictException('A pessoa já está nesta situação.');
    const when = dto.date ? (parseDateOnly(dto.date) as Date) : new Date();
    await this.prisma.$transaction(async (tx) => {
      const data: Prisma.MemberUncheckedUpdateInput = {
        status: dto.status,
        statusChangedAt: when,
        statusReason: dto.reason ?? null,
      };
      if (dto.status === MemberStatus.MEMBER) {
        if (current.registrationNumber == null) data.registrationNumber = await this.nextRegistrationNumber(tx, tenantId);
        if (!current.membershipDate) data.membershipDate = when;
      }
      await tx.member.update({ where: { id }, data });
      await this.timeline.add(tx, tenantId, id, actor, {
        kind: 'STATUS_CHANGED',
        title: `Situação: ${STATUS_LABEL[current.status]} → ${STATUS_LABEL[dto.status]}`,
        description: dto.reason ?? undefined,
        occurredAt: when,
        meta: { from: current.status, to: dto.status },
      });
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: 'Member',
          entityId: id,
          action: 'UPDATE',
          before: { status: current.status },
          after: { status: dto.status },
          meta: { reason: dto.reason ?? null },
        },
        tx,
      );
    });
    return this.getDetail(tenantId, id, viewer);
  }

  async setArchived(tenantId: string, actor: Actor, id: string, archived: boolean) {
    const current = await this.prisma.member.findFirst({ where: { id, tenantId }, select: { id: true, archivedAt: true } });
    if (!current) throw new NotFoundException('Pessoa não encontrada.');
    await this.prisma.$transaction(async (tx) => {
      await tx.member.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'Member', entityId: id, action: archived ? 'ARCHIVE' : 'RESTORE' },
        tx,
      );
    });
    return { id, archived };
  }

  // ---------- foto ----------

  async setPhoto(tenantId: string, actor: Actor, id: string, body: Buffer | undefined) {
    const current = await this.prisma.member.findFirst({ where: { id, tenantId }, select: { id: true, photoKey: true } });
    if (!current) throw new NotFoundException('Pessoa não encontrada.');
    const { key } = await this.storage.uploadPrivateFile({
      tenantId,
      folder: PHOTO_FOLDER,
      body: body as Buffer,
      accept: PRIVATE_IMAGE_TYPES,
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.member.update({ where: { id }, data: { photoKey: key } });
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'Member', entityId: id, action: 'UPDATE', meta: { fields: ['photo'] } },
        tx,
      );
    });
    if (current.photoKey) await this.deleteQuietly(current.photoKey);
    return { photoUrl: await this.photoUrl(key) };
  }

  async removePhoto(tenantId: string, actor: Actor, id: string) {
    const current = await this.prisma.member.findFirst({ where: { id, tenantId }, select: { id: true, photoKey: true } });
    if (!current) throw new NotFoundException('Pessoa não encontrada.');
    if (!current.photoKey) return { photoUrl: null };
    await this.storage.deletePrivateObject(current.photoKey);
    await this.prisma.$transaction(async (tx) => {
      await tx.member.update({ where: { id }, data: { photoKey: null } });
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'Member', entityId: id, action: 'UPDATE', meta: { fields: ['photo'], removed: true } },
        tx,
      );
    });
    return { photoUrl: null };
  }

  private async deleteQuietly(key: string) {
    try {
      await this.storage.deletePrivateObject(key);
    } catch (error) {
      this.logger.warn(`Foto antiga não removida (${key}): ${(error as Error).message}`);
    }
  }
}
