# Louvor: sincronização automática e partes pela cifra — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Inserir um louvor e sair com letra e partes vindas do Cifra Club e com os tempos dos slides sugeridos a partir da transcrição (Whisper) do áudio-guia.

**Architecture:** A API (NestJS) ganha um submódulo `worship/sync/`: leitor de cifra (busca + parser puro), alinhador puro (letra × palavras transcritas), fila em Postgres (`WorshipSyncJob`) com um worker em laço que chama o contêiner `worship-transcriber` (Python + faster-whisper) pela rede interna. O painel ganha a busca de cifra no "Novo louvor" e o selo/botão de sincronização na etapa "Áudio e tempo".

**Tech Stack:** NestJS 10 + Prisma (PostgreSQL), testes `node:test` + `tsx`; React + Vite + shadcn/ui + TanStack Query, testes vitest; Python 3.11 + FastAPI + faster-whisper.

**Spec:** `docs/superpowers/specs/2026-12-06-louvor-sincronizacao-automatica-design.md`

## Global Constraints

- Branch `feat/louvor-sincronizacao-automatica` (a partir de `qa`), worktree `.worktrees/louvor-sync`. PR para `qa`, nunca push na `main`.
- Gates com exit 0 antes de cada commit que toque o app: API `cd apps/api && npx prisma generate && npx tsc --noEmit -p tsconfig.json && npm test && npm run build`; Admin `cd apps/admin && npx tsc --noEmit -p tsconfig.app.json && npm run lint && npx vitest run && npm run build`.
- Textos de interface e mensagens de erro em pt-BR.
- Tenant sempre do JWT (`user.tenantId`), nunca do corpo/URL. Todo acesso a `WorshipSyncJob` filtra por `tenantId`.
- `ValidationPipe` com whitelist + `forbidNonWhitelisted`: DTOs novos só com os campos de entrada.
- Corpo de escrita montado campo a campo no cliente.
- Novo `timeSource`: `'SYNC'`. A sincronização só escreve tempo em slide sem tempo ou com `timeSource === 'SYNC'`; nunca em `MANUAL` nem `AI`.
- Alinhamento: semelhança de palavra ≥ 0,7; confiança mínima por slide 0,4; recuo de 0,3 s por palavra não casada antes da primeira casada; intervalo mínimo entre slides `MIN_SLIDE_GAP` (0,1 s).
- Transcritor: faster-whisper `small`, `compute_type="int8"`, `language="pt"`, letra como `initial_prompt`; compose sem porta publicada, `cpus: 1.5`, `mem_limit: 2g`; token `TRANSCRIBER_TOKEN`, URL `TRANSCRIBER_URL`.
- Limites do job: áudio até 15 min (900 s); timeout da chamada ao transcritor 10 min; um job em execução por vez no sistema.
- Cifra: busca automática pelo endpoint `solr.sscdn.co` (timeout 8 s, até 5 resultados); o conteúdo da cifra entra colado pelo usuário. Não baixar páginas do Cifra Club (respondem 403, bloqueio de robô) e não tentar contornar o bloqueio.

## Ajustes ao spec decididos aqui

- `POST /cifras/parse` devolve `{ title, artist, rawLyrics }` (sem `rows`): a cifra vira texto no formato que o `lyrics-organizer` já entende (`[Refrão]`, linha em branco entre estrofes) e a música é criada pelo `createSong` existente com `organize: true`. Nenhum DTO de escrita muda.
- No "Novo louvor", a cifra entra por um diálogo `CifraSearchDialog` irmão do `YoutubeSearchDialog` (botão "Buscar cifra", busca pré-preenchida com o nome), em vez de duas listas na mesma tela. O resultado é o mesmo com menos mudança de layout.
- A imagem do transcritor é construída na própria VPS (`docker compose build transcriber`), fora do CI: muda raramente e não entra no deploy automático da API. O teste de fumaça é manual (Tarefa 10).

## Review Focus

