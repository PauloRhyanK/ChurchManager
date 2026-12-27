import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  MediaAnnotation,
  MediaApprovalDecision,
  MediaApprovalStep,
  MediaApprovalStepStatus,
  MediaApproverType,
  MediaDeliverable,
  MediaDeliverableFile,
  MediaTask,
  MediaTaskStatus,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { MEDIA_ASSET_INCLUDE, type MediaAssetDto } from '../assets/media-asset.dto';
import { MediaAssetsService } from '../assets/media-assets.service';
import { ApprovalAccessService, type Viewer } from './approval-access.service';
import { ApprovalLinksService } from './approval-links.service';
import { type ApprovalFileMedia, canDecide, type DeliverableState, deliverableState, fileMedia } from './approval-rules';

/** URL de vídeo e áudio: 1 hora para tocar. */
const PLAY_URL_SECONDS = 3600;

export type DeliverableRow = MediaDeliverable & {
  files: (MediaDeliverableFile & { annotations: MediaAnnotation[] })[];
  steps: MediaApprovalStep[];
};

export type AnnotationDto = {
  id: string;
  stepId: string | null;
  authorName: string;
  body: string;
  posX: number | null;
  posY: number | null;
  timeSeconds: number | null;
  resolvedAt: string | null;
  createdAt: string;
  canDelete: boolean;
};

export type DeliverableFileDto = {
  id: string;
  label: string | null;
  sortOrder: number;
  asset: MediaAssetDto;
  /** Como mostrar o arquivo e de onde ler (D8): imagem na versão web, vídeo e áudio para tocar, o resto para baixar. */
  media: ApprovalFileMedia;
  url: string | null;
  annotations: AnnotationDto[];
};

export type ApprovalStepDto = {
  id: string;
  stepOrder: number;
  approverType: MediaApproverType;
  approverName: string;
  /** Contato do aprovador: só para a coordenação. */
  approverPhone: string | null;
  approverEmail: string | null;
  status: MediaApprovalStepStatus;
  decision: MediaApprovalDecision | null;
  decisionNote: string | null;
  skipReason: string | null;
  dueAt: string | null;
  overdue: boolean;
  openedAt: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  decidedOnBehalf: boolean;
  canDecide: boolean;
  /** Só na etapa externa aberta e só para quem pode mexer na demanda. */
  approvalUrl: string | null;
  whatsappUrl: string | null;
};

export type DeliverableDto = {
  id: string;
  version: number;
  state: DeliverableState;
  notes: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  sentForApprovalAt: string | null;
  decidedAt: string | null;
  files: DeliverableFileDto[];
  steps: ApprovalStepDto[];
};

export type StepLinks = Map<string, { approvalUrl: string; whatsappUrl: string | null }>;

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function toAnnotationDto(a: MediaAnnotation, viewer: Viewer): AnnotationDto {
  return {
    id: a.id,
    stepId: a.stepId,
    authorName: a.authorName,
    body: a.body,
    posX: a.posX,
    posY: a.posY,
    timeSeconds: a.timeSeconds,
    resolvedAt: iso(a.resolvedAt),
    createdAt: a.createdAt.toISOString(),
    canDelete: viewer.isAdmin || a.authorId === viewer.userId,
  };
}

/** Versão como o painel a vê. Copia campo a campo: nada de chave de storage nem de token. */
export function toDeliverableDto(
  row: DeliverableRow,
  ctx: {
    newerSent: boolean;
    taskStatus: MediaTaskStatus;
    viewer: Viewer;
    assets: Map<string, MediaAssetDto>;
    fileUrls: Map<string, string | null>;
    links: StepLinks;
    now: Date;
  },
): DeliverableDto {
  const { viewer } = ctx;
  const state = deliverableState(row, ctx.newerSent);
  return {
    id: row.id,
    version: row.version,
    state,
    notes: row.notes,
    createdBy: row.createdById ? { id: row.createdById, name: row.createdByName ?? '' } : null,
    createdAt: row.createdAt.toISOString(),
    sentForApprovalAt: iso(row.sentForApprovalAt),
    decidedAt: iso(row.decidedAt),
    files: row.files.flatMap((f) => {
      const asset = ctx.assets.get(f.assetId);
      if (!asset) return [];
      return [
        {
          id: f.id,
          label: f.label,
          sortOrder: f.sortOrder,
          asset,
          media: fileMedia(asset.contentType),
          url: ctx.fileUrls.get(f.assetId) ?? null,
          annotations: f.annotations.map((a) => toAnnotationDto(a, viewer)),
        },
      ];
    }),
    steps: row.steps.map((s) => {
      const link = s.approverType === 'REQUESTER' && s.status === 'OPEN' && viewer.canTouch ? ctx.links.get(s.id) : undefined;
      return {
        id: s.id,
        stepOrder: s.stepOrder,
        approverType: s.approverType,
        approverName: s.approverName,
        approverPhone: viewer.isAdmin ? s.approverPhone : null,
        approverEmail: viewer.isAdmin ? s.approverEmail : null,
        status: s.status,
        decision: s.decision,
        decisionNote: s.decisionNote,
        skipReason: s.skipReason,
        dueAt: iso(s.dueAt),
        overdue: s.status === 'OPEN' && s.dueAt !== null && s.dueAt < ctx.now,
        openedAt: iso(s.openedAt),
        decidedAt: iso(s.decidedAt),
        decidedByName: s.decidedByName,
        decidedOnBehalf: s.decidedOnBehalf,
        canDecide: canDecide(s, { taskStatus: ctx.taskStatus, state }, viewer),
        approvalUrl: link?.approvalUrl ?? null,
        whatsappUrl: link?.whatsappUrl ?? null,
      };
    }),
  };
}

