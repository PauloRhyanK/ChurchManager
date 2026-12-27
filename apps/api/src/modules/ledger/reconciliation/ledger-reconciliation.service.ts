import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { LedgerEntryStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { LedgerAccountsService } from '../core/ledger-accounts.service';
import { addDays, fmtDay, parseDay } from '../core/ledger-dates';
import { LedgerEntriesService } from '../core/ledger-entries.service';
import { LedgerPeriodService } from '../core/ledger-period.service';
import type { AcceptSuggestionsDto, CreateFromLineDto, ImportCsvDto, WorkspaceQueryDto } from './dto/reconciliation.dto';
import { csvFitIds, parseOfx, decodeOfx, type ParsedBankLine } from './ofx-parser';

const WINDOW_DAYS = 5;

type Tx = Prisma.TransactionClient;

export interface ImportResult {
  importId: string | null;
  total: number;
  created: number;
  duplicates: number;
  periodStart: string | null;
  periodEnd: string | null;
  /** Saldo final que o banco informou no OFX (não é guardado). */
  statementBalanceCents: number | null;
  statementBalanceDate: string | null;
}

const normalizeText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);

function similarity(a: string, b: string): number {
  const x = new Set(normalizeText(a));
  const y = new Set(normalizeText(b));
  if (!x.size || !y.size) return 0;
  let common = 0;
  for (const w of x) if (y.has(w)) common += 1;
  return common / (x.size + y.size - common);
}

/** Cabe no limite sem cortar: texto longo vira hash, e duas chaves parecidas não colidem. */
const shortKey = (s: string, max: number) => (s.length <= max ? s : `h${createHash('sha1').update(s).digest('hex')}`);

const dayDiff = (a: Date, b: Date) => Math.round(Math.abs(a.getTime() - b.getTime()) / 86_400_000);