1. **Áudio-guia sem voz (VS com click só instrumental):** a transcrição vem vazia → job `FAILED` com "O áudio-guia não tem voz suficiente para sincronizar." e nenhum tempo alterado. Teste na Tarefa 7.
2. **Usuário marcou tempos à mão enquanto o job rodava:** o resultado é aplicado sobre as linhas lidas do banco no fim do job, preservando `MANUAL`/`AI`. Teste na Tarefa 6 (`applySyncTimes`) e na Tarefa 7.
3. **Áudio trocado depois de criar o job:** se `song.audioUrl` ≠ `job.audioUrl` ao terminar, o job falha com "O áudio da música mudou durante a sincronização." Teste na Tarefa 7.
4. **Refrão cantado mais vezes que na letra / fala no meio:** o alinhador pula trechos da transcrição sem desalinhar os slides seguintes. Teste na Tarefa 4.
5. **Texto colado com o lixo da página (menu, "Compartilhar", "Tom: G", rodapé) ou acordes inline (`[G]Eu te [D]louvo`):** o parser remove acordes e devolve estrofes sem cabeçalho (o organizador decide). Teste na Tarefa 2.

---

### Task 1: `timeSource` SYNC na API e no painel

**Files:**
- Modify: `apps/api/src/modules/worship/worship-document.ts:22` (`TIME_SOURCES`)
- Modify: `apps/api/src/modules/worship/worship-dto-contract.spec.ts`
- Modify: `apps/admin/src/features/worship/lib/timing.ts:29` (estado do slide) e o tipo de `timeSource` em `apps/admin/src/features/worship/lib/document.ts`
- Modify: os consumidores do estado devolvido por `timing.ts:29` (seguir as referências): `SYNC` recebe o mesmo tratamento visual de `AI`, com rótulo/título "Sincronizado"
- Test: `apps/admin/src/features/worship/lib/timing.test.ts`

**Interfaces:**
- Produces: `TIME_SOURCES = ['MANUAL', 'AI', 'SYNC'] as const` (API); tipo `TimeSource = "MANUAL" | "AI" | "SYNC"` (admin).

- [ ] **Step 1:** Teste de contrato na API: `SongRowDto` aceita `timeSource: 'SYNC'` e recusa `'XYZ'`. Teste no admin (`timing.test.ts`): slide com `timeSource: "SYNC"` tem o mesmo estado que hoje tem `"AI"` (sugerido, a conferir).
- [ ] **Step 2:** Rodar `cd apps/api && npm test` e `cd apps/admin && npx vitest run src/features/worship/lib/timing.test.ts` → FAIL.
- [ ] **Step 3:** Acrescentar `'SYNC'` nos dois lados e o rótulo pt-BR "Sincronizado" onde `AI` tem rótulo.
- [ ] **Step 4:** Rodar os gates da API e do admin → PASS.
- [ ] **Step 5:** Commit `feat(worship): origem de tempo SYNC para a sincronizacao automatica`.

### Task 2: Parser de cifra (puro) e "Parte N" no organizador

**Files:**
- Create: `apps/api/src/modules/worship/sync/cifra/cifra-parser.ts`
- Create: `apps/api/src/modules/worship/sync/cifra/cifra-parser.spec.ts`
- Create: `apps/api/src/modules/worship/sync/cifra/fixtures/*.html` (2 páginas reais salvas do Cifra Club: uma com `[Refrão]`/`[Ponte]`, outra com tablatura e "Refrão 2x")
- Modify: `apps/api/src/modules/worship/lyrics-organizer.ts:22` (`HEADER_RE`) e `lyrics-organizer.spec.ts`

**Interfaces:**
- Produces:
  - `parseCifraHtml(html: string): CifraParsed`
  - `parseCifraText(text: string): string` (devolve `rawLyrics`)
  - `interface CifraParsed { title: string; artist: string; rawLyrics: string }`
  - `class CifraParseError extends Error` (lançada quando não há letra)

Regras do `parseCifraText` (também usado pelo `parseCifraHtml` após extrair o primeiro `<pre>` e decodificar entidades):
- linha só de acordes (todos os tokens casam `^[A-G][#b]?(m|maj|min|dim|aug|sus|add|º|°)?\d*(\([^)]*\))?(\/[A-G][#b]?)?$`) → descartada;
- linha de tablatura (`^[EADGBe]\|`) ou que começa com `Intro:`/`Solo:`/`Riff:`/`Tab -` → descartada;
- acordes inline `[G]`, `[D/F#]` dentro de linha com letra → removidos;
- `[Refrão]`, `[Ponte]`, `[Pré-Refrão]`, `[Primeira Parte]`, `[Segunda Parte]`, `[Parte N]`, `[Final]` → linha de cabeçalho isolada, com linha em branco antes;
- `Refrão 2x` / `[Refrão] (2x)` → a estrofe seguinte é repetida N vezes (estrofes separadas por linha em branco, cada uma com o cabeçalho);
- `(2x)` no fim de uma linha de letra → mantido (o organizador já repete a linha);
- linhas em branco consecutivas colapsam em uma; trim geral.

