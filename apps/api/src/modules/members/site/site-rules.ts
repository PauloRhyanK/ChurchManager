import { createHmac } from 'node:crypto';
import { BadRequestException, ForbiddenException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { MemberStatus, Prisma } from '@prisma/client';
import { stripAccents } from '../import/import-rows';
import { dateOnlyToString, parseDateOnly } from '../members.shared';

export const ADULT_AGE = 18;
export const DAY_MS = 86_400_000;

export const participantSecret = () => process.env.PUBLIC_PARTICIPANT_API_SECRET?.trim() || null;

/** Só o texto exato `true` liga o automático: ambiente mal configurado erra para o lado seguro. */
export const autoLinkEnabled = () => process.env.MEMBER_AREA_AUTO_LINK === 'true';

export const normalizeEmail = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();

export const normalizeName = (value: string | null | undefined) =>
  stripAccents(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export const isActiveMember = (m: { status: MemberStatus; archivedAt: Date | null }) =>
  !m.archivedAt && m.status !== MemberStatus.DECEASED;

/** Hoje no fuso de São Paulo, `AAAA-MM-DD`. */
export const todaySaoPaulo = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

/** Anos completos hoje, em São Paulo. */
export function ageToday(birth: Date): number {
  const b = dateOnlyToString(birth) as string;
  const t = todaySaoPaulo();
  return Number(t.slice(0, 4)) - Number(b.slice(0, 4)) - (t.slice(5) < b.slice(5) ? 1 : 0);
}

export const isAdult = (birth: Date) => ageToday(birth) >= ADULT_AGE;

export type SelfService = 'ALLOWED' | 'MINOR' | 'BIRTH_DATE_REQUIRED';

export const selfServiceOf = (birth: Date | null): SelfService =>
  !birth ? 'BIRTH_DATE_REQUIRED' : isAdult(birth) ? 'ALLOWED' : 'MINOR';

const MINOR_MESSAGE = 'Para menores de 18 anos, o cadastro é feito pelo responsável, na secretaria.';

export const minorError = () => new UnprocessableEntityException({ code: 'MINOR', message: MINOR_MESSAGE });

/** A idade vem da ficha, nunca do que a pessoa digitou. */
export function assertSelfService(member: { birthDate: Date | null }): void {
  const code = selfServiceOf(member.birthDate);
  if (code === 'ALLOWED') return;
  throw new ForbiddenException({
    code,
    message: code === 'MINOR' ? MINOR_MESSAGE : 'Falta a data de nascimento no seu cadastro. Fale com a secretaria.',
  });
}

/** Data de nascimento informada pela pessoa: existente, não futura e de 1900 em diante. */
export function parseBirthDate(value: string): Date {
  const d = parseDateOnly(value) as Date;
  if (value < '1900-01-01' || value > todaySaoPaulo()) throw new BadRequestException('Informe uma data de nascimento válida.');
  return d;
}

/** Conta pedidos por CPF sem guardar o número. Trocar o segredo só zera a contagem. */
export function hashCpf(tenantId: string, cpf: string): string {
  const secret = participantSecret();
  if (!secret) throw new UnauthorizedException('Acesso não autorizado');
  return createHmac('sha256', secret).update(`member-area:cpf:${tenantId}:${cpf}`).digest('hex');
}

/** Trava até o fim da transação. Ordem fixa: primeiro a conta, depois o CPF, por último a ficha. */
export async function lockKey(tx: Prisma.TransactionClient, scope: 'user' | 'cpf', tenantId: string, value: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`member-site-${scope}:${tenantId}:${value}`}, 0))`;
}

export async function lockMember(tx: Prisma.TransactionClient, tenantId: string, memberId: string) {
  await tx.$queryRaw`SELECT id FROM members WHERE id = ${memberId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
}

/** `equals` sem diferenciar maiúsculas vira ILIKE: `_` e `%` são válidos em e-mail e precisam de escape. */
export const emailFilter = (email: string) =>
  ({ equals: email.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' }) satisfies Prisma.StringFilter;

export const isUniqueError = (e: unknown): e is Prisma.PrismaClientKnownRequestError =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/** O que se apaga de um pedido de ligação quando ele é decidido ou cancelado. */
export const CLEARED_DECLARATION = { accountEmail: null, declaredName: null, declaredCpf: null, declaredBirth: null };

/**
 * A ficha, ou outra juntada a ela, nasceu de um pagador? O contato dela foi digitado por quem pagou, que pode não
 * ser a pessoa: não serve para ligar sozinho nem para conferir por telefone.
 */
export async function cameFromPayer(tx: Prisma.TransactionClient, tenantId: string, memberId: string): Promise<boolean> {
  const merges = await tx.memberTimelineEvent.findMany({ where: { tenantId, memberId, kind: 'MERGED' }, select: { meta: true } });
  const from = merges.map((e) => ((e.meta ?? {}) as Record<string, unknown>).mergedFrom).filter((x): x is string => typeof x === 'string');
  const created = await tx.auditLog.findFirst({
    where: {
      tenantId,
      entityType: 'FinancialPayerProfile',
      AND: [
        { meta: { path: ['createdFromPayer'], equals: true } },
        { OR: [memberId, ...from].map((id) => ({ meta: { path: ['memberId'], equals: id } })) },
      ],
    },
    select: { id: true },
  });
  return !!created;
}

/** Cancela as correções pendentes da ficha e apaga os valores pedidos. */
export async function cancelPendingChanges(tx: Prisma.TransactionClient, tenantId: string, memberId: string, field?: string) {
  await tx.memberChangeRequest.updateMany({
    where: { tenantId, memberId, status: 'PENDING', ...(field ? { field } : {}) },
    data: { status: 'CANCELED', previousValue: null, requestedValue: null, decidedAt: new Date() },
  });
}
