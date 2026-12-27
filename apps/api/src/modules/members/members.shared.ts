import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dateOnlyToString } from './dto/dto-helpers';

export const MODULE = 'members';
export const PHOTO_FOLDER = 'members/photos';

export type Actor = { id: string };

/** Autor registrado quando é a própria pessoa quem age, pela conta do site. */
export const SITE_ACTOR = { name: 'Membro, pelo site' };

export const STATUS_LABEL: Record<string, string> = {
  VISITOR: 'Visitante',
  ATTENDEE: 'Congregado',
  MEMBER: 'Membro',
  INACTIVE: 'Inativo',
  REMOVED: 'Desligado',
  DECEASED: 'Falecido',
};

export const ADMISSION_LABEL: Record<string, string> = {
  BAPTISM: 'Batismo',
  TRANSFER: 'Transferência',
  ACCLAMATION: 'Aclamação',
  PROFESSION_OF_FAITH: 'Profissão de fé',
  RECONCILIATION: 'Reconciliação',
};

export const PURPOSE_LABEL: Record<string, string> = {
  REGISTRATION: 'Cadastro',
  IMAGE: 'Uso de imagem',
  BIOMETRICS: 'Dados faciais',
  COMMUNICATION: 'Comunicação',
};

/** Erro de CPF repetido (índice único `[tenantId, cpf]`) em mensagem de tela. */
export function rethrowUnique(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    const target = JSON.stringify(error.meta?.target ?? '');
    if (target.includes('cpf')) {
      throw new ConflictException('Já existe uma pessoa com este CPF.');
    }
    throw new ConflictException('Já existe um registro igual.');
  }
  throw error;
}

export function parseDateOnly(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`Data inválida: ${value}`);
  }
  return d;
}

export { dateOnlyToString };

/** Mínimo da pessoa em listas e vínculos (sem dado sensível). */
export const personSelect = {
  id: true,
  fullName: true,
  socialName: true,
  status: true,
  photoKey: true,
} satisfies Prisma.MemberSelect;
