import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EventRegistrationsService } from './event-registrations.service';
import { EventTicketTypesService } from './event-ticket-types.service';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EVENT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const TICKET = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function eventRow(over: Record<string, unknown> = {}) {
  return {
    id: EVENT,
    published: true,
    date: new Date(Date.UTC(2999, 0, 1)),
    timezone: 'America/Sao_Paulo',
    ...over,
  };
}

function ticketRow(over: Record<string, unknown> = {}) {
  return {
    id: TICKET,
    tenantId: TENANT,
    eventId: EVENT,
    name: 'Gratuito',
    priceCents: 0,
    feeCents: 0,
    quantityTotal: null,
    quantitySold: 0,
    salesOpensAt: null,
    salesClosesAt: null,
    active: true,
    allowGuestRegistration: true,
    maxPerOrder: 10,
    communityLink: 'https://chat.whatsapp.com/abc',
    fieldConfigs: [],
    ...over,
  };
}

type Options = {
  event?: Record<string, unknown> | null;
  ticket?: Record<string, unknown> | null;
  /** Quantos tipos de ingresso o evento tem cadastrados (ativos ou não). */
  ticketTypeCount?: number;
  /** Linhas afetadas pelo UPDATE condicional de estoque (0 = corrida perdida). */
  reserveAffected?: number;
  /** Erro lançado pelo INSERT da inscrição. */
  createError?: Error;
  /** Duração simulada da transação (disco lento), em ms. */
  transactionMs?: number;
};

/** Limite que o Prisma aplica à transação interativa quando nada é passado. */
const PRISMA_DEFAULT_TX_TIMEOUT_MS = 5_000;

function expiredTransactionError() {
  return new Prisma.PrismaClientKnownRequestError(
    'Transaction API error: Transaction already closed',
    { code: 'P2028', clientVersion: 'teste' },
  );
}

function build(options: Options = {}) {
  const event = options.event === undefined ? eventRow() : options.event;
  const ticket = options.ticket === undefined ? ticketRow() : options.ticket;
  const log: string[] = [];
  const created: Array<Record<string, unknown>> = [];
  const stockUpdates: Array<{ sql: string; values: unknown[] }> = [];
  const eventQueries: unknown[] = [];
  const countQueries: unknown[] = [];

  const tx = {
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      log.push('reserva-estoque');
      stockUpdates.push({ sql: strings.join('?'), values });
      return options.reserveAffected ?? 1;
    },
    eventRegistration: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        log.push('cria-inscricao');
        if (options.createError) throw options.createError;
        created.push(data);
        return {
          id: 'reg-1',
          tenantId: TENANT,
          eventId: EVENT,
          name: data.name,
          email: data.email,
          phone: null,
          message: null,
          userId: null,
          createdAt: new Date(),
        };
      },
    },
  };
  const prisma = {
    event: {
      findFirst: async (args: unknown) => {
        eventQueries.push(args);
        return event;
      },
    },
    eventTicketType: {
      findFirst: async () => ticket,
      count: async (args: unknown) => {
        countQueries.push(args);
        return options.ticketTypeCount ?? 0;
      },
    },
    eventRegistration: {
      create: async () => {
        throw new Error('a inscrição deve ser criada dentro da transação');
      },
    },
    $transaction: async (
      fn: (client: typeof tx) => Promise<unknown>,
      txOptions?: { timeout?: number },
    ) => {
      log.push('inicio-transacao');
      const limit = txOptions?.timeout ?? PRISMA_DEFAULT_TX_TIMEOUT_MS;
      if ((options.transactionMs ?? 0) > limit) {
        throw expiredTransactionError();
      }
      const result = await fn(tx);
      log.push('fim-transacao');
      return result;
    },
  };
  const service = new EventRegistrationsService(
    prisma as never,
    new EventTicketTypesService(prisma as never),
  );
  return { service, log, created, stockUpdates, eventQueries, countQueries };
}

const body = { name: 'Maria', email: 'Maria@Exemplo.com' };
const bodyWithTicket = { ...body, ticketTypeId: TICKET };

function rejectsWith(
  type: new (...args: never[]) => Error,
  message: string,
): (err: unknown) => boolean {
  return (err: unknown) => {
    assert.ok(err instanceof type, `esperava ${type.name}, recebeu ${String(err)}`);
    assert.equal(err.message, message);
    return true;
  };
}

