import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PRIVATE_IMAGE_AND_PDF_TYPES, PrivateStorageService } from '../storage/private-storage.service';
import { CellsCommonService } from './cells-common.service';
import { Actor, LESSON_FILE_FOLDER, MODULE } from './cells.shared';
import {
  CreateLessonDto,
  CreateNodeDto,
  CreateNodeTypeDto,
  UpdateLessonDto,
  UpdateNodeDto,
  UpdateNodeTypeDto,
} from './dto/cells.dto';

const DEFAULT_TYPES = ['Rede', 'Supervisão'];

@Injectable()
export class CellsStructureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly common: CellsCommonService,
    private readonly storage: PrivateStorageService,
  ) {}

  // ----- tipos de nó -----

  async listNodeTypes(tenantId: string) {
    let rows = await this.prisma.cellNodeType.findMany({ where: { tenantId }, orderBy: { level: 'asc' } });
    if (!rows.length) {
      await this.prisma.cellNodeType.createMany({
        data: DEFAULT_TYPES.map((name, i) => ({ tenantId, name, level: i + 1 })),
        skipDuplicates: true,
      });
      rows = await this.prisma.cellNodeType.findMany({ where: { tenantId }, orderBy: { level: 'asc' } });
    }
    const used = await this.prisma.cellNode.groupBy({ by: ['typeId'], where: { tenantId }, _count: true });
    const usage = new Map(used.map((u) => [u.typeId, u._count]));
    return {
      items: rows.map((t) => ({ id: t.id, name: t.name, level: t.level, active: t.active, nodesCount: usage.get(t.id) ?? 0 })),
    };
  }

  async createNodeType(tenantId: string, actor: Actor, dto: CreateNodeTypeDto) {
    await this.listNodeTypes(tenantId);
    const last = await this.prisma.cellNodeType.aggregate({ where: { tenantId }, _max: { level: true } });
    const row = await this.prisma.cellNodeType.create({
      data: { tenantId, name: dto.name, level: (last._max.level ?? 0) + 1 },
    });
    await this.audit.record({
      tenantId,
      actor,
      module: MODULE,
      entityType: 'CellNodeType',
      entityId: row.id,
      action: 'CREATE',
      after: { name: row.name, level: row.level },
    });
    return { id: row.id, name: row.name, level: row.level, active: row.active, nodesCount: 0 };
  }

  async updateNodeType(tenantId: string, actor: Actor, id: string, dto: UpdateNodeTypeDto) {
    const cur = await this.prisma.cellNodeType.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Tipo não encontrado.');
    const row = await this.prisma.cellNodeType.update({ where: { id }, data: { name: dto.name, active: dto.active } });
    await this.audit.record({
      tenantId,
      actor,
      module: MODULE,
      entityType: 'CellNodeType',
      entityId: id,
      action: 'UPDATE',
      before: { name: cur.name, active: cur.active },
      after: { name: row.name, active: row.active },
    });
    return { id: row.id, name: row.name, level: row.level, active: row.active };
  }

  async deleteNodeType(tenantId: string, actor: Actor, id: string) {
    const cur = await this.prisma.cellNodeType.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Tipo não encontrado.');
    const used = await this.prisma.cellNode.count({ where: { tenantId, typeId: id } });
    if (used) throw new ConflictException('Este tipo já está em uso na estrutura.');
    await this.prisma.cellNodeType.delete({ where: { id } });
    await this.audit.record({
      tenantId,
      actor,
      module: MODULE,
      entityType: 'CellNodeType',
      entityId: id,
      action: 'DELETE',
      before: { name: cur.name },
    });
    return { ok: true };
  }

  // ----- árvore -----

  async listNodes(tenantId: string) {
    const [nodes, cellCounts] = await Promise.all([
      this.prisma.cellNode.findMany({
        where: { tenantId },
        include: { type: { select: { name: true, level: true } }, leaders: { select: { memberId: true } } },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.cell.groupBy({ by: ['nodeId'], where: { tenantId, nodeId: { not: null } }, _count: true }),
    ]);
    const counts = new Map(cellCounts.map((c) => [c.nodeId as string, c._count]));
    const members = await this.common.memberMap(tenantId, nodes.flatMap((n) => n.leaders.map((l) => l.memberId)));
    return {
      items: nodes.map((n) => ({
        id: n.id,
        typeId: n.typeId,
        typeName: n.type.name,
        typeLevel: n.type.level,
        parentId: n.parentId,
        name: n.name,
        branchId: n.branchId,
        active: n.active,
        cellsCount: counts.get(n.id) ?? 0,
        leaders: n.leaders.map((l) => ({ memberId: l.memberId, name: members.get(l.memberId)?.name ?? 'Pessoa removida' })),
      })),
    };
  }

  /** Ids do nó e de todos os descendentes. */
  async descendantIds(tenantId: string, nodeId: string): Promise<string[]> {
    const all = await this.prisma.cellNode.findMany({ where: { tenantId }, select: { id: true, parentId: true } });
    const byParent = new Map<string, string[]>();
    for (const n of all) if (n.parentId) byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), n.id]);
    const out = [nodeId];
    for (let i = 0; i < out.length; i++) out.push(...(byParent.get(out[i]) ?? []));
    return out;
  }

  private async checkNode(tenantId: string, typeId: string, parentId: string | null, selfId?: string) {
    const type = await this.prisma.cellNodeType.findFirst({ where: { id: typeId, tenantId } });
    if (!type) throw new BadRequestException('Tipo de nível não encontrado.');
    if (parentId) {
      if (parentId === selfId) throw new BadRequestException('Um item não pode ficar dentro de si mesmo.');
      const parent = await this.prisma.cellNode.findFirst({ where: { id: parentId, tenantId }, include: { type: true } });
      if (!parent) throw new BadRequestException('Item superior não encontrado.');
      if (type.level <= parent.type.level) {
        throw new BadRequestException(`"${type.name}" precisa ficar abaixo de "${parent.type.name}".`);
      }
      if (selfId && (await this.descendantIds(tenantId, selfId)).includes(parentId)) {
        throw new BadRequestException('Um item não pode ficar dentro dos seus próprios subitens.');
      }
    }
  }

  async createNode(tenantId: string, actor: Actor, dto: CreateNodeDto) {
    await this.checkNode(tenantId, dto.typeId, dto.parentId ?? null);
    await this.common.assertBranch(tenantId, dto.branchId);
    await this.common.assertMembers(tenantId, dto.leaderMemberIds ?? []);
    const row = await this.prisma.$transaction(async (tx) => {
      const n = await tx.cellNode.create({
        data: {
          tenantId,
          typeId: dto.typeId,
          parentId: dto.parentId ?? null,
          name: dto.name,
          branchId: dto.branchId ?? null,
          leaders: { create: [...new Set(dto.leaderMemberIds ?? [])].map((memberId) => ({ tenantId, memberId })) },
        },
      });
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'CellNode', entityId: n.id, action: 'CREATE', after: { name: n.name } },
        tx,
      );
      return n;
    });
    return { id: row.id };
  }

  async updateNode(tenantId: string, actor: Actor, id: string, dto: UpdateNodeDto) {
    const cur = await this.prisma.cellNode.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Item não encontrado.');
    const typeId = dto.typeId ?? cur.typeId;
    const parentId = dto.parentId === undefined ? cur.parentId : dto.parentId;
    if (dto.typeId !== undefined || dto.parentId !== undefined) await this.checkNode(tenantId, typeId, parentId, id);
    if (dto.branchId) await this.common.assertBranch(tenantId, dto.branchId);
    if (dto.leaderMemberIds) await this.common.assertMembers(tenantId, dto.leaderMemberIds);
    await this.prisma.$transaction(async (tx) => {
      await tx.cellNode.update({
        where: { id },
        data: {
          typeId,
          parentId,
          name: dto.name,
          branchId: dto.branchId,
          active: dto.active,
        },
      });
      if (dto.leaderMemberIds) {
        await tx.cellNodeLeader.deleteMany({ where: { nodeId: id } });
        await tx.cellNodeLeader.createMany({
          data: [...new Set(dto.leaderMemberIds)].map((memberId) => ({ tenantId, nodeId: id, memberId })),
        });
      }
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: 'CellNode',
          entityId: id,
          action: 'UPDATE',
          before: { name: cur.name, parentId: cur.parentId, typeId: cur.typeId, active: cur.active },
          after: { name: dto.name ?? cur.name, parentId, typeId, active: dto.active ?? cur.active },
          meta: dto.leaderMemberIds ? { leaders: dto.leaderMemberIds } : undefined,
        },
        tx,
      );
    });
    return { id };
  }

  async deleteNode(tenantId: string, actor: Actor, id: string) {
    const cur = await this.prisma.cellNode.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Item não encontrado.');
    const [children, cells] = await Promise.all([
      this.prisma.cellNode.count({ where: { tenantId, parentId: id } }),
      this.prisma.cell.count({ where: { tenantId, nodeId: id } }),
    ]);
    if (children || cells) throw new ConflictException('Remova ou mova os itens e as células de dentro antes de excluir.');
    await this.prisma.$transaction(async (tx) => {
      await tx.cellNode.delete({ where: { id } });
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'CellNode', entityId: id, action: 'DELETE', before: { name: cur.name } },
        tx,
      );
    });
    return { ok: true };
  }

  // ----- lições -----

  private async lessonItem(l: Prisma.CellLessonGetPayload<object>) {
    return {
      id: l.id,
      title: l.title,
      description: l.description,
      linkUrl: l.linkUrl,
      fileName: l.fileName,
      fileUrl: await this.common.signedUrl(l.fileKey),
      published: l.published,
    };
  }

  async listLessons(tenantId: string, onlyPublished = false) {
    const rows = await this.prisma.cellLesson.findMany({
      where: { tenantId, ...(onlyPublished ? { published: true } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    return { items: await Promise.all(rows.map((l) => this.lessonItem(l))) };
  }

  async createLesson(tenantId: string, actor: Actor, dto: CreateLessonDto) {
    const row = await this.prisma.cellLesson.create({
      data: {
        tenantId,
        title: dto.title,
        description: dto.description ?? null,
        linkUrl: dto.linkUrl ?? null,
        published: dto.published ?? true,
      },
    });
    await this.audit.record({
      tenantId,
      actor,
      module: MODULE,
      entityType: 'CellLesson',
      entityId: row.id,
      action: 'CREATE',
      after: { title: row.title },
    });
    return this.lessonItem(row);
  }

  async updateLesson(tenantId: string, actor: Actor, id: string, dto: UpdateLessonDto) {
    const cur = await this.prisma.cellLesson.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Lição não encontrada.');
    const row = await this.prisma.cellLesson.update({
      where: { id },
      data: { title: dto.title, description: dto.description, linkUrl: dto.linkUrl, published: dto.published },
    });
    await this.audit.record({
      tenantId,
      actor,
      module: MODULE,
      entityType: 'CellLesson',
      entityId: id,
      action: 'UPDATE',
      before: { title: cur.title, published: cur.published },
      after: { title: row.title, published: row.published },
    });
    return this.lessonItem(row);
  }

  async deleteLesson(tenantId: string, actor: Actor, id: string) {
    const cur = await this.prisma.cellLesson.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Lição não encontrada.');
    if (cur.fileKey) await this.storage.deletePrivateObject(cur.fileKey);
    await this.prisma.cellLesson.delete({ where: { id } });
    await this.audit.record({
      tenantId,
      actor,
      module: MODULE,
      entityType: 'CellLesson',
      entityId: id,
      action: 'DELETE',
      before: { title: cur.title },
    });
    return { ok: true };
  }

  async setLessonFile(tenantId: string, actor: Actor, id: string, body: Buffer | undefined, fileName?: string) {
    const cur = await this.prisma.cellLesson.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Lição não encontrada.');
    const { key } = await this.storage.uploadPrivateFile({
      tenantId,
      folder: LESSON_FILE_FOLDER,
      body: body as Buffer,
      accept: PRIVATE_IMAGE_AND_PDF_TYPES,
    });
    const row = await this.prisma.cellLesson.update({
      where: { id },
      data: { fileKey: key, fileName: (fileName ?? '').slice(0, 255) || null },
    });
    await this.audit.record({
      tenantId,
      actor,
      module: MODULE,
      entityType: 'CellLesson',
      entityId: id,
      action: 'UPDATE',
      meta: { fields: ['file'] },
    });
    if (cur.fileKey) await this.storage.deletePrivateObject(cur.fileKey).catch(() => undefined);
    return this.lessonItem(row);
  }

  async removeLessonFile(tenantId: string, actor: Actor, id: string) {
    const cur = await this.prisma.cellLesson.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Lição não encontrada.');
    if (cur.fileKey) await this.storage.deletePrivateObject(cur.fileKey);
    const row = await this.prisma.cellLesson.update({ where: { id }, data: { fileKey: null, fileName: null } });
    await this.audit.record({
      tenantId,
      actor,
      module: MODULE,
      entityType: 'CellLesson',
      entityId: id,
      action: 'UPDATE',
      meta: { fields: ['file'], removed: true },
    });
    return this.lessonItem(row);
  }

  // ----- opções para os seletores -----

  async options(tenantId: string) {
    const [branches, nodes, types, lessons] = await Promise.all([
      this.prisma.churchBranch.findMany({
        where: { tenantId, active: true },
        select: { id: true, name: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.listNodes(tenantId),
      this.listNodeTypes(tenantId),
      this.prisma.cellLesson.findMany({
        where: { tenantId, published: true },
        select: { id: true, title: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { branches, nodes: nodes.items, nodeTypes: types.items, lessons };
  }
}
