import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { LedgerPaymentMethod, type Prisma } from '@prisma/client';
import { pageArgs, toPaged, type Paged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { LedgerAccountsService } from './ledger-accounts.service';
import { LedgerCategoriesService } from './ledger-categories.service';
import type {
  CreateContactDto,
  CreateCostCenterDto,
  ListContactsQueryDto,
  UpdateContactDto,
  UpdateCostCenterDto,
} from './dto/ledger.dto';

export const PAYMENT_METHOD_LABELS: Record<LedgerPaymentMethod, string> = {
  CASH: 'Dinheiro',
  PIX: 'Pix',
  CREDIT_CARD: 'Cartão de crédito',
  DEBIT_CARD: 'Cartão de débito',
  BOLETO: 'Boleto',
  BANK_TRANSFER: 'Transferência',
  CHECK: 'Cheque',
  OTHER: 'Outro',
};

/** Cadastros simples: centros de custo, fornecedores/favorecidos e os seletores. */
@Injectable()
export class LedgerCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounts: LedgerAccountsService,
    private readonly categories: LedgerCategoriesService,
  ) {}

  /* ── Seletores ── */

  async lookups(tenantId: string) {
    const [accounts, categories, costCenters] = await Promise.all([
      this.accounts.list(tenantId),
      this.categories.tree(tenantId, { onlyActive: true }),
      this.listCostCenters(tenantId, false),
    ]);
    return {
      accounts: accounts.items.filter((a) => a.active),
      categories,
      costCenters: costCenters.filter((c) => c.active),
      paymentMethods: Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => ({ value, label })),
    };
  }

  /* ── Centros de custo ── */

  async listCostCenters(tenantId: string, includeArchived: boolean) {
    const rows = await this.prisma.ledgerCostCenter.findMany({
      where: { tenantId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { name: 'asc' },
    });
    return rows.map((c) => ({ ...c, archived: !!c.archivedAt, archivedAt: undefined }));
  }

  private async getCostCenter(tenantId: string, id: string) {
    const c = await this.prisma.ledgerCostCenter.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('Centro de custo não encontrado.');
    return c;
  }

  /** Vínculos opcionais precisam ser desta igreja: o banco não tem chave estrangeira para eles. */
  private async assertLinks(
    tenantId: string,
    l: { memberId?: string | null; branchId?: string | null; ministryId?: string | null; eventId?: string | null; cellId?: string | null },
  ) {
    const own = (id: string) => ({ where: { id, tenantId }, select: { id: true } });
    if (l.memberId && !(await this.prisma.member.findFirst(own(l.memberId)))) throw new BadRequestException('Pessoa não encontrada.');
    if (l.branchId && !(await this.prisma.churchBranch.findFirst(own(l.branchId)))) throw new BadRequestException('Filial não encontrada.');
    if (l.ministryId && !(await this.prisma.ministry.findFirst(own(l.ministryId)))) throw new BadRequestException('Ministério não encontrado.');
    if (l.eventId && !(await this.prisma.event.findFirst(own(l.eventId)))) throw new BadRequestException('Evento não encontrado.');
    if (l.cellId && !(await this.prisma.cell.findFirst(own(l.cellId)))) throw new BadRequestException('Célula não encontrada.');
  }

  async createCostCenter(tenantId: string, actorId: string, dto: CreateCostCenterDto) {
    await this.assertLinks(tenantId, dto);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.ledgerCostCenter.create({
        data: {
          tenantId,
          name: dto.name,
          code: dto.code ?? null,
          kind: dto.kind,
          branchId: dto.branchId ?? null,
          ministryId: dto.ministryId ?? null,
          eventId: dto.eventId ?? null,
          cellId: dto.cellId ?? null,
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCostCenter', entityId: created.id, action: 'CREATE', after: created },
        tx,
      );
      return created;
    });
    return { ...row, archived: false, archivedAt: undefined };
  }

  async updateCostCenter(tenantId: string, actorId: string, id: string, dto: UpdateCostCenterDto) {
    const before = await this.getCostCenter(tenantId, id);
    await this.assertLinks(tenantId, dto);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.ledgerCostCenter.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.code !== undefined ? { code: dto.code } : {}),
          ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
          ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
          ...(dto.ministryId !== undefined ? { ministryId: dto.ministryId } : {}),
          ...(dto.eventId !== undefined ? { eventId: dto.eventId } : {}),
          ...(dto.cellId !== undefined ? { cellId: dto.cellId } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCostCenter', entityId: id, action: 'UPDATE', before, after: updated },
        tx,
      );
      return updated;
    });
    return { ...row, archived: !!row.archivedAt, archivedAt: undefined };
  }

  async setCostCenterArchived(tenantId: string, actorId: string, id: string, archived: boolean) {
    const before = await this.getCostCenter(tenantId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.ledgerCostCenter.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCostCenter', entityId: id, action: archived ? 'ARCHIVE' : 'RESTORE', before, after: updated },
        tx,
      );
      return updated;
    });
    return { ...row, archived: !!row.archivedAt, archivedAt: undefined };
  }

  /* ── Fornecedores e favorecidos ── */

  private contactView<T extends { archivedAt: Date | null }>(c: T) {
    return { ...c, archived: !!c.archivedAt, archivedAt: undefined };
  }

  async listContacts(tenantId: string, query: ListContactsQueryDto): Promise<Paged<ReturnType<LedgerCatalogService['contactView']>>> {
    const where: Prisma.LedgerContactWhereInput = {
      tenantId,
      ...(query.includeArchived ? {} : { archivedAt: null }),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              ...(query.q.replace(/\D/g, '') ? [{ document: { contains: query.q.replace(/\D/g, '') } }] : []),
              { email: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.ledgerContact.findMany({ where, orderBy: { name: 'asc' }, ...pageArgs(query) }),
      this.prisma.ledgerContact.count({ where }),
    ]);
    return toPaged(items.map((c) => this.contactView(c)), total, query);
  }

  private async getContact(tenantId: string, id: string) {
    const c = await this.prisma.ledgerContact.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('Contato não encontrado.');
    return c;
  }

  private checkDocument(isCompany: boolean | undefined, document: string | null | undefined) {
    if (!document || isCompany === undefined) return;
    if (isCompany && document.length !== 14) throw new BadRequestException('CNPJ deve ter 14 dígitos.');
    if (!isCompany && document.length !== 11) throw new BadRequestException('CPF deve ter 11 dígitos.');
  }

  async createContact(tenantId: string, actorId: string, dto: CreateContactDto) {
    const isCompany = dto.isCompany ?? true;
    this.checkDocument(isCompany, dto.document);
    await this.assertLinks(tenantId, { memberId: dto.memberId });
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.ledgerContact.create({
        data: {
          tenantId,
          name: dto.name,
          isCompany,
          document: dto.document ?? null,
          email: dto.email ?? null,
          phone: dto.phone ?? null,
          pixKey: dto.pixKey ?? null,
          memberId: dto.memberId ?? null,
          notes: dto.notes ?? null,
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerContact', entityId: created.id, action: 'CREATE', after: created },
        tx,
      );
      return created;
    });
    return this.contactView(row);
  }

  async updateContact(tenantId: string, actorId: string, id: string, dto: UpdateContactDto) {
    const before = await this.getContact(tenantId, id);
    this.checkDocument(dto.isCompany ?? before.isCompany, dto.document !== undefined ? dto.document : before.document);
    await this.assertLinks(tenantId, { memberId: dto.memberId });
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.ledgerContact.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.isCompany !== undefined ? { isCompany: dto.isCompany } : {}),
          ...(dto.document !== undefined ? { document: dto.document } : {}),
          ...(dto.email !== undefined ? { email: dto.email } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
          ...(dto.pixKey !== undefined ? { pixKey: dto.pixKey } : {}),
          ...(dto.memberId !== undefined ? { memberId: dto.memberId } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerContact', entityId: id, action: 'UPDATE', before, after: updated },
        tx,
      );
      return updated;
    });
    return this.contactView(row);
  }

  async archiveContact(tenantId: string, actorId: string, id: string) {
    const before = await this.getContact(tenantId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.ledgerContact.update({ where: { id }, data: { archivedAt: new Date() } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerContact', entityId: id, action: 'ARCHIVE', before, after: updated },
        tx,
      );
      return updated;
    });
    return this.contactView(row);
  }
}
