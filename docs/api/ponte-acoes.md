# Culto montado: ações por momento e catálogo da igreja

Contrato entre o ChurchManager (API e painel) e a Ponte do Culto para o culto montado no painel. Decidido em 20/12/2026. As três frentes (API, painel, Ponte) seguem este arquivo; quem precisar mudar algo aqui avisa as outras antes.

Exemplos: [exemplos/ponte-catalogo.json](./exemplos/ponte-catalogo.json) e [exemplos/ponte-roteiro-acoes.json](./exemplos/ponte-roteiro-acoes.json).

## Ideia

- Cada momento do culto guarda uma lista de **ações**: o que a Ponte faz quando o operador toca naquele momento.
- A lista de ações usa **o mesmo formato da tela `/etapas` da Ponte** (`ponte/ajustes.py`, `_acoes_dos_momentos`). O JSON é o mesmo do painel até o PC da igreja, com as chaves em português, sem tradução no caminho.
- Para o painel oferecer as opções pelo nome, a Ponte publica o **catálogo** do que a igreja tem.
- O que for mudado na Ponte volta para a API.

## 1. Ação

Um objeto com `tipo` e os campos daquele tipo. No máximo **12 ações por momento**. A API guarda a ação reconstruída campo a campo: campo desconhecido é recusado (400), campo opcional ausente recebe o padrão.

| `tipo` | Campos | Regras |
|---|---|---|
| `luz` | `cena` | texto de 1 a 60; não pode conter "estrob" (sem diferenciar maiúsculas) |
| `templo` | `cena` **ou** `luzes` | `cena`: `^[a-z0-9_-]{1,24}$`. `luzes`: `"todas_ligadas"`, `"todas_desligadas"` ou um mapa `{ "T1": true, "T2": false }` com 1 a 16 chaves `^[A-Za-z0-9_-]{1,20}$` e valores booleanos |
| `camera` | `cena`, `destino` | cena do OBS, texto de 1 a 80; `destino`: `"previa"` (padrão) ou `"ar"` |
| `ptz` | `acao`, `preset` | `acao`: `seguir`, `parar`, `preset` ou `preset_seguir`; `preset` inteiro de 1 a 128, obrigatório quando `acao` começa com `preset` e ausente nos outros casos |
| `telao` | `estado` | `visivel`, `preto` ou `fechar` |
| `letras` | `cena`, `fonte`, `visivel` | textos de 1 a 80; `visivel` booleano (padrão `true`) |
| `cronometro` | `ate` | `"culto"` ou hora `HH:MM` |
| `agenda` | `estado` | `abrir` (padrão) ou `fechar` |
| `abrir` | `endereco`, `tocar` | `^(spotify:[A-Za-z0-9:]{1,120}\|https://[^\s"'<>]{1,300})$`; `tocar` booleano (padrão `false`). Link `https://open.spotify.com/(playlist\|album\|track\|artist)/ID` é guardado como `spotify:tipo:ID` |
| `som` | `acao` | id da ação de mesa, `^[a-z0-9]{1,32}$` |
| `pix` | `ligar` | booleano (padrão `true`) |
| `midia` (novo) | `de`, `ref` **ou** `link`, `loop`, `som`, `volume` | `de`: `video`, `imagem` ou `audio`. `ref`: texto de 1 a 200, exatamente como veio em `catalogo.midias[].ref`. `link`: `https://` com até 300 caracteres, que a Ponte baixa antes do culto. Exatamente um entre `ref` e `link`. `loop` booleano (padrão `false`). `som` booleano (padrão `true`): liga ou desliga o som sem perder o volume. `volume` inteiro de 0 a 100 (padrão `100`). A API guarda sempre os cinco campos; em `imagem`, `loop`, `som` e `volume` são aceitos e ignorados |
| `movimento` (novo) | `id` | id de um movimento salvo, como vem em `catalogo.movimentos[].id` (na Ponte são 8 caracteres hexadecimais, por exemplo `3fa9c1d2`; a regra aceita `^[\w-]{1,60}$`), ou `null` para parar o movimento |

Campo opcional em `pix`, `camera`, `agenda`, `telao` e `letras`: `desfazer_min`, inteiro de 1 a 120 (a ação se desfaz sozinha depois desses minutos).

Estrobo, transmitir e gravar **não** são ações. Continuam botões próprios da Ponte.

### Várias mídias ao mesmo tempo (acrescentado em 20/12/2026, à tarde)

