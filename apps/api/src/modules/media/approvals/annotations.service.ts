import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaAnnotation, MediaDeliverable, MediaTask } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { ApprovalAccessService, type StepContext } from './approval-access.service';
import { canDecide, fileMedia, validateAnnotationTarget } from './approval-rules';
import { type AnnotationDto, toAnnotationDto } from './deliverable.view';
import type { CreateAnnotationDto } from './dto/approval.dto';

const MAX_PER_FILE = 50;
const NOT_FOUND = 'Comentário não encontrado.';

type Author = { stepId: string | null; authorId: string | null; authorName: string };

/** Comentários no ponto da imagem ou no instante do vídeo. */
@Injectable()
export class AnnotationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ApprovalAccessService,
  ) {}

  /** Quem vê a demanda comenta em versão enviada. Se é quem responde a etapa aberta, o comentário conta para ela. */
  async addFromPanel(user: AuthUser, taskId: string, did: string, dto: CreateAnnotationDto): Promise<AnnotationDto> {
    const task = await this.access.loadTask(user, taskId, 'see');
    const version = await this.prisma.mediaDeliverable.findFirst({ where: { id: did, tenantId: task.tenantId, taskId } });
    if (!version) throw new NotFoundException('Versão não encontrada.');
    if (!version.sentForApprovalAt) throw new ConflictException('O rascunho ainda não recebe comentários.');
    const viewer = this.access.viewerOf(user, task);
    const open = await this.prisma.mediaApprovalStep.findFirst({
      where: { tenantId: task.tenantId, deliverableId: did, status: 'OPEN' },
    });
    const state = await this.access.stateOf(version);
    // A coordenação pode responder no lugar de qualquer um, mas o comentário dela não vira pedido de outra pessoa.
    const own = open?.approverType === 'COORDINATION' || open?.approverUserId === user.userId;
    const answers = open !== null && own && canDecide(open, { taskStatus: task.status, state }, viewer);
    const actor = await this.access.actor(user);
    const row = await this.add(version, dto, { stepId: answers ? open.id : null, authorId: actor.id, authorName: actor.name });
    return toAnnotationDto(row, viewer);
  }

  /** Só na versão da própria etapa e só com ela aberta. */
  async addFromLink(stepId: string, dto: CreateAnnotationDto): Promise<MediaAnnotation> {
    const { step, version } = await this.openStep(stepId);
    return this.add(version, dto, { stepId: step.id, authorId: null, authorName: step.approverName });
  }

  async removeFromLink(stepId: string, annotationId: string): Promise<void> {
    const { step } = await this.openStep(stepId);
    const { count } = await this.prisma.mediaAnnotation.deleteMany({
      where: { id: annotationId, tenantId: step.tenantId, stepId: step.id, authorId: null },
    });
    if (count !== 1) throw new NotFoundException(NOT_FOUND);
  }

  async remove(user: AuthUser, annotationId: string): Promise<void> {
    const { annotation, task } = await this.find(user, annotationId);
    const viewer = this.access.viewerOf(user, task);
    if (!viewer.isAdmin && annotation.authorId !== user.userId) {
      throw new ForbiddenException('Só quem escreveu ou a coordenação apaga o comentário.');
    }
    await this.prisma.mediaAnnotation.deleteMany({ where: { id: annotationId, tenantId: task.tenantId } });
  }

  /** "Resolvido" é da equipe: quem mexe na demanda. */
  async setResolved(user: AuthUser, annotationId: string, resolved: boolean): Promise<AnnotationDto> {
    const { annotation, task } = await this.find(user, annotationId);
    const viewer = this.access.viewerOf(user, task);
    if (!viewer.canTouch) throw new ForbiddenException('Só o responsável ou a equipe de mídia marca como resolvido.');
    const resolvedAt = resolved ? (annotation.resolvedAt ?? new Date()) : null;
    const row = await this.prisma.mediaAnnotation.update({ where: { id: annotationId }, data: { resolvedAt } });
    return toAnnotationDto(row, viewer);
  }

  private async add(version: MediaDeliverable, dto: CreateAnnotationDto, author: Author): Promise<MediaAnnotation> {
    const { tenantId } = version;
    const file = await this.prisma.mediaDeliverableFile.findFirst({
      where: { id: dto.deliverableFileId, tenantId, deliverableId: version.id },
      select: { id: true, assetId: true },
    });
    const asset =
      file && (await this.prisma.mediaAsset.findFirst({ where: { id: file.assetId, tenantId }, select: { contentType: true } }));
    if (!file || !asset) throw new NotFoundException('Arquivo não encontrado nesta versão.');
    validateAnnotationTarget(fileMedia(asset.contentType), dto);
    // O autor é o usuário; pelo link, a etapa.
    const own = author.authorId ? { authorId: author.authorId } : { stepId: author.stepId, authorId: null };
    const count = await this.prisma.mediaAnnotation.count({ where: { tenantId, deliverableFileId: file.id, ...own } });
    if (count >= MAX_PER_FILE) throw new ConflictException(`São no máximo ${MAX_PER_FILE} comentários por arquivo.`);
    return this.prisma.mediaAnnotation.create({
      data: {
        tenantId,
        deliverableFileId: file.id,
        ...author,
        body: dto.body,
        posX: dto.posX ?? null,
        posY: dto.posY ?? null,
        timeSeconds: dto.timeSeconds ?? null,
      },
    });
  }

  private async openStep(stepId: string): Promise<StepContext> {
    const ctx = await this.access.stepContext(stepId);
    if (!canDecide(ctx.step, { taskStatus: ctx.task.status, state: ctx.state }, 'LINK')) {
      throw new ConflictException('Esta versão não recebe mais comentários.');
    }
    return ctx;
  }

  /** De outra igreja, ou de demanda que a pessoa não vê: 404. */
  private async find(user: AuthUser, id: string): Promise<{ annotation: MediaAnnotation; task: MediaTask }> {
    const { tenantId } = user;
    const annotation = await this.prisma.mediaAnnotation.findFirst({ where: { id, tenantId } });
    const file =
      annotation && (await this.prisma.mediaDeliverableFile.findFirst({ where: { id: annotation.deliverableFileId, tenantId } }));
    const version = file && (await this.prisma.mediaDeliverable.findFirst({ where: { id: file.deliverableId, tenantId } }));
    if (!annotation || !version) throw new NotFoundException(NOT_FOUND);
    return { annotation, task: await this.access.loadTask(user, version.taskId, 'see') };
  }
}
