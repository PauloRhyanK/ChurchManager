import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { MediaApprovalDecision, MediaApprovalStepStatus, MediaApproverType, MediaTaskStatus } from '@prisma/client';
import { inNotifyWindow } from '../tasks/task-due-state';

export type DeliverableState =
  | 'DRAFT'
  | 'IN_APPROVAL'
  | 'APPROVED'
  | 'APPROVED_WITH_NOTES'
  | 'CHANGES_REQUESTED'
  | 'WITHDRAWN'
  | 'SUPERSEDED';

/** Item da cadeia do tipo de peça (`MediaPieceType.approvalChain`). */
export type ChainItem = { type: MediaApproverType; userId?: string };

export type PlannedStep = {
  stepOrder: number;
  approverType: MediaApproverType;
  approverUserId: string | null;
  approverName: string;
  approverPhone: string | null;
  approverEmail: string | null;
};

export type StepLite = {
  id: string;
  stepOrder: number;
  approverType: MediaApproverType;
  approverUserId: string | null;
  status: MediaApprovalStepStatus;
  decision: MediaApprovalDecision | null;
  decidedAt: Date | null;
};

/** Contatos do pedido de origem: quem pediu e, se o briefing indicou, quem aprova. */
export type RequestContacts = {
  requesterName: string;
  requesterPhone: string;
  requesterEmail: string | null;
  approverName: string | null;
  approverPhone: string | null;
  approverEmail: string | null;
};

export type ApprovalFileMedia = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'FILE';

const DAY_MS = 86_400_000;
/** Depois de respondido ou pulado, o link abre só para leitura por estes dias. */
export const LINK_READ_DAYS = 60;
/** Arquivo de versão não aprovada: quanto fica depois de a demanda ser publicada ou cancelada. */
export const UNAPPROVED_KEEP_DAYS = 90;
export const COORDINATION_NAME = 'Coordenação';
const CHECKLIST_TEXT_MAX = 255;

/** Situação da versão: não é coluna, sai das datas, da decisão e de existir versão mais nova enviada. */
export function deliverableState(
  d: { sentForApprovalAt: Date | null; finalDecision: MediaApprovalDecision | null; withdrawnAt: Date | null },
  newerSent: boolean,
): DeliverableState {
  if (!d.sentForApprovalAt) return 'DRAFT';
  if (d.finalDecision) return d.finalDecision;
  if (d.withdrawnAt) return 'WITHDRAWN';
  return newerSent ? 'SUPERSEDED' : 'IN_APPROVAL';
}

const RANK: Record<MediaApprovalDecision, number> = { APPROVED: 0, APPROVED_WITH_NOTES: 1, CHANGES_REQUESTED: 2 };

export function worstDecision(decisions: MediaApprovalDecision[]): MediaApprovalDecision {
  return decisions.reduce<MediaApprovalDecision>((worst, d) => (RANK[d] > RANK[worst] ? d : worst), 'APPROVED');
}

/** A cadeia do tipo de peça vira etapas. `chain` nula (demanda sem tipo) vale só a coordenação. */
export function planSteps(input: {
  chain: ChainItem[] | null;
  request: RequestContacts | null;
  /** Usuários ativos da igreja citados na cadeia. */
  activeUsers: Map<string, { name: string | null; email: string }>;
  /** Contato corrigido no envio; só na etapa do solicitante. Campo ausente vale o do pedido; `null` limpa. */
  override?: { name: string; phone?: string | null; email?: string | null };
}): PlannedStep[] {
  const { request, activeUsers, override } = input;
  const chain: ChainItem[] = input.chain ?? [{ type: 'COORDINATION' }];
  const steps = chain.flatMap((item): Omit<PlannedStep, 'stepOrder'>[] => {
    const none = { approverUserId: null, approverPhone: null, approverEmail: null };
    if (item.type === 'COORDINATION') return [{ ...none, approverType: 'COORDINATION', approverName: COORDINATION_NAME }];
    if (item.type === 'USER') {
      const user = item.userId ? activeUsers.get(item.userId) : undefined;
      if (!user) return [];
      const approverName = user.name?.trim() || user.email;
      return [{ ...none, approverType: 'USER', approverUserId: item.userId!, approverName, approverEmail: user.email }];
    }
    if (!request) return [];
    const named = request.approverName?.trim();
    return [
      {
        ...none,
        approverType: 'REQUESTER',
        approverName: override?.name ?? (named || request.requesterName),
        approverPhone: override?.phone !== undefined ? override.phone : (named ? request.approverPhone : request.requesterPhone),
        approverEmail: override?.email !== undefined ? override.email : (named ? request.approverEmail : request.requesterEmail),
      },
    ];
  });
  return steps.map((step, i) => ({ stepOrder: i + 1, ...step }));
}

