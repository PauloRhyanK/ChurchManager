# Área do membro: contrato da API para o site

Tudo o que o servidor do site precisa para construir a Área do membro. A API não conhece as telas do site.

## 1. Regras gerais

- **Base:** `{API}/api/public/tenants/{slug}/member-area`
- **Só servidor.** O navegador nunca chama estas rotas nem recebe o segredo ou os cabeçalhos abaixo. O site cria as próprias rotas (ex.: `/api/membros/...`), valida a sessão e repassa.
- **Respostas e corpos:** JSON. Datas sem hora: `AAAA-MM-DD`. Instantes: ISO 8601 em UTC. Dinheiro: centavos, inteiro.
- **Cache:** toda resposta depois da identificação vem com `Cache-Control: private, no-store`. O site também não pode guardar (`cache: "no-store"` no `fetch`, rota dinâmica).
- **Campo desconhecido** no corpo ou na consulta responde 400. Envie só o que está aqui.
- **Nenhuma rota recebe id de ficha.** A ficha vem da conta. Não existe forma de pedir dados de outra pessoa.

### Cabeçalhos, em todas as chamadas

| Cabeçalho | Valor |
|---|---|
| `x-participant-secret` | O segredo de `PUBLIC_PARTICIPANT_API_SECRET` da API (o mesmo já usado em `/registrations/mine`) |
| `x-site-user-id` | UUID da conta no site |
| `x-site-user-email` | E-mail da conta |
| `x-site-email-verified` | `true` ou `false`, em minúsculas |

Os três últimos saem **da conta relida no provedor de identidade a cada chamada**, nunca do corpo, da URL ou de um cookie que o navegador possa alterar. `x-site-email-verified: true` só quando a própria pessoa confirmou o endereço atual: trocar de e-mail volta para `false` até confirmar de novo. A API confia nesse valor para ligar contas.

O IP do visitante não precisa ser repassado: os limites contam por conta.

### Erros

```json
{ "code": "ALREADY_LINKED", "message": "Sua conta já está ligada a um cadastro." }
```

Decida pelo `code` ou `state`, nunca pelo texto. `message` está em pt-BR e pode ser mostrada, **menos** em 400, 401, 429 sem `code` e 5xx: nesses, use um texto do site.

| HTTP | Quando |
|---|---|
| 400 | Cabeçalho ou campo inválido. `message` é texto ou lista de textos |
| 401 | Segredo errado, ou API sem segredo configurado (em qualquer ambiente) |
| 403 `{ state, message }` | A conta não está em `READY` (seção 2) |
| 403 `{ code, message }` | `MINOR` ou `BIRTH_DATE_REQUIRED` (seção 2) |
| 404 | Igreja inexistente, ou item que não é desta pessoa |
| 409, 422 | Ver cada rota |
| 429 | Limite. Sem `code`: limite de chamadas. Com `code: "TOO_MANY_REQUESTS"`: limite de pedidos de ligação |
| 503 `NOT_COMPLETED` | Só ao retirar consentimento |

### Limites por conta

| Rotas | Limite |
|---|---|
| Todas as leituras, somadas | 120 por minuto |
| `PATCH /me/contact` | 10 por hora |
| `POST /me/change-requests` | 10 por dia |
| `DELETE /me/change-requests/:id` | 30 por hora |
| Dar e retirar consentimento, somados | 20 por hora |
| Pedir e cancelar ligação, somados | 20 por hora, além do limite de pedidos da seção 3 |

## 2. `GET /me`: por onde toda tela começa

```json
{
  "state": "READY",
  "link": { "status": "LINKED", "requestedAt": null },
  "member": { "displayName": "Ana", "selfService": "ALLOWED" }
}
```

`state` manda na tela:

| `state` | `link.status` | O que mostrar | O que funciona |
|---|---|---|---|
| `EMAIL_NOT_VERIFIED` | `NONE` | Confirmar o e-mail | Só `GET /me` |
| `NO_PROFILE` | `NONE` | Formulário de ligação | Ligação e inscrições pelo e-mail |
| `NO_PROFILE` | `PENDING` (com `requestedAt`) | "Seu pedido está em conferência" e "Cancelar pedido" | Cancelar e inscrições pelo e-mail |
| `NO_PROFILE` | `REJECTED` (com `requestedAt`) | "Não conseguimos confirmar seu cadastro. Procure a secretaria." e "Pedir de novo" | Ligação e inscrições pelo e-mail |
| `AMBIGUOUS_PROFILE` | `LINKED` | "Procure a secretaria" (ficha arquivada) | Inscrições pelo e-mail |
| `READY` | `LINKED` | Área completa, conforme `selfService` | Tudo |

