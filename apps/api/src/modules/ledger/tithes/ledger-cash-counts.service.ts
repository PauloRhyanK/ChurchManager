import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  LedgerCashCountStatus,
  LedgerEntryKind,
  LedgerEntrySource,
  LedgerEntryStatus,
  LedgerPaymentMethod,
  Prisma,
} from '@prisma/client';
import { pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { fmtDay, parseDay } from '../core/ledger-dates';
import { LedgerEntriesService } from '../core/ledger-entries.service';
import type {
  CashCountLineDto,
  ConferCashCountDto,
  CreateCashCountDto,
  ListCashCountsQueryDto,
  UpdateCashCountDto,
  WorshipServicesQueryDto,
} from './dto/tithes.dto';

const METHOD_LABELS: Record<LedgerPaymentMethod, string> = {
  CASH: 'Dinheiro',
  PIX: 'Pix',
  CREDIT_CARD: 'Cartão de crédito',
  DEBIT_CARD: 'Cartão de débito',
  BOLETO: 'Boleto',
  BANK_TRANSFER: 'Transferência',
  CHECK: 'Cheque',
  OTHER: 'Outro',
};

const LINE_ORDER = [{ id: 'asc' as const }];

const COUNT_INCLUDE = {
  account: { select: { name: true } },
  lines: { orderBy: LINE_ORDER, include: { category: { select: { name: true } }, costCenter: { select: { name: true } } } },
} satisfies Prisma.LedgerCashCountInclude;

type CountRow = Prisma.LedgerCashCountGetPayload<{ include: typeof COUNT_INCLUDE }>;

/** Data civil (São Paulo) de um instante. */
function dayOf(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

@Injectable()
export class LedgerCashCountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entries: LedgerEntriesService,
    private readonly audit: AuditService,
  ) {}

  private async actorName(actorId: string): Promise<string | null> {
    const u = await this.prisma.adminUser.findUnique({ where: { id: actorId }, select: { name: true, email: true } });
    return u?.name?.trim() || u?.email || null;
  }

  private async view(tenantId: string, row: CountRow) {
    const memberIds = [...new Set(row.lines.map((l) => l.memberId).filter((x): x is string => !!x))];
    const [members, service, branch] = await Promise.all([
      memberIds.length
        ? this.prisma.member.findMany({ where: { tenantId, id: { in: memberIds } }, select: { id: true, fullName: true, socialName: true } })
        : Promise.resolve([]),
      row.worshipServiceId
        ? this.prisma.worshipService.findFirst({ where: { id: row.worshipServiceId, tenantId }, select: { name: true, date: true, startTime: true } })
        : Promise.resolve(null),
      row.branchId ? this.prisma.churchBranch.findFirst({ where: { id: row.branchId, tenantId }, select: { name: true } }) : Promise.resolve(null),
    ]);
    const names = new Map(members.map((m) => [m.id, m.socialName?.trim() || m.fullName]));
    const byMethod = new Map<string, number>();
    const byCategory = new Map<string, { categoryId: string; categoryName: string; totalCents: number }>();
    for (const l of row.lines) {
      byMethod.set(l.paymentMethod, (byMethod.get(l.paymentMethod) ?? 0) + l.amountCents);
      const c = byCategory.get(l.categoryId) ?? { categoryId: l.categoryId, categoryName: l.category.name, totalCents: 0 };
      c.totalCents += l.amountCents;
      byCategory.set(l.categoryId, c);
    }
    const linesTotal = row.lines.reduce((s, l) => s + l.amountCents, 0);
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      occurredAt: row.occurredAt.toISOString(),
      worshipServiceId: row.worshipServiceId,
      worshipServiceName: service ? `${service.name} · ${fmtDay(service.date)} ${service.startTime}` : null,
      branchId: row.branchId,
      branchName: branch?.name ?? null,
      accountId: row.accountId,
      accountName: row.account.name,
      counterOneId: row.counterOneId,
      counterOneName: row.counterOneName,
      counterTwoId: row.counterTwoId,
      counterTwoName: row.counterTwoName,
      countedTotalCents: row.countedTotalCents,
      conferredTotalCents: row.conferredTotalCents,
      differenceCents: row.conferredTotalCents == null ? null : row.conferredTotalCents - row.countedTotalCents,
      differenceReason: row.differenceReason,
      notes: row.notes,
      postedAt: row.postedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      linesTotalCents: linesTotal,
      lines: row.lines.map((l) => ({
        id: l.id,
        categoryId: l.categoryId,
        categoryName: l.category.name,
        paymentMethod: l.paymentMethod,
        amountCents: l.amountCents,
        memberId: l.memberId,
        memberName: l.memberId ? (names.get(l.memberId) ?? null) : null,
        envelopeNumber: l.envelopeNumber,
        costCenterId: l.costCenterId,
        costCenterName: l.costCenter?.name ?? null,
        note: l.note,
      })),
      byMethod: [...byMethod.entries()].map(([paymentMethod, totalCents]) => ({ paymentMethod, label: METHOD_LABELS[paymentMethod as LedgerPaymentMethod], totalCents })),
      byCategory: [...byCategory.values()],
    };
  }

  private async rowOrThrow(tenantId: string, id: string): Promise<CountRow> {
    const row = await this.prisma.ledgerCashCount.findFirst({ where: { id, tenantId }, include: COUNT_INCLUDE });
    if (!row) throw new NotFoundException('Contagem não encontrada.');
    return row;
  }

  async get(tenantId: string, id: string) {
    return this.view(tenantId, await this.rowOrThrow(tenantId, id));
  }

  async list(tenantId: string, q: ListCashCountsQueryDto) {
    const where: Prisma.LedgerCashCountWhereInput = {
      tenantId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
      ...(q.from || q.to
        ? { occurredAt: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00-03:00`) } : {}), ...(q.to ? { lte: new Date(`${q.to}T23:59:59.999-03:00`) } : {}) } }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.ledgerCashCount.count({ where }),
      this.prisma.ledgerCashCount.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
        ...pageArgs(q),
        include: { account: { select: { name: true } }, _count: { select: { lines: true } } },
      }),
    ]);
    const items = rows.map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      occurredAt: r.occurredAt.toISOString(),
      accountName: r.account.name,
      counterOneName: r.counterOneName,
      counterTwoName: r.counterTwoName,
      countedTotalCents: r.countedTotalCents,
      conferredTotalCents: r.conferredTotalCents,
      differenceCents: r.conferredTotalCents == null ? null : r.conferredTotalCents - r.countedTotalCents,
      lineCount: r._count.lines,
    }));
    return toPaged(items, total, q);
  }

  /** Cultos cadastrados na igreja, para escolher na contagem. */
  async worshipServices(tenantId: string, q: WorshipServicesQueryDto) {
    const from = q.from ?? fmtDay(new Date(Date.now() - 45 * 86_400_000));
    const rows = await this.prisma.worshipService.findMany({
      where: { tenantId, date: { gte: parseDay(from as string), ...(q.to ? { lte: parseDay(q.to) } : { lte: new Date(Date.now() + 7 * 86_400_000) }) } },
      orderBy: [{ date: 'desc' }, { startTime: 'desc' }],
      take: 60,
      select: { id: true, name: true, date: true, startTime: true },
    });
    return { items: rows.map((r) => ({ id: r.id, name: r.name, date: fmtDay(r.date) as string, startTime: r.startTime })) };
  }

  private async validateHeader(tenantId: string, dto: { accountId?: string; worshipServiceId?: string | null; branchId?: string | null }) {
    if (dto.accountId) {
      const a = await this.prisma.ledgerAccount.findFirst({ where: { id: dto.accountId, tenantId }, select: { archivedAt: true, active: true } });
      if (!a) throw new BadRequestException('Caixa de destino não encontrado.');
      if (a.archivedAt || !a.active) throw new BadRequestException('Caixa de destino arquivado ou inativo.');
    }
    if (dto.worshipServiceId && !(await this.prisma.worshipService.findFirst({ where: { id: dto.worshipServiceId, tenantId }, select: { id: true } }))) {
      throw new BadRequestException('Culto não encontrado.');
    }
    if (dto.branchId && !(await this.prisma.churchBranch.findFirst({ where: { id: dto.branchId, tenantId }, select: { id: true } }))) {
      throw new BadRequestException('Filial não encontrada.');
    }
  }

  async create(tenantId: string, actorId: string, dto: CreateCashCountDto) {
    await this.validateHeader(tenantId, dto);
    const created = await this.prisma.ledgerCashCount.create({
      data: {
        tenantId,
        title: dto.title,
        occurredAt: new Date(dto.occurredAt),
        worshipServiceId: dto.worshipServiceId ?? null,
        branchId: dto.branchId ?? null,
        accountId: dto.accountId,
        notes: dto.notes ?? null,
        createdById: actorId,
      },
      select: { id: true },
    });
    await this.audit.record({ tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCashCount', entityId: created.id, action: 'CREATE', after: { title: dto.title, accountId: dto.accountId } });
    return this.get(tenantId, created.id);
  }

  async update(tenantId: string, actorId: string, id: string, dto: UpdateCashCountDto) {
    const row = await this.rowOrThrow(tenantId, id);
    if (row.status !== 'DRAFT' && row.status !== 'COUNTED') throw new ConflictException('Só dá para editar a contagem antes da conferência.');
    await this.validateHeader(tenantId, dto);
    const data: Prisma.LedgerCashCountUncheckedUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.occurredAt !== undefined) data.occurredAt = new Date(dto.occurredAt);
    if (dto.worshipServiceId !== undefined) data.worshipServiceId = dto.worshipServiceId;
    if (dto.branchId !== undefined) data.branchId = dto.branchId;
    if (dto.accountId !== undefined) data.accountId = dto.accountId;
    if (dto.notes !== undefined) data.notes = dto.notes;
    await this.prisma.ledgerCashCount.update({ where: { id }, data });
    await this.audit.record({ tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCashCount', entityId: id, action: 'UPDATE', after: dto });
    return this.get(tenantId, id);
  }

  /** Primeiro contador lança as linhas → COUNTED. */
  async putLines(tenantId: string, actorId: string, id: string, lines: CashCountLineDto[]) {
    const row = await this.rowOrThrow(tenantId, id);
    if (row.status !== 'DRAFT' && row.status !== 'COUNTED') throw new ConflictException('A contagem já foi conferida: cancele e refaça, se precisar.');
    if (!lines.length) throw new BadRequestException('Lance ao menos uma linha.');
    const catIds = [...new Set(lines.map((l) => l.categoryId))];
    const cats = await this.prisma.ledgerCategory.findMany({ where: { tenantId, id: { in: catIds } }, select: { id: true, kind: true, archivedAt: true } });
    if (cats.length !== catIds.length) throw new BadRequestException('Categoria não encontrada.');
    if (cats.some((c) => c.kind !== 'INCOME' || c.archivedAt)) throw new BadRequestException('Use categorias de receita ativas.');
    const memberIds = [...new Set(lines.map((l) => l.memberId).filter((x): x is string => !!x))];
    if (memberIds.length && (await this.prisma.member.count({ where: { tenantId, id: { in: memberIds } } })) !== memberIds.length) {
      throw new BadRequestException('Membro não encontrado.');
    }
    const ccIds = [...new Set(lines.map((l) => l.costCenterId).filter((x): x is string => !!x))];
    if (ccIds.length && (await this.prisma.ledgerCostCenter.count({ where: { tenantId, id: { in: ccIds } } })) !== ccIds.length) {
      throw new BadRequestException('Centro de custo não encontrado.');
    }
    const total = lines.reduce((s, l) => s + l.amountCents, 0);
    const name = await this.actorName(actorId);
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerCashCountLine.deleteMany({ where: { cashCountId: id, tenantId } });
      await tx.ledgerCashCountLine.createMany({
        data: lines.map((l) => ({
          tenantId,
          cashCountId: id,
          categoryId: l.categoryId,
          paymentMethod: l.paymentMethod,
          amountCents: l.amountCents,
          memberId: l.memberId ?? null,
          envelopeNumber: l.envelopeNumber ?? null,
          costCenterId: l.costCenterId ?? null,
          note: l.note ?? null,
        })),
      });
      await tx.ledgerCashCount.update({
        where: { id },
        data: {
          status: LedgerCashCountStatus.COUNTED,
          counterOneId: actorId,
          counterOneName: name,
          countedTotalCents: total,
          counterTwoId: null,
          counterTwoName: null,
          conferredTotalCents: null,
          differenceReason: null,
        },
      });
      await this.audit.record({ tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCashCount', entityId: id, action: 'COUNT', after: { lines: lines.length, totalCents: total } }, tx);
    });
    return this.get(tenantId, id);
  }

  /** Segundo contador, outra pessoa, informa o total conferido → CONFERRED. */
  async confer(tenantId: string, actorId: string, id: string, dto: ConferCashCountDto) {
    const row = await this.rowOrThrow(tenantId, id);
    if (row.status !== 'COUNTED') throw new ConflictException('A contagem precisa estar lançada e ainda não conferida.');
    if (row.counterOneId === actorId) throw new ConflictException('A conferência precisa ser feita por outra pessoa, diferente de quem contou.');
    const diff = dto.conferredTotalCents - row.countedTotalCents;
    if (diff !== 0 && !dto.differenceReason) throw new BadRequestException('Há diferença entre a contagem e a conferência: informe a justificativa.');
    const name = await this.actorName(actorId);
    const res = await this.prisma.ledgerCashCount.updateMany({
      where: { id, tenantId, status: LedgerCashCountStatus.COUNTED },
      data: {
        status: LedgerCashCountStatus.CONFERRED,
        counterTwoId: actorId,
        counterTwoName: name,
        conferredTotalCents: dto.conferredTotalCents,
        differenceReason: diff === 0 ? null : (dto.differenceReason ?? null),
      },
    });
    if (!res.count) throw new ConflictException('A contagem mudou de situação. Atualize a tela.');
    await this.audit.record({ tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCashCount', entityId: id, action: 'CONFER', after: { conferredTotalCents: dto.conferredTotalCents, differenceCents: diff }, meta: { reason: dto.differenceReason ?? null } });
    return this.get(tenantId, id);
  }

  /** Gera os lançamentos no caixa. Idempotente: pode ser repetido depois de uma falha no meio. */
  async post(tenantId: string, actorId: string, id: string) {
    const row = await this.rowOrThrow(tenantId, id);
    if (row.status === 'POSTED') return this.get(tenantId, id);
    if (row.status !== 'CONFERRED') throw new ConflictException('Só dá para lançar no caixa uma contagem conferida.');
    const date = dayOf(row.occurredAt);
    const categoryNames = new Map(row.lines.map((l) => [l.categoryId, l.category.name]));
    const memberIds = [...new Set(row.lines.map((l) => l.memberId).filter((x): x is string => !!x))];
    const members = memberIds.length ? await this.prisma.member.findMany({ where: { tenantId, id: { in: memberIds } }, select: { id: true, fullName: true, socialName: true } }) : [];
    const memberNames = new Map(members.map((m) => [m.id, m.socialName?.trim() || m.fullName]));

    type Out = { ref: string; description: string; amountCents: number; categoryId: string; method: LedgerPaymentMethod; costCenterId: string | null; memberId: string | null; notes: string | null };
    const out: Out[] = [];
    const groups = new Map<string, Out>();
    for (const l of row.lines) {
      if (l.memberId) {
        out.push({
          ref: `cc:${id}:${l.id}`,
          description: `${categoryNames.get(l.categoryId)} — ${memberNames.get(l.memberId) ?? 'membro'}${l.envelopeNumber ? ` (env. ${l.envelopeNumber})` : ''}`,
          amountCents: l.amountCents,
          categoryId: l.categoryId,
          method: l.paymentMethod,
          costCenterId: l.costCenterId,
          memberId: l.memberId,
          notes: `Contagem: ${row.title}${l.note ? ` · ${l.note}` : ''}`,
        });
        continue;
      }
      const key = `${l.categoryId}|${l.paymentMethod}|${l.costCenterId ?? ''}`;
      const g = groups.get(key);
      if (g) g.amountCents += l.amountCents;
      else {
        const o: Out = {
          ref: `cc:${id}:${l.id}`,
          description: `${row.title} — ${categoryNames.get(l.categoryId)} (${METHOD_LABELS[l.paymentMethod]})`,
          amountCents: l.amountCents,
          categoryId: l.categoryId,
          method: l.paymentMethod,
          costCenterId: l.costCenterId,
          memberId: null,
          notes: `Contagem: ${row.title}`,
        };
        groups.set(key, o);
        out.push(o);
      }
    }
    for (const o of out) {
      await this.entries.createSystemEntry(
        tenantId,
        {
          kind: LedgerEntryKind.INCOME,
          source: LedgerEntrySource.CASH_COUNT,
          sourceRef: o.ref,
          description: o.description.slice(0, 255),
          amountCents: o.amountCents,
          competenceDate: date,
          accountId: row.accountId,
          categoryId: o.categoryId,
          paymentMethod: o.method,
          memberId: o.memberId,
          branchId: row.branchId,
          notes: o.notes,
          cashCountId: id,
          splits: o.costCenterId ? [{ costCenterId: o.costCenterId, amountCents: o.amountCents }] : [],
          paid: { paidAt: date, paymentMethod: o.method },
        },
        { id: actorId },
      );
    }
    await this.prisma.ledgerCashCount.updateMany({
      where: { id, tenantId, status: LedgerCashCountStatus.CONFERRED },
      data: { status: LedgerCashCountStatus.POSTED, postedAt: new Date() },
    });
    await this.audit.record({ tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCashCount', entityId: id, action: 'POST', after: { entries: out.length, totalCents: row.countedTotalCents } });
    return this.get(tenantId, id);
  }

  /** Cancela antes de postar (EDIT) ou estorna os lançamentos de uma contagem postada (ADMIN, rota própria). */
  async cancel(tenantId: string, actorId: string, id: string, reason: string, posted: boolean) {
    const row = await this.rowOrThrow(tenantId, id);
    if (row.status === 'CANCELED') throw new ConflictException('A contagem já está cancelada.');
    if (posted !== (row.status === 'POSTED')) {
      throw new ConflictException(posted ? 'Esta contagem ainda não foi lançada no caixa.' : 'Contagem lançada no caixa: o cancelamento é do administrador financeiro.');
    }
    if (posted) {
      const entries = await this.prisma.ledgerEntry.findMany({
        where: { tenantId, cashCountId: id, status: { not: LedgerEntryStatus.CANCELED } },
        select: { id: true, reconciledAt: true },
      });
      if (entries.some((e) => e.reconciledAt)) throw new ConflictException('Há lançamento conciliado: desfaça a conciliação antes de cancelar.');
      for (const e of entries) await this.entries.cancel(tenantId, actorId, e.id, { reason: `Contagem cancelada: ${reason}`.slice(0, 255) } as never);
    }
    // Postagem que parou no meio já criou lançamentos: cancelar aqui deixaria dinheiro vivo sem contagem.
    if (!posted && (await this.prisma.ledgerEntry.count({ where: { tenantId, cashCountId: id, status: { not: LedgerEntryStatus.CANCELED } } }))) {
      throw new ConflictException('Esta contagem já tem lançamento no caixa: lance de novo para concluir e depois estorne.');
    }
    await this.prisma.ledgerCashCount.update({ where: { id }, data: { status: LedgerCashCountStatus.CANCELED } });
    await this.audit.record({ tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCashCount', entityId: id, action: 'CANCEL', before: { status: row.status }, meta: { reason } });
    return this.get(tenantId, id);
  }
}
