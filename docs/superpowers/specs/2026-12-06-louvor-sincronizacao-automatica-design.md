# Louvor: sincronização automática da letra com o áudio e partes pela cifra

Data: 06/12/2026 · Status: aprovado no brainstorming, aguardando revisão do spec

## Objetivo

Inserir um louvor digitando só o nome e sair com letra, partes (verso, refrão, ponte…) e tempos dos slides quase prontos:

- a **letra e as partes** vêm da cifra do Cifra Club;
- o **áudio** vem do YouTube (importação que já existe, via yt-dlp);
- os **tempos** vêm de transcrever o áudio (Whisper) e achar cada trecho da letra na transcrição. Não se encaixa a música inteira; cada slide pega o tempo do pedaço que casou.

Quem usa: quem cadastra louvores no painel (equipe de multimídia/louvor). Sucesso: em louvores comuns, a maior parte dos slides sai com tempo correto (erro < 1 s) e o resto aparece destacado para marcar à mão.

## Decisões

| Tema | Decisão |
|---|---|
| Transcrição | faster-whisper local na VPS, modelo `small` int8, `pt` |
| Onde roda | contêiner próprio `worship-transcriber`, rede interna, CPU e memória limitadas |
| Cifra | busca automática no Cifra Club; reserva: colar link ou texto; sem cifra: organizador por regra atual |
| Alinhamento | TypeScript puro na API, alinhamento de sequências em ordem, tolerante a erro |
| Aplicação dos tempos | direto nos slides sem tempo ou com tempo `SYNC`; `MANUAL` nunca é sobrescrito |
| Fila | tabela no Postgres + laço na API, um job por vez no sistema |

## 1. Fluxo de inserção e estados

**Novo louvor (painel):**

1. Nome (e artista opcional).
2. Dois resultados lado a lado: vídeos do YouTube (busca existente) e cifras do Cifra Club (até 5). O primeiro de cada um vem pré-selecionado.
3. Ao confirmar, a música é criada como rascunho:
   - letra e partes da cifra; sem cifra, a letra colada e o `lyrics-organizer` como hoje;
   - áudio importado do YouTube (`WorshipYoutubeService.import`);
   - job de sincronização criado automaticamente quando há áudio.
4. Abre o editor. Na etapa "Áudio e tempo", um selo mostra o estado: `Na fila` → `Transcrevendo…` → `Alinhando…` → `Tempos sugeridos` | `Falhou` (motivo + "Tentar de novo"). Enquanto houver job ativo, o painel consulta o estado a cada 5 s.

**Música existente:** botão "Sincronizar com o áudio" na etapa de tempo (exige áudio).

**Aplicação do resultado:** cada slide recebe o tempo alinhado se hoje está sem tempo ou com `timeSource = 'SYNC'`. Slides `MANUAL` e `AI` ficam como estão. Slides sem tempo alinhado ficam sem tempo e destacados no editor. Se o editor estiver aberto com alterações não salvas quando o job terminar, o painel recarrega os tempos só depois de salvar (o resultado é aplicado no servidor, sobre a versão salva).

**Realinhar sem retranscrever:** a transcrição bruta fica guardada no job. Se a letra mudar, "Sincronizar com o áudio" reusa a transcrição do último job concluído do mesmo áudio (mesmo `audioUrl`) e só realinha.

### Dados

- `TIME_SOURCES` ganha `'SYNC'` (`worship-document.ts`, DTO e admin).
- Nova tabela `WorshipSyncJob` (`worship_sync_jobs`):
  - `id`, `tenantId`, `songId` (cascade), `audioUrl` (o áudio transcrito);
  - `status`: `QUEUED | TRANSCRIBING | ALIGNING | DONE | FAILED`;
  - `error` (texto pt-BR, nulo), `transcript` (Json, nulo: palavras com início/fim);
  - `matchedSlides`, `totalSlides` (Int, nulos) para o selo ("18 de 22 slides");
  - `createdAt`, `startedAt`, `finishedAt`.
- Índice `(status, createdAt)` para a fila; `(tenantId, songId)` para consulta.

### API (tenant sempre do JWT)

- `POST /worship/songs/:id/sync` → cria job (ou devolve o ativo da mesma música).
- `GET /worship/songs/:id/sync` → último job da música (estado, erro, contagens).
- `GET /worship/cifras/search?q=` → resultados da busca.
- `POST /worship/cifras/parse` com `{ url }` ou `{ text }` → `{ title, artist, rawLyrics }`; o `rawLyrics` sai no formato do organizador (`[Refrão]`, estrofes separadas por linha em branco) e a música é criada pelo `createSong` atual com `organize: true`.
- Nenhum DTO de escrita de música muda.