- [ ] **Step 1:** Testes do organizador: `organizeLyrics('[Primeira Parte]\nA\n\n[Segunda Parte]\nB', …)` → duas partes `VERSE`; `'[Parte 2]'` → `VERSE`; `'[Pré-Refrão]'` → `PRE_CHORUS` (já existente, garantir).
- [ ] **Step 2:** Testes do parser: `cifra-parser: remove linhas de acordes e tablatura`; `remove acordes inline`; `transforma seções em cabeçalhos com linha em branco`; `expande Refrão 2x`; `mantém (2x) de linha`; `cifra sem seções devolve só estrofes`; `parseCifraHtml lê título, artista e letra da fixture` (assert de `title`, `artist` e das 3 primeiras linhas da letra copiadas da página salva); `parseCifraHtml sem <pre> lança CifraParseError`.
- [ ] **Step 3:** `cd apps/api && npm test` → FAIL.
- [ ] **Step 4:** Implementar. `HEADER_RE` passa a aceitar `(primeira|segunda|terceira)\s+parte|parte\s*\d+` → `VERSE`. Título e artista: `h1` e `h2` da página (ver a fixture); sem dependência nova de HTML.
- [ ] **Step 5:** `npm test` → PASS. Commit `feat(worship): leitor de cifra para letra e partes`.

### Task 3: Busca no Cifra Club e leitura de cifra colada

> Revisado em 06/12/2026: as páginas do Cifra Club respondem 403 (bloqueio de robô) da máquina de desenvolvimento e da VPS; só a busca (`solr.sscdn.co`) responde. Decisão do usuário: busca automática + colar o texto da cifra. Não há download de página nem parse por link.

**Files:**
- Create: `apps/api/src/modules/worship/sync/cifra/cifra-search.service.ts`
- Create: `apps/api/src/modules/worship/sync/cifra/cifra-search.spec.ts`
- Create: `apps/api/src/modules/worship/sync/cifra/fixtures/search-response.json` (resposta real da busca, reduzida a 6-8 documentos)
- Create: `apps/api/src/modules/worship/dto/cifra.dto.ts`
- Modify: `apps/api/src/modules/worship/worship-songs.controller.ts` (rotas novas)
- Modify: `apps/api/src/modules/worship/worship.module.ts`

**Interfaces:**
- Consumes: `parseCifraText` (Task 2).
- Produces:
  - `CifraSearchService.search(query: string): Promise<CifraSearchResult[]>`
  - `CifraSearchService.parseText(text: string): { rawLyrics: string }`
  - `interface CifraSearchResult { title: string; artist: string; url: string }`
  - `GET admin/tenants/me/worship/songs/cifra/search?q=` e `POST admin/tenants/me/worship/songs/cifra/parse` (declaradas **antes** de `@Get(':id')`).
  - `CifraSearchQueryDto { q: string (IsString, MinLength 2, MaxLength 120) }`; `CifraParseDto { text: string (IsString, MinLength 1, MaxLength 20000) }`.
  - Construtor `constructor(@Optional() private readonly fetchImpl: typeof fetch = fetch)`.

Endpoint da busca (verificado em 06/12/2026, responde 200 da VPS): `GET https://solr.sscdn.co/cc/c7/?q=<termo>` → JSON `{ response: { docs: [...] } }`. Campos observados por documento: `txt` (título), `art` (artista), `dns` (slug do artista), `url` (slug da música, confirmar na sondagem), além de `img`, `score`, `ano`. URL da cifra: `https://www.cifraclub.com.br/{dns}/{url}/`. A resposta pode vir como JSON puro ou envolta em JSONP `(...)`: aceitar os dois.