/** Leitura das versões, com uma consulta por assunto (nunca por versão). */
@Injectable()
export class DeliverableViewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly assets: MediaAssetsService,
    private readonly access: ApprovalAccessService,
    private readonly approvalLinks: ApprovalLinksService,
  ) {}

  /** Todas as versões da demanda, da mais nova para a mais antiga. */
  async many(task: MediaTask, user: AuthUser): Promise<DeliverableDto[]> {
    const rows = await this.rows(task);
    return this.toDtos(task, user, rows, rows);
  }

  async one(task: MediaTask, did: string, user: AuthUser): Promise<DeliverableDto> {
    const rows = await this.rows(task);
    const [dto] = await this.toDtos(task, user, rows, rows.filter((r) => r.id === did));
    if (!dto) throw new NotFoundException('Versão não encontrada.');
    return dto;
  }

  /** Versões com arquivos, comentários e etapas, da mais nova para a mais antiga. */
  async rows(task: Pick<MediaTask, 'id' | 'tenantId'>): Promise<DeliverableRow[]> {
    const tenantId = task.tenantId;
    const versions = await this.prisma.mediaDeliverable.findMany({
      where: { tenantId, taskId: task.id },
      orderBy: { version: 'desc' },
    });
    const ids = versions.map((v) => v.id);
    if (ids.length === 0) return [];
    const [files, steps] = await Promise.all([
      this.prisma.mediaDeliverableFile.findMany({
        where: { tenantId, deliverableId: { in: ids } },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.mediaApprovalStep.findMany({
        where: { tenantId, deliverableId: { in: ids } },
        orderBy: { stepOrder: 'asc' },
      }),
    ]);
    const annotations = await this.prisma.mediaAnnotation.findMany({
      where: { tenantId, deliverableFileId: { in: files.map((f) => f.id) } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return versions.map((v) => ({
      ...v,
      files: files
        .filter((f) => f.deliverableId === v.id)
        .map((f) => ({ ...f, annotations: annotations.filter((a) => a.deliverableFileId === f.id) })),
      steps: steps.filter((s) => s.deliverableId === v.id),
    }));
  }

  /** Endereço para ver, tocar ou baixar o arquivo; sem a variante ou com falha na assinatura, `null`. */
  async fileUrl(asset: {
    contentType: string;
    storageKey: string;
    webKey: string | null;
    originalName: string;
  }): Promise<string | null> {
    const sign = () => {
      const media = fileMedia(asset.contentType);
      if (media === 'IMAGE') return asset.webKey ? this.storage.getStableSignedUrl(asset.webKey) : null;
      if (media === 'FILE') return this.storage.getDownloadUrl(asset.storageKey, asset.originalName);
      return this.storage.getSignedUrl(asset.storageKey, PLAY_URL_SECONDS);
    };
    try {
      return await sign();
    } catch {
      return null;
    }
  }

  private async toDtos(task: MediaTask, user: AuthUser, all: DeliverableRow[], rows: DeliverableRow[]): Promise<DeliverableDto[]> {
    if (rows.length === 0) return [];
    const viewer = this.access.viewerOf(user, task);
    const assetRows = await this.prisma.mediaAsset.findMany({
      where: { tenantId: task.tenantId, id: { in: rows.flatMap((r) => r.files.map((f) => f.assetId)) } },
      include: MEDIA_ASSET_INCLUDE,
    });
    const [dtos, urls] = await Promise.all([
      this.assets.toDtoMany(assetRows, user),
      Promise.all(assetRows.map((a) => this.fileUrl(a))),
    ]);
    const newestSent = Math.max(0, ...all.filter((r) => r.sentForApprovalAt).map((r) => r.version));
    const ctx = {
      taskStatus: task.status,
      viewer,
      assets: new Map(dtos.map((a) => [a.id, a])),
      fileUrls: new Map(assetRows.map((a, i) => [a.id, urls[i]])),
      links: viewer.canTouch ? await this.stepLinks(task, rows) : new Map(),
      now: new Date(),
    };
    return rows.map((r) => toDeliverableDto(r, { ...ctx, newerSent: newestSent > r.version }));
  }

  /** Endereço e conversa pronta de cada etapa externa aberta. */
  private async stepLinks(task: MediaTask, rows: DeliverableRow[]): Promise<StepLinks> {
    const open = rows.flatMap((row) =>
      row.steps.flatMap(({ id, approverType, status, tokenEnc, approverPhone }) =>
        approverType === 'REQUESTER' && status === 'OPEN' && tokenEnc ? [{ id, tokenEnc, approverPhone, version: row.version }] : [],
      ),
    );
    if (open.length === 0) return new Map();
    const tenant = await this.prisma.tenant.findUnique({ where: { id: task.tenantId }, select: { slug: true } });
    if (!tenant) return new Map();
    return new Map(
      open.map((s) => {
        const approvalUrl = this.approvalLinks.urlOf(tenant.slug, s.tokenEnc);
        const piece = { taskTitle: task.title, version: s.version };
        return [s.id, { approvalUrl, whatsappUrl: this.approvalLinks.whatsappOf(s.approverPhone, approvalUrl, piece) }];
      }),
    );
  }
}
