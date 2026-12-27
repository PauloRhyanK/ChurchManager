import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { MemberConsentPurpose, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  CreateFieldDefinitionDto,
  PutConsentTermsDto,
  UpdateFieldDefinitionDto,
  UpdateTitleDto,
  UpsertTitleDto,
} from './dto/member.dto';
import { Actor, MODULE, PURPOSE_LABEL, rethrowUnique } from './members.shared';

const DEFAULT_TERM_VERSION = '1';
const DEFAULT_TERMS: Record<MemberConsentPurpose, string> = {
  REGISTRATION:
    'Autorizo a igreja a guardar e usar meus dados pessoais para manter meu cadastro, o acompanhamento pastoral e a organização das atividades da igreja.',
  IMAGE:
    'Autorizo o uso da minha imagem (fotos e vídeos) nas atividades, mídias e comunicação da igreja.',
  BIOMETRICS:
    'Autorizo a igreja a guardar dados do meu rosto, apenas para me identificar nas atividades da igreja. Posso revogar a qualquer momento, e os dados serão apagados.',
  COMMUNICATION:
    'Autorizo a igreja a me enviar avisos e comunicados por telefone, WhatsApp e e-mail.',
  PHOTO_SEARCH:
    'Autorizo a igreja a usar uma foto do meu rosto para encontrar as fotos dos cultos e eventos em que eu apareço e a me avisar por e-mail quando houver fotos. A foto fica guardada pela igreja, em área restrita, e é enviada a um serviço de reconhecimento (Amazon Web Services, em São Paulo) apenas para a comparação. Ela não é usada para nenhuma outra finalidade. Posso revogar esta autorização quando quiser, pelo site ou na secretaria; ao revogar, a foto e as buscas feitas com ela são apagadas. Declaro ter 18 anos ou mais.',
};

function slugKey(label: string): string {
  const s = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56);
  return /^[a-z]/.test(s) ? s : `campo_${s}`.replace(/_$/, '');
}

