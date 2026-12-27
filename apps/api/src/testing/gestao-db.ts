/**
 * Apoio dos testes de integração da Gestão da igreja (Financeiro, Membros, Escalas e Células).
 * As regras usam SQL direto, índices únicos e transações: um Prisma falso não provaria nada.
 *
 * Roda só com `TEST_DATABASE_URL` (Postgres descartável com o schema aplicado por `prisma db push`);
 * sem ela, os testes são pulados. O CI sobe o banco e define a variável.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { ConfigService } from '@nestjs/config';
import { type AdminUserRole, MemberStatus, PrismaClient } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../modules/auth/auth-user';
import { AuditService } from '../modules/audit/audit.service';
import { CellsCommonService } from '../modules/cells/cells-common.service';
import { CellsConsolidationService } from '../modules/cells/cells-consolidation.service';
import { CellsMeetingsService } from '../modules/cells/cells-meetings.service';
import { CellsOfferingService } from '../modules/cells/cells-offering.service';
import { CellsPlanningService } from '../modules/cells/cells-planning.service';
import { CellsPublicService } from '../modules/cells/cells-public.service';
import { CellsScopeService } from '../modules/cells/cells-scope.service';
import { CellsStructureService } from '../modules/cells/cells-structure.service';
import { CellsSupervisionService } from '../modules/cells/cells-supervision.service';
import { CellsService } from '../modules/cells/cells.service';
import { CryptoService } from '../common/crypto.service';
import { AsaasLedgerBridgeService } from '../modules/ledger/bridge/asaas-ledger-bridge.service';
import { LedgerBudgetService } from '../modules/ledger/budget/ledger-budget.service';
import { LedgerRemittanceService } from '../modules/ledger/budget/ledger-remittance.service';
import { LedgerAccountsService } from '../modules/ledger/core/ledger-accounts.service';
import { LedgerAttachmentsService } from '../modules/ledger/core/ledger-attachments.service';
import { LedgerCatalogService } from '../modules/ledger/core/ledger-catalog.service';
import { LedgerCategoriesService } from '../modules/ledger/core/ledger-categories.service';
import { LedgerEntriesService } from '../modules/ledger/core/ledger-entries.service';
import { LedgerPeriodService } from '../modules/ledger/core/ledger-period.service';
import { LedgerSettingsService } from '../modules/ledger/core/ledger-settings.service';
import { LedgerPayablesService } from '../modules/ledger/payables/ledger-payables.service';
import { LedgerPeriodClosesService } from '../modules/ledger/payables/ledger-period-closes.service';
import { LedgerReconciliationService } from '../modules/ledger/reconciliation/ledger-reconciliation.service';
import { LedgerReportsService } from '../modules/ledger/reports/ledger-reports.service';
import { LedgerCashCountsService } from '../modules/ledger/tithes/ledger-cash-counts.service';
import { LedgerTithesService } from '../modules/ledger/tithes/ledger-tithes.service';
import { MembersDuplicatesService } from '../modules/members/duplicates/members-duplicates.service';
import { MembersFaceService } from '../modules/members/face/members-face.service';
import { MembersConsentsService } from '../modules/members/members-consents.service';
import { MembersFamilyService } from '../modules/members/members-family.service';
import { MembersSettingsService } from '../modules/members/members-settings.service';
import { MembersTimelineService } from '../modules/members/members-timeline.service';
import { MembersService } from '../modules/members/members.service';
import { ScaleAutoService } from '../modules/schedules/scale-auto.service';
import { ScaleCatalogService } from '../modules/schedules/scale-catalog.service';
import { ScaleCheckinService } from '../modules/schedules/scale-checkin.service';
import { ScaleEventsService } from '../modules/schedules/scale-events.service';
import { ScaleGridService } from '../modules/schedules/scale-grid.service';
import { ScaleHealthService } from '../modules/schedules/scale-health.service';
import { ScaleHistoryService } from '../modules/schedules/scale-history.service';
import { ScaleMineService } from '../modules/schedules/scale-mine.service';
import { ScaleNotifyService } from '../modules/schedules/scale-notify.service';
import { ScalePublicService } from '../modules/schedules/scale-public.service';
import { ScaleReportsService } from '../modules/schedules/scale-reports.service';
import { ScaleSettingsService } from '../modules/schedules/scale-settings.service';
import { ScaleSwapsService } from '../modules/schedules/scale-swaps.service';
import { ScaleTeamsService } from '../modules/schedules/scale-teams.service';
import { ScaleTokensService } from '../modules/schedules/scale-tokens.service';
import { ScaleVolunteersService } from '../modules/schedules/scale-volunteers.service';
import { TenantsService } from '../modules/tenants/tenants.service';

const url = process.env.TEST_DATABASE_URL;

/** `test` que só roda com banco de teste. */
export const dbTest: typeof test = (url ? test : test.skip) as typeof test;

