/**
 * Fluxo da aprovação pronto para os specs, sobre o mundo em memória. Padrões: demanda `IN_PROGRESS` com um
 * rascunho de um arquivo pronto; cadeia solicitante → coordenação; pedido de "Marcos Silva" sem outro aprovador.
 * Com `sent`, a versão já está enviada com essas etapas.
 */
import type {
  MediaApprovalDecision,
  MediaApprovalStepStatus,
  MediaApproverType,
  MediaAssetStatus,
  MediaTaskStatus,
} from '@prisma/client';
import type { AuditRecordInput } from '../../../audit/audit.service';
import { type Row, savedRequest } from '../../settings/testing';
import { TENANT_A } from '../../tasks/testing';
import { MediaRoutineRegistry } from '../../worker/media-routine.registry';
import { ApprovalFlowService } from '../approval-flow.service';
import type { ChainItem } from '../approval-rules';
import { ApprovalRoutines } from '../approval-routines';
import { approvalWorld, coordination, team } from './approval-world';

export type FlowSeed = {
  taskStatus?: MediaTaskStatus;
  approvalRound?: number;
  chain?: readonly ChainItem[] | null;
  hasRequest?: boolean;
  fileStatuses?: readonly MediaAssetStatus[];
  /** Comentários da etapa aberta. */
  comments?: readonly string[];
  /** Histórico que já existe na demanda. */
  events?: readonly string[];
  sent?: readonly {
    approverType: MediaApproverType;
    approverUserId?: string;
    status: MediaApprovalStepStatus;
    decision?: MediaApprovalDecision;
    dueAt?: Date;
    remindedAt?: Date | null;
  }[];
  settings?: { approvalDueDays?: number; maxRoundsBeforeAlert?: number };
  /** 0: outra pessoa chegou antes na reivindicação da versão ou da etapa. */
  claimCount?: 0 | 1;
  moveFails?: boolean;
};

const [TASK, VERSION, PIECE, REQUEST] = ['t1', 'v1', 'piece-1', 'r1'];

export function makeFlowDeps(seed: FlowSeed = {}) {
  const w = approvalWorld();
  w.setSettings({ approvalDueDays: 2, maxRoundsBeforeAlert: 3, ...seed.settings });
  const chain = seed.chain === undefined ? [{ type: 'REQUESTER' }, { type: 'COORDINATION' }] : seed.chain;
  if (chain) w.add('mediaPieceType', { id: PIECE, name: 'Peça de exemplo', approvalChain: chain });
  if (seed.hasRequest !== false) {
    w.rows.mediaRequest.push(
      savedRequest({ id: REQUEST, tenantId: TENANT_A, requesterName: 'Marcos Silva', requesterPhone: '27999990000', requesterEmail: 'marcos@exemplo.com' }),
    );
  }
  const task = w.task(TASK, {
    status: seed.taskStatus ?? 'IN_PROGRESS',
    approvalRound: seed.approvalRound ?? 0,
    pieceTypeId: chain ? PIECE : null,
    requestId: seed.hasRequest === false ? null : REQUEST,
  });
  for (const kind of seed.events ?? []) w.add('mediaTaskEvent', { taskId: TASK, kind });

  const sentAt = new Date('2026-12-20T12:00:00Z');
  w.add('mediaDeliverable', { id: VERSION, taskId: TASK, version: 1, sentForApprovalAt: seed.sent ? sentAt : null });
  (seed.fileStatuses ?? ['ACTIVE']).forEach((status, i) => {
    w.file(`a${i + 1}`, TASK, { status });
    w.add('mediaDeliverableFile', { id: `f${i + 1}`, deliverableId: VERSION, assetId: `a${i + 1}`, sortOrder: i });
  });
  const steps = (seed.sent ?? []).map((s, i) => {
    const external = s.approverType === 'REQUESTER';
    const token = external && s.status !== 'WAITING' ? w.approvalLinks.issue() : null;
    return w.add('mediaApprovalStep', {
      id: `s${i + 1}`,
      deliverableId: VERSION,
      stepOrder: i + 1,
      approverName: external ? 'Marcos Silva' : s.approverType === 'USER' ? 'Usuário Exemplo' : 'Coordenação',
      approverPhone: external ? '27999990000' : null,
      approverEmail: external ? 'marcos@exemplo.com' : null,
      tokenHash: token?.tokenHash ?? null,
      tokenEnc: token?.tokenEnc ?? null,
      decidedAt: s.status === 'DECIDED' || s.status === 'SKIPPED' ? sentAt : null,
      dueAt: s.status === 'OPEN' ? new Date('2026-12-22T12:00:00Z') : null,
      ...s,
    });
  });
  const open = steps.find((s) => s.status === 'OPEN');
  for (const body of seed.comments ?? []) {
    w.add('mediaAnnotation', { deliverableFileId: 'f1', stepId: open?.id ?? null, authorName: 'Marcos Silva', body });
  }

  const moves: [string, MediaTaskStatus][] = [];
  const systemMove = async (id: string, to: MediaTaskStatus) => {
    moves.push([id, to]);
    if (seed.moveFails) throw new Error('banco fora do ar');
    w.stored(id).status = to;
  };
  Object.assign(w.tasks, { systemMove });

  const notified: string[] = [];
  for (const method of ['stepOpened', 'versionApproved', 'changesRequested', 'overdue', 'roundsAlert'] as const) {
    w.approvalNotifier[method] = async () => void notified.push(method);
  }
  let libraryEntered = 0;
  const { enter } = w.library;
  w.library.enter = async (tx, input) => {
    libraryEntered += 1;
    return enter.call(w.library, tx, input);
  };
  if (seed.claimCount === 0) {
    const nobody = async () => ({ count: 0 });
    Object.assign(w.db.mediaDeliverable, { updateMany: nobody });
    Object.assign(w.db.mediaApprovalStep, { updateMany: nobody });
  }

  const flow = new ApprovalFlowService(
    w.prisma,
    w.access,
    w.view,
    w.approvalLinks,
    w.approvalNotifier,
    w.library,
    w.history,
    w.workflow,
    w.tasks,
    w.auditService,
  );
  const routines = new ApprovalRoutines(w.prisma, new MediaRoutineRegistry(), w.approvalNotifier, w.library);
  return {
    ...w,
    flow,
    routines,
    task,
    ids: { task: TASK, version: VERSION, steps: steps.map((s) => s.id as string) },
    users: { team, coord: coordination },
    calls: {
      moves,
      notified,
      get history() {
        return w.recorded.map((h) => ({ kind: h.kind, actor: h.actor, meta: h.meta as Record<string, unknown> }));
      },
      get audit() {
        return w.audit.map((a: AuditRecordInput) => ({ action: a.action as string, meta: a.meta as Record<string, unknown> }));
      },
      get checklist() {
        return w.rows.mediaTaskChecklistItem.map((i) => i.text as string);
      },
      get libraryEntered() {
        return libraryEntered;
      },
      get writes() {
        return w.db.writes.map((x) => ({ model: x.model as string, data: ((x.args as Row).data ?? {}) as Record<string, unknown> }));
      },
    },
  };
}
