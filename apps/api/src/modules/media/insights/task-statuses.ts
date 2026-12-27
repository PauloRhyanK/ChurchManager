import type { MediaTaskStatus } from '@prisma/client';
import { DUE_STATUSES } from '../tasks/task-due-state';

/** Demanda aberta: nem publicada nem cancelada. */
export const OPEN_STATUSES: MediaTaskStatus[] = [...DUE_STATUSES, 'APPROVED'];