- [ ] **Step 1 (sondagem):** `curl -s 'https://solr.sscdn.co/cc/c7/?q=ressuscita%20me'`, confirmar os nomes dos campos (em especial o slug da música e se há campo de tipo para separar músicas de artistas) e salvar a fixture reduzida.
- [ ] **Step 2:** Testes: `search monta até 5 resultados de músicas a partir da fixture` (ignora documentos sem slug de música); `search aceita resposta JSONP`; `search com fetch falhando, status ≠ 200 ou timeout lança BadRequestException('Não consegui buscar no Cifra Club agora. Tente de novo ou cole a letra.')`; `search monta a url https://www.cifraclub.com.br/{dns}/{slug}/`; `parseText devolve rawLyrics de parseCifraText`; `parseText de texto sem letra lança BadRequestException('Não encontrei letra nesse texto. Copie a cifra inteira da página.')`.
- [ ] **Step 3:** `npm test` → FAIL.
- [ ] **Step 4:** Implementar com `AbortSignal.timeout(8000)`, `User-Agent: Mozilla/5.0 (compatible; ChurchManager)`, `encodeURIComponent` no termo. Rotas com o mesmo guard/permissão das rotas `youtube/*`.
- [ ] **Step 5:** Gates da API → PASS. Commit `feat(worship): busca no Cifra Club e leitura de cifra colada`.

### Task 4: Alinhador letra × transcrição (puro)

**Files:**
- Create: `apps/api/src/modules/worship/sync/lyrics-aligner.ts`
- Create: `apps/api/src/modules/worship/sync/lyrics-aligner.spec.ts`
- Create: `apps/api/src/modules/worship/sync/fixtures/transcript-*.json` (gerados na Tarefa 10; nesta tarefa, só os casos sintéticos)

**Interfaces:**
- Produces:
  - `interface TranscriptWord { word: string; start: number; end: number }`
  - `interface AlignSlide { index: number; text: string }` (linhas do slide unidas por espaço)
  - `interface AlignResult { times: (number | null)[]; confidence: number[] }` (um por slide, na ordem)
  - `alignLyrics(slides: AlignSlide[], words: TranscriptWord[], durationSeconds: number | null): AlignResult`
  - `wordSimilarity(a: string, b: string): number` (0..1, exportada para teste)

Algoritmo (o que a assinatura não determina):
```
L = palavras normalizadas da letra (plain() por palavra; descarta vazias), cada uma com slideIndex
T = palavras normalizadas da transcrição
DP[i][j] = melhor pontuação alinhando L[0..i) com T[0..j)
  casar L[i-1]~T[j-1] se wordSimilarity ≥ 0.7: +2 × similaridade
  pular T[j-1]: -0.1           (barato: aplausos, fala, refrão extra)
  pular L[i-1]: -1             (caro: palavra não ouvida)
  DP[0][j] = 0 para todo j     (início livre na transcrição)
resposta = max_j DP[|L|][j]   (fim livre na transcrição)
backtrack → para cada palavra da letra, o índice da palavra transcrita casada ou nada
```
Tempo do slide: primeira palavra casada `k` (posição `p` dentro do slide) → `start(k) − 0.3 × p`, sem ficar abaixo do tempo do slide anterior + `MIN_SLIDE_GAP` nem abaixo de 0. Confiança = casadas / palavras do slide; `< 0.4` ou slide sem palavras → `null`. Depois, filtro tolerante: tempo fora de `[0, durationSeconds]` ou não estritamente crescente com `MIN_SLIDE_GAP` → `null`. Arredondar a centésimos.
Memória: usar duas linhas de DP para a pontuação e uma matriz `Uint8Array` de direções (|L|×|T| ≤ ~600×1500).

- [ ] **Step 1:** Testes com transcrição sintética (helper `words('texto', inicio, passo)`): `alinha slides em ordem com tempos do início de cada trecho`; `tolera palavras erradas (glorifica ≈ glorificar, senhor ≈ sinhor)`; `refrão repetido na letra casa com ocorrências sucessivas`; `refrão cantado uma vez a mais na gravação não desloca os slides seguintes`; `fala no meio (transcrição extra) é pulada`; `estrofe cortada pela banda fica null e as demais seguem`; `slide instrumental (sem palavras) fica null`; `primeira palavra do slide não ouvida recua 0,3 s por palavra`; `tempos saem estritamente crescentes e dentro da duração`; `transcrição vazia → todos null`; `wordSimilarity('louvor','louvor') = 1, ('a','b') < 0.7`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implementar. `plain()` reaproveitado: exportar de `lyrics-organizer.ts` (hoje é local).
- [ ] **Step 4:** `npm test` → PASS; teste de desempenho simples: 600 × 1500 palavras alinha em < 1 s.
- [ ] **Step 5:** Commit `feat(worship): alinhador da letra com a transcricao`.