`member` só existe em `READY`; nos outros é `null`. A API nunca diz o motivo de uma recusa: não prometa um.

`selfService`:

| Valor | Efeito |
|---|---|
| `ALLOWED` | Tudo liberado |
| `MINOR` | Menor de 18 pela ficha. Só `GET /me` e inscrições; o resto responde 403 com `code: "MINOR"` |
| `BIRTH_DATE_REQUIRED` | Ficha sem nascimento. Igual, com `code: "BIRTH_DATE_REQUIRED"`: "Fale com a secretaria" |

O estado pode mudar entre duas chamadas (a equipe desliga a conta, por exemplo). Ao receber 403 com `state`, releia `GET /me` e mostre a tela daquele estado.

## 3. Ligar a conta ao cadastro

### `POST /me/link`

```json
{ "fullName": "Ana de Teste", "cpf": "529.982.247-25", "birthDate": "1990-05-10" }
```

`cpf` com ou sem pontuação. `fullName` de 2 a 255 caracteres.

**200** `{ "status": "LINKED" }` ou `{ "status": "PENDING" }`.

- `LINKED`: a conta já está ligada. Releia `GET /me` e abra a área.
- `PENDING`: a equipe da igreja vai conferir. A resposta é a mesma se o CPF não existe, se um dado não bate ou se a ligação automática está desligada. **Não tente adivinhar nem insinuar o motivo**: diga só que o pedido foi recebido e que a pessoa será avisada por e-mail.

| Erro | Quando |
|---|---|
| 400 | CPF ou data inválidos, nome curto |
| 403 `state: "EMAIL_NOT_VERIFIED"` | E-mail não confirmado |
| 409 `ALREADY_LINKED` | A conta já tem ficha |
| 409 `REQUEST_PENDING` | Já há pedido em conferência |
| 422 `MINOR` | A data informada é de menor de 18 anos. Nada foi gravado |
| 429 `TOO_MANY_REQUESTS` | 3 pedidos em 24 h ou 10 em 30 dias, contando cancelados e recusados |

A API manda os e-mails de conta ligada e de pedido recusado. O site não manda nenhum.

O site não deve guardar nem registrar em log o CPF e a data informados.

### `DELETE /me/link`

Cancela o pedido em conferência. **204** sem corpo; **404** se não há pedido pendente. Não desliga conta já ligada: isso só a equipe faz.

## 4. Meus dados

Exigem `READY` e `selfService: "ALLOWED"`.

### `GET /me/profile`

```json
{
  "fullName": "Ana de Teste",
  "socialName": null,
  "email": "ana@exemplo.org",
  "phone": "27900000000",
  "birthDate": "1990-05-10",
  "cpfMasked": "***.982.247-**",
  "address": {
    "zipCode": "29000000", "street": "Rua Teste", "streetNumber": "1", "complement": null,
    "district": null, "city": "Vitória", "state": "ES"
  },
  "church": {
    "statusLabel": "Membro", "titleName": null, "branchName": null, "registrationNumber": 12,
    "membershipDate": null, "waterBaptismDate": "2015-08-02"
  },
  "changeRequests": [
    {
      "id": "7f0c0f5e-0000-4000-8000-000000000001", "field": "cpf", "status": "REJECTED",
      "message": "Traga um documento à secretaria.",
      "createdAt": "2026-12-27T12:00:00.000Z", "decidedAt": "2026-12-27T15:00:00.000Z"
    }
  ]
}
```

- `email`, `phone`, `cpfMasked`, `socialName`, todo `address` e, em `church`, tudo menos `statusLabel` podem ser `null`. `email` é o da ficha e pode ser diferente do e-mail da conta.
- `phone` e `zipCode` vêm só com dígitos.
- `changeRequests`, do mais novo ao mais antigo: `PENDING`, e `APPROVED`/`REJECTED` decididos nos últimos 30 dias. Só com a conta atual. `message` só em `REJECTED`: é texto escrito pela equipe para a pessoa; mostre como texto, nunca como HTML. O valor pedido não volta.

### `PATCH /me/contact`

Muda na hora. Mande `phone`, `address` ou os dois; ausente não muda.

