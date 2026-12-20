import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { LedgerCategoryKind, type LedgerCategory } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { DEFAULT_EXPENSE, DEFAULT_INCOME, type DefaultCategoryNode } from './default-chart';
import type { CreateCategoryDto, UpdateCategoryDto } from './dto/ledger.dto';

export interface CategoryNode {
  id: string;
  parentId: string | null;
  kind: LedgerCategoryKind;
  name: string;
  code: string | null;
  systemKey: string | null;
  active: boolean;
  archived: boolean;
  sortOrder: number;
  children: CategoryNode[];
}

function node(c: LedgerCategory): CategoryNode {
  return {
    id: c.id,
    parentId: c.parentId,
    kind: c.kind,
    name: c.name,
    code: c.code,
    systemKey: c.systemKey,
    active: c.active,
    archived: !!c.archivedAt,
    sortOrder: c.sortOrder,
    children: [],
  };
}

@Injectable()
export class LedgerCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Árvore de dois níveis, receitas e despesas juntas. */
  async tree(tenantId: string, opts: { kind?: LedgerCategoryKind; includeArchived?: boolean; onlyActive?: boolean } = {}): Promise<CategoryNode[]> {
    const rows = await this.prisma.ledgerCategory.findMany({
      where: {
        tenantId,
        ...(opts.kind ? { kind: opts.kind } : {}),
        ...(opts.includeArchived ? {} : { archivedAt: null }),
        ...(opts.onlyActive ? { active: true } : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const byId = new Map(rows.map((r) => [r.id, node(r)]));
    const roots: CategoryNode[] = [];
    for (const n of byId.values()) {
      const parent = n.parentId ? byId.get(n.parentId) : undefined;
      if (parent) parent.children.push(n);
      else roots.push(n);
    }
    return roots;
  }

  /** Categoria do modelo padrão pela chave estável (ex.: `income.tithes`). */
  async findBySystemKey(tenantId: string, systemKey: string) {
    return this.prisma.ledgerCategory.findUnique({ where: { tenantId_systemKey: { tenantId, systemKey } } });
  }

  private async getOrThrow(tenantId: string, id: string) {
    const c = await this.prisma.ledgerCategory.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('Categoria não encontrada.');
    return c;
  }

  private async assertParent(tenantId: string, kind: LedgerCategoryKind, parentId: string, selfId?: string) {
    if (parentId === selfId) throw new BadRequestException('A categoria não pode ser filha dela mesma.');
    const parent = await this.prisma.ledgerCategory.findFirst({ where: { id: parentId, tenantId } });
    if (!parent) throw new BadRequestException('Categoria pai não encontrada.');
    if (parent.kind !== kind) throw new BadRequestException('A categoria pai deve ser do mesmo tipo.');
    if (parent.parentId) throw new BadRequestException('O plano de contas tem no máximo dois níveis.');
    if (selfId) {
      const kids = await this.prisma.ledgerCategory.count({ where: { tenantId, parentId: selfId } });
      if (kids > 0) throw new BadRequestException('Uma categoria com subcategorias não pode virar subcategoria.');
    }
  }

  async create(tenantId: string, actorId: string, dto: CreateCategoryDto): Promise<CategoryNode> {
    if (dto.parentId) await this.assertParent(tenantId, dto.kind, dto.parentId);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.ledgerCategory.create({
        data: { tenantId, kind: dto.kind, name: dto.name, parentId: dto.parentId ?? null, code: dto.code ?? null, sortOrder: dto.sortOrder ?? 0 },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCategory', entityId: created.id, action: 'CREATE', after: created },
        tx,
      );
      return created;
    });
    return node(row);
  }

  async update(tenantId: string, actorId: string, id: string, dto: UpdateCategoryDto): Promise<CategoryNode> {
    const before = await this.getOrThrow(tenantId, id);
    if (dto.parentId) await this.assertParent(tenantId, before.kind, dto.parentId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.ledgerCategory.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
          ...(dto.code !== undefined ? { code: dto.code } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCategory', entityId: id, action: 'UPDATE', before, after: updated },
        tx,
      );
      return updated;
    });
    return node(row);
  }

  /** Arquivar uma categoria arquiva também as subcategorias. Restaurar só a própria. */
  async setArchived(tenantId: string, actorId: string, id: string, archived: boolean): Promise<CategoryNode> {
    const before = await this.getOrThrow(tenantId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      const at = archived ? new Date() : null;
      if (archived) await tx.ledgerCategory.updateMany({ where: { tenantId, parentId: id, archivedAt: null }, data: { archivedAt: at } });
      const updated = await tx.ledgerCategory.update({ where: { id }, data: { archivedAt: at } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCategory', entityId: id, action: archived ? 'ARCHIVE' : 'RESTORE', before, after: updated },
        tx,
      );
      return updated;
    });
    return node(row);
  }

  /** Cria o plano de contas padrão de igreja sem duplicar (pela `systemKey`). */
  async applyDefaultTemplate(tenantId: string, actorId: string): Promise<{ created: number; tree: CategoryNode[] }> {
    let created = 0;
    await this.prisma.$transaction(async (tx) => {
      const existing = new Map(
        (await tx.ledgerCategory.findMany({ where: { tenantId, systemKey: { not: null } }, select: { id: true, systemKey: true } })).map((c) => [
          c.systemKey as string,
          c.id,
        ]),
      );
      const ensure = async (kind: LedgerCategoryKind, key: string, name: string, parentId: string | null, sortOrder: number) => {
        const found = existing.get(key);
        if (found) return found;
        const row = await tx.ledgerCategory.create({ data: { tenantId, kind, name, systemKey: key, parentId, sortOrder } });
        existing.set(key, row.id);
        created += 1;
        return row.id;
      };
      const run = async (kind: LedgerCategoryKind, nodes: DefaultCategoryNode[]) => {
        let i = 0;
        for (const n of nodes) {
          const parentId = await ensure(kind, n.key, n.name, null, i++);
          let j = 0;
          for (const c of n.children ?? []) await ensure(kind, c.key, c.name, parentId, j++);
        }
      };
      await run(LedgerCategoryKind.INCOME, DEFAULT_INCOME);
      await run(LedgerCategoryKind.EXPENSE, DEFAULT_EXPENSE);
      if (created > 0) {
        await this.audit.record(
          { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerCategory', entityId: tenantId, action: 'CREATE', meta: { template: 'default', created } },
          tx,
        );
      }
    });
    return { created, tree: await this.tree(tenantId) };
  }
}
