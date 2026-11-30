import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EventTicketType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEventRegistrationDto } from './dto/create-event-registration.dto';
import {
  safeTimeZone,
  startOfTodayInTimeZone,
  toRegistrationDto,
} from './event-format.util';
import { collectFieldValues } from './event-field-validation.util';
import { isTicketTypeInSalesWindow, isTicketTypeSoldOut } from './event-stock.util';
import { EventTicketTypesService } from './event-ticket-types.service';

/**
 * O disco da VPS trava por segundos e transações de só dois comandos já levaram
 * 12 s, acima do padrão do Prisma (2 s para começar, 5 s para terminar).
 */
const REGISTRATION_TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

export type CreateRegistrationOptions = {
  /**
   * `true` (padrão, site público): evento publicado e não passado; ingresso em
   * janela de venda, gratuito e, se exigir conta, com `userId`.
   * `false` (check-in no painel): pula essas regras (a equipa inscreve no
   * local). Nos dois modos: evento e ingresso ativo do tenant, vaga reservada
   * na mesma transação (409 se esgotado) e 409 para e-mail duplicado.
   */
  enforcePublicRules?: boolean;
};

@Injectable()
export class EventRegistrationsService {
  private readonly logger = new Logger(EventRegistrationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ticketTypes: EventTicketTypesService,
  ) {}

