# Church Audio Studio — contratos internos (versão 1)

Contrato entre os módulos de `pc/ponte/som/`. Mudança incompatível sobe a versão
(`ponte/som/__init__.py`: `SCHEMA_VERSION`, `CONTRATO_API`). Nomes em português,
como o resto da Ponte. Textos para pessoas em pt-BR com acento; comentários sem.

## 1. Regras que valem para todos

- **Callback de áudio**: só copia o bloco e faz `put_nowait`. Sem I/O, rede, log
  síncrono, alocação grande, trava disputada ou inferência.
- **Filas sempre limitadas** (`queue.Queue(maxsize=...)` ou `collections.deque(maxlen=...)`),
  com contador de descarte e lacuna (`registro.registrar_gap`) quando descartar.
- **Namespaces**: `digital/...` (mixer da transmissão, nunca gera OSC) e `x32/...`
  (mesa física). Nenhum código do mixer importa `ponte.som.x32`.
- **numpy** é obrigatório no pacote; **scipy** é opcional (acelera filtros; o
  caminho sem scipy dá o mesmo resultado numérico, mais devagar). **sounddevice**
  e **FFmpeg** só no PC do som real; ausentes ⇒ status `indisponivel` com motivo,
  nunca exceção que derrube a Ponte.
- Nada aqui abre porta para a internet. OSC só para o IP da mesa configurado.
- Testes: `pc/_testar_som_<area>.py`, estilo dos testes da Ponte (função
  `conferir(nome, condicao, detalhe)`, imprime `FALHAS: n`, `sys.exit(1)` se falhar),
  sem equipamento, sem rede externa, rodando com `PONTE_SIMULAR=1`.

## 2. Linha do tempo (`ponte/som/eventos.py`) — já implementado

```python
reg = Registro(caminho_db, produtor_id, relogio, contexto=fn, modo=fn).comecar()
reg.emitir(tipo, resource=..., old=..., new=..., unit=..., origin=..., quality=...,
           device_id=..., actor_id=..., correlation_id=..., causation_id=...,
           source_at=None, payload={...})            # nunca bloqueia
reg.registrar_gap(motivo, recurso=None, inicio=utc_s, fim=utc_s, device_id=None, **extra)
reg.salvar_snapshot(device_id, estado_dict, revision=n, motivo="baseline")
reg.consultar(sessao=, desde=, ate=, tipos=[...], familias=[...], recurso="x32/ch/*", origem=, limite=)
```

`tipo` = `<familia>.<objeto>.<acao>`; famílias: culto, musica, projecao, x32, audio,
luz, obs, vs, automacao, ia, sistema, telemetry, comando, snapshot, gravacao,
feedback, mixer, calibracao, distribuicao, replay.
`origin` ∈ ponte_confirmada, ponte_solicitada, externa_origem_indeterminada,
origem_desconhecida, inferida_reconciliacao, operador_ponte, automacao, ia, sistema,
simulacao, replay. `quality` ∈ observed, reconciled, commanded, inferred, simulated,
measured, requested, derived. Nunca inventar `actor_id` de quem mexeu na mesa.
Janela de medição: tipo `audio.metrics.window` (vai para tabela própria).

Ciclo de vida de comando (X32, mixer, automação, IA) com o mesmo `correlation_id`:
`comando.requested` → `comando.authorized` | `comando.denied` → `comando.sent` →
`comando.confirmed` | `comando.timeout` | `comando.partial` | `comando.conflict`;
restauração: `comando.restored` | `comando.restore_skipped`.

## 3. Captura (`captura.py`)