test('createForEvent: evento inexistente responde 404', async () => {
  const { service, created } = build({ event: null });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, body),
    rejectsWith(NotFoundException, 'Evento não encontrado'),
  );
  assert.equal(created.length, 0);
});

test('createForEvent: evento não publicado responde 404 (não revela rascunho)', async () => {
  const { service, created, eventQueries } = build({
    event: eventRow({ published: false }),
  });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, body),
    rejectsWith(NotFoundException, 'Evento não encontrado'),
  );
  assert.equal(created.length, 0);
  assert.deepEqual(
    (eventQueries[0] as { where: unknown }).where,
    { id: EVENT, tenantId: TENANT },
  );
});

test('createForEvent: evento passado responde 400', async () => {
  const { service, created } = build({
    event: eventRow({ date: new Date(Date.UTC(2000, 0, 1)) }),
  });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, body),
    rejectsWith(
      BadRequestException,
      'As inscrições para este evento foram encerradas',
    ),
  );
  assert.equal(created.length, 0);
});

test('createForEvent: evento de hoje aceita inscrição às 21h30 de Brasília', async (t) => {
  // 21:30 BRT do dia 22 = 00:30 UTC do dia 23.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-23T00:30:00Z') });
  const { service, created } = build({
    event: eventRow({ date: new Date(Date.UTC(2026, 9, 22)) }),
  });
  await service.createForEvent(TENANT, EVENT, body);
  assert.equal(created.length, 1);
});

test('createForEvent: ingresso pago responde 400', async () => {
  const { service, created, stockUpdates } = build({
    ticket: ticketRow({ priceCents: 1000 }),
  });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(
      BadRequestException,
      'Este ingresso é pago. Use o checkout para comprar.',
    ),
  );
  assert.equal(created.length, 0);
  assert.equal(stockUpdates.length, 0);
});

test('createForEvent: ingresso com só taxa também é pago', async () => {
  const { service } = build({ ticket: ticketRow({ feeCents: 150 }) });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(
      BadRequestException,
      'Este ingresso é pago. Use o checkout para comprar.',
    ),
  );
});

test('createForEvent: ingresso inativo responde 404', async () => {
  const { service, created } = build({ ticket: ticketRow({ active: false }) });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(NotFoundException, 'Tipo de ingresso não encontrado'),
  );
  assert.equal(created.length, 0);
});

test('createForEvent: ingresso com vendas encerradas responde 400', async () => {
  const { service, created } = build({
    ticket: ticketRow({ salesClosesAt: new Date(Date.UTC(2000, 0, 1)) }),
  });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(
      BadRequestException,
      'Este ingresso não está disponível para inscrição',
    ),
  );
  assert.equal(created.length, 0);
});

test('createForEvent: ingresso com vendas ainda não abertas responde 400', async () => {
  const { service } = build({
    ticket: ticketRow({ salesOpensAt: new Date(Date.UTC(2999, 0, 1)) }),
  });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(
      BadRequestException,
      'Este ingresso não está disponível para inscrição',
    ),
  );
});

test('createForEvent: ingresso esgotado responde 409', async () => {
  const { service, created, stockUpdates } = build({
    ticket: ticketRow({ quantityTotal: 10, quantitySold: 10 }),
  });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(ConflictException, 'Ingressos esgotados'),
  );
  assert.equal(created.length, 0);
  assert.equal(stockUpdates.length, 0);
});

test('createForEvent: sucesso com ingresso incrementa quantitySold na mesma transação', async () => {
  const { service, log, created, stockUpdates } = build({
    ticket: ticketRow({ quantityTotal: 10, quantitySold: 9 }),
  });
  const result = await service.createForEvent(TENANT, EVENT, bodyWithTicket);

  assert.deepEqual(log, [
    'inicio-transacao',
    'reserva-estoque',
    'cria-inscricao',
    'fim-transacao',
  ]);
  assert.equal(stockUpdates.length, 1);
  assert.match(stockUpdates[0].sql, /SET quantity_sold = quantity_sold \+ \?/);
  assert.match(stockUpdates[0].sql, /quantity_sold \+ \? <= quantity_total/);
  assert.deepEqual(stockUpdates[0].values, [1, TICKET, TENANT, 1]);
  assert.equal(created.length, 1);
  assert.equal(created[0].email, 'maria@exemplo.com');
  assert.equal(result.communityLink, 'https://chat.whatsapp.com/abc');
});