/** Storage privado em memória: guarda o que entrou e o que foi apagado. */
export class MemoryStorage {
  readonly objects = new Map<string, Buffer>();
  readonly deleted: string[] = [];
  failDelete = false;
  isConfigured() {
    return true;
  }
  async uploadPrivateFile(i: { tenantId: string; folder: string; body: Buffer }) {
    const key = `${i.tenantId}/${i.folder}/${randomUUID()}`;
    this.objects.set(key, i.body);
    return { key, contentType: 'image/jpeg', size: i.body.length };
  }
  async putPrivateObject(i: { key: string; body: Buffer }) {
    this.objects.set(i.key, i.body);
    return { key: i.key };
  }
  async getSignedUrl(key: string) {
    return `https://exemplo.test/${key}?assinatura=x`;
  }
  async deletePrivateObject(key: string) {
    if (this.failDelete) throw new Error('storage fora do ar');
    this.objects.delete(key);
    this.deleted.push(key);
  }
}

function build() {
  const prisma = new PrismaClient({ datasourceUrl: url, transactionOptions: { maxWait: 20_000, timeout: 60_000 } }) as unknown as PrismaService;
  const storage = new MemoryStorage();
  const priv = storage as never;
  const mails: { to: string; subject: string; html: string; text: string }[] = [];
  const mailer = { send: async (m: (typeof mails)[number]) => void mails.push(m) } as never;
  const config = new ConfigService({ ENCRYPTION_KEY: randomBytes(32).toString('hex'), ADMIN_WEB_BASE_URL: 'http://localhost:5173' });
  const crypto = new CryptoService(config);
  const audit = new AuditService(prisma);

  const period = new LedgerPeriodService(prisma);
  const ledgerSettings = new LedgerSettingsService(prisma, audit);
  const attachments = new LedgerAttachmentsService(prisma, priv, audit);
  const entries = new LedgerEntriesService(prisma, audit, period, ledgerSettings, attachments);
  const accounts = new LedgerAccountsService(prisma, audit);
  const categories = new LedgerCategoriesService(prisma, audit);
  const catalog = new LedgerCatalogService(prisma, audit, accounts, categories);
  const payables = new LedgerPayablesService(prisma, audit, entries);
  const closes = new LedgerPeriodClosesService(prisma, audit, accounts);
  const reconciliation = new LedgerReconciliationService(prisma, accounts, entries, period, audit);
  const budget = new LedgerBudgetService(prisma, audit);
  const remittance = new LedgerRemittanceService(prisma, categories, entries, audit);
  const cashCounts = new LedgerCashCountsService(prisma, entries, audit);
  const tithes = new LedgerTithesService(prisma, entries, ledgerSettings);
  const reports = new LedgerReportsService(prisma, accounts, categories);
  const bridge = new AsaasLedgerBridgeService(prisma, entries, period, ledgerSettings, categories, audit);

  const timeline = new MembersTimelineService(prisma, audit);
  const memberSettings = new MembersSettingsService(prisma, audit);
  const members = new MembersService(prisma, audit, priv, timeline);
  const consents = new MembersConsentsService(prisma, audit, priv, timeline, memberSettings);
  const family = new MembersFamilyService(prisma, audit, timeline);
  const face = new MembersFaceService(prisma, audit, priv, crypto, timeline, memberSettings, members);
  const duplicates = new MembersDuplicatesService(prisma, audit, members, timeline, storage as never);

  const scaleSettings = new ScaleSettingsService(prisma, audit);
  const history = new ScaleHistoryService(prisma);
  const notifier = new ScaleNotifyService(mailer, config);
  const tokens = new ScaleTokensService(prisma);
  const health = new ScaleHealthService(prisma, scaleSettings);
  const volunteers = new ScaleVolunteersService(prisma, audit, scaleSettings);
  const grid = new ScaleGridService(prisma, audit, scaleSettings, history, notifier, tokens, health);
  const mine = new ScaleMineService(prisma, scaleSettings, history, volunteers);
  const swaps = new ScaleSwapsService(prisma, audit, scaleSettings, history, mine, grid, notifier);
  const auto = new ScaleAutoService(prisma, audit, scaleSettings, history);
  const events = new ScaleEventsService(prisma, audit, history);
  const teams = new ScaleTeamsService(prisma, audit, grid);
  const checkin = new ScaleCheckinService(prisma, history, audit);
  const publicScale = new ScalePublicService(prisma, scaleSettings, history);
  const scaleReports = new ScaleReportsService(prisma);
  const scaleCatalog = new ScaleCatalogService(prisma, audit);

  const scope = new CellsScopeService(prisma);
  const common = new CellsCommonService(prisma, priv);
  const structure = new CellsStructureService(prisma, audit, common, priv);
  const cells = new CellsService(prisma, audit, scope, common, structure);
  const planning = new CellsPlanningService(prisma, audit, scope, common);
  const consolidation = new CellsConsolidationService(prisma, audit, scope, common);
  const offering = new CellsOfferingService(prisma, audit, scope, entries, ledgerSettings);
  const meetings = new CellsMeetingsService(prisma, audit, scope, common, cells, members, priv, consolidation, offering, planning);
  const supervision = new CellsSupervisionService(prisma, scope, common, planning);
  const publicCells = new CellsPublicService(prisma, new TenantsService(prisma), common);

  return {
    prisma, storage, mails, audit,
    period, ledgerSettings, entries, accounts, categories, catalog, payables, closes, reconciliation, budget, remittance, cashCounts, tithes, reports, bridge,
    timeline, members, consents, family, face, duplicates,
    scaleSettings, notifier, tokens, health, volunteers, grid, mine, swaps, auto, events, teams, checkin, publicScale, scaleReports, scaleCatalog,
    scope, structure, cells, planning, consolidation, offering, meetings, supervision, publicCells,
  };
}

