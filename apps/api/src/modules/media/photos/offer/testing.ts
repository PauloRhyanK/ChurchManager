/** Apoio dos testes da oferta: serviços reais no Postgres de teste; Asaas, storage, motor e e-mail falsos. */
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { MediaAlbumStatus, Prisma } from '@prisma/client';
import { MemoryStorage, newChurch, newMember, services, type Church } from '../../../../testing/gestao-db';
import type { AuthUser } from '../../../auth/auth-user';
import { PayerProfilesService } from '../../../financial/payer-profiles.service';
import type { EmailMessage } from '../../../mail/mailer';
import type { ReadySiteIdentity } from '../../../members/site/site-identity';
import { TenantPublicWebOriginService } from '../../../tenants/tenant-public-web-origin.service';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { PhotoSettingsService } from '../photo-settings.service';
import { MediaPhotoNoticesService } from './media-photo-notices.service';
import { MediaPhotoOrdersService } from './media-photo-orders.service';
import { MediaPhotoPackagesService } from './media-photo-packages.service';

export { dbTest } from '../../../../testing/gestao-db';
export const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000);
export const daysAhead = (n: number) => new Date(Date.now() + n * 86_400_000);
/** Data de nascimento de quem tem `age` anos. */
export const bornYearsAgo = (age: number) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), 1));
};

/** Registra o que cada rota pede ao storage, para provar o que sai de um pacote oferecido. */
export class OfferStorage extends MemoryStorage {
  readonly signed: string[] = [];
  readonly downloads: [string, string][] = [];
  privateKeyFor(i: { tenantId: string; folder: string; ext: string }) {
    return `tenants/${i.tenantId}/${i.folder}/${randomUUID()}.${i.ext}`;
  }
  async putPrivateObject(i: { tenantId?: string; folder?: string; ext?: string; key?: string; body: Buffer }) {
    const key = i.key ?? this.privateKeyFor(i as never);
    return super.putPrivateObject({ key, body: i.body });
  }
  async getStableSignedUrl(key: string) {
    this.signed.push(key);
    return `https://storage.exemplo.test/${key}`;
  }
  async getDownloadUrl(key: string, fileName: string) {
    this.downloads.push([key, fileName]);
    return `https://storage.exemplo.test/${key}?download=1`;
  }
  async getPrivateObject(key: string): Promise<Buffer | null> {
    return this.objects.get(key) ?? null;
  }
}

/** Asaas falso: guarda as chamadas; `fail` derruba a próxima chamada daquele nome. */
export class FakeAsaas {
  readonly calls: { name: string; arg: Record<string, unknown> }[] = [];
  readonly fail = new Map<string, number>();
  pixInCreate = true;
  private hit(name: string, arg: Record<string, unknown>) {
    this.calls.push({ name, arg });
    const left = this.fail.get(name) ?? 0;
    if (left > 0) {
      this.fail.set(name, left - 1);
      throw new Error(`Asaas fora do ar (${name})`);
    }
  }
  named(name: string) {
    return this.calls.filter((c) => c.name === name).map((c) => c.arg);
  }
  async createCustomer(arg: Record<string, unknown>) {
    this.hit('createCustomer', arg);
    return { id: `cus_${randomUUID().slice(0, 8)}` };
  }
  async createPayment(arg: Record<string, unknown>) {
    this.hit('createPayment', arg);
    const id = `pay_${randomUUID().slice(0, 12)}`;
    return {
      id,
      billingType: 'PIX',
      value: arg.value,
      status: 'PENDING',
      dueDate: arg.dueDate,
      invoiceUrl: `https://asaas.exemplo.test/i/${id}`,
      ...(this.pixInCreate ? { pixTransaction: { payload: `pix-${id}`, expirationDate: '2027-01-01 23:59:59' } } : {}),
    };
  }
  async getPixQrCode(arg: { paymentId: string }) {
    this.hit('getPixQrCode', arg);
    return { payload: `pix-${arg.paymentId}`, expirationDate: '2027-01-01 23:59:59' };
  }
  async deletePayment(arg: Record<string, unknown>) {
    this.hit('deletePayment', arg);
  }
}

function buildOffer() {
  const c = services();
  const { prisma, audit } = c;
  const storage = new OfferStorage();
  const asaas = new FakeAsaas();
  const mails: EmailMessage[] = [];
  const mailer = { down: false, send: async (m: EmailMessage) => {
    if (mailer.down) throw new Error('e-mail fora do ar');
    mails.push(m);
  } };
  const config = new ConfigService({ ADMIN_WEB_BASE_URL: 'https://painel.exemplo.test' });
  const jobs = new MediaJobsService(prisma);
  const settings = new PhotoSettingsService(prisma, audit, storage as never);
  const origins = new TenantPublicWebOriginService(prisma);
  const credentials = { getDecryptedApiKey: (key: string) => key };
  const notices = new MediaPhotoNoticesService(prisma, jobs, settings, origins, config, mailer);
  const packages = new MediaPhotoPackagesService(prisma, jobs, notices, audit, storage as never, asaas as never, credentials as never);
  const orders = new MediaPhotoOrdersService(prisma, packages, notices, audit, asaas as never, credentials as never, new PayerProfilesService(prisma));
  return { orders, c, prisma, audit, storage, asaas, mails, mailer, config, jobs, settings, origins, credentials, notices, packages };
}
export type Offer = ReturnType<typeof buildOffer>;
export const offerWorld = buildOffer;