@Injectable()
export class LedgerReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: LedgerAccountsService,
    private readonly entries: LedgerEntriesService,
    private readonly period: LedgerPeriodService,
    private readonly audit: AuditService,
  ) {}

  private async actor(actorId: string) {
    const u = await this.prisma.adminUser.findUnique({ where: { id: actorId }, select: { name: true, email: true } });
    return { id: actorId, name: u?.name?.trim() || u?.email || null };
  }

  /* ───────── Importação ───────── */

  async importOfx(tenantId: string, actorId: string, accountId: string, file: { buffer?: Buffer; originalname?: string } | undefined): Promise<ImportResult> {
    if (!file?.buffer?.length) throw new BadRequestException('Envie o arquivo OFX do extrato.');
    const st = parseOfx(decodeOfx(file.buffer));
    return this.persist(tenantId, actorId, accountId, file.originalname?.slice(0, 255) || 'extrato.ofx', st.lines, {
      periodStart: st.periodStart,
      periodEnd: st.periodEnd,
      balance: st.ledgerBalance,
    });
  }

  async importCsv(tenantId: string, actorId: string, dto: ImportCsvDto): Promise<ImportResult> {
    const rows = dto.lines.map((l) => ({ postedAt: l.postedAt, amountCents: l.amountCents, memo: l.memo?.trim() || null }));
    const ids = csvFitIds(rows);
    const lines: ParsedBankLine[] = rows.map((r, i) => ({ ...r, fitId: ids[i] }));
    return this.persist(tenantId, actorId, dto.accountId, dto.fileName, lines, { periodStart: null, periodEnd: null, balance: null });
  }

  private async persist(
    tenantId: string,
    actorId: string,
    accountId: string,
    fileName: string,
    lines: ParsedBankLine[],
    meta: { periodStart: string | null; periodEnd: string | null; balance: { cents: number; date: string | null } | null },
  ): Promise<ImportResult> {
    const account = await this.accounts.getOrThrow(tenantId, accountId);
    if (account.archivedAt) throw new BadRequestException('Conta arquivada.');
    const days = lines.map((l) => l.postedAt).sort();
    const periodStart = meta.periodStart ?? days[0];
    const periodEnd = meta.periodEnd ?? days[days.length - 1];
    const who = await this.actor(actorId);
    const result = await this.prisma.$transaction(async (tx) => {
      const imp = await tx.ledgerBankImport.create({
        data: {
          tenantId,
          accountId,
          fileName,
          periodStart: parseDay(days[0]),
          periodEnd: parseDay(days[days.length - 1]),
          importedById: who.id,
          importedByName: who.name,
        },
        select: { id: true },
      });
      // FITID igual com dia ou valor diferente é outro lançamento (há banco que reinicia a numeração), não repetição.
      const known = await tx.ledgerBankImportLine.findMany({
        where: { accountId, fitId: { in: lines.map((l) => l.fitId) } },
        select: { fitId: true, postedAt: true, amountCents: true },
      });
      const byFit = new Map(known.map((k) => [k.fitId, `${fmtDay(k.postedAt)}:${k.amountCents}`]));
      const fresh = lines.map((l) => {
        const sig = `${l.postedAt}:${l.amountCents}`;
        const prev = byFit.get(l.fitId);
        return prev === undefined || prev === sig ? l : { ...l, fitId: `${shortKey(l.fitId, 100)}@${sig}` };
      });
      const created = await tx.ledgerBankImportLine.createMany({
        data: fresh.map((l) => ({
          tenantId,
          importId: imp.id,
          accountId,
          fitId: l.fitId,
          postedAt: parseDay(l.postedAt),
          amountCents: l.amountCents,
          memo: l.memo,
        })),
        skipDuplicates: true,
      });
      if (created.count === 0) {
        await tx.ledgerBankImport.delete({ where: { id: imp.id } });
      } else {
        await this.audit.record(
          { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBankImport', entityId: imp.id, action: 'CREATE', meta: { fileName, accountId, created: created.count, total: lines.length } },
          tx,
        );
      }
      return { importId: created.count ? imp.id : null, created: created.count };
    });
    return {
      importId: result.importId,
      total: lines.length,
      created: result.created,
      duplicates: lines.length - result.created,
      periodStart,
      periodEnd,
      statementBalanceCents: meta.balance?.cents ?? null,
      statementBalanceDate: meta.balance?.date ?? null,
    };
  }

  async listImports(tenantId: string, accountId?: string) {
    const rows = await this.prisma.ledgerBankImport.findMany({
      where: { tenantId, ...(accountId ? { accountId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { account: { select: { name: true } }, _count: { select: { lines: true } } },
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        accountId: r.accountId,
        accountName: r.account.name,
        fileName: r.fileName,
        periodStart: fmtDay(r.periodStart),
        periodEnd: fmtDay(r.periodEnd),
        lineCount: r._count.lines,
        importedByName: r.importedByName,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  /** Remove uma importação só se nenhuma linha dela foi conciliada ou ignorada. */
  async removeImport(tenantId: string, actorId: string, id: string) {
    const imp = await this.prisma.ledgerBankImport.findFirst({ where: { id, tenantId }, select: { id: true, fileName: true } });
    if (!imp) throw new NotFoundException('Importação não encontrada.');
    const used = await this.prisma.ledgerBankImportLine.count({ where: { importId: id, status: { not: 'PENDING' } } });
    if (used) throw new ConflictException('Há linhas conciliadas ou ignoradas: desfaça antes de remover a importação.');
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerBankImport.delete({ where: { id } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBankImport', entityId: id, action: 'DELETE', before: imp },
        tx,
      );
    });
  }

  /* ───────── Conciliação ───────── */

  private signed(e: { kind: string; accountId: string; status: string; amountCents: number; paidAmountCents: number | null }, accountId: string): number {
    const v = e.status === 'PAID' ? (e.paidAmountCents ?? e.amountCents) : e.amountCents;
    if (e.kind === 'INCOME') return v;
    if (e.kind === 'EXPENSE') return -v;
    return e.accountId === accountId ? -v : v;
  }

  private entryDate(e: { status: string; paidAt: Date | null; dueDate: Date | null; competenceDate: Date }): Date {
    return e.status === 'PAID' ? (e.paidAt ?? e.competenceDate) : (e.dueDate ?? e.competenceDate);
  }

  async workspace(tenantId: string, q: WorkspaceQueryDto) {
    const account = await this.accounts.getOrThrow(tenantId, q.accountId);
    const bounds = await this.prisma.ledgerBankImportLine.aggregate({
      where: { tenantId, accountId: q.accountId },
      _min: { postedAt: true },
      _max: { postedAt: true },
    });
    const pendingMin = await this.prisma.ledgerBankImportLine.aggregate({
      where: { tenantId, accountId: q.accountId, status: 'PENDING' },
      _min: { postedAt: true },
    });
    const to = q.to ?? fmtDay(bounds._max.postedAt) ?? fmtDay(new Date())!;
    const from = q.from ?? fmtDay(pendingMin._min.postedAt) ?? fmtDay(bounds._min.postedAt) ?? to.slice(0, 8) + '01';
    if (from > to) throw new BadRequestException('A data inicial é depois da final.');
    const fromD = parseDay(from);
    const toD = parseDay(to);
    const lo = addDays(fromD, -WINDOW_DAYS);
    const hi = addDays(toD, WINDOW_DAYS);

    const lines = await this.prisma.ledgerBankImportLine.findMany({
      where: { tenantId, accountId: q.accountId, postedAt: { gte: fromD, lte: toD } },
      orderBy: [{ postedAt: 'asc' }, { fitId: 'asc' }],
      take: 2000,
    });

    const entryRows = await this.prisma.ledgerEntry.findMany({
      where: {
        tenantId,
        status: { not: LedgerEntryStatus.CANCELED },
        OR: [{ accountId: q.accountId }, { kind: 'TRANSFER', transferAccountId: q.accountId }],
        AND: [
          {
            OR: [
              { status: 'PAID', paidAt: { gte: lo, lte: hi } },
              { status: 'OPEN', dueDate: { gte: lo, lte: hi } },
              { status: 'OPEN', dueDate: null, competenceDate: { gte: lo, lte: hi } },
            ],
          },
        ],
      },
      orderBy: [{ paidAt: 'asc' }, { dueDate: 'asc' }],
      take: 3000,
      include: { category: { select: { name: true } }, contact: { select: { name: true } } },
    });

    const matchedIds = new Set(lines.filter((l) => l.matchedEntryId).map((l) => l.matchedEntryId as string));
    const byId = new Map(entryRows.map((e) => [e.id, e]));
    const missing = [...matchedIds].filter((id) => !byId.has(id));
    const extra = missing.length
      ? await this.prisma.ledgerEntry.findMany({
          where: { tenantId, id: { in: missing } },
          include: { category: { select: { name: true } }, contact: { select: { name: true } } },
        })
      : [];
    for (const e of extra) byId.set(e.id, e);

    // Transferência aparece em dois extratos: a conciliação dela é por conta, não a marca única do lançamento.
    const transferIds = [...byId.values()].filter((e) => e.kind === 'TRANSFER' && e.reconciledAt).map((e) => e.id);
    const doneHere = new Set(
      transferIds.length
        ? (
            await this.prisma.ledgerBankImportLine.findMany({
              where: { tenantId, accountId: q.accountId, matchedEntryId: { in: transferIds } },
              select: { matchedEntryId: true },
            })
          ).map((l) => l.matchedEntryId)
        : [],
    );
    const isReconciled = (e: { id: string; kind: string; reconciledAt: Date | null }) => (e.kind === 'TRANSFER' ? doneHere.has(e.id) : !!e.reconciledAt);

    const view = (e: (typeof entryRows)[number]) => ({
      id: e.id,
      description: e.description,
      kind: e.kind,
      status: e.status,
      date: fmtDay(this.entryDate(e)) as string,
      signedCents: this.signed(e, q.accountId),
      categoryName: e.category?.name ?? (e.kind === 'TRANSFER' ? 'Transferência' : null),
      contactName: e.contact?.name ?? null,
      reconciled: isReconciled(e),
    });

    const free = entryRows.filter((e) => !isReconciled(e) && !matchedIds.has(e.id));

    // Sugestão automática: valor exato, até 5 dias de diferença, descrição parecida desempata; um lançamento por linha.
    const pairs: { lineId: string; entryId: string; score: number }[] = [];
    for (const l of lines) {
      if (l.status !== 'PENDING') continue;
      for (const e of free) {
        if (this.signed(e, q.accountId) !== l.amountCents) continue;
        const d = dayDiff(l.postedAt, this.entryDate(e));
        if (d > WINDOW_DAYS) continue;
        const sim = l.memo ? Math.max(similarity(l.memo, e.description), e.contact?.name ? similarity(l.memo, e.contact.name) : 0) : 0;
        pairs.push({ lineId: l.id, entryId: e.id, score: Math.round(100 - d * 12 + sim * 40) });
      }
    }
    pairs.sort((a, b) => b.score - a.score);
    const usedLines = new Set<string>();
    const usedEntries = new Set<string>();
    const suggestion = new Map<string, { entryId: string; score: number }>();
    for (const p of pairs) {
      if (usedLines.has(p.lineId) || usedEntries.has(p.entryId)) continue;
      usedLines.add(p.lineId);
      usedEntries.add(p.entryId);
      suggestion.set(p.lineId, { entryId: p.entryId, score: p.score });
    }

    const statementCents = lines.reduce((s, l) => s + l.amountCents, 0);
    const mov = await this.accounts.movementByAccount(tenantId, toD, [q.accountId]);
    const movBefore = await this.accounts.movementByAccount(tenantId, addDays(fromD, -1), [q.accountId]);
    const systemCents = (mov.get(q.accountId) ?? 0) - (movBefore.get(q.accountId) ?? 0);
    const systemBalanceCents = account.openingBalanceCents + (mov.get(q.accountId) ?? 0);
    const count = (s: string) => lines.filter((l) => l.status === s).length;

    return {
      account: { id: account.id, name: account.name },
      from,
      to,
      windowDays: WINDOW_DAYS,
      lines: lines.map((l) => ({
        id: l.id,
        fitId: l.fitId,
        postedAt: fmtDay(l.postedAt) as string,
        amountCents: l.amountCents,
        memo: l.memo,
        status: l.status,
        matchedEntry: l.matchedEntryId && byId.has(l.matchedEntryId) ? view(byId.get(l.matchedEntryId)!) : null,
        suggestion: suggestion.get(l.id) ?? null,
      })),
      entries: free.map(view),
      summary: {
        statementCents,
        systemCents,
        differenceCents: statementCents - systemCents,
        systemBalanceCents,
        pending: count('PENDING'),
        matched: count('MATCHED'),
        ignored: count('IGNORED'),
        unreconciledEntries: free.length,
      },
    };
  }

  private async getLine(tx: Tx | PrismaService, tenantId: string, id: string) {
    const line = await tx.ledgerBankImportLine.findFirst({ where: { id, tenantId } });
    if (!line) throw new NotFoundException('Linha do extrato não encontrada.');
    return line;
  }

  /** Concilia a linha com um lançamento existente; dá baixa na data do extrato se ele ainda estiver em aberto. */
  async match(tenantId: string, actorId: string, lineId: string, entryId: string) {
    const line = await this.getLine(this.prisma, tenantId, lineId);
    if (line.status !== 'PENDING') throw new ConflictException('A linha já foi conciliada ou ignorada.');
    let entry = await this.prisma.ledgerEntry.findFirst({ where: { id: entryId, tenantId } });
    if (!entry) throw new NotFoundException('Lançamento não encontrado.');
    if (entry.status === 'CANCELED') throw new ConflictException('Lançamento cancelado.');
    if (entry.reconciledAt && entry.kind !== 'TRANSFER') throw new ConflictException('Lançamento já conciliado.');
    if (entry.accountId !== line.accountId && entry.transferAccountId !== line.accountId) {
      throw new BadRequestException('O lançamento é de outra conta.');
    }
    const signed = this.signed(entry, line.accountId);
    if (Math.sign(signed) !== Math.sign(line.amountCents)) {
      throw new BadRequestException('Entrada e saída não combinam: o lançamento tem o sinal oposto ao do extrato.');
    }
    if (Math.abs(signed) !== Math.abs(line.amountCents)) {
      throw new ConflictException(
        entry.status === 'OPEN'
          ? 'Valor diferente: dê baixa no lançamento (com juros, multa ou desconto) e concilie depois.'
          : 'Valor diferente do pago: desfaça o pagamento, acerte juros, multa ou desconto e concilie de novo.',
      );
    }
    if (entry.status === 'OPEN') {
      await this.entries.pay(tenantId, actorId, entryId, { paidAt: fmtDay(line.postedAt) as string });
      entry = (await this.prisma.ledgerEntry.findFirst({ where: { id: entryId, tenantId } }))!;
    }
    await this.period.assertOpen(tenantId, [line.accountId], entry.paidAt);
    await this.period.assertOpen(tenantId, [line.accountId], line.postedAt);
    await this.prisma.$transaction(async (tx) => {
      const upd = await tx.ledgerBankImportLine.updateMany({
        where: { id: lineId, tenantId, status: 'PENDING' },
        data: { status: 'MATCHED', matchedEntryId: entryId },
      });
      if (upd.count !== 1) throw new ConflictException('A linha já foi conciliada ou ignorada.');
      await this.entries.lockRow(tx, tenantId, entryId);
      const now = await tx.ledgerEntry.findFirst({ where: { id: entryId, tenantId }, select: { status: true, reconciledAt: true } });
      if (now?.status !== 'PAID') throw new ConflictException('O lançamento mudou de situação. Atualize a tela.');
      const taken = await tx.ledgerBankImportLine.count({ where: { tenantId, matchedEntryId: entryId, accountId: line.accountId, id: { not: lineId } } });
      if (taken) throw new ConflictException('Lançamento já conciliado.');
      await tx.ledgerEntry.update({ where: { id: entryId }, data: { reconciledAt: now.reconciledAt ?? new Date() } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBankImportLine', entityId: lineId, action: 'UPDATE', after: { status: 'MATCHED', entryId }, meta: { fitId: line.fitId } },
        tx,
      );
    });
    return { id: lineId, status: 'MATCHED' as const, entryId };
  }

  async acceptSuggestions(tenantId: string, actorId: string, dto: AcceptSuggestionsDto) {
    let matched = 0;
    const failed: { lineId: string; message: string }[] = [];
    for (const m of dto.matches) {
      try {
        await this.match(tenantId, actorId, m.lineId, m.entryId);
        matched += 1;
      } catch (err) {
        failed.push({ lineId: m.lineId, message: err instanceof Error ? err.message : 'Não foi possível conciliar.' });
      }
    }
    return { matched, failed };
  }

  async ignore(tenantId: string, actorId: string, lineId: string) {
    const line = await this.getLine(this.prisma, tenantId, lineId);
    if (line.status !== 'PENDING') throw new ConflictException('Só linhas pendentes podem ser ignoradas.');
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerBankImportLine.update({ where: { id: lineId }, data: { status: 'IGNORED' } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBankImportLine', entityId: lineId, action: 'UPDATE', after: { status: 'IGNORED' } },
        tx,
      );
    });
    return { id: lineId, status: 'IGNORED' as const };
  }

  /** Volta a linha para pendente. Se havia lançamento conciliado, ele perde a marca (e segue no livro). */
  async undo(tenantId: string, actorId: string, lineId: string) {
    const line = await this.getLine(this.prisma, tenantId, lineId);
    if (line.status === 'PENDING') return { id: lineId, status: 'PENDING' as const };
    if (line.status === 'MATCHED' && line.matchedEntryId) {
      const e = await this.prisma.ledgerEntry.findFirst({ where: { id: line.matchedEntryId, tenantId }, select: { paidAt: true } });
      await this.period.assertOpen(tenantId, [line.accountId], e?.paidAt);
      await this.period.assertOpen(tenantId, [line.accountId], line.postedAt);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerBankImportLine.update({ where: { id: lineId }, data: { status: 'PENDING', matchedEntryId: null } });
      if (line.matchedEntryId) {
        const others = await tx.ledgerBankImportLine.count({ where: { matchedEntryId: line.matchedEntryId, id: { not: lineId } } });
        if (!others) await tx.ledgerEntry.updateMany({ where: { id: line.matchedEntryId, tenantId }, data: { reconciledAt: null } });
      }
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBankImportLine', entityId: lineId, action: 'UPDATE', before: { status: line.status, entryId: line.matchedEntryId }, after: { status: 'PENDING' } },
        tx,
      );
    });
    return { id: lineId, status: 'PENDING' as const };
  }

  /** Cria o lançamento a partir da linha: nasce pago na data do extrato, origem Importação, e já conciliado. */
  async createEntry(tenantId: string, actorId: string, lineId: string, dto: CreateFromLineDto) {
    const line = await this.getLine(this.prisma, tenantId, lineId);
    if (line.status !== 'PENDING') throw new ConflictException('A linha já foi conciliada ou ignorada.');
    const account = await this.accounts.getOrThrow(tenantId, line.accountId);
    const abs = Math.abs(line.amountCents);
    const day = fmtDay(line.postedAt) as string;
    const key = `bank:${line.accountId}:${line.fitId}`;
    const sourceRef = key.length <= 128 ? key : `bank:${line.accountId}:${shortKey(line.fitId, 80)}`;
    // Linha desfeita: se o lançamento dela foi cancelado, pode nascer outro; se ainda vale, criar de novo duplicaria.
    await this.entries.releaseCanceledRef(tenantId, 'IMPORT', sourceRef);
    const alive = await this.prisma.ledgerEntry.findFirst({ where: { tenantId, source: 'IMPORT', sourceRef }, select: { categoryId: true } });
    if (alive && alive.categoryId !== dto.categoryId) {
      throw new ConflictException('O lançamento desta linha já existe no livro-caixa: concilie com ele, ou cancele-o antes de criar outro.');
    }
    const description = (dto.description?.trim() || line.memo?.trim() || 'Lançamento do extrato').slice(0, 255);
    const out = await this.entries.createSystemEntry(
      tenantId,
      {
        kind: line.amountCents >= 0 ? 'INCOME' : 'EXPENSE',
        source: 'IMPORT',
        sourceRef,
        description,
        amountCents: abs,
        competenceDate: day,
        accountId: line.accountId,
        categoryId: dto.categoryId,
        contactId: dto.contactId ?? null,
        branchId: dto.branchId === undefined ? account.branchId : dto.branchId,
        notes: dto.notes ?? null,
        splits: dto.costCenterId ? [{ costCenterId: dto.costCenterId, amountCents: abs }] : [],
        paid: { paidAt: day, paymentMethod: dto.paymentMethod },
      },
      { id: actorId },
    );
    return this.match(tenantId, actorId, lineId, out.id);
  }
}
