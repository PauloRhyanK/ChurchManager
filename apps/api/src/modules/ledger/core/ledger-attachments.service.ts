import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { PRIVATE_IMAGE_AND_PDF_TYPES, PrivateStorageService } from '../../storage/private-storage.service';

export interface AttachmentView {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedByName: string | null;
  createdAt: string;
  /** URL assinada de 5 minutos: não guardar. */
  url: string | null;
}

@Injectable()
export class LedgerAttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, entryId: string): Promise<AttachmentView[]> {
    const rows = await this.prisma.ledgerAttachment.findMany({ where: { tenantId, entryId }, orderBy: { createdAt: 'asc' } });
    return Promise.all(
      rows.map(async (a) => ({
        id: a.id,
        fileName: a.fileName,
        contentType: a.contentType,
        sizeBytes: a.sizeBytes,
        uploadedByName: a.uploadedByName,
        createdAt: a.createdAt.toISOString(),
        url: await this.storage.getSignedUrl(a.fileKey).catch(() => null),
      })),
    );
  }

  async add(
    tenantId: string,
    actorId: string,
    entryId: string,
    file: { buffer?: Buffer; originalname?: string } | undefined,
  ): Promise<AttachmentView> {
    const entry = await this.prisma.ledgerEntry.findFirst({ where: { id: entryId, tenantId }, select: { id: true } });
    if (!entry) throw new NotFoundException('Lançamento não encontrado.');
    if (!file?.buffer) throw new BadRequestException('Arquivo não enviado.');
    const count = await this.prisma.ledgerAttachment.count({ where: { tenantId, entryId } });
    if (count >= 10) throw new BadRequestException('Limite de 10 anexos por lançamento.');
    const up = await this.storage.uploadPrivateFile({
      tenantId,
      folder: 'ledger/receipts',
      body: file.buffer,
      accept: PRIVATE_IMAGE_AND_PDF_TYPES,
    });
    const user = await this.prisma.adminUser.findUnique({ where: { id: actorId }, select: { name: true, email: true } });
    const fileName = (file.originalname ?? 'comprovante').replace(/[\r\n]/g, ' ').slice(-255) || 'comprovante';
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.ledgerAttachment.create({
        data: {
          tenantId,
          entryId,
          fileKey: up.key,
          fileName,
          contentType: up.contentType,
          sizeBytes: up.sizeBytes,
          uploadedById: actorId,
          uploadedByName: user?.name?.trim() || user?.email || null,
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerEntry', entityId: entryId, action: 'ATTACH', meta: { attachmentId: created.id, fileName } },
        tx,
      );
      return created;
    });
    return {
      id: row.id,
      fileName: row.fileName,
      contentType: row.contentType,
      sizeBytes: row.sizeBytes,
      uploadedByName: row.uploadedByName,
      createdAt: row.createdAt.toISOString(),
      url: await this.storage.getSignedUrl(row.fileKey).catch(() => null),
    };
  }

  async remove(tenantId: string, actorId: string, entryId: string, attachmentId: string): Promise<void> {
    const row = await this.prisma.ledgerAttachment.findFirst({ where: { id: attachmentId, entryId, tenantId } });
    if (!row) throw new NotFoundException('Anexo não encontrado.');
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerAttachment.delete({ where: { id: attachmentId } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerEntry', entityId: entryId, action: 'DETACH', meta: { attachmentId, fileName: row.fileName } },
        tx,
      );
    });
    await this.storage.deletePrivateObject(row.fileKey).catch(() => undefined);
  }
}
