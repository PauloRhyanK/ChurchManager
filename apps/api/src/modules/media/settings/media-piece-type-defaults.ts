import type { Prisma } from '@prisma/client';

/** Pergunta a mais do tipo de peça, guardada em `MediaPieceType.extraQuestions`. */
export type PieceTypeQuestion = {
  key: string;
  label: string;
  type: 'TEXT' | 'NUMBER' | 'SELECT';
  /** Só em `SELECT`. */
  options?: string[];
  required: boolean;
};

/** Um passo da cadeia de aprovação, guardado em `MediaPieceType.approvalChain`. */
export type PieceTypeApprover = {
  type: 'REQUESTER' | 'COORDINATION' | 'USER';
  /** Só em `USER`: alguém da equipe de mídia (`MediaTeamService.has`). */
  userId?: string;
};

export const PIECE_TYPE_QUESTION_TYPES = ['TEXT', 'NUMBER', 'SELECT'] as const;
export const PIECE_TYPE_APPROVER_TYPES = ['REQUESTER', 'COORDINATION', 'USER'] as const;

const REQUESTER_THEN_COORDINATION: readonly PieceTypeApprover[] = [{ type: 'REQUESTER' }, { type: 'COORDINATION' }];
const COORDINATION_ONLY: readonly PieceTypeApprover[] = [{ type: 'COORDINATION' }];

/** Os seis tipos que toda igreja ganha na primeira leitura, nesta ordem (`sortOrder` = posição). */
export const DEFAULT_PIECE_TYPES: ReadonlyArray<{
  name: string;
  minLeadDays: number;
  approvalChain: readonly PieceTypeApprover[];
}> = [
  { name: 'Arte para redes', minLeadDays: 7, approvalChain: REQUESTER_THEN_COORDINATION },
  { name: 'Story', minLeadDays: 5, approvalChain: REQUESTER_THEN_COORDINATION },
  { name: 'Vídeo / reels', minLeadDays: 14, approvalChain: REQUESTER_THEN_COORDINATION },
  { name: 'Slide no telão', minLeadDays: 3, approvalChain: COORDINATION_ONLY },
  { name: 'Impresso', minLeadDays: 15, approvalChain: REQUESTER_THEN_COORDINATION },
  { name: 'Cobertura de foto e vídeo', minLeadDays: 7, approvalChain: REQUESTER_THEN_COORDINATION },
];

/** Linhas de `createMany` dos tipos padrão de uma igreja. */
export function defaultPieceTypesData(tenantId: string): Prisma.MediaPieceTypeCreateManyInput[] {
  return DEFAULT_PIECE_TYPES.map((t, sortOrder) => ({
    tenantId,
    name: t.name,
    minLeadDays: t.minLeadDays,
    approvalChain: t.approvalChain.map((a) => ({ ...a })),
    sortOrder,
  }));
}