### Task 5: Contêiner `worship-transcriber`

**Files:**
- Create: `apps/transcriber/app.py`, `apps/transcriber/requirements.txt`, `apps/transcriber/Dockerfile`, `apps/transcriber/README.md`, `apps/transcriber/test_app.py`
- Modify: `docker-compose.prod.yml`, `docker-compose.qa.yml`, `docker-compose.dev.yml` (serviço `transcriber`); `.env.example` (`TRANSCRIBER_URL`, `TRANSCRIBER_TOKEN`)
- Modify: `AGENTS.md` (linha em "Estrutura" sobre `apps/transcriber`)

**Interfaces:**
- Produces (HTTP, só rede interna):
  - `GET /health` → `{"ok": true, "model": "small"}`
  - `POST /transcribe` com header `Authorization: Bearer <TRANSCRIBER_TOKEN>`, `multipart/form-data`: `audio` (arquivo), `prompt` (texto, até 4000 caracteres). Resposta `{"words": [{"word": str, "start": float, "end": float}], "durationSeconds": float}`. 401 sem token certo; 413 acima de 60 MB.
  - Compose: serviço `transcriber`, `build: ./apps/transcriber`, sem `ports`, mesma rede da API, `cpus: 1.5`, `mem_limit: 2g`, `restart: unless-stopped`, `env_file: .env`. Na API: `TRANSCRIBER_URL=http://transcriber:8000`.

- [ ] **Step 1:** `test_app.py` (pytest + `fastapi.testclient`, com o modelo substituído por um falso via variável `TRANSCRIBER_FAKE=1`): `health responde`; `transcribe sem token → 401`; `transcribe devolve palavras do modelo falso`; `arquivo grande → 413`.
- [ ] **Step 2:** `cd apps/transcriber && python -m venv .venv && .venv/bin/pip install -r requirements.txt pytest && TRANSCRIBER_FAKE=1 .venv/bin/pytest -q` → FAIL.
- [ ] **Step 3:** Implementar com FastAPI + `faster_whisper.WhisperModel("small", device="cpu", compute_type="int8")` carregado uma vez; `model.transcribe(path, language="pt", initial_prompt=prompt, word_timestamps=True, vad_filter=False)`; arquivo em `tempfile` apagado no fim. Dockerfile `python:3.11-slim` + `ffmpeg`, baixa o modelo no build (`python -c "from faster_whisper import WhisperModel; WhisperModel('small', compute_type='int8')"`), `uvicorn app:app --host 0.0.0.0 --port 8000 --workers 1`. Healthcheck no compose com `python -c` em `/health`.
- [ ] **Step 4:** pytest → PASS. `docker build -t worship-transcriber apps/transcriber` → sucesso. Fumaça: `docker run --rm -p 8000:8000 -e TRANSCRIBER_TOKEN=t worship-transcriber` e `curl -H 'Authorization: Bearer t' -F audio=@<mp3 curto> -F prompt='' localhost:8000/transcribe` → JSON com `words` não vazio.
- [ ] **Step 5:** README com como construir e subir na VPS (`sudo docker compose -f docker-compose.prod.yml up -d --build transcriber`). Commit `feat(transcriber): servico de transcricao com faster-whisper`.

### Task 6: Tabela de jobs, serviço da fila e aplicação dos tempos

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (modelo `WorshipSyncJob`, enum `WorshipSyncStatus`, relações em `WorshipSong` e `Tenant`)
- Create: `apps/api/prisma/migrations/20261206120000_worship_sync_jobs/migration.sql` (via `npx prisma migrate dev --name worship_sync_jobs --create-only`)
- Create: `apps/api/src/modules/worship/sync/apply-sync.ts` + `apply-sync.spec.ts`
- Create: `apps/api/src/modules/worship/sync/worship-sync.service.ts` + `worship-sync.spec.ts`
- Modify: `apps/api/src/modules/worship/worship-songs.controller.ts`, `worship.module.ts`

