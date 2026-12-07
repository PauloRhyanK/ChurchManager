# Plano: estúdio de som controlando tudo (começa no domingo, com o ok)

Combinado em 06/12/2026: **nada começa antes do ok do dono no domingo.** Este
plano parte do que já está em produção (estúdio em `/som`, desligado de
fábrica, ligável em Configurações, IPs do OBS e da X32 achados sozinhos,
dependências instaladas sozinhas).

## Objetivo

Operar o som pela Ponte, no PC, no celular da rede da igreja e de longe pela
URL oficial (`ponte.igrejaparaiso.com.br`):

1. **Ações de mesa (presets da Ponte):** botões nomeados que fazem várias
   coisas de uma vez. Por exemplo: "Microfone do pastor" (liga o canal 17 e
   sobe até o nível calibrado), "Som do PC" (desmuta o Aux 1/2 e sobe),
   "Silêncio" (muta vozes), "Volume +3 dB" na transmissão.
2. **Controle de canal:** ligar/desligar microfone, subir/baixar volume, DCA,
   Aux, tudo dentro de limites combinados com o técnico.
3. **Escutar:** ouvir o mix da transmissão ou um canal, na rede da igreja e,
   se autorizado, de longe.
4. **Salvar:** gravar ensaios e cultos autorizados, salvar o mix digital,
   registrar tudo na linha do tempo.
5. **Automático:** a Ponte acha mesa, OBS e placa sozinha, instala o que
   precisa sozinha e mostra o que não achou.

**Ações de mesa** é um conceito novo da Ponte. Não são as cenas da X32: a
Ponte nunca grava, carrega nem apaga cena da mesa, e isso continua. Uma ação
de mesa é uma lista de comandos permitidos, com confirmação e desfazer.

## Linha do tempo (a partir do domingo do ok)

| Etapa | Onde | O que sai | Precisa do técnico |
|---|---|---|---|
| D0 · domingo do ok | igreja, **sem culto** | gates G0/G1: backup das cenas, captura com o Reaper aberto, leitura da X32, conferir a busca automática, confirmar USB 31/32 | sim, cerca de 1 h |
| 1 · ações de mesa | código + ensaio | editor de ações em `/som`, permissões por canal, botões grandes | sim, para a lista de canais e limites |
| 2 · no painel do operador | código | ações de mesa no `/operador` (ícones) e nos passos dos momentos do culto | não |
| 3 · de longe | código + VPS | ações e controle pela URL oficial, pelo canal que já existe | não, mas o dono decide quem pode |
| 4 · escutar de longe | código + VPS | áudio estéreo comprimido pela URL oficial, só para quem tem permissão | o dono autoriza |
| 5 · G2–G6 | ensaios | SRT no OBS, automação do vídeo, luz musical, gravação, assistente | sim, um gate por vez |
| 6 · liberar no culto | igreja | G7: piloto fora do culto, depois ligar | sim |

## Etapa D0 — no domingo, na igreja, sem culto

Roteiro de G0 e G1 em [HOMOLOGACAO.md](HOMOLOGACAO.md). Em resumo:

1. Atualizar o PC do som e conferir `/api/dependencias` (numpy, scipy,
   sounddevice, pyserial instalados).
2. Configurações › Estúdio de som: ligar, modo **ensaio**. Conferir se o IP
   da X32 e do notebook do OBS vieram sozinhos. Pelo levantamento devem ser
   192.168.1.100 e 192.168.1.112.
3. Segurança e flags: ligar **Captura** e **Leitura da X32**.
4. Com o Reaper e o VS tocando: captura `capturando`, VS sem estalo, 30 min estável.
5. O técnico mexe em fader, mute, EQ e cena, na mesa e no app. Cada mudança
   aparece na linha do tempo como "origem indeterminada".
6. ROUTING da mesa: confirmar USB 25–32 e marcar na Calibração.
7. **Combinar com o técnico a lista do que a Ponte pode mexer** (etapa 1).

Saída: G0 e G1 registrados em Segurança e flags, com técnico e evidência.

## Etapa 1 — ações de mesa

**Permissões (com o técnico, no D0):** lista de canais e o que cada um pode.

