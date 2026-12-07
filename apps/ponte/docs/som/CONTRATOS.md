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