- Um momento pode ter mais de uma ação `midia`. Todas começam juntas no toque do momento: por exemplo, um vídeo no telão sem som e um áudio por cima.
- Limite por momento: **uma** mídia de telão (`video` ou `imagem`) e até **três** `audio`. Passar disso é 400.
- Cada mídia tem o seu `volume`.
- Ao entrar em outro momento, os áudios que o momento anterior começou param. O telão segue as ações do momento novo, como já é hoje.
- Na Ponte, o operador vê o que está tocando, com o volume de cada mídia, e pode mudar o volume ou parar ao vivo. Esse ajuste ao vivo vale só para aquela hora e não volta para o ChurchManager; para mudar o planejado, edita-se a ação.

### Lista de ações de um momento

- `null`: o momento não foi montado. A Ponte faz o que já faz hoje (o momento dela que casa pelo nome ou pelo tipo).
- `[]`: montado para não fazer nada.
- `[ação, …]`: a Ponte roda estas ações, e não as do momento padrão dela.

### `acoesVersao`

Impressão digital da lista de ações de um momento: os 12 primeiros caracteres hexadecimais do SHA-1 do JSON guardado (`"null"` quando a lista é `null`). Quem calcula é a API. A Ponte só guarda e devolve.

## 2. Catálogo da igreja (Ponte → API)

```
PUT /api/public/tenants/:slug/worship/ponte/catalog
x-ponte-key: ponte_…
```

Corpo (todas as listas são opcionais; ausente vale lista vazia):

```json
{
  "formato": 1,
  "ponteVersao": "704bd7b1c2d3",
  "luz": [{ "id": "louvor", "nome": "Louvor", "cor": "#ffb347", "grupo": "culto" }],
  "templo": {
    "luzes": [{ "id": "T1", "nome": "Amarelas da frente" }],
    "grupos": [{ "id": "amarelas", "nome": "Amarelas" }],
    "cenas": [{ "id": "meia_luz", "nome": "Meia-luz" }]
  },
  "camera": [{ "id": "2. Louvor", "nome": "2. Louvor" }],
  "letras": [{ "id": "Letras - Holyrics", "nome": "Letras - Holyrics" }],
  "ptz": [{ "preset": 3, "nome": "Púlpito" }],
  "som": [{ "id": "micpastor", "nome": "Microfone do pastor" }],
  "midias": [{ "ref": "natal-jovens.mp4", "nome": "natal-jovens", "de": "video" }],
  "movimentos": [{ "id": "leque", "nome": "Leque lento" }],
  "momentos": [{ "id": "pre_culto", "nome": "Pré-culto", "acoes": [{ "tipo": "luz", "cena": "oracao" }] }]
}
```

- `luz[].id` é o valor que vai em `{ "tipo": "luz", "cena": … }`. `cor` (`#rrggbb` ou `null`) é só a amostra para a tela. `grupo`: `culto` ou `teatro`.
- `camera[].id` vai em `camera.cena` e em `letras.cena`; `letras[].id` vai em `letras.fonte`.
- `midias[].ref` vai em `midia.ref`; `de` é `video`, `imagem` ou `audio`.
- `momentos`: os momentos padrão da Ponte com as ações que eles fazem hoje, no formato da seção 1. Servem para o painel oferecer "trazer da Ponte".
- Limites: cada lista com até 300 itens (`momentos` até 40); `id`, `ref` e `nome` com até 200 caracteres; corpo com até 256 kB.
- Ação inválida dentro de `momentos[].acoes` é descartada sem recusar o catálogo. Qualquer outro erro de formato é 400.
- A API guarda o catálogo inteiro, um por igreja, substituindo o anterior.

Resposta: `{ "version": "9f2c41aa07be", "updatedAt": "2026-12-20T17:02:11.000Z" }`. `version` são os 12 primeiros caracteres do SHA-1 do catálogo guardado.

A Ponte publica só do PC principal, ao abrir e quando algo muda, sem repetir conteúdo igual e no máximo uma vez a cada 2 minutos (o limite público é de 30 pedidos por minuto por IP, dividido com a leitura do culto).

Leitura pelo painel:

```
GET /api/admin/tenants/me/worship/ponte/catalog        (JWT, módulo WORSHIP, nível VIEW)
→ { "catalog": { … } | null, "version": "…" | null, "updatedAt": "…" | null }
```

## 3. Ações no painel (API administrativa)

- `MomentDto` (`PUT admin/tenants/me/worship/services/:id/moments`) ganha `actions`, opcional:
  - ausente: mantém as ações que o momento já tem (momento novo fica `null`);
  - `null`: desmonta o momento;
  - lista: grava as ações (validadas pela seção 1).
