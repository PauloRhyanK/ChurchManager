---
feature: som-controle-total
revisao: 3
base: 393f135ffc6a69840d4c5ef83600df1a5b352db7
data: 2026-12-07
---

# Estúdio de som controlando a mesa (ações de mesa, operador e de longe)

## Problema e objetivo

A equipe de multimídia quer operar o som pela Ponte: ligar e desligar o microfone,
abrir o som do PC, subir e baixar volume, com botões nomeados ("ações de mesa"),
pelo PC, pelo celular pareado na rede da igreja e de longe pela URL oficial, e
ouvir de longe quando autorizado. A spec é
`apps/ponte/docs/som/PLANO-CONTROLE-TOTAL.md`, que já é decisão do dono.
O estúdio base (`apps/ponte/pc/ponte/som/`) já está em produção, desligado de fábrica.

Deu certo quando:
- uma ação de mesa criada no `/som` liga o microfone do pastor na X32
  (simulada nos testes), com leitura de volta e desfazer;
- a mesma ação aparece como ícone no `/operador` e pode ser passo de um momento do culto;
- pela URL oficial, um aparelho autorizado dispara a ação, sem nenhuma porta
  aberta na igreja;
- quando autorizado, dá para ouvir o estéreo da transmissão de longe.

## Regras e comportamento esperado

- Ação de mesa = lista de passos permitidos: ligar, desligar, fader até X dB com
  fade, preset digital. Nunca cena, roteamento, ganho, nomes ou links da X32. Isso
  já é proibido em `ponte/som/x32/escrita.py:PROIBIDOS` e na allowlist
  (`definir_allowlist`, que aceita só fader e liga/desliga).
- Todo passo físico passa pela `GuardaDeEscrita`: allowlist, modo, leitura antes
  e depois, lease e prioridade humana. Se alguém mexe na mesa, aquele parâmetro
  sai do controle da Ponte (`escrita.py:_lease_bloqueia`, `humano=True`).
- Desfazer volta só o que a Ponte mudou e ninguém tocou depois
  (`liberar_lease(restaurar=True)`).
- A igreja liga para a VPS, nunca o contrário. Pedido de longe é fila na VPS
  (`apps/ponte/web/app.py:458` `/api/painel/acao` → `_fila`); a principal busca
  (`apps/ponte/pc/app.py:2125` `_pedido_da_web`) e repassa ao PC do som, que
  decide e executa. Nenhum OSC na internet.
- Controle de longe e escuta de longe vêm desligados e se ligam só no PC do som
  (Segurança e flags). Cada pedido leva o autor para a linha do tempo (RT01) e
  vale por pouco tempo.
- Telas enxutas: ícone com dica, pouco texto.

## Fatos, hipóteses e pendências

- **Fato:** o repasse entre PCs hoje usa `som.dono` e depende de
  `operador.permitir` (`apps/ponte/pc/ponte/som/rotas.py`, `repassar()`). A
  revisão independente apontou isso como pendência
  (`apps/ponte/docs/som/STATUS-EXECUCAO.md`, seção Revisão).
- **Fato:** o pedido da web chega à principal (o espelho roda nela), mas a X32
  é do PC do som (`app.py` `_som_ligar`, papel `som`).
- **Fato:** a verificação na imagem `node:22-bookworm` roda os testes da Ponte
  instalando pip pelo `get-pip.py`. Testado em 07/12 num contêiner local
  `-u 1000`: 6 de 7 testes do som passaram. `_testar_som_dsp.py` falhou só no
  benchmark de tempo ("CPU p95 sem scipy < 10 ms"), que é medição, não regra.
- **Fato:** o `.fabrica/config.json` deste repositório não tem `modelos`; o kit
  exige `modelos` em `despachante._validar_config`.
- **Fato (revisão 2):** o despachante não completa `modelos` com o do kit: lê a
  `.fabrica/config.json` do repositório e recusa a config sem `modelos`
  (`despachante.py:749-761` e `4804`). O PR do pacote precisa levar `modelos`
  com os papéis do plano (arquiteto, backend, frontend, seguranca) e os
  obrigatórios (orquestrador, revisor, fixer).