**Interfaces:**
- Consumes: `deriveSong`, `normalizeRows`, `WorshipRow` (worship-document); `AlignResult` (Task 4).
- Produces:
  - Prisma `WorshipSyncJob { id, tenantId, songId, audioUrl String @db.VarChar(512), status WorshipSyncStatus @default(QUEUED), error String? @db.VarChar(300), transcript Json?, matchedSlides Int?, totalSlides Int?, createdAt, startedAt DateTime?, finishedAt DateTime? }`, `@@index([status, createdAt])`, `@@index([tenantId, songId])`, `@@map("worship_sync_jobs")`, `onDelete: Cascade` em song e tenant. Enum `QUEUED | TRANSCRIBING | ALIGNING | DONE | FAILED`.
  - `applySyncTimes(rows: WorshipRow[], times: (number | null)[]): { rows: WorshipRow[]; applied: number }` — usa `deriveSong(rows).slides[i].rowId`; escreve `time`/`timeSource: 'SYNC'` só onde a linha não tem tempo ou tem `'SYNC'`; com `times[i] === null` e linha `'SYNC'`, apaga o tempo; preserva o resto.
  - `WorshipSyncService.request(tenantId: string, songId: string): Promise<SyncJobView>` — 404 se a música não é do tenant; 400 "A música ainda não tem áudio-guia." sem `audioUrl`; 400 "Áudio-guia com mais de 15 minutos." se `audioDurationSeconds > 900`; 400 "A sincronização não está configurada neste ambiente." sem `TRANSCRIBER_URL`; devolve o job ativo (`QUEUED|TRANSCRIBING|ALIGNING`) se houver.
  - `WorshipSyncService.latest(tenantId: string, songId: string): Promise<SyncJobView | null>`
  - `WorshipSyncService.enabled(): boolean`
  - `interface SyncJobView { id: string; status: WorshipSyncStatus; error: string | null; matchedSlides: number | null; totalSlides: number | null; createdAt: Date; finishedAt: Date | null }` (sem `transcript`).
  - Rotas: `POST admin/tenants/me/worship/songs/:id/sync`, `GET admin/tenants/me/worship/songs/:id/sync` (mesmo guard/permissão de escrita/leitura das rotas de música). O `GET` devolve `{ enabled: boolean, job: SyncJobView | null }`.

- [ ] **Step 1:** Testes de `applySyncTimes`: `preenche slide sem tempo`; `substitui tempo SYNC`; `não toca em MANUAL nem AI`; `null apaga tempo SYNC e mantém MANUAL`; `applied conta só os escritos`.
- [ ] **Step 2:** Testes do serviço (prisma falso no estilo de `worship-songs.spec.ts`): `request cria job QUEUED com o audioUrl da música`; `request devolve job ativo existente`; `request de outro tenant → NotFound`; `request sem áudio / acima de 15 min / sem TRANSCRIBER_URL → BadRequest com a mensagem`; `latest não vaza transcript`.
- [ ] **Step 3:** `npm test` → FAIL.
- [ ] **Step 4:** Schema + migração (`--create-only`, conferir o SQL), `npx prisma generate`, implementar serviço e rotas.
- [ ] **Step 5:** Gates da API → PASS. Commit `feat(worship): fila de sincronizacao e aplicacao dos tempos`.

### Task 7: Worker da sincronização

**Files:**
- Create: `apps/api/src/modules/worship/sync/transcriber.client.ts`
- Create: `apps/api/src/modules/worship/sync/worship-sync.worker.ts` + `worship-sync.worker.spec.ts`
- Modify: `apps/api/src/modules/worship/worship.module.ts`; `apps/api/src/modules/worship/worship-songs.service.ts` (`create` enfileira)