  async listAllForTenant(tenantId: string) {
    const rows = await this.prisma.eventRegistration.findMany({
      where: { tenantId },
      include: {
        event: { select: { title: true, date: true, tag: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) =>
      toRegistrationDto(row, row.event),
    );
  }

  async listForEvent(tenantId: string, eventId: string) {
    await this.assertEventBelongsToTenant(tenantId, eventId);
    const rows = await this.prisma.eventRegistration.findMany({
      where: { tenantId, eventId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => toRegistrationDto(row));
  }

  async createForEvent(
    tenantId: string,
    eventId: string,
    dto: CreateEventRegistrationDto,
    { enforcePublicRules = true }: CreateRegistrationOptions = {},
  ) {
    if (enforcePublicRules) {
      await this.getRegistrableEvent(tenantId, eventId);
    } else {
      await this.assertEventBelongsToTenant(tenantId, eventId);
    }

    const email = dto.email.trim().toLowerCase();

    // Sem este bloqueio, o site cai no formulário simples quando nenhum
    // ingresso está à venda e a janela de venda deixa de valer.
    if (enforcePublicRules && !dto.ticketTypeId) {
      await this.assertEventHasNoTicketTypes(tenantId, eventId);
    }

    // Ingresso opcional só no painel e em evento sem ingressos. Se vier: tem de
    // existir, estar ativo e ter vaga; no site, também em janela, gratuito e com
    // login quando exigido. Valida campos e devolve o link de comunidade.
    let ticketTypeId: string | null = null;
    let communityLink: string | null = null;
    let fieldValuesToPersist: Array<{ fieldId: string; value: string }> = [];
    if (dto.ticketTypeId) {
      const ticket = await this.prisma.eventTicketType.findFirst({
        where: { id: dto.ticketTypeId, tenantId, eventId },
        include: { fieldConfigs: { include: { field: true } } },
      });
      if (!ticket || !ticket.active) {
        throw new NotFoundException('Tipo de ingresso não encontrado');
      }
      if (enforcePublicRules) {
        this.assertTicketOpenForPublicRegistration(ticket);
      }
      // Esgotado antes do login: não pedir sessão para um ingresso sem vagas.
      if (isTicketTypeSoldOut(ticket)) {
        throw new ConflictException('Ingressos esgotados');
      }
      if (enforcePublicRules && !ticket.allowGuestRegistration && !dto.userId) {
        throw new BadRequestException(
          'É necessário iniciar sessão para se inscrever neste ingresso',
        );
      }
      ticketTypeId = ticket.id;
      communityLink = ticket.communityLink;
      fieldValuesToPersist = collectFieldValues(
        ticket.fieldConfigs.map((fc) => ({
          fieldId: fc.fieldId,
          key: fc.field.key,
          label: fc.field.label,
          type: fc.field.type,
          enabled: fc.enabled,
          required: fc.required,
        })),
        dto.fieldValues,
      );
    }

    // O mesmo e-mail pode ter várias inscrições no evento (ex.: mãe que
    // inscreve os filhos com o próprio e-mail); cada uma consome uma vaga.
    const row = await this.prisma
      .$transaction(async (tx) => {
        // Mesma reserva atômica do checkout: a inscrição e a vaga entram (ou
        // não) juntas, e quem perde a corrida pela última vaga recebe 409.
        if (ticketTypeId) {
          const reserved = await this.ticketTypes.reserveStock(
            tx,
            tenantId,
            ticketTypeId,
            1,
          );
          if (!reserved) {
            throw new ConflictException('Ingressos esgotados');
          }
        }
        return tx.eventRegistration.create({
          data: {
            tenantId,
            eventId,
            name: dto.name.trim(),
            email,
            phone: dto.phone ?? null,
            message: dto.message ?? null,
            userId: dto.userId ?? null,
            ...(fieldValuesToPersist.length > 0
              ? {
                  fieldValues: {
                    create: fieldValuesToPersist.map((fv) => ({
                      fieldId: fv.fieldId,
                      value: fv.value,
                    })),
                  },
                }
              : {}),
          },
        });
      }, REGISTRATION_TX_OPTIONS)
      .catch((err: unknown) => this.rethrowRegistrationError(err));
    return { ...toRegistrationDto(row), communityLink };
  }

  /**
   * Transação expirada (P2028) é desfeita por inteiro, sem vaga reservada nem
   * inscrição gravada: dá para pedir ao participante que tente de novo.
   */
  private rethrowRegistrationError(err: unknown): never {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2028'
    ) {
      this.logger.error(`Transação da inscrição expirou: ${err.message}`);
      throw new ServiceUnavailableException(
        'Não foi possível concluir a inscrição agora. Aguarde alguns instantes e tente novamente.',
      );
    }
    throw err;
  }

  async findExistingRegistration(
    tenantId: string,
    eventId: string,
    email: string,
    userId?: string | null,
  ) {
    const normalizedEmail = email.trim().toLowerCase();
    return this.prisma.eventRegistration.findFirst({
      where: {
        tenantId,
        eventId,
        OR: [
          { email: normalizedEmail },
          ...(userId ? [{ userId }] : []),
        ],
      },
    });
  }

  async listForParticipant(
    tenantId: string,
    email: string,
    userId?: string | null,
  ) {
    const normalizedEmail = email.trim().toLowerCase();
    const rows = await this.prisma.eventRegistration.findMany({
      where: {
        tenantId,
        OR: [
          { email: normalizedEmail },
          ...(userId ? [{ userId }] : []),
        ],
      },
      include: {
        event: { select: { title: true, date: true, tag: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => toRegistrationDto(row, row.event));
  }

  /**
   * Evento aberto a inscrições: publicado (rascunho responde 404, sem revelar
   * que existe) e com data a partir de hoje no fuso do evento.
   */
  private async getRegistrableEvent(tenantId: string, eventId: string) {
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, tenantId },
      select: { id: true, published: true, date: true, timezone: true },
    });
    if (!event || !event.published) {
      throw new NotFoundException('Evento não encontrado');
    }
    const today = startOfTodayInTimeZone(safeTimeZone(event.timezone));
    if (event.date < today) {
      throw new BadRequestException(
        'As inscrições para este evento foram encerradas',
      );
    }
    return event;
  }

  /** Conta todos os tipos: inativos, privados e fora da janela também. */
  private async assertEventHasNoTicketTypes(tenantId: string, eventId: string) {
    const ticketTypes = await this.prisma.eventTicketType.count({
      where: { tenantId, eventId },
    });
    if (ticketTypes > 0) {
      throw new BadRequestException(
        'Nenhum ingresso foi selecionado. As inscrições podem estar encerradas.',
      );
    }
  }

  /**
   * Regras só do site para inscrição com ingresso: em janela de venda,
   * gratuito e, se o ingresso exigir conta, com `userId`.
   */
  private assertTicketOpenForPublicRegistration(
    ticket: Pick<
      EventTicketType,
      'salesOpensAt' | 'salesClosesAt' | 'priceCents' | 'feeCents'
    >,
  ) {
    if (!isTicketTypeInSalesWindow(ticket)) {
      throw new BadRequestException(
        'Este ingresso não está disponível para inscrição',
      );
    }
    if (ticket.priceCents + ticket.feeCents > 0) {
      throw new BadRequestException(
        'Este ingresso é pago. Use o checkout para comprar.',
      );
    }
  }

  private async assertEventBelongsToTenant(tenantId: string, eventId: string) {
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, tenantId },
      select: { id: true },
    });
    if (!event) {
      throw new NotFoundException('Evento não encontrado');
    }
  }
}