```python
Bloco = namedtuple("Bloco", "indice taxa dados utc mono_ns flags")
# indice: amostra absoluta do 1º quadro (int); dados: np.float32 (quadros, canais);
# utc: estimativa do 1º quadro; flags: {"overflow": bool, "simulado": bool}
cap = CapturaSimulada(taxa=48000, canais=32, bloco=480, cenario=..., registro=reg) | CapturaDispositivo(...)
ass = cap.inscrever("mixer", max_blocos=64)   # fila própria; cheia => descarta o MAIS ANTIGO e conta
blk = ass.obter(timeout=0.1)                  # Bloco ou None
ass.perdidos; ass.lacunas                    # contadores
cap.comecar(); cap.parar(); cap.status()     # status: estado, dispositivo, api, taxa, canais,
                                              # blocos, overflows, ultimo_bloco_idade_ms, erro
```
Estados: `parado`, `iniciando`, `capturando`, `sem_dispositivo`, `ocupado`, `erro`,
`indisponivel`. Dispositivo ocupado (Reaper) ⇒ `ocupado`, tenta de novo com backoff,
nunca força exclusividade.

## 4. Análise (`analise.py`)

```python
an = Analisador(taxa, canais)                 # estado por canal
m = an.processar(bloco.dados)                 # dict: rms_db[c], pico_db[c], clip[c], ativo[c], bandas_db[c][6], onset[c]
agg = Agregador(janela_s=1.0)                 # média/máximo para persistir 1 Hz
bpm = EstimadorBPM(taxa_envelope)             # .alimentar(envelope_bloco) -> {bpm, confianca}
```
dBFS de amostra ≠ true peak; o campo chama-se `pico_db` (sample peak).

## 5. Mixer digital (`dsp.py`, `mixer.py`)

```python
mx = Mixer(taxa=48000, canais=32, mapa=calibracao_dict)
estereo, med = mx.processar(dados_float32)   # estereo (quadros, 2); med: pre/pos por canal, master
mx.ajustar(alvo, parametro, valor, ator, motivo, expected_revision=None)  # valida e devolve dict
mx.estado(); mx.revisao                       # revisao sobe a cada ajuste
Presets(pasta).salvar/listar/carregar/comparar/restaurar
```
Alvos: `canal:N` (1–32), `grupo:<id>`, `master`, `monitor`. Click/MD/retornos/duplicata
de Main L/R fora do master por padrão. Limitador do master sempre ativo (pode
mudar o teto, não desligar). Solo é só do barramento de monitor.

## 6. X32 (`x32/`)

```python
cat = Catalogo()                              # todos os parâmetros conhecidos + cobertura
obs = ObservadorX32(host, porta, registro, catalogo, relogio, transporte=UdpTransporte|fake)
obs.comecar(); obs.estado(); obs.diff(snap_a, snap_b); obs.stale
guarda = GuardaDeEscrita(obs, allowlist, modo=fn, autorizacao=fn, registro)
guarda.comandar(caminho, valor, ator, motivo, idempotency_key, expected_revision) -> resultado
SimuladorX32(porta=0)                         # UDP local para testes e modo simulação
```

## 7. Gravação, replay e transporte

```python
grav = Gravador(pasta, registro, taxa, mapa)
grav.iniciar(consentimento={autor, proposito, escopo, validade}, canais=[...], incluir_master=True)
grav.escrever(bloco, master=None)            # não bloqueia
grav.pausar(); grav.retomar(); grav.parar() -> manifesto
rep = Reprodutor(caminho_manifesto); rep.ler(indice, quadros); rep.duracao_amostras
srt = SaidaSRT(destino, porta, kbps, ffmpeg=caminho, registro); srt.enviar(estereo); srt.status()
```

## 8. HTTP (`rotas.py`)

Prefixo `/api/som`. Toda resposta JSON tem `contrato`, `namespace`, `modo`,
`revisao`, `em` (UTC), `stale`, `request_id`. Todo POST exige o cabeçalho
`X-Ponte-Operador: 1`, `idempotency_key` e motivo; recusa stale, conflito
(`expected_revision`), fora de limite e não autorizado. Streaming de estado e
medidores por SSE (`/api/som/fluxo`), até 15 Hz; PCM nunca vai em JSON.

## 9. Ações de mesa (`acoes.py`, `acoes_execucao.py`)