- **Pendência (dono, não bloqueia):** executar com a conta `claude-reserva`
  primeiro. Isso pede `modelos.<papel>.executores` com `claude-reserva` antes
  de `claude-principal` no `.fabrica/config.json`, que é arquivo protegido e
  fica para o Paulo aprovar no PR do pacote.
- **Pendência (dono, antes da fase 2):** a versão web só tem a senha única da
  equipe (`web/app.py`, `_porteiro`); perfis existem só nos aparelhos pareados
  na rede (`ponte/acesso.py`). Falta decidir o que é "perfil de comando" e
  "autor" pela URL oficial, e se a escuta de longe entra (o PC do som não tem
  a chave da web; só o principal fala com a VPS).
- **Pendências do D0 (dono e técnico, não bloqueiam o código):** lista de
  canais e limites da allowlist; quem controla de longe; escuta de longe sim
  ou não; Main L/R. São configuração, não código.

## Solução

- **Contrato (arquiteto):** `ponte/som/acoes.py` fixa o modelo da ação de mesa,
  a validação, a persistência versionada em `_som/acoes.json` e o contrato HTTP
  em `CONTRATOS.md`. O benchmark de DSP deixa de reprovar em máquina lenta
  (vira aviso fora do modo estrito), para a verificação da Fábrica ser confiável.
- **Execução (backend):** `ponte/som/acoes_execucao.py` executa uma ação pela
  guarda e pelo mixer: simulação contra a mesa simulada, desfazer e RT01. As
  rotas ficam em `servico.py`/`rotas.py`. O repasse entre PCs passa a ser
  autenticado por chave (cabeçalho e chave de config fixados no contrato), em
  vez de `operador.permitir`: `rotas.py` aceita e envia a chave; quem a liga
  no `app.py` e no `config.exemplo.yaml` é a raia do operador, dona do `app.py`.
- **Tela do estúdio (frontend):** tela "Ações" no `/som`, com editor, prévia
  do que muda e simulação, e botões grandes no Operacional. Usa o protótipo
  como fonte também.
- **Operador e momentos (backend):** faixa de ações de mesa no `/operador`
  (ícones) e passo `som` nas ações dos momentos (`ponte/cues.py`,
  `ponte/ajustes.py`); a principal repassa ao PC do som.
- **De longe (backend, fase 2):** versão web do som na VPS (estado resumido e
  ações), levada pelo espelho que já existe, com liga/desliga no PC do som. Na
  mesma raia, em seguida, a escuta de longe: o PC do som envia à VPS só o
  estéreo comprimido, e a VPS repassa a quem tem permissão, com limite de
  ouvintes.
- **Segurança (fase 2):** testes de abuso dos caminhos remotos e revisão.

Por que não um app novo: tudo reutiliza o estúdio, a guarda e o espelho que já
existem; a ação de mesa é só uma lista de comandos que a guarda já sabe validar.

## Riscos e regressões

- Mexer no `app.py` (monolito da Ponte) pode quebrar o painel. A regressão é a
  suíte inteira (`rodar_testes_offline.py`) como verificação de todas as raias.
- Controle de longe é a superfície de risco maior. Fica atrás de flag, só para
  perfil que comanda, com validade curta e raia de segurança.
- Áudio de pessoas saindo da igreja: só o estéreo da transmissão, desligado de
  fábrica, com aviso e limite.
- Nada disso é homologado sem o técnico: os gates G3 (mesa) e G7 continuam
  presenciais.

## Execução

Fase 1 (ações de mesa): contrato → execução e tela em paralelo → operador e
momentos. Gate humano: ensaio com o técnico (G3). Fase 2 (de longe): controle e
escuta numa raia, depois segurança.

## Decisões do dono (07/12/2026, com a aprovação)

- **De longe por aparelho pareado**: a versão web passa a parear aparelho com código gerado no PC, como o link do pregador; perfil e nome do aparelho valem para comandar e para o histórico.
- **Escuta de longe fica para depois**: saiu desta entrega; de longe, ouve-se pela transmissão do YouTube.
- **Executores com a conta claude-reserva primeiro em todos os papéis**: vai no `.fabrica/config.json` (`modelos`), arquivo protegido, num commit à parte para o Paulo mesclar.