- O painel só manda `actions` nos momentos que o usuário mexeu nesta edição. Assim uma mudança feita na Ponte em outro momento não é apagada.
- A leitura do culto devolve, em cada momento: `actions` (lista ou `null`), `actionsVersion` (a `acoesVersao`), `actionsUpdatedAt` e `actionsSource` (`"painel"`, `"ponte"` ou `null`).
- `kind` ganha o valor `PRESENTATION` (momento de apresentação). Para horário e duração vale como `GENERIC`.
- Modelos de culto (`service-templates`): cada momento do modelo ganha `actions` opcional (lista ou `null`). Criar culto a partir de um modelo copia as ações; salvar um culto como modelo também.

## 4. Ações no culto que a Ponte lê

`GET /api/public/tenants/:slug/worship/services/next` e `/:id` (contrato em [ponte-roteiro.md](./ponte-roteiro.md)) ganham, em cada item de `roteiro`:

```json
{
  "ordem": 4, "tipo": "momento", "id": "…uuid…", "nome": "Apresentação dos jovens",
  "inicio": "19:10", "duracaoMin": 8,
  "momento": { "kind": "PRESENTATION" },
  "acoes": [
    { "tipo": "midia", "de": "video", "ref": "natal-jovens.mp4", "loop": false, "som": true },
    { "tipo": "luz", "cena": "blackout" },
    { "tipo": "templo", "cena": "apagadas" }
  ],
  "acoesVersao": "3b1e09c4d2aa"
}
```

- `acoes` e `acoesVersao` vêm em todos os itens, de momento e de música. `acoes` é `null` quando o momento não foi montado.
- `momento.kind` e `service.moments[].kind` podem valer `PRESENTATION`. Uma Ponte antiga trata como momento comum.
- `version` (a do culto inteiro) muda quando qualquer ação muda.
- Nada foi tirado nem renomeado.

## 5. A Ponte devolve o que foi mudado nela

```
PUT /api/public/tenants/:slug/worship/services/:serviceId/moments/:momentId/actions
x-ponte-key: ponte_…
{ "acoes": [ … ] | null, "base": "3b1e09c4d2aa" }
```

- `acoes`: a lista nova (seção 1) ou `null`.
- `base`: a `acoesVersao` que a Ponte tinha quando o operador começou a editar.
- **200:** `{ "acoesVersao": "…", "version": "…" }` (a nova do momento e a nova do culto). A API marca `actionsSource = "ponte"`.
- **409:** o momento mudou no painel desde `base`. Corpo: `{ "message": "…", "acoes": [ … ] | null, "acoesVersao": "…" }` com o que está valendo. A Ponte mostra o aviso e deixa o operador escolher: ficar com o que veio ou mandar de novo com a `base` nova.
- **404:** culto ou momento não existe mais. O corpo traz `"codigo": "momento_inexistente"`; um 404 sem esse código quer dizer que o ChurchManager ainda não tem esta rota (não foi atualizado).
- A chave da Ponte só muda **ações** de um momento que já existe. Criar, apagar, renomear e reordenar momentos continua só no painel.

## 6. Regras de convivência

- **Painel:** vale o último que salvou. A tela relê o culto ao voltar o foco e mostra "mudado na Ponte" quando `actionsSource` é `ponte`.
- **Ponte sem internet:** guarda a mudança no PC, roda com ela e envia quando a internet voltar.
- **Durante o culto:** vale o que está na Ponte. Mudança que chega do painel com o culto em andamento não troca o que já está carregado (regra de "congelar no culto" que a Ponte já tem).
- **Opção que sumiu:** uma ação que aponta para uma cena, vídeo ou movimento que não existe mais no PC vira passo com erro, sem parar os outros passos. No painel, a ação aparece marcada como "não existe mais na igreja".
- **Ponte antiga:** ignora `acoes` e segue como hoje.
- **Luz fixa da Ponte:** com a "luz fixa" ligada no PC (ela vem ligada de fábrica), as ações `luz` e `movimento` que chegam do ChurchManager também ficam paradas, como as da própria Ponte. As outras ações rodam. É uma trava do operador e vale para tudo.
- **Item que casa com uma etapa da ordem da Ponte:** quando o item tem `acoes` (lista), a Ponte roda só essas ações; a etapa da ordem que casaria pelo nome apenas acompanha o ponteiro, sem rodar os passos dela.
- **Ponte lendo o culto de um arquivo** (`repertorio.fonte: arquivo`, sem ChurchManager): o que for mudado na `/etapas` fica só naquele PC.