Botões nomeados que fazem várias coisas de uma vez. **Não são cenas da X32**:
a Ponte nunca grava, carrega nem apaga cena. Arquivo `_som/acoes.json`
(`schema: 1`), uma entrada por ação com a versão atual e as 10 anteriores.

### 9.1 Modelo

```json
{"id": "micpastor", "nome": "Microfone do pastor", "icone": "mic",
 "passos": [{"tipo": "ligar", "alvo": "ch/17"},
            {"tipo": "fader", "alvo": "ch/17", "db": -5, "fade_s": 1.5}],
 "confirmar": true, "desfazer": true, "favorita": true,
 "versao": 3, "em": 1765650000.0, "autor": "Ana (operador)"}
```

- `id`: `[a-z0-9]{1,32}` (gerado do nome quando vazio). `nome`: até 40 letras.
- `icone` ∈ `mic, mic-off, pc, pc-off, vozes, silencio, mais, menos, musica,
  palavra, transmissao, estrela, luz, sino`.
- Passos (1 a 12), em ordem:

| tipo | campos | o que faz |
|---|---|---|
| `ligar` / `desligar` | `alvo` | `<alvo>/mix/on` (DCA: `dca/N/on`) = 1 / 0 |
| `fader` | `alvo`, `db` (-90 a 0), `fade_s` (0 a 10, padrão 1,5) | fader até o nível, em degraus ≤ passo máximo da regra |
| `preset` | `nome` | aplica um preset do mix **digital** da transmissão |
| `transmissao` | `delta_db` (-6 a +6, ≠ 0) | sobe/baixa o master do mix digital |

- `alvo` ∈ `ch/01–32`, `auxin/01–08`, `bus/01–16`, `mtx/01–06`, `dca/1–8`, `main/st`.
  Caminho OSC cru (`caminho`) é recusado.
- Recusado na validação, com texto em pt-BR: cena, roteamento, patch, ganho,
  trim/headamp, nomes, links, config, load/save. A guarda recusa de novo
  (`x32/escrita.py`: `PROIBIDOS` e allowlist só de fader e liga/desliga).
- `confirmar`: padrão `true` se houver passo físico. `desfazer`: padrão `true`.
- Ação válida ≠ ação permitida: o que pode mexer **agora** é a allowlist da
  guarda (`som.x32.escrita`, combinada com o técnico) + modo + flag `x32_escrita`.

### 9.2 Execução

1. Confere **todos** os passos antes de enviar qualquer coisa (allowlist,
   modo, homologação ao vivo, flag de escrita, faixa da regra, leitura atual).
   Um passo negado ⇒ `status: negado` e nada é enviado.
2. Lease dos parâmetros físicos (valor de antes), validade `DESFAZER_S` = 300 s.
   Uma ação nova nos mesmos parâmetros substitui a anterior (que perde o desfazer).
3. Passos em ordem pela `GuardaDeEscrita` (leitura antes e depois). O fader
   anda em degraus ≤ 95% do `passo_max`, partindo do valor **lido**.
4. Para no primeiro passo que falhar: `status: parcial` (algo confirmou) ou o
   status do passo (`negado`, `timeout`, `conflito`). Os seguintes ficam
   `nao_executado`.
5. Mexida humana (mesa, ou painel com `humano=True`) revoga o lease: a Ponte
   não escreve mais e o desfazer pula aquele parâmetro.

Desfazer: libera o lease restaurando só o que continua como a Ponte deixou; o
mix digital volta se ninguém o mexeu depois (mesma revisão). Uma vez só.

### 9.3 HTTP

Envelope e regras da seção 8 (marca `X-Ponte-Operador: 1` em todo POST).

