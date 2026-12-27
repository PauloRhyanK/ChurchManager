import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type MediaDeliverable, type MediaTask, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { MediaTaskHistoryService } from '../tasks/media-task-history.service';
import { ApprovalAccessService } from './approval-access.service';
import { AssetEraser } from './asset-eraser';
import { type DeliverableDto, DeliverableViewService } from './deliverable.view';
import type { CreateDeliverableDto, DeliverableFileInputDto, UpdateDeliverableDto } from './dto/approval.dto';

const DRAFT_EXISTS = 'Já existe um rascunho de versão nesta demanda.';
const LOCKED = 'Esta versão já foi enviada. Crie uma nova versão para mudar algo.';

/** Rascunho e lista de versões. Depois de enviada, a versão fica travada. */
@Injectable()
export class DeliverablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ApprovalAccessService,
    private readonly view: DeliverableViewService,
    private readonly history: MediaTaskHistoryService,
    private readonly eraser: AssetEraser,
  ) {}

  /** Da mais nova para a mais antiga. */
  async list(user: AuthUser, taskId: string): Promise<DeliverableDto[]> {
    return this.view.many(await this.access.loadTask(user, taskId, 'see'), user);
  }

  async createDraft(user: AuthUser, taskId: string, dto: CreateDeliverableDto): Promise<DeliverableDto> {
    const task = await this.access.loadTask(user, taskId, 'touch');
    const actor = await this.access.actor(user);
    const tenantId = task.tenantId;
    const id = await this.write(async (tx) => {
      const where = { tenantId, taskId };
      if (await tx.mediaDeliverable.findFirst({ where: { ...where, sentForApprovalAt: null }, select: { id: true } })) {
        throw new ConflictException(DRAFT_EXISTS);
      }
      await this.assertFiles(tx, task, null, dto.files);
      const { _max } = await tx.mediaDeliverable.aggregate({ where, _max: { version: true } });
      const version = (_max.version ?? 0) + 1;
      const draft = await tx.mediaDeliverable.create({
        data: { ...where, version, notes: dto.notes ?? null, createdById: actor.id, createdByName: actor.name },
      });
      await this.setFiles(tx, draft, dto.files);
      const meta = { deliverableId: draft.id, version, fileCount: dto.files.length };
      await this.history.record(tx, { ...where, kind: 'DELIVERABLE_ADDED', meta, actor });
      return draft.id;
    });
    return this.view.one(task, id, user);
  }

  /** Campo ausente não muda; a lista de arquivos substitui a anterior. */
  async updateDraft(user: AuthUser, taskId: string, did: string, dto: UpdateDeliverableDto): Promise<DeliverableDto> {
    const task = await this.access.loadTask(user, taskId, 'touch');
    await this.write(async (tx) => {
      const draft = await this.draftOrThrow(tx, task, did);
      // A reivindicação trava a linha: um envio ao mesmo tempo espera e vê a versão como ficou.
      const { count } = await tx.mediaDeliverable.updateMany({
        where: { id: did, tenantId: task.tenantId, sentForApprovalAt: null },
        data: { notes: dto.notes === undefined ? draft.notes : dto.notes },
      });
      if (count !== 1) throw new ConflictException(LOCKED);
      if (!dto.files) return;
      await this.assertFiles(tx, task, did, dto.files);
      await tx.mediaDeliverableFile.deleteMany({ where: { tenantId: task.tenantId, deliverableId: did } });
      await this.setFiles(tx, draft, dto.files);
    });
    return this.view.one(task, did, user);
  }

  /** Apaga o rascunho e, depois do commit, os arquivos dele. */
  async removeDraft(user: AuthUser, taskId: string, did: string): Promise<void> {
    const task = await this.access.loadTask(user, taskId, 'touch');
    const tenantId = task.tenantId;
    const assetIds = await this.prisma.$transaction(async (tx) => {
      await this.draftOrThrow(tx, task, did);
      const where = { tenantId, deliverableId: did };
      const files = await tx.mediaDeliverableFile.findMany({ where, select: { assetId: true } });
      await tx.mediaDeliverableFile.deleteMany({ where });
      const { count } = await tx.mediaDeliverable.deleteMany({ where: { id: did, tenantId, sentForApprovalAt: null } });
      if (count !== 1) throw new ConflictException(LOCKED);
      return files.map((f) => f.assetId);
    });
    await this.eraser.erase(tenantId, assetIds);
  }

  private async draftOrThrow(tx: Prisma.TransactionClient, task: MediaTask, did: string): Promise<MediaDeliverable> {
    const row = await tx.mediaDeliverable.findFirst({ where: { id: did, tenantId: task.tenantId, taskId: task.id } });
    if (!row) throw new NotFoundException('Versão não encontrada.');
    if (row.sentForApprovalAt) throw new ConflictException(LOCKED);
    return row;
  }

  /** Só arquivo enviado por esta demanda (D1), processado ou em processamento, e que não está em outra versão. */
  private async assertFiles(
    tx: Prisma.TransactionClient,
    task: MediaTask,
    did: string | null,
    files: DeliverableFileInputDto[],
  ): Promise<void> {
    const ids = files.map((f) => f.assetId);
    const found = await tx.mediaAsset.findMany({
      where: { id: { in: ids }, tenantId: task.tenantId, source: 'TASK', uploadBatchId: task.id },
      select: { id: true, status: true },
    });
    if (found.length !== ids.length) throw new NotFoundException('Arquivo não encontrado nesta demanda.');
    if (found.some((a) => a.status !== 'PROCESSING' && a.status !== 'ACTIVE')) {
      throw new ConflictException('Há arquivo com envio incompleto ou com falha.');
    }
    const used = await tx.mediaDeliverableFile.findFirst({
      where: { tenantId: task.tenantId, assetId: { in: ids }, ...(did ? { deliverableId: { not: did } } : {}) },
      select: { id: true },
    });
    if (used) throw new ConflictException('Há arquivo que já está em outra versão.');
  }

  private async setFiles(tx: Prisma.TransactionClient, d: MediaDeliverable, files: DeliverableFileInputDto[]): Promise<void> {
    await tx.mediaDeliverableFile.createMany({
      data: files.map((f, sortOrder) => ({
        tenantId: d.tenantId,
        deliverableId: d.id,
        assetId: f.assetId,
        label: f.label ?? null,
        sortOrder,
      })),
    });
  }

  /** Dois rascunhos ao mesmo tempo disputam o mesmo número de versão: o segundo recebe 409. */
  private async write<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(DRAFT_EXISTS);
      }
      throw error;
    }
  }
}
