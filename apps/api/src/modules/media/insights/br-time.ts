const TIME_ZONE = 'America/Sao_Paulo';

/** Dia de Brasília, `AAAA-MM-DD`. */
export function brDay(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: TIME_ZONE });
}

/** Mês de Brasília, `AAAA-MM`. */
export function brMonth(d: Date): string {
  return brDay(d).slice(0, 7);
}

/** O instante em que o dia começa em Brasília. */
export function brDayStart(day: string): Date {
  return new Date(`${day}T00:00:00-03:00`);
}