| Rota | Corpo | Resposta |
|---|---|---|
| `GET /api/som/acoes` | — | `acoes[]` (com `fisica`, `resumo[]`, `ultima`), `icones`, `tipos`, `alvos[]` (`alvo, nome, liga, fader, max_db`), `presets[]`, `escrita_x32`, `desfazer_s` |
| `POST /api/som/acoes` | `{acao, expected_versao?}` | `{acao}`; versão diferente ⇒ 409 `conflito: true` |
| `POST /api/som/acoes/apagar` | `{id, expected_versao?}` | `{nota}` |
| `POST /api/som/acoes/duplicar` | `{id}` | `{acao}` |
| `POST /api/som/acoes/previa` | `{id}` ou `{acao}` (em edição) | `{pode, itens[]: {passo, caminho, agora, depois, muda, pode, motivo}}` |
| `POST /api/som/acoes/<id>/executar` | `{idempotency_key, confirmado, motivo?}` | ver abaixo |
| `POST /api/som/acoes/<id>/desfazer` | `{execucao_id?}` (padrão: a última) | `{itens[]: {caminho, status, motivo}, restaurados, pulados}` |
| `POST /api/som/acoes/<id>/simular` | — | como executar, com `simulado: true` e o desfazer da areia |

`confirmado: true` é obrigatório quando a ação tem `confirmar` (senão 400).
Mesma `idempotency_key` ⇒ `status: duplicado`, nada reenviado.

Resposta de executar:

```json
{"ok": true, "execucao_id": "3f2a…", "status": "confirmado|parcial|negado|timeout|conflito|duplicado",
 "erro": null, "desfazer": true, "desfazer_s": 300,
 "passos": [{"indice": 1, "passo": "ch/17 até -5 dB em 1.5 s", "caminho": "ch/17/mix/fader",
             "pedido": -5.0, "enviado": -5.0, "confirmado": -5.1, "status": "confirmado",
             "motivo": null, "correlation_id": "…"}]}
```

`pedido` = o que a ação quer; `enviado` = o último valor mandado à mesa;
`confirmado` = o que a leitura de volta mostrou (fader em dB, liga/desliga
como `ligado`/`desligado`).

Simular roda numa **areia**: X32 simulada própria, com a mesma allowlist da
guarda real e uma cópia do mix digital. Nada vai à mesa do estúdio.

RT01 (mesmo `correlation_id` = `execucao_id`, `actor_id` = quem pediu):
`comando.acao.requested` → `comando.acao.denied` | `comando.acao.completed` |
`comando.acao.partial`; `comando.acao.undone`; `comando.acao.simulated`
(`origin: simulacao`); edição: `comando.acao.saved`, `comando.acao.deleted`.
Cada passo físico tem também o ciclo `comando.*` da guarda (seção 2).

### 9.4 Repasse entre PCs da igreja

O PC que não fala com a mesa (a principal) repassa `/api/som/*` ao PC do som
(`som.dono`). Com a chave:

- **Chave automática** (padrão, ninguém copia nada): o PC do som (estúdio
  ligado e com `principal` no `maquina.yaml`) sorteia uma chave
  (`secrets.token_urlsafe(32)`) uma vez, guarda em `DADOS/som_pareamento.json`
  e a cada 60 s faz `POST /api/som/anunciar {porta, chave}` na principal. A
  principal só aceita de IP privado ou local, sem `X-Forwarded-For`; o
  endereço do dono vem do IP da conexão, nunca do corpo. Ela guarda a
  **primeira** chave e depois aceita só a mesma (o endereço pode mudar). Uma
  chave nova só é aceita do mesmo IP (PC reinstalado) ou quando o PC do som
  antigo não responde mais `/api/som/estado`; senão **409**, com aviso no
  painel. Nenhuma rota devolve a chave.
- **Chave à mão** (opcional): `som.dono` e `som.chave_repasse` no
  `config.yaml` valem primeiro e desligam o anúncio. Sem chave nenhuma, vale o
  comportamento antigo (o dono autentica o pedido como aparelho e depende de
  `operador.permitir`).
- **Cabeçalhos** enviados pelo PC que repassa: `X-Ponte-Chave-Som: <chave>` e
  `X-Ponte-Autor-Som: <autor original, URL-encoded, até 60>`.