@Injectable()
export class MembersSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Listas curtas para os seletores da ficha, sem exigir a permissão de Igreja. */
  async options(tenantId: string) {
    const [branches, ministries, titles] = await Promise.all([
      this.prisma.churchBranch.findMany({
        where: { tenantId, active: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true },
      }),
      this.prisma.ministry.findMany({
        where: { tenantId, active: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true },
      }),
      this.prisma.memberTitle.findMany({
        where: { tenantId, active: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true },
      }),
    ]);
    return { branches, ministries, titles };
  }

  // ---------- cargos ----------

  listTitles(tenantId: string) {
    return this.prisma.memberTitle
      .findMany({
        where: { tenantId },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { _count: { select: { members: true } } },
      })
      .then((rows) => ({
        items: rows.map(({ _count, ...t }) => ({ ...t, membersCount: _count.members })),
      }));
  }

  async createTitle(tenantId: string, actor: Actor, dto: UpsertTitleDto) {
    try {
      const t = await this.prisma.memberTitle.create({ data: { tenantId, ...dto } });
      await this.audit.record({ tenantId, actor, module: MODULE, entityType: 'MemberTitle', entityId: t.id, action: 'CREATE', after: dto });
      return t;
    } catch (e) {
      rethrowTitle(e);
    }
  }

  async updateTitle(tenantId: string, actor: Actor, id: string, dto: UpdateTitleDto) {
    await this.assertTitle(tenantId, id);
    try {
      const t = await this.prisma.memberTitle.update({ where: { id }, data: dto });
      await this.audit.record({ tenantId, actor, module: MODULE, entityType: 'MemberTitle', entityId: id, action: 'UPDATE', after: dto });
      return t;
    } catch (e) {
      rethrowTitle(e);
    }
  }

  async deleteTitle(tenantId: string, actor: Actor, id: string) {
    await this.assertTitle(tenantId, id);
    await this.prisma.memberTitle.delete({ where: { id } });
    await this.audit.record({ tenantId, actor, module: MODULE, entityType: 'MemberTitle', entityId: id, action: 'DELETE' });
    return { id };
  }

  private async assertTitle(tenantId: string, id: string) {
    const t = await this.prisma.memberTitle.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!t) throw new NotFoundException('Cargo não encontrado.');
  }

  // ---------- campos personalizados ----------

  async listFields(tenantId: string) {
    const items = await this.prisma.memberFieldDefinition.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    });
    return { items };
  }

  private checkOptions(type: string, options: string[] | undefined) {
    if (type === 'SELECT') {
      const clean = (options ?? []).map((o) => o.trim()).filter(Boolean);
      if (!clean.length) throw new BadRequestException('Informe ao menos uma opção para o campo de escolha.');
      return [...new Set(clean)];
    }
    return undefined;
  }

  async createField(tenantId: string, actor: Actor, dto: CreateFieldDefinitionDto) {
    const options = this.checkOptions(dto.type, dto.options);
    const base = slugKey(dto.label) || 'campo';
    let key = base;
    for (let n = 2; await this.prisma.memberFieldDefinition.findFirst({ where: { tenantId, key }, select: { id: true } }); n++) {
      key = `${base.slice(0, 60)}_${n}`;
    }
    const f = await this.prisma.memberFieldDefinition.create({
      data: {
        tenantId,
        key,
        label: dto.label,
        type: dto.type,
        options: options ?? Prisma.DbNull,
        required: dto.required ?? false,
        active: dto.active ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.audit.record({ tenantId, actor, module: MODULE, entityType: 'MemberFieldDefinition', entityId: f.id, action: 'CREATE', after: { key, label: dto.label, type: dto.type } });
    return f;
  }

  async updateField(tenantId: string, actor: Actor, id: string, dto: UpdateFieldDefinitionDto) {
    const f = await this.prisma.memberFieldDefinition.findFirst({ where: { id, tenantId } });
    if (!f) throw new NotFoundException('Campo não encontrado.');
    const options = dto.options !== undefined ? this.checkOptions(f.type, dto.options) : undefined;
    const updated = await this.prisma.memberFieldDefinition.update({
      where: { id },
      data: {
        label: dto.label,
        required: dto.required,
        active: dto.active,
        sortOrder: dto.sortOrder,
        ...(options ? { options } : {}),
      },
    });
    await this.audit.record({ tenantId, actor, module: MODULE, entityType: 'MemberFieldDefinition', entityId: id, action: 'UPDATE', after: { ...dto } });
    return updated;
  }

  async deleteField(tenantId: string, actor: Actor, id: string) {
    const f = await this.prisma.memberFieldDefinition.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!f) throw new NotFoundException('Campo não encontrado.');
    await this.prisma.memberFieldDefinition.delete({ where: { id } });
    await this.audit.record({ tenantId, actor, module: MODULE, entityType: 'MemberFieldDefinition', entityId: id, action: 'DELETE' });
    return { id };
  }

  // ---------- termos de consentimento ----------

  async currentTerm(tenantId: string, purpose: MemberConsentPurpose) {
    const t = await this.prisma.memberConsentTerm.findUnique({ where: { tenantId_purpose: { tenantId, purpose } } });
    return { version: t?.version ?? DEFAULT_TERM_VERSION, text: t?.text ?? DEFAULT_TERMS[purpose] };
  }

  async listTerms(tenantId: string) {
    const rows = await this.prisma.memberConsentTerm.findMany({ where: { tenantId } });
    const by = new Map(rows.map((r) => [r.purpose, r]));
    return {
      items: (Object.keys(DEFAULT_TERMS) as MemberConsentPurpose[]).map((purpose) => ({
        purpose,
        label: PURPOSE_LABEL[purpose],
        version: by.get(purpose)?.version ?? DEFAULT_TERM_VERSION,
        text: by.get(purpose)?.text ?? DEFAULT_TERMS[purpose],
        custom: by.has(purpose),
      })),
    };
  }

  async putTerms(tenantId: string, actor: Actor, dto: PutConsentTermsDto) {
    const purposes = dto.items.map((i) => i.purpose);
    if (new Set(purposes).size !== purposes.length) throw new BadRequestException('Finalidade repetida.');
    await this.prisma.$transaction(async (tx) => {
      for (const i of dto.items) {
        await tx.memberConsentTerm.upsert({
          where: { tenantId_purpose: { tenantId, purpose: i.purpose } },
          create: { tenantId, purpose: i.purpose, version: i.version, text: i.text },
          update: { version: i.version, text: i.text },
        });
      }
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'MemberConsentTerm', entityId: tenantId, action: 'UPDATE', meta: { purposes } },
        tx,
      );
    });
    return this.listTerms(tenantId);
  }
}

function rethrowTitle(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    throw new ConflictException('Já existe um cargo com este nome.');
  }
  return rethrowUnique(e);
}
