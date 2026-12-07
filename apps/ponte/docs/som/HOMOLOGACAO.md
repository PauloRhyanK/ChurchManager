# Estúdio de som — homologação, implantação e rollback

Este é o roteiro presencial (gates G0–G7) e o runbook. **Nada aqui foi
executado em equipamento real.** O código foi testado offline (simulação,
falsos e sinais sintéticos). Cada função fica desligada até o gate dela ser
registrado com técnico presente, data, versão e evidência.

Aprovar o escopo do projeto **não** autoriza mexer na mesa. Não usar o culto
como primeiro teste.

## Regras que valem em todos os gates

- Sem público e fora de horário de culto.
- Técnico do som presente; o nome dele vai no registro do gate.
- Antes de começar: backup da Ponte (pasta `pc/` e `_som/`) e export manual das
  cenas/roteamento da X32 feito **pelo técnico** na própria mesa.
- A Ponte nunca grava cena, snippet, roteamento, patch, nomes nem ganho. Isso
  é código (`ponte/som/x32/escrita.py`), não configuração.
- Se um gate falhar: a flag continua desligada e a operação segue como antes.

## G0 — preparação (nada altera a X32)

1. Confirmar a versão da Ponte no PC do som (`/api/versao`).
2. Instalar dependências do estúdio (ver [INSTALAR.md](INSTALAR.md)) **sem** ligar `som.ativo`.
3. Rodar `python rodar_testes_offline.py som` no PC do som: tudo OK.
4. Registrar: data, técnico, versão, máquinas e versões (Windows, Reaper, OBS, Holyrics).

## G1 — captura USB, Reaper e leitura OSC

Objetivo: provar que a captura convive com o Reaper e que a leitura da mesa é estável.

1. Com o Reaper aberto e o VS tocando, ligar `som.ativo: true`, `modo: ensaio`,
   flags `captura` e `x32_leitura` (tela **Segurança e flags**).
2. Em **Diagnóstico**: estado `capturando`, 32 canais, 48 kHz, overflows estáveis,
   idade do bloco < 50 ms. Se aparecer `ocupado`, **não** forçar: anotar a API
   (WDM-KS/ASIO) e decidir com o técnico (ver pendência física 1 do pacote).