export type Ctx = ReturnType<typeof build>;
let ctx: Ctx | null = null;

/** Serviços reais ligados ao banco de teste (um conjunto por arquivo). */
export function services(): Ctx {
  if (!ctx) {
    ctx = build();
    const { prisma } = ctx;
    test.after(async () => prisma.$disconnect());
  }
  return ctx;
}

export interface Church {
  tenantId: string;
  slug: string;
  /** Usuário administrador do painel. */
  userId: string;
  user: AuthUser;
}

export async function newUser(c: Ctx, tenantId: string, slug: string, opts: { role?: AdminUserRole; memberId?: string } = {}): Promise<AuthUser> {
  const email = `u-${randomUUID()}@exemplo.test`;
  const role = opts.role ?? 'TENANT_ADMIN';
  const u = await c.prisma.adminUser.create({ data: { tenantId, email, name: 'Pessoa Fictícia', role, memberId: opts.memberId ?? null } });
  return { userId: u.id, tenantId, tenantSlug: slug, email, role, status: 'ACTIVE', permissions: {} as never };
}

/** Uma igreja nova e vazia por teste: os testes rodam em paralelo no mesmo banco. */
export async function newChurch(c: Ctx = services()): Promise<Church> {
  const slug = `igreja-${randomUUID().slice(0, 13)}`;
  const t = await c.prisma.tenant.create({ data: { name: 'Igreja Exemplo', slug } });
  const user = await newUser(c, t.id, slug);
  return { tenantId: t.id, slug, userId: user.userId, user };
}

let n = 0;
export async function newMember(c: Ctx, tenantId: string, data: Record<string, unknown> = {}) {
  n += 1;
  return c.prisma.member.create({
    data: { tenantId, fullName: `Pessoa ${String(n).padStart(3, '0')}`, status: MemberStatus.MEMBER, ...data },
  });
}
