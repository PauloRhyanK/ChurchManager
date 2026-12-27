# Contratos HTTP para o frontend (API pública)

Documentação orientada ao consumo pelo site/app. Os caminhos assumem o **prefixo global** da API Nest: **`/api`**.

## Convenções

| Tópico | Convenção |
|--------|-----------|
| Base | `{API_ORIGIN}/api` (ex.: `https://api.exemplo.org/api`) |
| Tenant público | `:slug` na URL — igreja identificada sem JWT (alinhado a `public/tenants/:slug/...`) |
| Conteúdo | `Content-Type: application/json` em pedidos com corpo |
| Datas | ISO 8601 em UTC ou offset explícito (`2026-04-10T14:30:00.000Z`) |
| IDs | UUID v4 em string, salvo indicação contrária |
| Valores monetários | Na API, **reais com até 2 casas decimais** onde o campo for decimal; onde existir `*Cents`, inteiro em centavos |
| Erros (validação Nest) | `400` com corpo típico `{ "statusCode": 400, "message": string \| string[], "error": "Bad Request" }` |
| Rate limit | Throttling global em rotas públicas (ajustar UX com retry/backoff) |

## Documentos por domínio

| Documento | Conteúdo |
|-----------|----------|
| [events-api-reference.md](./events-api-reference.md) | **Referência implementada** — eventos, ingressos, checkout, polling e bilhetes (site público) |
| [events-public-contract.md](./events-public-contract.md) | Contrato-alvo / evolução futura (alguns campos ainda não expostos) |
| [cotas-payment-contract.md](./cotas-payment-contract.md) | Links/cobranças Asaas para **cotas** (valor fixo da cota vs valor livre) |
| [public-payment-links.md](./public-payment-links.md) | **`POST .../links`** — link de pagamento Asaas (único vs mensal, valor opcional); **Minhas contribuições** (`/contributions/*`) |
| [site-content-contract.md](./site-content-contract.md) | **`GET .../site-content`** — conteúdo institucional editável no painel (missão, células, igrejas, pastores, ministérios, ofertório, rodapé) |
| [member-area-contract.md](./member-area-contract.md) | **`.../member-area/me`**: Área do membro (ligar a conta, dados, contribuições, inscrições, consentimentos). Só de servidor para servidor |
| [media-photos-contract.md](./media-photos-contract.md) | **`.../media/photos/me`**: minhas fotos (cadastro do rosto, álbuns, contribuição por PIX e download). Só de servidor para servidor |
| [ponte-roteiro.md](./ponte-roteiro.md) | **`GET .../worship/services/next`** — o culto que a Ponte do Culto executa: campos de sempre e o `roteiro` (momentos e músicas intercalados, na ordem). Exemplo real em [exemplos/ponte-services-next.json](./exemplos/ponte-services-next.json) |
| [ponte-palavra.md](./ponte-palavra.md) | **`sermon`** na resposta da Ponte — a palavra do culto com `version` e os `slides`, cada um com a imagem PNG 1920×1080 (`imageUrl`) ou `null` para cair no texto |

## Implementação vs planeamento

- Rotas já existentes no repositório estão assinaladas nos documentos.
- Rotas marcadas como **planeadas** são contratos alvo para implementação; o frontend pode gerar tipos e mocks a partir destes ficheiros até os controllers existirem.

## Relação com o domínio financeiro

Modelo de dados, webhooks Asaas e rotas financeiras já descritas no código: [financial-schema-and-webhooks.md](../financial-schema-and-webhooks.md).

## Coleção Insomnia (site público)

Ficheiro [insomnia-site-public.json](./insomnia-site-public.json) — importar no Insomnia (*Application → Import → From File*). Inclui todas as rotas **implementadas** do site (`/api/public/tenants/...`, webhook Asaas e health), **sem** rotas do painel admin. Ambientes *Local* e *Dev nginx-gateway* pré-configurados; ajusta `tenant_slug`, `public_origin` e credenciais Asaas antes de testar.