3. O VS não pode parar nem estalar. Rodar 30 min e anotar CPU, underruns e perdas.
4. Leitura da mesa: em **X32 do salão**, estado `lendo`, cena atual correta.
5. Cobertura externa: o técnico mexe, na superfície e no app do celular, em
   fader, mute, EQ e troca de cena. Para cada um, conferir na linha do tempo:
   o evento aparece como **"Externa — origem indeterminada"** (ou "Achada na
   reconciliação"), sem autor inventado. Registrar o que NÃO apareceu.
   Atualizar a matriz de cobertura (`Catalogo.atualizar_cobertura`).
6. Confirmar no ROUTING da mesa a origem de USB 25–30 e 31/32 (provável Main L/R).
   Marcar na **Calibração** como `mapeado` só o que o técnico confirmar.

Evidência: prints do Diagnóstico, export NDJSON da sessão, planilha de cobertura.

## G2 — OBS do notebook (SRT) e monitor

1. No notebook: OBS → Fonte de mídia → `srt://0.0.0.0:9000?mode=listener`, formato `mpegts`.
2. No PC do som: configurar `som.srt.destino` com o IP do notebook na LAN, ligar flag `srt`.
3. Conferir no OBS que o áudio chega (só o OBS confirma: a Ponte diz "receptor não confirmado").
4. Medir atraso A/V (bater palma na câmera) e compensar no OBS; anotar p50/p95.
5. Desligar o notebook/OBS: a Ponte tenta de novo sem acumular atraso; religar e conferir.
6. Monitor na LAN: ligar flag `monitor`, abrir em outro aparelho pareado, ouvir.

## G3 — permissões do Aux e automação do vídeo

1. Escolher com o técnico o que pode ser escrito, por exemplo só
   `auxin/01/mix/on`, `auxin/02/mix/on` e os faders do Aux 1/2 com teto
   (0,75 ≈ 0 dB) e passo máximo. Escrever isso em `som.x32.escrita`.
2. Modo `ensaio`, flag `x32_escrita`. Em **X32 do salão**, mandar um comando:
   ver as etapas *pedido → autorizado → enviado → confirmado por leitura*.
3. Mexer no mesmo Aux na superfície durante um lease: a Ponte para de escrever
   e, no fim, **não** desfaz o ajuste humano.
4. Ligar a regra **Vídeo do Holyrics** (modo ensaio). Tocar um vídeo no
   Holyrics: snapshot, fade, desmute, fim, restauração. Repetir com ajuste
   manual no meio, com o cabo de rede puxado e com vídeo sem fim (timeout).
5. Conferir que a ação `GetMediaPlayerInfo` existe na versão do Holyrics da
   igreja (se não existir, a regra nunca dispara: correto, mas sem utilidade).

## G4 — luz musical

1. Calibração de pan/tilt das cabeças já validada (`/calibrar`).
2. Em `/luzes/musical`, prévia sem enviar. Depois flag `luz_musical` e
   "Enviar ao motor de luz" com o palco vazio.
3. Conferir: só atenua o brilho da cena, sem estrobo, sem flash; ao parar o
   som ou com a pregação, volta ao ambiente; ao fechar o estúdio, a luz volta
   à cena em menos de 1 s.
4. Medir atraso batida → luz (filmar em câmera lenta) e anotar.

## G5 — mix digital A/B, gravação consentida e replay

1. Comparar o master digital com o par confirmado (A/B) com o técnico.
2. Gravar um ensaio com consentimento registrado (quem autoriza, aviso dado).
3. Abrir o replay: letras, batidas e alterações na linha do tempo; nenhuma
   escrita real durante o replay.
4. Testar disco quase cheio (reserva) e exclusão autorizada.

## G6 — assistente

1. Modo observador num ensaio: sugestões fazem sentido? Registrar feedback.
2. Copiloto: aprovar algumas; conferir limites (≤ 1 dB/passo, ≤ 3 dB/30 s).
3. Autonomia: autorização **separada**, por escrito. Sem ela, fica indisponível.

## G7 — piloto e liberação

1. Release piloto fora do culto; regressão (Holyrics, OBS, luz, VS, painel).
2. Testar atualização e **rollback** (abaixo).
3. Aprovação explícita do dono do projeto para ligar em culto.

## Registro de cada gate

| Gate | Data | Técnico | Versão Ponte | Ambiente | Testes | Evidência | Pendências | Decisão |
|---|---|---|---|---|---|---|---|---|
| G0 | | | | | | | | |
| G1 | | | | | | | | |
| G2 | | | | | | | | |
| G3 | | | | | | | | |
| G4 | | | | | | | | |
| G5 | | | | | | | | |
| G6 | | | | | | | | |
| G7 | | | | | | | | |

O mesmo registro pode ser feito na tela **Segurança e flags** (PC do som,
local): `POST /api/som/homologacao` com gate, técnico, evidência e decisão.

## Runbook

**Antes:** sem culto marcado; espaço em disco; backup de `pc/` e `pc/_som/`;
Reaper, YAMLs e serviço atual preservados.

**Instalar/atualizar:** pelo fluxo normal da Ponte (Atualizar agora / `/baixar`).
O estúdio vem desligado. Dependências do estúdio à mão (INSTALAR.md).

**Durante a operação, o operador pode:** pausar automações e assistente
("Assumir controle"), escolher fallback confirmado na Distribuição, desligar
a gravação, voltar a um preset digital anterior, desligar qualquer flag.

**Erro crítico:** desligar `som.ativo` e reabrir a Ponte (o resto da Ponte não
depende do estúdio); preservar `pc/_som/`; se preciso, restaurar a versão
anterior da Ponte pelo `_versao_anterior` do atualizador. **Nunca** restaurar
cena ou roteamento da X32 automaticamente: isso é com o técnico, na mesa.

**Rollback do estúdio:** `som.ativo: false` basta. Para tirar também o gancho
da luz musical, nada a fazer: sem o estúdio, `Movimento.definir_musical`
nunca é chamado e o motor se comporta como antes.
