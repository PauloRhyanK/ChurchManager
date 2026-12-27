import { Injectable } from '@nestjs/common';
import { LedgerTithesService } from '../../ledger/tithes/ledger-tithes.service';
import type { ReadySiteIdentity } from './site-identity';
import { assertSelfService, todaySaoPaulo } from './site-rules';

/** Contribuições da própria pessoa. Os números vêm do livro-caixa; aqui só se escolhe o que sai. */
@Injectable()
export class SiteContributionsService {
  constructor(private readonly tithes: LedgerTithesService) {}

  async list(who: ReadySiteIdentity, q: { year?: number; page: number; pageSize: number }) {
    assertSelfService(who.member);
    const all = await this.tithes.ownContributions(who.tenant.id, who.member.id);
    const year = q.year ?? Number(todaySaoPaulo().slice(0, 4));
    const yearOf = (date: string) => Number(date.slice(0, 4));
    const rows = all.filter((r) => yearOf(r.date) === year);
    const byCategory = new Map<string, number>();
    for (const r of rows) byCategory.set(r.categoryName, (byCategory.get(r.categoryName) ?? 0) + r.amountCents);
    const start = (q.page - 1) * q.pageSize;
    return {
      year,
      years: [...new Set(all.map((r) => yearOf(r.date)))].sort((a, b) => b - a),
      totalCents: rows.reduce((sum, r) => sum + r.amountCents, 0),
      byCategory: [...byCategory].map(([categoryName, totalCents]) => ({ categoryName, totalCents })).sort((a, b) => b.totalCents - a.totalCents),
      items: rows.slice(start, start + q.pageSize),
      total: rows.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  /** O mesmo informe que a tesouraria emite, sem a descrição dos lançamentos. */
  async statement(who: ReadySiteIdentity, year: number) {
    assertSelfService(who.member);
    const s = await this.tithes.statement(who.tenant.id, who.member.id, year);
    const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, totalCents: 0 }));
    for (const e of s.entries) months[Number(e.date.slice(5, 7)) - 1].totalCents += e.amountCents;
    return {
      year: s.year,
      church: s.church,
      memberName: s.member.name,
      cpfMasked: s.member.cpfMasked,
      totalCents: s.totalCents,
      byCategory: s.byCategory,
      months,
      issuedAt: s.issuedAt,
    };
  }
}
