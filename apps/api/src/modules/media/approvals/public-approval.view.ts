import { Injectable, NotFoundException } from '@nestjs/common';
import type { MediaAnnotation, MediaApprovalStep, MediaTaskStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { ApprovalAccessService } from './approval-access.service';
import { type ApprovalFileMedia, canDecide, type DeliverableState, deliverableState, fileMedia } from './approval-rules';
import { type DeliverableRow, DeliverableViewService } from './deliverable.view';

type FileData = {
  id: string;
  label: string | null;
  contentType: string;
  width: number | null;
  height: number | null;
  url: string | null;
  thumbUrl: string | null;
  annotations: MediaAnnotation[];
};
type VersionData = { number: number; notes: string | null; state: DeliverableState; files: FileData[] };

/** Tudo o que a página usa, ainda com o que ela não pode mostrar: só sai daqui por `toPublicApprovalView`. */
export type PublicApprovalData = {
  church: { name: string; logoUrl: string | null };
  task: { number: number; title: string; pieceType: string | null; status: MediaTaskStatus };
  briefing: { objective: string; mandatoryText: string | null } | null;
  step: MediaApprovalStep;
  stepCount: number;
  version: VersionData;
  previous: VersionData | null;
};

export type PublicAnnotation = {
  id: string;
  authorName: string;
  body: string;
  posX: number | null;
  posY: number | null;
  timeSeconds: number | null;
  mine: boolean;
  createdAt: string;
};

type PublicFile = {
  id: string;
  label: string | null;
  media: ApprovalFileMedia;
  width: number | null;
  height: number | null;
  url: string | null;
  thumbUrl: string | null;
  annotations: PublicAnnotation[];
};

export type PublicApprovalView = {
  church: { name: string; logoUrl: string | null };
  task: { number: number; title: string; pieceType: string | null };
  briefing: { objective: string; mandatoryText: string | null } | null;
  step: {
    order: number;
    count: number;
    status: MediaApprovalStep['status'];
    approverName: string;
    dueAt: string | null;
    decision: MediaApprovalStep['decision'];
    canDecide: boolean;
  };
  version: { number: number; notes: string | null; state: DeliverableState; files: PublicFile[] };
  previous: { number: number; state: DeliverableState; files: PublicFile[] } | null;
};

/** "Meu" = escrito pelo link desta etapa. */
export function toPublicAnnotation(a: MediaAnnotation, stepId: string): PublicAnnotation {
  return {
    id: a.id,
    authorName: a.authorName,
    body: a.body,
    posX: a.posX,
    posY: a.posY,
    timeSeconds: a.timeSeconds,
    mine: a.stepId === stepId && a.authorId === null,
    createdAt: a.createdAt.toISOString(),
  };
}

/** A página do aprovador, campo a campo: sem contato de ninguém, chave de storage nem token. */
export function toPublicApprovalView(data: PublicApprovalData): PublicApprovalView {
  const { church, task, briefing, step, version, previous } = data;
  const files = (list: FileData[]): PublicFile[] =>
    list.map((f) => ({
      id: f.id,
      label: f.label,
      media: fileMedia(f.contentType),
      width: f.width,
      height: f.height,
      url: f.url,
      thumbUrl: f.thumbUrl,
      annotations: f.annotations.map((a) => toPublicAnnotation(a, step.id)),
    }));
  return {
    church: { name: church.name, logoUrl: church.logoUrl },
    task: { number: task.number, title: task.title, pieceType: task.pieceType },
    briefing: briefing ? { objective: briefing.objective, mandatoryText: briefing.mandatoryText } : null,
    step: {
      order: step.stepOrder,
      count: data.stepCount,
      status: step.status,
      approverName: step.approverName,
      dueAt: step.dueAt?.toISOString() ?? null,
      decision: step.decision,
      canDecide: canDecide(step, { taskStatus: task.status, state: version.state }, 'LINK'),
    },
    version: { number: version.number, notes: version.notes, state: version.state, files: files(version.files) },
    previous: previous ? { number: previous.number, state: previous.state, files: files(previous.files) } : null,
  };
}

@Injectable()
export class PublicApprovalViewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly access: ApprovalAccessService,
    private readonly view: DeliverableViewService,
  ) {}

  async load(step: MediaApprovalStep): Promise<PublicApprovalData> {
    const { tenantId } = step;
    const { task, steps, version } = await this.access.stepContext(step.id, tenantId);
    const [tenant, pieceType, request, rows] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      task.pieceTypeId
        ? this.prisma.mediaPieceType.findFirst({ where: { id: task.pieceTypeId, tenantId }, select: { name: true } })
        : null,
      task.requestId
        ? this.prisma.mediaRequest.findFirst({
            where: { id: task.requestId, tenantId },
            select: { objective: true, mandatoryText: true },
          })
        : null,
      this.view.rows(task),
    ]);
    const current = rows.find((r) => r.id === version.id);
    if (!tenant || !current) throw new NotFoundException('Link não encontrado.');
    const newestSent = Math.max(...rows.filter((r) => r.sentForApprovalAt).map((r) => r.version));
    // `rows` vem da mais nova para a mais antiga.
    const before = rows.find((r) => r.version < current.version);
    return {
      church: { name: tenant.name, logoUrl: null },
      task: { number: task.number, title: task.title, pieceType: pieceType?.name ?? null, status: task.status },
      briefing: request,
      step,
      stepCount: steps.length,
      version: await this.version(current, newestSent),
      previous: before ? await this.version(before, newestSent) : null,
    };
  }

  private async version(row: DeliverableRow, newestSent: number): Promise<VersionData> {
    const assets = await this.prisma.mediaAsset.findMany({
      where: { tenantId: row.tenantId, id: { in: row.files.map((f) => f.assetId) } },
    });
    const files = await Promise.all(
      row.files.map(async (f): Promise<FileData[]> => {
        const asset = assets.find((a) => a.id === f.assetId);
        if (!asset) return [];
        const [url, thumbUrl] = await Promise.all([this.view.fileUrl(asset), this.thumb(asset.thumbKey)]);
        const { contentType, width, height } = asset;
        return [{ id: f.id, label: f.label, contentType, width, height, url, thumbUrl, annotations: f.annotations }];
      }),
    );
    return {
      number: row.version,
      notes: row.notes,
      state: deliverableState(row, newestSent > row.version),
      files: files.flat(),
    };
  }

  private async thumb(key: string | null): Promise<string | null> {
    if (!key) return null;
    return this.storage.getStableSignedUrl(key).catch(() => null);
  }
}
