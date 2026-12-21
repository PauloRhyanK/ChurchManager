import { Injectable } from '@nestjs/common';

export interface MediaRoutine {
  name: string;
  everyMinutes: number;
  fn: () => Promise<void>;
}

/** Rotinas periódicas da mídia; o worker roda as vencidas a cada ciclo. Nome repetido lança erro. */
@Injectable()
export class MediaRoutineRegistry {
  private readonly routines: MediaRoutine[] = [];

  register(name: string, everyMinutes: number, fn: () => Promise<void>): void {
    if (this.routines.some((r) => r.name === name)) throw new Error(`Rotina de mídia registrada duas vezes: ${name}`);
    this.routines.push({ name, everyMinutes, fn });
  }

  list(): MediaRoutine[] {
    return [...this.routines];
  }
}