```json
{
  "phone": "(27) 90000-0000",
  "address": {
    "zipCode": "29000-000", "street": "Rua Teste", "streetNumber": "1", "complement": null,
    "district": null, "city": "Vitória", "state": "ES"
  }
}
```

- `phone: null` (ou `""`) apaga o telefone. Texto sem dígitos responde 400. Até 20 dígitos.
- `address` troca o endereço inteiro: **as sete chaves são obrigatórias**, com `null` nas vazias. CEP com 8 dígitos e UF com 2 letras, quando não nulos. Máximos: rua 255; número 20; complemento, bairro e cidade 120.

**200** com o perfil completo, igual ao do `GET`. **400** se nenhum dos dois vier.

### `POST /me/change-requests`

Os outros dados passam pela equipe.

```json
{ "field": "birthDate", "value": "1990-05-12" }
```

`field`: `fullName`, `socialName`, `email`, `birthDate` ou `cpf`. `value` é sempre texto; só `socialName` aceita `null` (apagar).

**201** `{ "id": "…", "field": "birthDate", "status": "PENDING", "createdAt": "…" }`. Um pedido novo para o mesmo campo substitui o que estava pendente.

| Erro | Quando |
|---|---|
| 400 | Valor inválido para o campo |
| 409 `NO_CHANGE` | Igual ao que já está na ficha |
| 422 `MINOR` | Nascimento que daria menos de 18 anos |

Mudar o e-mail da ficha não muda o e-mail da conta no site, nem o contrário.

### `DELETE /me/change-requests/:id`

**204**. **404** se não é desta pessoa; **409** `ALREADY_DECIDED` se já foi decidido.

## 5. Contribuições

Exigem `READY` e `selfService: "ALLOWED"`.

### `GET /me/contributions?year=2026&page=1&pageSize=20`

Todos opcionais: ano atual, página 1, 20 por página (máximo 50).

```json
{
  "year": 2026,
  "years": [2026, 2025],
  "totalCents": 15000,
  "byCategory": [{ "categoryName": "Dízimos", "totalCents": 10000 }, { "categoryName": "Missões", "totalCents": 5000 }],
  "items": [
    { "id": "…", "date": "2026-12-06", "categoryName": "Dízimos", "paymentMethod": "PIX", "amountCents": 10000 }
  ],
  "total": 2, "page": 1, "pageSize": 20
}
```

- `totalCents` e `byCategory` são do ano inteiro, não da página. `years` são os anos com contribuição e pode ser `[]`: inclua o ano atual no seletor por conta própria.
- `date` é a data de competência. Itens do mais novo ao mais antigo.
- `paymentMethod`: `CASH`, `PIX`, `CREDIT_CARD`, `DEBIT_CARD`, `BOLETO`, `BANK_TRANSFER`, `CHECK`, `OTHER` ou `null`.
- Entram dízimos, ofertas, missões, campanhas, doações e cotas pagos. Ficam de fora eventos, estornados e o que não está identificado com a pessoa. Mostre: "Faltou alguma contribuição? Fale com a tesouraria."

### `GET /me/contributions/statement?year=2026`

`year` obrigatório. É o mesmo informe que a tesouraria emite, para imprimir.

```json
{
  "year": 2026,
  "church": { "name": "Igreja Exemplo", "document": null, "address": null, "phone": null, "email": null },
  "memberName": "Ana de Teste",
  "cpfMasked": "***.982.247-**",
  "totalCents": 10000,
  "byCategory": [{ "categoryName": "Dízimos", "totalCents": 10000 }],
  "months": [{ "month": 1, "totalCents": 0 }],
  "issuedAt": "2026-12-27T12:00:00.000Z"
}
```

`months` tem sempre 12 itens, de 1 a 12. Ano sem contribuição: 200 com zeros.

**O total pode ser menor que o da lista.** O informe segue a regra da tesouraria (dízimos e ofertas já identificados na ficha); a lista também traz missões, campanhas, doações, cotas e pagamentos on-line ligados à pessoa. Não some um com o outro nem diga que um está errado.

## 6. `GET /me/registrations?period=upcoming&page=1&pageSize=20`

Inscrições gratuitas e ingressos. Funciona com o e-mail confirmado **mesmo sem ficha**, e também para menores. `period`: `upcoming` (padrão, hoje em diante, do mais próximo ao mais distante) ou `past` (do mais recente ao mais antigo).