## 2. Alinhamento (letra × transcrição)

Arquivo: `apps/api/src/modules/worship/sync/lyrics-aligner.ts` (puro, sem rede).

**Entrada:** palavras da transcrição `{ word, start, end }[]`; slides da música com seu texto (ordem em que é cantada); duração do áudio.

**Transcrição:** a letra é passada ao Whisper como `initial_prompt` para orientar o vocabulário.

**Normalização:** mesmo critério do `plain()` do organizador (minúsculas, sem acento, sem pontuação), aplicado palavra a palavra. Cada palavra da letra guarda o índice do slide.

**Casamento:** programação dinâmica (alinhamento global da letra, local na transcrição):

- semelhança entre palavras = 1 − distância de edição normalizada; casam se ≥ 0,7;
- monotônico: a ordem da letra é preservada, então repetições de refrão casam com ocorrências sucessivas;
- pular palavras da transcrição é barato (aplausos, fala, refrão extra, improviso);
- pular palavras da letra custa mais, mas é permitido (estrofe cortada, palavra não ouvida).

Tamanho típico: ~400 × ~800 palavras, abaixo de 1 s em Node.

**Tempo do slide (pelo trecho inteiro):** entre as palavras do slide que casaram, pega a primeira; o início do slide é o tempo dela menos 0,3 s por palavra do slide que ficou antes dela sem casar (limitado a não passar do slide anterior). 

**Confiança:** fração das palavras do slide que casaram. Abaixo de 0,4 → sem tempo. Slides sem palavras (instrumental) → sem tempo.

**Validação final:** o vetor de tempos passa por uma versão tolerante do `validateSuggestion` (`timing-learning.ts`): em vez de recusar tudo, um tempo que quebre a ordem crescente, o intervalo mínimo de 0,1 s ou os limites do áudio vira `null`.

**Premissa:** o documento da música está na ordem cantada, com o refrão escrito a cada vez. A importação da cifra expande repetições abreviadas.

## 3. Cifra, transcritor, erros e implantação

### Leitor de cifra (`apps/api/src/modules/worship/sync/cifra/`)

- `cifra-search.ts`: busca no Cifra Club por título + artista; até 5 resultados `{ title, artist, url }`. Timeout de 8 s, User-Agent genérico, só URLs do domínio `cifraclub.com.br` são aceitas em `parse` por link.
- `cifra-parser.ts` (puro, testado com HTML salvo):
  - descarta linhas só de acordes, tablaturas e linhas tipo "Intro: G D Em";
  - seções `[Refrão]`, `[Ponte]`, `[Pré-Refrão]`, `[Parte 2]`… viram partes, reaproveitando o `HEADER_RE` do `lyrics-organizer` (que passa a reconhecer "Parte N" como verso);
  - expande "(2x)" e "Refrão 2x";
  - aceita também texto colado de cifra.
- Falha de leitura → aviso "Não consegui ler esta cifra. Cole o texto ou o link." e a inserção continua com letra colada.

### Contêiner `worship-transcriber` (`apps/transcriber/`)

- Python + faster-whisper `small` int8, idioma `pt`; modelo baixado no build da imagem.
- `POST /transcribe`: corpo com o áudio + letra (prompt); resposta `{ words: [{ word, start, end }], durationSeconds }`. `GET /health`.
- A API baixa o áudio do R2 e envia; o transcritor não acessa internet nem credenciais.
- Autenticação por token compartilhado (`TRANSCRIBER_TOKEN`); URL via `TRANSCRIBER_URL`.
- Compose (`docker-compose.qa.yml` e `docker-compose.prod.yml`): sem porta publicada, rede interna, `cpus: 1.5`, `mem_limit: 2g`, `restart: unless-stopped`.

### Fila e erros

- Laço na API (`WorshipSyncWorker`) pega o job `QUEUED` mais antigo; um por vez no sistema.
- Ao subir, jobs em `TRANSCRIBING`/`ALIGNING` voltam a `QUEUED`.
- Mensagens de `FAILED` em pt-BR: transcritor fora do ar; tempo esgotado (10 min); áudio acima de 15 min; transcrição vazia (música instrumental ou sem voz); música sem áudio.
- Novo pedido para a mesma música com job ativo devolve o job ativo.
- Sem `TRANSCRIBER_URL` configurado, o botão aparece desabilitado com o motivo (ambiente local sem o contêiner).

### Fora do escopo

- Separação de voz (Demucs) — só se a qualidade decepcionar.
- Detecção de BPM e tom pelo áudio.
- Mudanças na Ponte (`apps/ponte`): ela segue lendo os tempos dos slides como hoje.

## Testes

