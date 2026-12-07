# Church Audio Studio — arquitetura real (no clone)

Base: `origin/qa` em 0c84918 (06/12/2026), worktree `.worktrees/som-estudio`.
O pacote de planejamento propunha nomes e rotas; aqui está o que existe de fato.

## Inventário da Ponte que o estúdio usa (conferido no código)

| Peça existente | Onde | Como o estúdio usa |
|---|---|---|
| Servidor Flask monolítico | `pc/app.py` | registra o blueprint `ponte/som/rotas.py` em `main()`; ganchos no bloco "estudio de som" |
| Papel da máquina | `maquina.yaml`, `_carregar_maquina()` | o estúdio roda no PC com `som.ativo`; o PC do som lê o culto da principal |
| Autenticação | `ponte/acesso.py`, `_barrar_operador()`, `_e_local()` | leitura = local ou pareado; comando = pode comandar + `X-Ponte-Operador: 1`; governança = só local |
| Simulação/treino | `PONTE_SIMULAR=1`, `ponte/isolamento.py` | força o estúdio em simulação (sem hardware, sem rede para fora) |
| Estado do culto | `_estado` (Holyrics/OBS), `_ordem`, `_estado_do_culto` | `ponte/som/contexto.py` lê a cada 1 s e emite só mudanças |
| Holyrics | `ponte/holyrics.py`, `_contexto["holyrics_saude"]` | `GetMediaPlayerInfo` (só leitura) para o vídeo; o PC do som pede à principal (`/api/som/midia-holyrics`) |
| Motor de luz (único escritor DMX) | `ponte/movimento.py`, `ponte/luzes.py`, `ponte/seguidor.py` | gancho novo `Movimento.definir_musical(fonte)`: só atenua brilho, vence em 0,5 s |
| Histórico do operador | `ponte/historico.py`, `_anotar()` | alertas do estúdio também aparecem no "Aconteceu agora" |
| Atualização | `ponte/atualizar.py`, `ponte/versao.py` | `_som/` e `*.db/*.flac` ficam fora da atualização e do Git |
| Medidores do OBS | `ponte/obs_ouvinte.py` | não reaproveitado: o estúdio mede o áudio que ele mesmo captura |
| VS/Reaper | `ponte/vs.py`, `ponte/vs_reaper.py` | intacto; a captura nunca toma o dispositivo (estado `ocupado`) |
| `ponte/mesa.py`, `estudio.html` | mesa de teste de **luz** e Estúdio de luz | nomes parecidos, nada a ver com som: não tocados |

Os scripts originais do levantamento (`x32_ler.py`, `x32_retrato.py`,
`enviar_audio_obs.py`, `medir_xusb.py`) **não** foram copiados para o repositório
(têm IP, MAC e nomes reais). As ideias foram reimplementadas com
observabilidade: `x32/observador.py` (retrato + `/xremote` + reconciliação),
`transporte.py` (SRT com fila limitada, backoff, `terminate→kill`),
`captura.py` (WDM-KS primeiro, sem forçar exclusividade).

## Diagrama (revisado)

```mermaid
flowchart LR
  subgraph PCSOM[PC do som - papel som, som.ativo]
    CAP[captura.py<br/>produtor único, anel, consumidores]
    CAP --> DSP[mixer.py + dsp.py<br/>mix digital TRANSMISSÃO]
    CAP --> ANA[analise.py<br/>RMS/pico/FFT/onset/BPM/click]
    CAP --> REC[gravacao.py<br/>WAV 24 bits segmentado + manifesto]
    DSP --> SRT[transporte.SaidaSRT<br/>FFmpeg AAC/MPEG-TS]
    DSP --> MON[transporte.MonitorLAN]
    ANA --> LUZM[luz_musical.py]
    ANA --> IA[assistente.py]
    IA -->|só digital, limites| DSP
    OBSX[x32/observador.py<br/>xremote + polling] --> REG
    GUARDA[x32/escrita.py<br/>allowlist + readback + lease] --> OBSX
    AUT[automacao.py] --> GUARDA
    AUT --> DSP
    AUT --> LUZM
    CTX[contexto.py] --> REG
    REG[(eventos.py<br/>SQLite WAL RT01)]
    DSP --> REG
    ANA --> REG
    REC --> REG
  end
  X32[(X32)] -- USB 32 canais --> CAP
  X32 <-- OSC UDP 10023 --> OBSX
  SRT -- SRT LAN --> OBS[OBS do notebook]
  LUZM -->|fatores 0..1| MOV[movimento.py<br/>motor DMX existente]
  MOV --> DMX[(SL3000 / Art-Net)]
  PRINC[PC principal<br/>Holyrics, ordem, OBS] -- /api/estado, /api/som/midia-holyrics --> CTX
```