/** Identidade do site já em READY, como o `SiteIdentityGuard` a entrega. */
export async function readyIdentity(w: Offer, tenantId: string, memberId: string): Promise<ReadySiteIdentity> {
  const [tenant, member] = await Promise.all([
    w.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
    w.prisma.member.findUniqueOrThrow({
      where: { id: memberId },
      select: { id: true, fullName: true, socialName: true, email: true, cpf: true, birthDate: true, photoKey: true },
    }),
  ]);
  return { tenant, member, siteUserId: randomUUID(), email: 'sessao@exemplo.test', state: 'READY' };
}

let assetNo = 0;
export type OfferChurch = Church & {
  album(data?: Partial<Prisma.MediaAlbumUncheckedCreateInput>): Promise<{ id: string; title: string }>;
  photo(albumId: string, data?: Partial<Prisma.MediaAlbumPhotoUncheckedCreateInput>, asset?: Partial<Prisma.MediaAssetUncheckedCreateInput>): Promise<string>;
  person(data?: Record<string, unknown>): Promise<string>;
  link(albumId: string, photoId: string, memberId: string, status?: 'PENDING' | 'CONFIRMED' | 'REJECTED', source?: 'ENGINE' | 'MANUAL'): Promise<string>;
  consent(memberId: string, purpose: 'PHOTO_SEARCH' | 'COMMUNICATION'): Promise<string>;
  jobs(type: string): Promise<{ id: string; payload: any; runAfter: Date }[]>;
  coordinator: AuthUser;
  photosTeam: AuthUser;
};

export async function offerChurch(w: Offer): Promise<OfferChurch> {
  const ch = await newChurch(w.c);
  const { tenantId } = ch;
  const p = w.prisma;
  await p.tenant.update({ where: { id: tenantId }, data: { asaasApiKey: 'chave-de-teste' } });
  await p.tenantPublicWebOrigin.create({ data: { tenantId, origin: `https://${ch.slug}.exemplo.test` } });
  return {
    ...ch,
    coordinator: ch.user,
    photosTeam: { ...ch.user, role: 'TENANT_USER' as never, permissions: { MEDIA_PHOTOS: 'EDIT' } as never },
    album: (data = {}) =>
      p.mediaAlbum.create({
        data: {
          tenantId, title: 'Culto de domingo', date: new Date('2026-12-14'), status: 'PUBLISHED' as MediaAlbumStatus,
          readyAt: hoursAgo(24), closesAt: daysAhead(30), publishedAt: hoursAgo(1), ...data,
        },
      }),
    photo: async (albumId, data = {}, asset = {}) => {
      assetNo += 1;
      const base = `tenants/${tenantId}/media`;
      const name = String(assetNo).padStart(5, '0');
      const a = await p.mediaAsset.create({
        data: {
          tenantId, title: 'foto', kind: 'PHOTO', source: 'ALBUM', uploadBatchId: albumId, originalName: `IMG_${name}.jpg`, contentType: 'image/jpeg',
          sizeBytes: 1, status: 'ACTIVE', width: 6000, height: 4000,
          storageKey: `${base}/original/${randomUUID()}.jpg`, webKey: `${base}/web/${randomUUID()}.jpg`,
          thumbKey: `${base}/thumb/${randomUUID()}.webp`, watermarkKey: `${base}/watermark/${randomUUID()}.jpg`,
          ...asset,
        },
      });
      return (await p.mediaAlbumPhoto.create({ data: { tenantId, albumId, assetId: a.id, ...data } })).id;
    },
    person: async (data = {}) => {
      const email = `p-${randomUUID().slice(0, 8)}@exemplo.test`;
      return (await newMember(w.c, tenantId, { fullName: 'Ana Souza', email, birthDate: bornYearsAgo(30), ...data })).id;
    },
    link: async (albumId, albumPhotoId, memberId, status = 'CONFIRMED', source = 'MANUAL') =>
      (await p.mediaPersonMatch.create({ data: { tenantId, albumId, albumPhotoId, memberId, status, source } })).id,
    consent: async (memberId, purpose) =>
      (await p.memberConsent.create({
        data: { tenantId, memberId, purpose, termVersion: '1', termText: 'Termo de teste', method: 'IN_PERSON', grantedAt: new Date() },
      })).id,
    jobs: (type) => p.mediaJob.findMany({ where: { tenantId, type }, orderBy: { runAfter: 'asc' }, select: { id: true, payload: true, runAfter: true } }) as never,
  };
}
