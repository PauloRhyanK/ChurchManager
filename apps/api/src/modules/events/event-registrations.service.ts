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
    // Cada pessoa do envio vira uma inscrição com nome e respostas próprios.
    const participants = (
      dto.participants?.length
        ? dto.participants
        : [{ name: dto.name, fieldValues: dto.fieldValues }]
    ).map((p) => ({
      name: p.name?.trim() || dto.name.trim(),
      fieldValues: p.fieldValues,
    }));

    let ticketTypeId: string | null = null;
    let communityLink: string | null = null;
    let fieldValuesPerParticipant: Array<
      Array<{ fieldId: string; value: string }>
    > = participants.map(() => []);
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
      if (enforcePublicRules && participants.length > ticket.maxPerOrder) {
        throw new BadRequestException(
          `Este ingresso permite no máximo ${ticket.maxPerOrder} pessoa(s) por inscrição`,
        );
      }
      ticketTypeId = ticket.id;
      communityLink = ticket.communityLink;
      const requirements = ticket.fieldConfigs.map((fc) => ({
        fieldId: fc.fieldId,
        key: fc.field.key,
        label: fc.field.label,
        type: fc.field.type,
        enabled: fc.enabled,
        required: fc.required,
      }));
      fieldValuesPerParticipant = participants.map((p) =>
        collectFieldValues(requirements, p.fieldValues),
      );
    }

    // O mesmo e-mail pode ter várias inscrições no evento (ex.: mãe que
    // inscreve os filhos com o próprio e-mail); cada uma consome uma vaga.
    const rows = await this.prisma
      .$transaction(async (tx) => {
        // Mesma reserva atômica do checkout: as inscrições e as vagas entram
        // (ou não) juntas — o grupo inteiro ou ninguém — e quem perde a
        // corrida pelas últimas vagas recebe 409.
        if (ticketTypeId) {
          const reserved = await this.ticketTypes.reserveStock(
            tx,
            tenantId,
            ticketTypeId,
            participants.length,
          );
          if (!reserved) {
            throw new ConflictException(
              participants.length > 1
                ? 'Não há vagas para todas as pessoas desta inscrição'
                : 'Ingressos esgotados',
            );
          }
        }
        const created = [];
        for (const [i, participant] of participants.entries()) {
          const fieldValues = fieldValuesPerParticipant[i];
          created.push(
            await tx.eventRegistration.create({
              data: {
                tenantId,
                eventId,
                name: participant.name,
                email,
                phone: dto.phone ?? null,
                message: dto.message ?? null,
                userId: dto.userId ?? null,
                ...(fieldValues.length > 0
                  ? {
                      fieldValues: {
                        create: fieldValues.map((fv) => ({
                          fieldId: fv.fieldId,
                          value: fv.value,
                        })),
                      },
                    }
                  : {}),
              },
            }),
          );
        }
        return created;
      }, REGISTRATION_TX_OPTIONS)
      .catch((err: unknown) => this.rethrowRegistrationError(err));
    return {
      ...toRegistrationDto(rows[0]),
      communityLink,
      registrationCount: rows.length,
    };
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