| Canal / barramento | Pode | Limite sugerido |
|---|---|---|
| 17 Pastor, 18–22 vozes | ligar/desligar, fader | fader até 0 dB, passo máximo 6 dB |
| Aux 1/2 (PC da projeção), Aux 3/4 (PC Audio) | ligar/desligar, fader | até 0 dB |
| DCA 1–4 | ligar/desligar, fader | até 0 dB |
| Main L/R | **não**, ou só desligar em emergência | a decidir com o técnico |
| Cenas, roteamento, ganho, nomes | **nunca** | proibido no código |

**O que construir:**
- Modelo de ação de mesa: nome, ícone, passos. Cada passo pode ser ligar,
  desligar, fader até X dB com fade, ou preset digital da transmissão. Ainda
  por ação: confirmação (sim/não), "desfazer" automático, permissões.
- Editor em `/som`, na tela nova **Ações**, com prévia "o que vai mudar" antes
  de salvar e simulação contra a mesa simulada.
- Execução pela guarda que já existe (allowlist, leitura antes e depois,
  prioridade humana, lease, histórico).
- Desfazer: volta só o que a Ponte mudou e ninguém mexeu depois.
- Botões grandes no `/som` Operacional (ícone + nome curto; detalhe ao passar o mouse).
- Ações iniciais sugeridas, ajustadas com o técnico:
  - "Microfone do pastor" e "Desligar microfone do pastor";
  - "Som do PC (vídeo)" e "Tirar som do PC";
  - "Vozes ligadas", "Silêncio no palco" e "Transmissão +3 dB / −3 dB" (digital).
- Testes contra a mesa simulada, depois ensaio com o técnico (gate G3).

## Etapa 2 — painel do operador e momentos do culto

- Faixa "Som" no `/operador` com as ações de mesa favoritas, só ícones.
- Passo novo `som` nas ações dos momentos. Exemplo: o momento Pregação liga o
  microfone do pastor e o momento Louvor aplica o preset digital do louvor.
  Configurável em Configurações › Ações dos momentos.
- No PC principal, as ações vão para o PC do som, que é quem fala com a mesa.
  Hoje esse repasse existe (`som.dono`), mas depende de `operador.permitir`.
  Trocar por chave entre os PCs da igreja, que é o achado pendente da revisão.

## Etapa 3 — controlar de longe pela URL oficial

A igreja **liga para a VPS, nunca o contrário**. A Ponte já faz assim com o
painel ao vivo (`/api/painel/acao` na web, levado pelo espelho). Por isso:

- **Nenhuma porta aberta** na igreja e **nenhum OSC na internet**. A VPS só
  guarda o pedido; o PC do som busca, decide pela guarda e executa.
- Tela `/som` na versão web: mostra estado, medidores (resumo) e as ações.
- Quem pode, por perfil:
  - operador: tudo da allowlist;
  - supervisor: só quando liberado no PC;
  - acompanhar: só olha.
- Cada pedido leva o nome de quem pediu para o histórico. Há prazo de
  validade (pedido velho não executa) e limite de frequência.
- "Controle de longe ligado/desligado" fica no PC do som, e desligado é o padrão.
- Na rede interna (celular no Wi-Fi da igreja) já funciona pelo pareamento.

## Etapa 4 — escutar de longe

- Na rede da igreja já existe o monitor (`/api/som/monitor.wav`, até 3 ouvintes).
- De longe: o PC do som manda **só o estéreo comprimido** (não os 32
  canais) para a VPS, e a VPS repassa a quem estiver autorizado. Precisa:
  - autorização do dono (vozes de pessoas);
  - limite de ouvintes e de banda;
  - aviso na tela;
  - desligado de fábrica.
- Alternativa mais simples: ouvir pela própria transmissão do YouTube com atraso.

## Etapa 5 — o resto do que já está no código

Um gate por ensaio, na ordem: G2 (SRT no OBS e A/V), G3 (vídeo do Holyrics),
G4 (luz musical), G5 (mix A/B e gravação), G6 (assistente). Roteiro em
HOMOLOGACAO.md.

## Decisões do dono no domingo

1. Lista de canais e limites que a Ponte pode mexer (tabela da etapa 1).
2. Quem pode controlar de longe e com qual perfil.
3. Escutar de longe: sim ou não; se sim, quem.
4. Main L/R: proibido ou só desligar em emergência.
5. Quais ações de mesa iniciais (nomes e passos).

## O que não muda

- Quem está na mesa manda: mexeu na mesa, a Ponte para de mexer naquilo.
- Nada vale como homologado sem teste com o técnico. Não usar o culto como primeiro teste.
- Nenhuma gravação sem autorização registrada.
