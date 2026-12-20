import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { MemberStatus, Prisma } from '@prisma/client';
import { pageArgs, PageQueryDto, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { CreateMemberDto, UpdateMemberDto } from '../dto/member.dto';
import { MembersService } from '../members.service';
import { Actor, MODULE } from '../members.shared';
import {
  EMAIL_RE,
  ENUMS,
  IMPORT_FIELDS,
  IMPORT_FIELD_KEYS,
  LABELS,
  emptyish,
  parseEnum,
  parseImportCpf,
  parseImportDate,
  stripAccents,
} from './import-rows';
import { ImportBatchDto, StartImportDto } from './members-import.dto';

const MAX_STORED_ERRORS = 2000;

export type RowError = { row: number; name: string; message: string };
export type RowResult = {
  row: number;
  name: string;
  action: 'create' | 'update' | 'skip' | 'error';
  message?: string;
};

type Ctx = {
  branches: Map<string, string>;
  titles: Map<string, string>;
  defs: Map<string, { id: string; key: string; label: string; type: string; options: unknown }>;
};

const DATE_KEYS = ['birthDate', 'weddingDate', 'conversionDate', 'waterBaptismDate', 'holySpiritBaptismDate', 'membershipDate'];
const TEXT_KEYS: [string, number][] = [
  ['socialName', 255], ['rg', 32], ['street', 255], ['streetNumber', 20], ['complement', 120], ['district', 120],
  ['city', 120], ['waterBaptismChurch', 255], ['originChurch', 255], ['occupation', 120], ['education', 120],
  ['howFoundChurch', 255], ['adminNotes', 5000],
];

@Injectable()
export class MembersImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly members: MembersService,
  ) {}

  /** Campos do modelo e campos personalizados ativos. */
  async fields(tenantId: string) {
    const defs = await this.prisma.memberFieldDefinition.findMany({
      where: { tenantId, active: true },
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    });
    return {
      fields: IMPORT_FIELDS,
      customFields: defs.map((d) => ({ key: `custom.${d.key}`, label: d.label, type: d.type, example: '' })),
    };
  }

  private async context(tenantId: string): Promise<Ctx> {
    const [branches, titles, defs] = await Promise.all([
      this.prisma.churchBranch.findMany({ where: { tenantId }, select: { id: true, name: true } }),
      this.prisma.memberTitle.findMany({ where: { tenantId }, select: { id: true, name: true } }),
      this.prisma.memberFieldDefinition.findMany({ where: { tenantId, active: true } }),
    ]);
    return {
      branches: new Map(branches.map((b) => [stripAccents(b.name), b.id])),
      titles: new Map(titles.map((t) => [stripAccents(t.name), t.id])),
      defs: new Map(defs.map((d) => [d.key, { id: d.id, key: d.key, label: d.label, type: d.type, options: d.options }])),
    };
  }

  /** Valida e converte uma linha. Só inclui no resultado o que veio preenchido. */
  private parseRow(raw: Record<string, unknown>, ctx: Ctx) {
    const errors: string[] = [];
    const data: Record<string, unknown> = {};
    const custom: Record<string, string | number | boolean> = {};
    const val = (k: string) => (emptyish(raw[k]) ? null : String(raw[k]).trim());
    const attempt = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        errors.push((e as Error).message);
      }
    };

    for (const k of Object.keys(raw)) {
      if (!IMPORT_FIELD_KEYS.has(k) && !k.startsWith('custom.')) errors.push(`Coluna desconhecida: ${k}.`);
    }
    const fullName = val('fullName');
    if (fullName) {
      if (fullName.length < 2 || fullName.length > 255) errors.push('Nome completo: de 2 a 255 letras.');
      else data.fullName = fullName;
    }
    let cpf: string | null = null;
    const cpfRaw = val('cpf');
    if (cpfRaw) attempt(() => { cpf = parseImportCpf(cpfRaw); data.cpf = cpf; });
    for (const k of DATE_KEYS) {
      const v = val(k);
      if (v) attempt(() => { data[k] = parseImportDate(v, LABELS[k]); });
    }
    const enumField = (k: string, map: Map<string, string>) => {
      const v = val(k);
      if (v) attempt(() => { data[k] = parseEnum(map, v, LABELS[k]); });
    };
    enumField('sex', ENUMS.SEX);
    enumField('maritalStatus', ENUMS.MARITAL);
    enumField('status', ENUMS.STATUS);
    enumField('admissionType', ENUMS.ADMISSION);
    const email = val('email');
    if (email) {
      if (!EMAIL_RE.test(email) || email.length > 255) errors.push(`E-mail inválido (“${email}”).`);
      else data.email = email.toLowerCase();
    }
    const phone = val('phone')?.replace(/\D/g, '');
    if (phone) {
      if (phone.length < 8 || phone.length > 13) errors.push('Telefone inválido: confira o DDD e o número.');
      else data.phone = phone;
    }
    const zip = val('zipCode')?.replace(/\D/g, '');
    if (zip) {
      if (zip.length !== 8) errors.push('CEP deve ter 8 dígitos.');
      else data.zipCode = zip;
    }
    const uf = val('state')?.toUpperCase();
    if (uf) {
      if (!/^[A-Z]{2}$/.test(uf)) errors.push('UF deve ter 2 letras.');
      else data.state = uf;
    }
    for (const [k, max] of TEXT_KEYS) {
      const v = val(k);
      if (v) {
        if (v.length > max) errors.push(`${LABELS[k]}: no máximo ${max} caracteres.`);
        else data[k] = v;
      }
    }
    const branch = val('branch');
    if (branch) {
      const id = ctx.branches.get(stripAccents(branch));
      if (id) data.branchId = id;
      else errors.push(`Filial não encontrada (“${branch}”).`);
    }
    const title = val('title');
    if (title) {
      const id = ctx.titles.get(stripAccents(title));
      if (id) data.titleId = id;
      else errors.push(`Cargo não encontrado (“${title}”).`);
    }
    for (const [k] of Object.entries(raw)) {
      if (!k.startsWith('custom.')) continue;
      const v = val(k);
      if (!v) continue;
      const def = ctx.defs.get(k.slice(7));
      if (!def) { errors.push(`Campo personalizado desconhecido: ${k.slice(7)}.`); continue; }
      attempt(() => {
        switch (def.type) {
          case 'NUMBER': {
            const n = Number(v.replace(/\./g, '').replace(',', '.'));
            if (!Number.isFinite(n)) throw new Error(`${def.label}: deve ser um número.`);
            custom[def.key] = n;
            break;
          }
          case 'BOOLEAN': {
            const s = stripAccents(v);
            if (['sim', 's', 'true', '1', 'yes'].includes(s)) custom[def.key] = true;
            else if (['nao', 'n', 'false', '0', 'no'].includes(s)) custom[def.key] = false;
            else throw new Error(`${def.label}: use sim ou não.`);
            break;
          }
          case 'DATE':
            custom[def.key] = parseImportDate(v, def.label);
            break;
          case 'SELECT': {
            const opts = Array.isArray(def.options) ? (def.options as string[]) : [];
            const hit = opts.find((o) => stripAccents(o) === stripAccents(v));
            if (!hit) throw new Error(`${def.label}: opção inválida (“${v}”).`);
            custom[def.key] = hit;
            break;
          }
          default:
            custom[def.key] = v.slice(0, 5000);
        }
      });
    }
    if (Object.keys(custom).length) data.customFields = custom;
    return { data, cpf: cpf as string | null, errors, fullName };
  }

  /** Decide a ação da linha e, fora do modo de prévia, grava. */
  private async processRow(
    tenantId: string,
    actor: Actor,
    row: number,
    raw: Record<string, unknown>,
    mode: ImportBatchDto['mode'],
    ctx: Ctx,
    dry: boolean,
  ): Promise<RowResult> {
    const p = this.parseRow(raw, ctx);
    const name = p.fullName || (raw.cpf ? `CPF ${String(raw.cpf)}` : `Linha ${row}`);
    if (p.errors.length) return { row, name, action: 'error', message: p.errors.join(' ') };
    if (Object.keys(p.data).length === 0) return { row, name, action: 'skip', message: 'Linha vazia.' };
    const existing = p.cpf
      ? await this.prisma.member.findFirst({ where: { tenantId, cpf: p.cpf }, select: { id: true, archivedAt: true } })
      : null;
    try {
      if (existing) {
        if (mode === 'CREATE_ONLY') return { row, name, action: 'skip', message: 'Já existe uma pessoa com este CPF.' };
        if (!dry) {
          const { status, ...rest } = p.data as Record<string, unknown>;
          await this.members.updateCore(tenantId, actor, existing.id, rest as UpdateMemberDto);
          if (status) {
            const cur = await this.prisma.member.findUnique({ where: { id: existing.id }, select: { status: true } });
            if (cur && cur.status !== status) {
              await this.members.changeStatus(tenantId, actor, existing.id, { status: status as MemberStatus }, { canEdit: true });
            }
          }
        }
        return { row, name, action: 'update' };
      }
      if (!p.data.fullName) return { row, name, action: 'error', message: 'Nome completo é obrigatório para criar a ficha.' };
      if (!dry) await this.members.createCore(tenantId, actor, p.data as unknown as CreateMemberDto);
      return { row, name, action: 'create' };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao gravar a linha.';
      return { row, name, action: 'error', message: msg };
    }
  }

  private async run(tenantId: string, actor: Actor, dto: ImportBatchDto, dry: boolean) {
    if (dto.rows.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) {
      throw new BadRequestException('Cada linha deve ser um objeto campo → valor.');
    }
    const ctx = await this.context(tenantId);
    const results: RowResult[] = [];
    for (let i = 0; i < dto.rows.length; i++) {
      results.push(await this.processRow(tenantId, actor, dto.startRow + i, dto.rows[i], dto.mode, ctx, dry));
    }
    return results;
  }

  /** Prévia: valida e diz o que cada linha faria, sem gravar. */
  async preview(tenantId: string, actor: Actor, dto: ImportBatchDto) {
    return { results: await this.run(tenantId, actor, dto, true) };
  }

  async start(tenantId: string, actor: Actor, dto: StartImportDto) {
    const u = await this.prisma.adminUser.findUnique({ where: { id: actor.id }, select: { name: true, email: true } });
    const job = await this.prisma.memberImportJob.create({
      data: {
        tenantId,
        fileName: dto.fileName,
        status: 'RUNNING',
        totalRows: dto.totalRows,
        createdById: actor.id,
        createdByName: u?.name || u?.email || null,
      },
    });
    return this.view(job);
  }

  private async getJob(tenantId: string, id: string) {
    const job = await this.prisma.memberImportJob.findFirst({ where: { id, tenantId } });
    if (!job) throw new NotFoundException('Importação não encontrada.');
    return job;
  }

  async batch(tenantId: string, actor: Actor, id: string, dto: ImportBatchDto) {
    const job = await this.getJob(tenantId, id);
    if (job.status !== 'RUNNING') throw new BadRequestException('Esta importação já foi encerrada.');
    const results = await this.run(tenantId, actor, dto, false);
    const count = (a: RowResult['action']) => results.filter((r) => r.action === a).length;
    const errors = results
      .filter((r) => r.action === 'error' || (r.action === 'skip' && r.message))
      .map((r) => ({ row: r.row, name: r.name, message: r.message ?? '', kind: r.action }));
    const stored = (Array.isArray(job.errors) ? (job.errors as unknown[]) : []) as Prisma.JsonObject[];
    const merged = [...stored, ...errors].slice(0, MAX_STORED_ERRORS) as Prisma.InputJsonValue;
    await this.prisma.memberImportJob.update({
      where: { id },
      data: {
        createdRows: { increment: count('create') },
        updatedRows: { increment: count('update') },
        skippedRows: { increment: count('skip') + count('error') },
        errors: merged,
      },
    });
    return { results };
  }

  async finish(tenantId: string, actor: Actor, id: string) {
    const job = await this.getJob(tenantId, id);
    if (job.status !== 'RUNNING') return this.view(job);
    const hasErrors = Array.isArray(job.errors) && job.errors.length > 0;
    const done = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.memberImportJob.update({
        where: { id },
        data: { status: hasErrors ? 'DONE_ERRORS' : 'DONE', finishedAt: new Date() },
      });
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: 'MemberImportJob',
          entityId: id,
          action: 'CREATE',
          meta: {
            fileName: job.fileName,
            created: job.createdRows,
            updated: job.updatedRows,
            skipped: job.skippedRows,
          },
        },
        tx,
      );
      return updated;
    });
    return this.view(done);
  }

  async list(tenantId: string, q: PageQueryDto) {
    const where = { tenantId };
    const [rows, total] = await Promise.all([
      this.prisma.memberImportJob.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
      this.prisma.memberImportJob.count({ where }),
    ]);
    return toPaged(rows.map((r) => this.view(r, false)), total, q);
  }

  async get(tenantId: string, id: string) {
    return this.view(await this.getJob(tenantId, id));
  }

  private view(job: Prisma.MemberImportJobGetPayload<object>, withErrors = true) {
    return {
      id: job.id,
      fileName: job.fileName,
      status: job.status,
      totalRows: job.totalRows,
      createdRows: job.createdRows,
      updatedRows: job.updatedRows,
      skippedRows: job.skippedRows,
      createdByName: job.createdByName,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      ...(withErrors ? { errors: Array.isArray(job.errors) ? job.errors : [] } : {}),
    };
  }
}
