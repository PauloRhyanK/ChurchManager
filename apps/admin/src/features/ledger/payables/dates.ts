/** Datas "AAAA-MM-DD" sem fuso: tudo em UTC para não deslocar o dia. */
const parse = (d: string) => new Date(`${d}T00:00:00.000Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);

export function addDaysStr(d: string, n: number): string {
  return fmt(new Date(parse(d).getTime() + n * 86_400_000));
}

/** Segunda-feira da semana da data. */
export function weekStart(d: string): string {
  const dow = (parse(d).getUTCDay() + 6) % 7;
  return addDaysStr(d, -dow);
}

export function monthBoundsStr(year: number, month: number): { from: string; to: string } {
  return { from: fmt(new Date(Date.UTC(year, month - 1, 1))), to: fmt(new Date(Date.UTC(year, month, 0))) };
}

export const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const MONTH_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