**Interfaces:**
- Consumes: `WorshipSyncService` (Task 6), `alignLyrics` (Task 4), `applySyncTimes` (Task 6), `deriveSong`.
- Produces:
  - `TranscriberClient.transcribe(audio: Buffer, prompt: string): Promise<{ words: TranscriptWord[]; durationSeconds: number }>` — `fetch` para `${TRANSCRIBER_URL}/transcribe`, `AbortSignal.timeout(600_000)`, erro de rede → `TranscriberUnavailable`.
  - `WorshipSyncWorker implements OnModuleInit, OnModuleDestroy`: no init, `resetStuck()` (jobs `TRANSCRIBING|ALIGNING` → `QUEUED`) e `setInterval(tick, 5000)` só se `WorshipSyncService.enabled()` e `NODE_ENV !== 'test'`.
  - `WorshipSyncWorker.tick(): Promise<void>` — reentrância barrada por flag; reivindica o `QUEUED` mais antigo com `updateMany({ where: { id, status: 'QUEUED' }, data: { status: 'TRANSCRIBING', startedAt } })` e segue só se `count === 1`.
  - `WorshipSyncWorker.process(job): Promise<void>` (público para teste):
    1. música do `job.tenantId`; se `audioUrl !== job.audioUrl` → FAILED "O áudio da música mudou durante a sincronização.";
    2. transcrição: reusa `transcript` do último job `DONE` da mesma música e mesmo `audioUrl`; senão baixa o áudio (`fetch(audioUrl)`) e chama o transcritor com prompt = letra (slides unidos, cortado em 4000 caracteres);
    3. `words.length < 5` → FAILED "O áudio-guia não tem voz suficiente para sincronizar.";
    4. `ALIGNING`: relê a música, `alignLyrics`, `applySyncTimes`, `normalizeRows`, grava `rows` e o status recalculado como no `update` do `WorshipSongsService` (extrair `computed` para função reutilizável, sem mudar comportamento);
    5. DONE com `transcript`, `matchedSlides` (tempos não nulos), `totalSlides`.
    Erros: `TranscriberUnavailable` → "O serviço de transcrição está fora do ar. Tente de novo em alguns minutos."; timeout → "A transcrição passou de 10 minutos."; qualquer outro → "Não foi possível sincronizar esta música." (detalhe só no log).
  - `WorshipSongsService.create`: com áudio e `syncService.enabled()`, chama `syncService.request` (falha não impede a criação; só loga).

- [ ] **Step 1:** Testes do worker com prisma e transcritor falsos: `processa job: grava tempos SYNC e DONE com contagens`; `preserva tempo MANUAL marcado durante o job`; `áudio trocado → FAILED com a mensagem`; `transcrição vazia → FAILED sem alterar rows`; `transcritor fora do ar → FAILED com a mensagem`; `reusa transcript do job anterior do mesmo áudio sem chamar o transcritor`; `resetStuck volta TRANSCRIBING para QUEUED`; `tick não processa dois jobs ao mesmo tempo`; `create com áudio enfileira; sem áudio não`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Gates da API → PASS.
- [ ] **Step 5:** Commit `feat(worship): worker da sincronizacao automatica`.

### Task 8: Painel — selo e botão de sincronização

**Files:**
- Modify: `apps/admin/src/features/worship/api/worship-api.ts`
- Create: `apps/admin/src/features/worship/components/editor/SyncPanel.tsx` + `SyncPanel.test.tsx`
- Modify: `apps/admin/src/features/worship/components/editor/TimingStep.tsx` (renderiza `SyncPanel` acima do `TimingAiPanel`)
- Modify: realce dos slides sem tempo já existente no `TimingStep`/`SlidesTimeline` (confirmar que slide sem tempo continua destacado; nada novo se já estiver)

**Interfaces:**
- Consumes: rotas da Task 6.
- Produces:
  - `type SyncStatus = "QUEUED" | "TRANSCRIBING" | "ALIGNING" | "DONE" | "FAILED"`
  - `interface SyncJob { id: string; status: SyncStatus; error: string | null; matchedSlides: number | null; totalSlides: number | null; finishedAt: string | null }`
  - `fetchSongSync(id: string): Promise<{ enabled: boolean; job: SyncJob | null }>`, `requestSongSync(id: string): Promise<SyncJob>`
  - `SyncPanel({ songId, hasAudio, saveNow, onDone }: { songId: string; hasAudio: boolean; saveNow: () => Promise<boolean>; onDone: () => void })`

Comportamento: `useQuery(['worship','song-sync',songId])` com `refetchInterval` de 5000 enquanto o status for `QUEUED|TRANSCRIBING|ALIGNING`, desligado nos outros. Textos: `Na fila`, `Transcrevendo…`, `Alinhando…`, `Tempos sugeridos: {matched} de {total} slides`, `Falhou: {error}`. Botão `Sincronizar com o áudio` (ou `Tentar de novo` após falha), desabilitado sem áudio ("Envie o áudio-guia primeiro") ou com `enabled === false` ("Sincronização indisponível neste ambiente"); ao clicar, `saveNow()` antes de `requestSongSync`. Na transição para `DONE`, chama `onDone()` uma vez; o `TimingStep` usa `onDone` para invalidar/recarregar a música (o mesmo caminho do recarregamento após salvar).