/** O que acontece com as outras etapas e com a versão quando a etapa aberta fecha. */
export function closeStep(
  steps: StepLite[],
  stepId: string,
  as: MediaApprovalDecision | 'SKIPPED',
): { openStepId: string | null; skipStepIds: string[]; final: MediaApprovalDecision | null } {
  const rest = steps.filter((s) => s.id !== stepId).sort((a, b) => a.stepOrder - b.stepOrder);
  const waiting = rest.filter((s) => s.status === 'WAITING');
  if (as === 'CHANGES_REQUESTED') return { openStepId: null, skipStepIds: waiting.map((s) => s.id), final: as };
  if (waiting.length > 0) return { openStepId: waiting[0].id, skipStepIds: [], final: null };
  const decided = rest.flatMap((s) => (s.status === 'DECIDED' && s.decision ? [s.decision] : []));
  return { openStepId: null, skipStepIds: [], final: worstDecision(as === 'SKIPPED' ? decided : [...decided, as]) };
}

/** Como a tela mostra o arquivo. O que o navegador não exibe com segurança (SVG incluso) é só para baixar. */
export function fileMedia(contentType: string): ApprovalFileMedia {
  if (['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) return 'IMAGE';
  if (contentType.startsWith('video/')) return 'VIDEO';
  if (contentType.startsWith('audio/')) return 'AUDIO';
  return 'FILE';
}

export function linkAccess(
  step: { status: MediaApprovalStepStatus; decidedAt: Date | null },
  now: Date,
): 'OPEN' | 'READ_ONLY' | 'GONE' {
  if (step.status === 'OPEN') return 'OPEN';
  if (step.decidedAt && now.getTime() - step.decidedAt.getTime() > LINK_READ_DAYS * DAY_MS) return 'GONE';
  return 'READ_ONLY';
}

/** Lembretes só entre 8h (inclusive) e 20h (exclusive) de Brasília: a mesma janela dos avisos do quadro. */
export const isReminderWindow = inNotifyWindow;

/** Itens de checklist do "aprovar com ajuste": um por comentário e, no fim, a observação (D12). */
export function finalAdjustItems(note: string | undefined, comments: string[]): string[] {
  return [...comments, note ?? '']
    .map((text) => text.replace(/\s+/g, ' ').trim())
    .filter((text) => text !== '')
    .map((text) => `Ajuste final: ${text}`.slice(0, CHECKLIST_TEXT_MAX));
}

type PanelViewer = { userId: string; isAdmin: boolean };

const answersInPanel = (step: Pick<StepLite, 'approverUserId'>, viewer: PanelViewer) =>
  viewer.isAdmin || step.approverUserId === viewer.userId;

/** Quem pode responder agora: etapa aberta, com a versão e a demanda em aprovação. Pelo link, só a etapa externa. */
export function canDecide(
  step: StepLite,
  ctx: { taskStatus: MediaTaskStatus; state: DeliverableState },
  viewer: PanelViewer | 'LINK',
): boolean {
  if (step.status !== 'OPEN' || ctx.state !== 'IN_APPROVAL' || ctx.taskStatus !== 'IN_APPROVAL') return false;
  return viewer === 'LINK' ? step.approverType === 'REQUESTER' : answersInPanel(step, viewer);
}

/** Resposta pelo painel: 403 para quem não aprova esta etapa; 400 se "em nome de" não cabe ou está incompleto. */
export function assertPanelDecision(
  step: StepLite,
  viewer: PanelViewer,
  dto: { decision: MediaApprovalDecision; note?: string | null; onBehalf?: boolean },
): void {
  if (!answersInPanel(step, viewer)) throw new ForbiddenException('Você não aprova esta etapa.');
  if (step.approverType !== 'REQUESTER') {
    if (dto.onBehalf) throw new BadRequestException('Só a etapa do solicitante aceita resposta em nome de outra pessoa.');
    return;
  }
  if (!dto.onBehalf || !dto.note?.trim()) {
    throw new BadRequestException('Para responder no lugar do solicitante, confirme e conte como a pessoa respondeu.');
  }
}

/** O que o comentário pode apontar: ponto só em imagem (os dois eixos, de 0 a 1), instante só em vídeo e áudio. */
export function validateAnnotationTarget(
  media: ApprovalFileMedia,
  a: { posX?: number; posY?: number; timeSeconds?: number },
): void {
  const point = a.posX !== undefined || a.posY !== undefined;
  if (point && media !== 'IMAGE') throw new BadRequestException('Só imagem aceita comentário num ponto.');
  if (a.timeSeconds !== undefined && media !== 'VIDEO' && media !== 'AUDIO') {
    throw new BadRequestException('Só vídeo e áudio aceitam comentário num instante.');
  }
  const inside = (n: number | undefined) => n !== undefined && n >= 0 && n <= 1;
  if (point && !(inside(a.posX) && inside(a.posY))) throw new BadRequestException('O ponto precisa ficar dentro da imagem.');
  if (a.timeSeconds !== undefined && !(a.timeSeconds >= 0)) throw new BadRequestException('O instante não pode ser negativo.');
}
