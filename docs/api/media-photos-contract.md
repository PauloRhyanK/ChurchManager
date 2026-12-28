# Minhas fotos: contrato da API para o site

A pessoa vê as fotos do culto em que aparece, contribui com o valor que quiser por PIX e baixa os originais. A API não conhece as telas do site.

## 1. Regras gerais

- **Base:** `{API}/api/public/tenants/{slug}/media/photos`
- **Só servidor.** O navegador nunca chama estas rotas nem recebe o segredo ou os cabeçalhos. O site cria as próprias rotas (ex.: `/api/membros/fotos/...`), valida a sessão e repassa.
- **Cabeçalhos, erros gerais e `state`:** os mesmos da [Área do membro](./member-area-contract.md#1-regras-gerais): `x-participant-secret`, `x-site-user-id`, `x-site-user-email` e `x-site-email-verified`, todos os três últimos relidos da conta no provedor de identidade a cada chamada.
- **Cache:** `cache: "no-store"` em toda chamada e rota dinâmica. As URLs de imagem valem de 1 a 2 horas e as de download, 5 minutos: não guarde nenhuma, nem as ponha em log.
- **Nenhuma rota recebe id de ficha.** Álbum, foto ou pedido de outra pessoa responde 404, igual ao que não existe.
- **Campo desconhecido** no corpo responde 400.
- Dinheiro em centavos, inteiro. Datas sem hora `AAAA-MM-DD`; instantes ISO 8601 em UTC.

| Método e rota | Resposta |
|---|---|
| `GET /me` | Situação da pessoa e os álbuns dela |
| `POST /me/enrollment` | `{ enrollment }` |
| `DELETE /me/enrollment` | `{ enrollment }` |
| `GET /me/albums/:albumId` | O pacote de fotos |
| `POST /me/albums/:albumId/photos/:photoId/not-me` | `{ photos }` |
| `POST /me/albums/:albumId/photos/:photoId/removal-request` | `{ photos }` |
| `POST /me/albums/:albumId/orders` | O pedido com o PIX |
| `GET /me/orders/:orderId` | `{ status, confirmedAt }` |
| `POST /me/albums/:albumId/downloads` | `{ url, fileName, expiresAt }` |
| `POST /me/albums/:albumId/zip` | `{ status, url? }` |

### Erros

Decida pelo `code` ou pelo `state`, nunca pelo texto. `message` é em pt-BR e pode ser mostrada, menos em 400, 401, 429 e 5xx sem `code`.

| HTTP | Quando |
|---|---|
| 400 | Cabeçalho, id ou campo inválido |
| 401 | Segredo errado ou não configurado na API |
| 403 `{ state, message }` | Conta fora de `READY`, em todas as rotas menos `GET /me` |
| 403 `MINOR` | A ficha é de menor de 18 anos |
| 403 `NOT_RELEASED` | Baixar ou pedir o arquivo único de fotos não liberadas ou com o prazo vencido |
| 404 | Álbum sem fotos desta pessoa, foto fora do pacote dela ou pedido de outra pessoa |
| 409, 413, 422, 503 | Ver cada rota |
| 429 | Limite de chamadas |

### Limites por conta

| Rota | Limite |
|---|---|
| `POST .../orders` | 6 por minuto |
| `POST .../removal-request` | 10 por dia |
| `POST /me/enrollment` | 5 por hora |
| Cada uma das outras | 120 por minuto |

## 2. `GET /me`

Responde 200 em qualquer `state`. Fora de `READY` vem só o estado, com `member`, `enrollment` e `term` em `null` e `albums` vazio: mostre a tela daquele estado, como na Área do membro.

```json
{
  "state": "READY",
  "member": { "firstName": "Ana" },
  "enrollment": { "status": "ACTIVE", "rejectReason": null, "updatedAt": "2026-12-21T13:02:00.000Z" },
  "term": { "version": "1", "text": "Autorizo a igreja a usar uma foto do meu rosto…" },
  "needsBirthDate": false,
  "isMinor": false,
  "albums": [
    {
      "albumId": "7f0c0f5e-0000-4000-8000-000000000001",
      "title": "Culto de domingo · 14/12 · 19h", "date": "2026-12-14",
      "coverUrl": "https://…", "photos": 12, "status": "OFFERED",
      "closesAt": "2027-02-13T03:00:00.000Z", "downloadUntil": null
    }
  ]
}
```

- `isMinor: true`: `albums` vem vazio e não há cadastro de rosto. Mostre que, para menores de 18 anos, o assunto é com a secretaria.
- `needsBirthDate: true`: a ficha não tem data; peça-a junto com a foto do rosto.
- `albums`: do culto mais novo ao mais antigo. `coverUrl` é uma foto da própria pessoa, com marca d'água enquanto `OFFERED`.
- `closesAt`: até quando dá para contribuir. `downloadUntil`: até quando dá para baixar, só em `RELEASED`.

`enrollment.status`:

| Valor | O que mostrar |
|---|---|
| `NONE` | Convite "Encontrar minhas fotos", com o termo |
| `PENDING_REVIEW` | "Estamos conferindo sua foto." |
| `ACTIVE` | Ligado, com "Parar de me procurar nas fotos" |
| `REJECTED` | `rejectReason` (texto da equipe: nunca como HTML) e "Enviar outra foto" |

Uma pessoa pode ter álbuns sem ter cadastro: a equipe também marca pessoas à mão.

## 3. Cadastro do rosto

### `POST /me/enrollment`

`multipart/form-data`. O navegador reduz a foto antes de enviar (JPEG, lado maior de 1280 px, até 2 MB).

| Campo | Valor |
|---|---|
| `accept` | `true`, só depois de a pessoa marcar a caixa |
| `termVersion` | A `term.version` **que estava na tela** |
| `birthDate` | `AAAA-MM-DD`, só com `needsBirthDate`. Não altera a ficha |
| `file` | A foto |

**201** `{ "enrollment": { "status": "PENDING_REVIEW", "rejectReason": null, "updatedAt": "…" } }`. A busca só começa depois que a equipe confere.

| Erro | O que fazer |
|---|---|
| 409 `ALREADY_ENROLLED` | Reler `GET /me` |
| 409 `TERM_CHANGED` | Reler `GET /me` e mostrar o texto novo antes de aceitar |
| 413 | A foto passa de 2 MB |
| 422 `BIRTH_DATE_REQUIRED` | Pedir a data |
| 422 `MINOR` | Só para maiores de 18. Nada foi gravado |
| 422 `PHOTO_REJECTED` | Mostrar `message` ("A foto está escura ou borrada.") e pedir outra |
| 503 | Reconhecimento desligado: esconder o convite por enquanto |

Depois de `REJECTED`, a pessoa manda outra foto pela mesma rota. O site não guarda a foto nem a data.

### `DELETE /me/enrollment`

Retira a autorização e apaga a foto do rosto e o que o reconhecimento encontrou. Não tem volta: confirme antes. **200** com `enrollment.status: "NONE"`, também para quem não tinha cadastro. Álbuns só oferecidos podem sumir; os já liberados continuam.

**503 `NOT_COMPLETED`: a autorização continua valendo.** Diga que não foi concluído e ofereça tentar de novo.

A mesma autorização aparece em `GET /member-area/me/consents` como `PHOTO_SEARCH`, e retirá-la por lá dá no mesmo.

## 4. `GET /me/albums/:albumId`

```json
{
  "albumId": "7f0c0f5e-0000-4000-8000-000000000001",
  "title": "Culto de domingo · 14/12 · 19h", "date": "2026-12-14",
  "status": "OFFERED", "closesAt": "2027-02-13T03:00:00.000Z", "downloadUntil": null,
  "photos": [
    { "id": "7f0c0f5e-0000-4000-8000-000000000002", "previewUrl": "https://…", "viewUrl": null, "width": 1280, "height": 853 }
  ],
  "offer": {
    "minCents": 500, "maxCents": 15000, "stepCents": 100, "defaultCents": 2000,
    "contributionText": "O valor vai para o ministério de mídia.",
    "needsCpf": true
  },
  "pendingOrder": null,
  "zip": null
}
```

| | `OFFERED` | `RELEASED` |
|---|---|---|
| Imagem | `previewUrl`, com marca d'água | `viewUrl`, sem marca |
| `offer` | A faixa da barra de valor | `null` |
| `pendingOrder` | O PIX que ainda espera pagamento (formato da seção 5) ou `null` | `null` |
| `zip` | `null` | `{ "status": "NONE" }`, `BUILDING` ou `READY` |

- Monte a barra só com os números de `offer`; o servidor confere de novo.
- `width` e `height` servem para reservar o espaço da imagem e podem ser `null`.
- **404**: a pessoa não tem fotos neste álbum, ou o prazo acabou. Volte para a lista.
- Abrir o álbum fica registrado como primeira visita. Não chame a rota antes de a pessoa abrir (sem prefetch).

### `POST .../photos/:photoId/not-me`

"Não sou eu." Sem corpo. A foto sai do pacote na hora e a pessoa não é sugerida de novo nela. **200** `{ "photos": 11 }`. Com `photos: 0`, volte para a lista: o álbum deixa de existir para ela.

### `POST .../photos/:photoId/removal-request`

"Pedir para tirar esta foto." Corpo `{}` ou `{ "note": "…" }` (até 255). A foto sai da oferta de todos e a coordenação é avisada. **200** `{ "photos": 11 }`. Quem já a recebeu continua com ela até a coordenação decidir: não prometa que ela foi apagada.

## 5. Contribuir

### `POST /me/albums/:albumId/orders`

```json
{ "amountCents": 2000, "cpf": "529.982.247-25", "idempotencyKey": "c0a8…" }
```

- `cpf` só com `offer.needsCpf`. Serve à cobrança; a ficha não muda. O site não guarda nem registra.
- `idempotencyKey`, de 8 a 128 caracteres: uma por tentativa da pessoa. Ao repetir a mesma tentativa por falha de rede, mande a mesma; ao mudar o valor, crie outra.

**201**

```json
{
  "orderId": "7f0c0f5e-0000-4000-8000-000000000003", "status": "PENDING", "amountCents": 2000,
  "pix": { "encodedImage": "iVBORw0KGgo…", "payload": "00020126…", "expirationDate": "2026-12-22T02:59:59.000Z" },
  "invoiceUrl": "https://…"
}
```

`encodedImage` é um PNG em base64, sem o prefixo `data:`. `expirationDate` e `invoiceUrl` podem ser `null`. Pedir outro valor cancela o PIX anterior. Um PIX vencido não é reaproveitado: gere outro com uma chave nova.

| Erro | O que fazer |
|---|---|
| 409 `PACKAGE_RELEASED` | Já está liberado: reler o álbum |
| 409 `ALBUM_NOT_PUBLISHED` | A oferta acabou: voltar para a lista |
| 409 `ORDER_INCOMPLETE` | Tentar de novo com outra `idempotencyKey` |
| 409 `IDEMPOTENCY_KEY_REUSED` | A chave já foi usada com outro valor ou álbum: criar outra |
| 422 `AMOUNT_OUT_OF_RANGE` | Fora da faixa ou do passo |
| 422 `CPF_REQUIRED`, `CPF_INVALID` | Pedir o CPF |
| 503 `PAYMENT_UNAVAILABLE` | PIX fora do ar: nenhuma cobrança ficou aberta; tentar de novo |

### `GET /me/orders/:orderId`

`{ "status": "PENDING", "confirmedAt": null }`. `status`: `PENDING`, `CONFIRMED`, `CANCELED` ou `EXPIRED` (24 horas sem pagar).

Consulte a cada 5 segundos só com a tela do PIX aberta e visível. Em `CONFIRMED`, releia o álbum: as fotos já vêm liberadas. Um pagamento feito logo depois de `CANCELED` ou `EXPIRED` ainda libera as fotos, então releia o álbum quando a pessoa voltar à página.

## 6. Baixar

### `POST /me/albums/:albumId/downloads`

`{ "photoId": "…" }` → **200** `{ "url": "https://…", "fileName": "IMG_0123.jpg", "expiresAt": "…" }`. É o original. A URL vale 5 minutos e já força o download: redirecione o navegador para ela na hora.

### `POST /me/albums/:albumId/zip`

Sem corpo. **200** `{ "status": "BUILDING" }` ou `{ "status": "READY", "url": "https://…" }`. A primeira chamada põe o arquivo na fila; enquanto `BUILDING`, acompanhe `zip.status` em `GET /me/albums/:albumId` a cada 10 segundos e chame esta rota outra vez quando virar `READY`. O arquivo fica guardado por 7 dias; depois, pedir de novo monta outro. Se `zip.status` voltar a `NONE` sem ter ficado pronto, ofereça pedir de novo.

As fotos liberadas podem ser baixadas por 12 meses (`downloadUntil`).

## 7. Links dos avisos

A API manda os e-mails (fotos publicadas, fotos liberadas, últimos dias, foto do rosto recusada). O link é `{origem pública da igreja}/membros/fotos/{albumId}`, ou `/membros/fotos` sem álbum. O site precisa atender esses dois caminhos e, sem sessão, levar ao login e voltar para eles.

## 8. Configuração

| Onde | Variável | Efeito |
|---|---|---|
| API | `PUBLIC_PARTICIPANT_API_SECRET` | Já existe. Sem ela, 401 |
| API | `MEDIA_PHOTOS_SITE_PATH` | Caminho dos links dos avisos. Padrão `/membros/fotos` |
| Site | `CHURCHMANAGER_PARTICIPANT_SECRET` | Já existe. O mesmo segredo, só no servidor |