- [ ] **Step 1:** Testes vitest: `mostra o estado de cada status`; `botão desabilitado sem áudio com o motivo`; `botão desabilitado quando enabled=false`; `clicar salva antes de pedir`; `chama onDone uma vez ao passar para DONE`; `mostra a mensagem do erro em FAILED`.
- [ ] **Step 2:** `npx vitest run src/features/worship/components/editor/SyncPanel.test.tsx` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Gates do admin → PASS.
- [ ] **Step 5:** Commit `feat(worship): sincronizar com o audio no editor de tempos`.

### Task 9: Painel — busca de cifra no "Novo louvor"

**Files:**
- Modify: `apps/admin/src/features/worship/api/worship-api.ts`
- Create: `apps/admin/src/features/worship/components/CifraSearchDialog.tsx` + `CifraSearchDialog.test.tsx`
- Modify: `apps/admin/src/features/worship/components/NewSongForm.tsx` (botão "Buscar cifra" ao lado do do YouTube)

**Interfaces:**
- Consumes: rotas da Task 3.
- Produces:
  - `searchCifras(q: string): Promise<CifraSearchResult[]>`, `parseCifraText(text: string): Promise<{ rawLyrics: string }>`
  - `CifraSearchDialog({ open, onOpenChange, initialQuery, onPick }: { …; onPick: (rawLyrics: string) => void })`

Comportamento: busca pré-preenchida com o nome da música; lista até 5 resultados (título, artista), cada um com o link "Abrir no Cifra Club" (`target="_blank" rel="noopener noreferrer"`). Abaixo, um campo "Cole aqui a cifra copiada da página" e o botão "Usar esta cifra", que chama `parseCifraText(text)`. Texto de ajuda: "Abra a cifra, selecione da primeira parte até o fim da música, copie e cole aqui. Os acordes são removidos e as partes (refrão, ponte…) viram partes do louvor." Erros da API aparecem no próprio diálogo (`getApiErrorMessage`). No `NewSongForm`, `onPick` substitui `rawLyrics`; se já havia texto, pedir confirmação ("Substituir a letra atual pela da cifra?"); toast "Letra e partes importadas da cifra!".

- [ ] **Step 1:** Testes vitest: `busca com o nome inicial e lista resultados com link para o Cifra Club em nova aba`; `colar texto e usar chama parseCifraText e onPick com rawLyrics`; `botão Usar desabilitado com campo vazio`; `mostra erro da API no diálogo`.
- [ ] **Step 2:** vitest → FAIL.
- [ ] **Step 3:** Implementar, copiando a estrutura do `YoutubeSearchDialog`.
- [ ] **Step 4:** Gates do admin → PASS.
- [ ] **Step 5:** Commit `feat(worship): buscar e colar cifra ao inserir louvor`.

### Task 10: Validação ponta a ponta e fixtures reais

**Files:**
- Create: `apps/api/src/modules/worship/sync/fixtures/transcript-<slug>.json` (3 músicas) e casos em `lyrics-aligner.spec.ts`
- Modify: `docs/superpowers/specs/2026-12-06-louvor-sincronizacao-automatica-design.md` (seção "Resultados na qa")

- [ ] **Step 1:** Subir local (`README.md` da raiz + `docker compose -f docker-compose.dev.yml up -d transcriber`), `TRANSCRIBER_URL` apontando para ele.
- [ ] **Step 2:** No painel, inserir 3 louvores reais com áudio do YouTube e cifra; esperar `Tempos sugeridos`. Anotar por música: slides com tempo / total, quantos estão a menos de 1 s do certo (conferindo no player), duração do job.
- [ ] **Step 3:** Salvar as 3 transcrições (coluna `transcript`) como fixtures e acrescentar ao spec do alinhador um teste por música: `≥ 70% dos slides com tempo` e os tempos conferidos à mão dentro de 1 s.
- [ ] **Step 4:** Gates da API e do admin → PASS.
- [ ] **Step 5:** Registrar os números no spec, commit `test(worship): fixtures reais da sincronizacao`, abrir PR para `qa` e, após deploy na qa, repetir a medição na VPS (tempo por música e uso de CPU com `docker stats`).