test('createForEvent: corrida perdida no estoque responde 409 sem criar inscrição', async () => {
  const { service, created } = build({
    ticket: ticketRow({ quantityTotal: 10, quantitySold: 9 }),
    reserveAffected: 0,
  });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(ConflictException, 'Ingressos esgotados'),
  );
  assert.equal(created.length, 0);
});

test('createForEvent: sem ingresso não mexe no estoque', async () => {
  const { service, created, stockUpdates } = build();
  const result = await service.createForEvent(TENANT, EVENT, body);
  assert.equal(created.length, 1);
  assert.equal(stockUpdates.length, 0);
  assert.equal(result.communityLink, null);
});

test('createForEvent: evento com ingressos recusa inscrição sem ingresso no site', async () => {
  for (const ticketTypeId of [undefined, null]) {
    const { service, created, countQueries } = build({ ticketTypeCount: 2 });
    await assert.rejects(
      () => service.createForEvent(TENANT, EVENT, { ...body, ticketTypeId }),
      rejectsWith(
        BadRequestException,
        'Nenhum ingresso foi selecionado. As inscrições podem estar encerradas.',
      ),
    );
    assert.equal(created.length, 0);
    // Conta todos os tipos (inativos, privados e fora da janela também).
    assert.deepEqual(countQueries, [
      { where: { tenantId: TENANT, eventId: EVENT } },
    ]);
  }
});

test('createForEvent (admin): inscreve sem ingresso mesmo em evento com ingressos', async () => {
  const { service, created } = build({ ticketTypeCount: 2 });
  await service.createForEvent(TENANT, EVENT, body, {
    enforcePublicRules: false,
  });
  assert.equal(created.length, 1);
});

test('createForEvent: evento com timezone inválido usa America/Sao_Paulo', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-23T00:30:00Z') });
  const { service, created } = build({
    event: eventRow({
      date: new Date(Date.UTC(2026, 9, 22)),
      timezone: 'Fuso/Invalido',
    }),
  });
  await service.createForEvent(TENANT, EVENT, body);
  assert.equal(created.length, 1);
});

test('createForEvent: o mesmo e-mail pode inscrever várias pessoas', async () => {
  const { service, created, stockUpdates } = build();
  await service.createForEvent(TENANT, EVENT, bodyWithTicket);
  await service.createForEvent(TENANT, EVENT, {
    ...bodyWithTicket,
    name: 'Pedro',
    email: 'maria@exemplo.com',
  });
  assert.deepEqual(
    created.map((c) => [c.name, c.email]),
    [
      ['Maria', 'maria@exemplo.com'],
      ['Pedro', 'maria@exemplo.com'],
    ],
  );
  // Cada inscrição consome a sua própria vaga.
  assert.equal(stockUpdates.length, 2);
});

const FIELD = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const ticketWithQuestion = ticketRow({
  fieldConfigs: [
    {
      fieldId: FIELD,
      enabled: true,
      required: true,
      field: { key: 'idade', label: 'Idade', type: 'TEXT' },
    },
  ],
});

test('createForEvent: grupo vira uma inscrição por pessoa, cada uma com as próprias respostas', async () => {
  const { service, created, stockUpdates } = build({ ticket: ticketWithQuestion });
  const result = await service.createForEvent(TENANT, EVENT, {
    ...bodyWithTicket,
    phone: '27999990000',
    participants: [
      { name: 'Maria', fieldValues: [{ fieldId: FIELD, value: '40' }] },
      { name: 'Pedro', fieldValues: [{ fieldId: FIELD, value: '9' }] },
      { name: '', fieldValues: [{ fieldId: FIELD, value: '7' }] },
    ],
  });

  assert.deepEqual(
    created.map((c) => [c.name, c.email, c.phone, c.fieldValues]),
    [
      ['Maria', 'maria@exemplo.com', '27999990000', { create: [{ fieldId: FIELD, value: '40' }] }],
      ['Pedro', 'maria@exemplo.com', '27999990000', { create: [{ fieldId: FIELD, value: '9' }] }],
      // Nome em branco herda o de quem preencheu.
      ['Maria', 'maria@exemplo.com', '27999990000', { create: [{ fieldId: FIELD, value: '7' }] }],
    ],
  );
  // Uma reserva só, das três vagas, na mesma transação.
  assert.equal(stockUpdates.length, 1);
  assert.deepEqual(stockUpdates[0].values, [3, TICKET, TENANT, 3]);
  assert.equal(result.registrationCount, 3);
});

