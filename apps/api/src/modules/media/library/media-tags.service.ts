import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { cleanTagName, tagSlug, uniqueTagNames } from './tag-names';

const NOT_FOUND = 'Etiqueta não encontrada.';

@Injectable()
export class MediaTagsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Até 50 etiquetas, as mais usadas primeiro. */
  async search(tenantId: string, q?: string): Promise<{ id: string; name: string; assetCount: number }[]> {
    const slug = q ? tagSlug(q) : '';
    const rows = await this.prisma.mediaTag.findMany({
      where: { tenantId, ...(slug ? { slug: { contains: slug } } : {}) },
      orderBy: [{ assets: { _count: 'desc' } }, { name: 'asc' }],
      take: 50,
      select: { id: true, name: true, _count: { select: { assets: true } } },
    });
    return rows.map((r) => ({ id: r.id, name: r.name, assetCount: r._count.assets }));
  }

  /** Acha ou cria as etiquetas dos nomes (uma por slug). A restrição única segura a corrida. */
  async resolve(tx: Prisma.TransactionClient, tenantId: string, names: string[]): Promise<{ id: string; slug: string; name: string }[]> {
    const unique = uniqueTagNames(names);
    if (unique.length === 0) return [];
    const slugs = unique.map(tagSlug);
    await tx.mediaTag.createMany({
      data: unique.map((name, i) => ({ tenantId, name, slug: slugs[i] })),
      skipDuplicates: true,
    });
    return tx.mediaTag.findMany({ where: { tenantId, slug: { in: slugs } }, select: { id: true, slug: true, name: true } });
  }

  async rename(tenantId: string, id: string, name: string): Promise<{ id: string; name: string }> {
    const clean = cleanTagName(name);
    if (!clean) throw new BadRequestException('Informe o nome da etiqueta.');
    const tag = await this.prisma.mediaTag.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!tag) throw new NotFoundException(NOT_FOUND);
    const clash = await this.prisma.mediaTag.findFirst({
      where: { tenantId, slug: tagSlug(clean), NOT: { id } },
      select: { id: true },
    });
    if (clash) throw new ConflictException('Já existe uma etiqueta com esse nome.');
    return this.prisma.mediaTag.update({ where: { id }, data: { name: clean, slug: tagSlug(clean) }, select: { id: true, name: true } });
  }

  /** Tira a etiqueta de todos os arquivos (as ligações caem em cascata). */
  async remove(tenantId: string, id: string): Promise<void> {
    const { count } = await this.prisma.mediaTag.deleteMany({ where: { id, tenantId } });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
  }
}