- API: specs do `lyrics-aligner` (fixtures de transcrições reais em JSON + casos sintéticos: refrão repetido, estrofe cortada, palavras erradas, fala no meio, instrumental); do `cifra-parser` (HTML salvo); do serviço/worker de sync com transcritor falso (estados, retomada, job duplicado, tenant); contrato de DTO com `timeSource: 'SYNC'`.
- Transcritor: teste de fumaça com um áudio curto no build de CI do contêiner.
- Admin: vitest do selo de estado, do botão "Sincronizar com o áudio" e da busca dupla na inserção.
- Gates do AGENTS.md (API e admin) com exit 0.
- Validação manual na `qa` com 3 louvores reais: conferir quantos slides saem certos e o tempo total do job na VPS.

## Riscos

- **Cifra Club muda o HTML ou bloqueia** → reserva de colar; parser isolado e coberto por fixtures para correção rápida.
- **Whisper erra em música com banda alta** → `initial_prompt` com a letra, alinhamento tolerante e confiança por slide; Demucs fica como próximo passo.
- **VPS lenta** (disco já foi causa de 500) → limite de CPU/memória, um job por vez, modelo `small`; medir na `qa` antes da produção.

## Resultados da medição offline (06/12/2026)

Medição fora do app (sem banco nem R2): áudio de 3 louvores do YouTube com legenda manual em português como gabarito (cada legenda = um slide), transcritor `small` int8 local e `alignLyrics`. Transcrições e letras não foram para o repositório.

| | Resultado |
|---|---|
| Slides com tempo | 130 de 147 (88%) |
| A menos de 1 s do gabarito | 65% de todos os slides (74% dos que receberam tempo) |
| A menos de 2 s | 81% |
| Tempo de transcrição | 0,34–0,67× a duração da música num Mac sem carga (um caso com a máquina sobrecarregada: 4,3×) |

Observações para a próxima rodada:
- Frase escrita uma vez e cantada duas vezes seguidas: o alinhador escolhe a repetição de trás; todos os erros acima de 3 s são esse caso (sempre atrasados, +4,9 a +7,2 s).
- Viés de adiantamento: a mediana sai 0,3–0,9 s antes do gabarito (o recuo de 0,3 s por palavra e o início das palavras no Whisper somam).
- Com a letra como `initial_prompt`, o Whisper pode "escrever" letra sobre a introdução instrumental (num caso, o 1º slide saiu 7,2 s atrasado).
- Slides sem tempo são ad-libs ou trechos que o Whisper não ouviu; ficam para marcar à mão, como previsto.
- Falta medir o tempo de transcrição na VPS antes de ligar a sincronização em produção.

## Mudança: transcrição pela API da OpenAI (06/12/2026)

**Por quê:** a VPS de produção tem só 957 MB de RAM; o contêiner `worship-transcriber` (faster-whisper `small`, limite de 2 GB) não cabe nela.

**O que mudou:**

- A API transcreve pela OpenAI: `POST https://api.openai.com/v1/audio/transcriptions`, modelo `whisper-1`, `language=pt`, `response_format=verbose_json`, `timestamp_granularities[]=word` (`OpenAiTranscriberClient`). Custo aproximado: US$ 0,006 por minuto de áudio.
- O prompt é o começo da letra, cortado em 600 caracteres (o Whisper guarda só os últimos ~224 tokens; cortar curto mantém o começo inteiro).
- Áudio acima de 25 MB (limite da OpenAI) é recusado antes de enviar; com a OpenAI, o worker nem baixa áudio acima disso.
- O arquivo vai com a extensão e o tipo do formato detectado pelo conteúdo (MP3, WAV, M4A, OGG, FLAC; sem formato reconhecido, MP3).
- Provedor: com `OPENAI_API_KEY`, OpenAI; senão, com `TRANSCRIBER_URL`, o transcritor próprio (só dev local); sem nenhum, a sincronização fica desligada. O boot registra o provedor ativo, sem a chave.
- Novas mensagens de `FAILED`: chave da OpenAI inválida ou sem permissão (401/403); limite ou crédito esgotado (429); áudio-guia acima de 25 MB. Rede e 5xx usam a mensagem de "fora do ar"; o tempo máximo continua 10 min.
- O serviço `transcriber` saiu de `docker-compose.prod.yml` e `docker-compose.qa.yml`; continua em `docker-compose.dev.yml`. Nesses dois, `TRANSCRIBER_URL` é forçada a vazio, para o `.env` não ligar o transcritor próprio. A chave nunca entra em logs nem em mensagens de erro.
- Implicação: o áudio-guia passa a sair da VPS para a OpenAI (antes ficava na rede interna).