test('createForEvent: pergunta obrigatória vale para cada pessoa do grupo', async () => {
  const { service, created } = build({ ticket: ticketWithQuestion });
  await assert.rejects(
    () =>
      service.createForEvent(TENANT, EVENT, {
        ...bodyWithTicket,
        participants: [
          { name: 'Maria', fieldValues: [{ fieldId: FIELD, value: '40' }] },
          { name: 'Pedro' },
        ],
      }),
    rejectsWith(BadRequestException, 'Campo obrigatório: Idade'),
  );
  assert.equal(created.length, 0);
});

test('createForEvent: sem vagas para o grupo inteiro não inscreve ninguém', async () => {
  const { service, created } = build({ reserveAffected: 0 });
  await assert.rejects(
    () =>
      service.createForEvent(TENANT, EVENT, {
        ...bodyWithTicket,
        participants: [{ name: 'Maria' }, { name: 'Pedro' }],
      }),
    rejectsWith(ConflictException, 'Não há vagas para todas as pessoas desta inscrição'),
  );
  assert.equal(created.length, 0);
});

test('createForEvent: grupo acima do máximo por inscrição responde 400 no site', async () => {
  const { service, created } = build({ ticket: ticketRow({ maxPerOrder: 2 }) });
  await assert.rejects(
    () =>
      service.createForEvent(TENANT, EVENT, {
        ...bodyWithTicket,
        participants: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
      }),
    rejectsWith(
      BadRequestException,
      'Este ingresso permite no máximo 2 pessoa(s) por inscrição',
    ),
  );
  assert.equal(created.length, 0);
});

/** Rascunho e com data passada: o site recusaria, o painel aceita. */
const closedEvent = eventRow({
  published: false,
  date: new Date(Date.UTC(2000, 0, 1)),
});

test('createForEvent: ingresso só para quem tem conta exige userId no site', async () => {
  const { service, created } = build({
    ticket: ticketRow({ allowGuestRegistration: false }),
  });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(
      BadRequestException,
      'É necessário iniciar sessão para se inscrever neste ingresso',
    ),
  );
  assert.equal(created.length, 0);
});

test('createForEvent: ingresso esgotado só para quem tem conta responde 409 antes de pedir login', async () => {
  const { service, created, stockUpdates } = build({
    ticket: ticketRow({
      allowGuestRegistration: false,
      quantityTotal: 10,
      quantitySold: 10,
    }),
  });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(ConflictException, 'Ingressos esgotados'),
  );
  assert.equal(created.length, 0);
  assert.equal(stockUpdates.length, 0);
});

test('createForEvent (admin): aceita evento com inscrições encerradas', async () => {
  const { service, created, eventQueries } = build({ event: closedEvent });
  const result = await service.createForEvent(TENANT, EVENT, body, {
    enforcePublicRules: false,
  });
  assert.equal(created.length, 1);
  assert.equal(result.eventId, EVENT);
  assert.deepEqual((eventQueries[0] as { where: unknown }).where, {
    id: EVENT,
    tenantId: TENANT,
  });
});

test('createForEvent (admin): ignora janela e preço, mas reserva a vaga na transação', async () => {
  const { service, created, log, stockUpdates } = build({
    event: closedEvent,
    ticket: ticketRow({
      salesClosesAt: new Date(Date.UTC(2000, 0, 1)),
      priceCents: 5000,
      quantityTotal: 10,
      quantitySold: 9,
    }),
  });
  const result = await service.createForEvent(TENANT, EVENT, bodyWithTicket, {
    enforcePublicRules: false,
  });
  assert.equal(created.length, 1);
  assert.deepEqual(log, [
    'inicio-transacao',
    'reserva-estoque',
    'cria-inscricao',
    'fim-transacao',
  ]);
  assert.deepEqual(stockUpdates[0].values, [1, TICKET, TENANT, 1]);
  assert.equal(result.communityLink, 'https://chat.whatsapp.com/abc');
});