Decisões técnicas (reversíveis):
- **Um produtor de eventos por instalação (o PC do som).** O contexto do culto é
  lido da principal por HTTP na LAN, já carimbado com a hora de observação do
  PC do som. O `outbox` existe no banco para consolidação futura entre PCs;
  hoje não há outro produtor, então nada é enviado à VPS.
- **SQLite WAL** com thread escritora em lotes; medições de 1 s em tabela própria.
- **numpy obrigatório, scipy opcional, sounddevice só no PC do som**, fora do
  `requirements.txt` (o atualizador desfaz tudo se o pip falhar).
- **Simulação contra uma X32 simulada em 127.0.0.1**: a guarda roda de verdade;
  a escrita é permitida só porque o alvo é o simulador.
- **SRT nunca na simulação**; monitor LAN pode (é local).
- **Taxa de polling da X32 real: 50 msg/s** até o G1 medir o limite; a simulada usa 1500/s.
- **Contrato da tela = estado do protótipo.** `som.js` é a mesma tela no
  protótipo (`?prototipo=1`) e na Ponte; `servico.Estudio.estado()` monta esse formato.

## Matriz requisito → arquivos → testes

| ID | Arquivos | Testes (offline) | Físico (gate) |
|---|---|---|---|
| A01 | `captura.py` | `_testar_som_captura.py` §1–4, `_testar_som_estudio.py` §1, §8 | G1 |
| A02 | `transporte.py`, `servico.py` (SRT/monitor/fallback), tela Distribuição | `_testar_som_captura.py` §5–6 | G2 |
| A03 | `analise.py`, `mixer.py` (pré/pós), tela Diagnóstico | `_testar_som_dsp.py` (analisador), `_testar_som_estudio.py` §1 | G1 |
| A04 | `gravacao.py`, `servico.py` (replay) | `_testar_som_captura.py` §7–8, `_testar_som_estudio.py` §7 | G5 |
| X01 | `x32/catalogo.py`, `x32/observador.py` | `_testar_som_x32.py` | G1 |
| X02 | `x32/observador.py` | `_testar_som_x32.py` (perda/reordem/stale/reconexão) | G1 |
| X03 | `x32/escrita.py`, `ExecutorAuxX32` | `_testar_som_x32.py`, `_testar_som_estudio.py` §3–4 | G3 |
| X04 | `calibracao.py`, tela Calibração | `_testar_som_nucleo.py` §2 | G1 |
| M01–M03 | `mixer.py`, `dsp.py` | `_testar_som_dsp.py`, `_testar_som_estudio.py` §2 | G5 |
| M04 | `som.js` (Operacional/Estúdio/Diagnóstico, SALÃO × TRANSMISSÃO) | navegação das 17 telas (protótipo e Ponte simulada) | G7 |
| U01–U03 | `automacao.py`, `contexto.py` (mídia Holyrics), `servico.py` | `_testar_som_nucleo.py` §3, §6; `_testar_som_estudio.py` §4 | G3 |
| L01–L03 | `analise.py`, `luz_musical.py`, `movimento.py` (gancho) | `_testar_som_nucleo.py` §4, `_testar_som_estudio.py` §5, regressão de luz | G4 |
| I01–I02 | `assistente.py` | `_testar_som_nucleo.py` §5, `_testar_som_estudio.py` §6 | G6 |
| T01–T03 | `eventos.py`, `tempo.py`, `contexto.py`, tela Linha do tempo | `_testar_som_nucleo.py` §1, `_testar_som_estudio.py` §7 | G1/G5 |
| S01 | `servico.py` (modos, flags, gates), `isolamento.py` | `_testar_som_estudio.py` §3 | G7 |
| S02 | `app.py` (ganchos), `versao.py`, `.gitignore`, `requirements-som.txt`, docs | `rodar_testes_offline.py` (regressão inteira) | G7 |

## Desvios do pacote (justificados)

- **Rotas**: `/api/som/*` como proposto; ações em `POST /api/som/<rota>` (lista
  em `servico.Estudio._a_*`). Leitura extra sem senha, como `/api/estado`:
  `/api/som/hora` e `/api/som/midia-holyrics` (só leitura, LAN).
- **C12 em `/luzes/musical`**: página própria ligada a partir de `/luzes` e de
  `/templo` (o editor de luz atual), usando a mesma tela do estúdio.
- **Pares de luz 1+6, 2+3, 4+5** mapeados nas bases do teto do patch da igreja
  (129, 113, 145). Movimento pan/tilt **não** é mexido pela luz musical; só
  brilho, e só atenuando. Movimento musical fica para depois do G4.
- **Aprendizado** é estatística sobre correções + A/B offline com holdout por
  sessão; não há modelo treinado (o pacote pede não confundir os dois).