```json
{
  "items": [
    {
      "id": "…", "kind": "TICKET", "eventId": "…", "eventTitle": "Retiro", "eventDate": "2027-02-10",
      "eventTimeStart": "19:30", "eventLocation": "Sítio Exemplo", "participantName": "Ana de Teste",
      "status": "CONFIRMED", "ticketCode": "…", "checkedInAt": null
    }
  ],
  "total": 1, "page": 1, "pageSize": 20
}
```

- `kind`: `REGISTRATION` (inscrição gratuita) ou `TICKET` (ingresso). `id` só é único dentro do mesmo `kind`.
- `status`: `CONFIRMED`, `USED` (entrada já feita), `CANCELLED`, `REFUNDED`.
- `ticketCode`: o código do ingresso, para o QR de entrada. Só em `TICKET` com `CONFIRMED`; no resto é `null`. Quem tem o código entra: não ponha em log, URL nem análise de uso.
- `eventTimeStart` e `eventLocation` podem ser `null`. Data e hora são as da igreja: não converta de fuso.
- Sem ficha ligada vêm só as inscrições feitas com o e-mail da conta, nunca ingressos.
- 403 com `state: "EMAIL_NOT_VERIFIED"` se o e-mail não está confirmado.

`GET /registrations/mine` continua igual; esta rota não a substitui para outros usos.

## 7. Privacidade

Exigem `READY` e `selfService: "ALLOWED"`.

### `GET /me/consents`

Sempre cinco itens, nesta ordem: `REGISTRATION`, `COMMUNICATION`, `IMAGE`, `BIOMETRICS`, `PHOTO_SEARCH`.

```json
{
  "items": [
    {
      "purpose": "IMAGE", "label": "Uso de imagem", "term": { "version": "2", "text": "Autorizo…" },
      "status": "GRANTED", "consentId": "…", "acceptedVersion": "1",
      "grantedAt": "2026-01-10T12:00:00.000Z", "revokedAt": null, "canGrant": false, "canRevoke": true
    }
  ]
}
```

- `status`: `NONE`, `GRANTED` ou `REVOKED`. `term` é sempre o texto vigente; `acceptedVersion` é a que a pessoa aceitou e pode ser mais antiga.
- Botões só por `canGrant` e `canRevoke`: cadastro só muda na secretaria; dados faciais e a busca de fotos podem ser retirados aqui, mas não dados (a busca de fotos começa em [Minhas fotos](./media-photos-contract.md)).

### `POST /me/consents`

```json
{ "purpose": "IMAGE", "termVersion": "2" }
```

`purpose`: `COMMUNICATION` ou `IMAGE`. `termVersion` é a `term.version` **que estava na tela**. **201** `{ "id": "…" }`.

| Erro | O que fazer |
|---|---|
| 409 `TERM_CHANGED` | Recarregar e mostrar o texto novo antes de aceitar |
| 409 `ALREADY_GRANTED` | Recarregar |

### `POST /me/consents/:id/revoke`

`id` é o `consentId`. Retira a finalidade inteira. Corpo `{}` ou `{ "reason": "…" }` (até 255). **200** `{ "id": "…", "revoked": true }`.

| Erro | O que fazer |
|---|---|
| 404 | Recarregar |
| 409 `ALREADY_REVOKED` | Recarregar |
| 422 `NOT_ALLOWED` | "Fale com a secretaria" (consentimento de cadastro) |
| 503 `NOT_COMPLETED` | **O consentimento continua valendo.** Dizer que não foi concluído e oferecer tentar de novo |

Retirar o de dados faciais ou o da busca de fotos apaga o rosto cadastrado e não tem volta: confirme antes.

## 8. Configuração

| Onde | Variável | Efeito |
|---|---|---|
| API | `PUBLIC_PARTICIPANT_API_SECRET` | Já existe. Sem ela, estas rotas respondem 401 |
| API | `MEMBER_AREA_AUTO_LINK` | `true` liga sozinho quando CPF, e-mail confirmado e nascimento são iguais aos da ficha (ficha criada a partir de um pagador sempre passa pela equipe). Ausente ou outro valor: todo pedido vira `PENDING`. O site não muda nada |
| Site | `CHURCHMANAGER_PARTICIPANT_SECRET` | Já existe. O mesmo segredo, só no servidor |

A igreja atende os pedidos no painel, em **Pessoas → Pedidos do site**.