test('createForEvent (admin): ingresso esgotado responde 409 (como a emissão no local)', async () => {
  const { service, created, stockUpdates } = build({
    event: closedEvent,
    ticket: ticketRow({ quantityTotal: 10, quantitySold: 10 }),
  });
  await assert.rejects(
    () =>
      service.createForEvent(TENANT, EVENT, bodyWithTicket, {
        enforcePublicRules: false,
      }),
    rejectsWith(ConflictException, 'Ingressos esgotados'),
  );
  assert.equal(created.length, 0);
  assert.equal(stockUpdates.length, 0);
});

test('createForEvent (admin): corrida perdida pela última vaga responde 409', async () => {
  const { service, created } = build({
    event: closedEvent,
    ticket: ticketRow({ quantityTotal: 10, quantitySold: 9 }),
    reserveAffected: 0,
  });
  await assert.rejects(
    () =>
      service.createForEvent(TENANT, EVENT, bodyWithTicket, {
        enforcePublicRules: false,
      }),
    rejectsWith(ConflictException, 'Ingressos esgotados'),
  );
  assert.equal(created.length, 0);
});

test('createForEvent (admin): ingresso só para quem tem conta aceita inscrição sem userId', async () => {
  const { service, created } = build({
    event: closedEvent,
    ticket: ticketRow({ allowGuestRegistration: false }),
  });
  await service.createForEvent(TENANT, EVENT, bodyWithTicket, {
    enforcePublicRules: false,
  });
  assert.equal(created.length, 1);
});

test('createForEvent (admin): evento de outro tenant continua 404', async () => {
  const { service, created } = build({ event: null });
  await assert.rejects(
    () =>
      service.createForEvent(TENANT, EVENT, body, { enforcePublicRules: false }),
    rejectsWith(NotFoundException, 'Evento não encontrado'),
  );
  assert.equal(created.length, 0);
});

test('createForEvent (admin): ingresso inexistente ou inativo continua 404', async () => {
  for (const ticket of [null, ticketRow({ active: false })]) {
    const { service, created } = build({ event: closedEvent, ticket });
    await assert.rejects(
      () =>
        service.createForEvent(TENANT, EVENT, bodyWithTicket, {
          enforcePublicRules: false,
        }),
      rejectsWith(NotFoundException, 'Tipo de ingresso não encontrado'),
    );
    assert.equal(created.length, 0);
  }
});

test('createForEvent (admin): aceita outra inscrição com o mesmo e-mail', async () => {
  const { service, created } = build({ event: closedEvent });
  await service.createForEvent(TENANT, EVENT, body, { enforcePublicRules: false });
  await service.createForEvent(TENANT, EVENT, { ...body, name: 'Pedro' }, {
    enforcePublicRules: false,
  });
  assert.equal(created.length, 2);
});

test('createForEvent: disco lento (transação de 12,3 s, pior caso visto em produção) ainda inscreve', async () => {
  const { service, created, stockUpdates } = build({ transactionMs: 12_300 });
  await service.createForEvent(TENANT, EVENT, bodyWithTicket);
  assert.equal(stockUpdates.length, 1);
  assert.equal(created.length, 1);
});

test('createForEvent: transação expirada responde 503 pedindo para tentar de novo', async () => {
  const { service, created } = build({ transactionMs: 60_000 });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    rejectsWith(
      ServiceUnavailableException,
      'Não foi possível concluir a inscrição agora. Aguarde alguns instantes e tente novamente.',
    ),
  );
  assert.equal(created.length, 0);
});

test('createForEvent: outros erros do banco não viram 503', async () => {
  const createError = new Prisma.PrismaClientKnownRequestError('falha', {
    code: 'P2003',
    clientVersion: 'teste',
  });
  const { service } = build({ createError });
  await assert.rejects(
    () => service.createForEvent(TENANT, EVENT, bodyWithTicket),
    (err: unknown) => err === createError,
  );
});