- **No dono**: chave certa ⇒ o pedido é aceito sem pareamento e o RT01 grava
  `"<autor original> (pelo PC <ip>)"`. Cabeçalho presente com chave errada,
  vazia ou o dono sem chave ⇒ **403**
  `{"ok": false, "erro": "Repasse entre PCs recusado: chave do som ausente ou errada (…)"}`,
  sem cair para outra autenticação.
- Governança (`SO_LOCAL`: modo, flags, gates, exclusões, allowlist) continua
  só no próprio PC do som, com ou sem chave.
- A chave nunca sai da rede da igreja (não vai para a VPS nem para o espelho).

## 10. Controle de longe (`remoto.py`, versão web `/som`)

A igreja liga para a VPS, nunca o contrário. Caminho de um toque no celular:

```
celular (web /som, senha da equipe + aparelho pareado)
  → POST /api/som-longe/executar   (VPS: confere o que a igreja anunciou e põe na fila)
  → principal busca a fila (espelho, tipo "som")
  → PC do som: POST /api/som/remoto/pedido com a chave do repasse (9.4)
  → remoto.Remoto.pedido decide → acoes/<id>/executar pela guarda
  → resultado volta na próxima volta do espelho (resultados_web)
```

- **Pareamento**: no PC do som (ou na principal, repassado com a chave),
  `POST /api/som/remoto/codigo {nome, perfil}` gera um código de 8 letras,
  uso único, 10 min (`perfil` ∈ operador, supervisor, acompanhar). Na web, o
  aparelho logado digita o código; a web cria um segredo aleatório (cookie
  `ponte_som`, HttpOnly, SameSite=Strict, 180 dias) e o leva na fila. O PC
  guarda só o SHA-256 do segredo, com o nome e o perfil escolhidos no PC.
- **Retrato para a web** (`GET /api/som/remoto/web`, só local ou com a chave;
  a principal manda junto do espelho, campo `som`):
  `{versao, ativo, em, codigos[]: {resumo, expira_em}, aparelhos[]: {resumo, nome, perfil, pode},
  acoes[]: {id, nome, icone, confirmar, favorita, fisica, ultima}, estado: {modo, x32, escrita}}`.
  Só resumos SHA-256; nenhum segredo, nenhum áudio.
- **Pedido** (fila → `POST /api/som/remoto/pedido`, só local ou com a chave):
  `{op: parear|executar|desfazer, id_pedido, em, token, codigo?, acao?, confirmado?}`.
  O PC recusa (e grava `comando.remoto.denied`): operação desconhecida, sem
  id, sem hora, fora de ±45 s (`VALIDADE_S`), `id_pedido` repetido, aparelho
  não pareado, flag `controle_longe` desligada, perfil sem comando
  (acompanhar; supervisor sem `remoto/intervencao` liberada no PC).
  Aceito ⇒ `comando.remoto.accepted` e a execução da ação com
  `actor_id = "<nome> (<perfil>, de longe)"`.
- **No PC** (`SO_LOCAL` + `LOCAL_OU_PC`): `config/flag controle_longe` (só no
  PC do som), `remoto/codigo`, `remoto/esquecer {id}`,
  `remoto/intervencao {minutos}`; `GET /api/som/remoto` lista aparelhos e
  códigos pendentes (sem hash).
- **Web** (`apps/ponte/web/app.py`): `GET /som` (página `pc/som-longe.html`),
  `GET /api/som-longe`, `POST /api/som-longe/{parear,executar,desfazer,esquecer}`.
  Todas atrás da senha da equipe; os POST exigem `X-Ponte-Operador: 1`
  (CSRF) e o pareamento conta erros por endereço (5 erros ⇒ 1 min).
- Não passa pela chave "aceitar comandos pela web" do painel: o som tem a
  chave dele (`controle_longe`), no PC do som.
- Escuta de longe **não** existe nesta versão (decisão do dono, 07/12/2026).
