# Ponte do Culto: uma base só (desenho geral)

Data: 20/12/2026. Escopo: `apps/ponte` (`pc/` e `web/`). Desenho aprovado pelo
dono no canvas: https://claude.ai/artifact/6yXrSm4mGAfxHcivo2fJXa

Este documento é o mapa do redesenho. Cada etapa da seção 6 ganha a sua
própria especificação e o seu próprio plano. A primeira está em
[2026-12-20-ponte-alicerce-design.md](./2026-12-20-ponte-alicerce-design.md).

## 1. Por quê

A Ponte cresceu rápido: projeção, transmissão, luz do palco, luzes do salão,
som, câmera e teatro. O dono pediu, em 20/12/2026:

- acabar com "painel antigo, painel novo": tudo numa base só;
- controlar e ajustar tudo de longe, sem coisa que "só dá para fazer na Ponte";
- ajustar mais coisas pelo painel, inclusive do OBS;
- ser replicável em qualquer PC, com o PC abrindo e arrumando sozinho o que
  puder para o voluntário;
- uma área de suporte e tutorial, com folhas para imprimir e pôr no caderno.

O levantamento do código em produção (20/12/2026) mostrou:

| Tema | Hoje |
|---|---|
| Telas | 37 telas, de três gerações de painel. O endereço principal abre uma tela diferente conforme o PC, e a web mostra o painel de antes |
| Ajustes | Cerca de 45 lugares: `config.yaml` escrito à mão, `_ajustes.json`, 39 arquivos `_*.json`, três YAML, pastas e constantes no código. Só o PC da projeção salva |
| PCs | Instalador nunca rodado num Windows de verdade. Ao ligar, a Ponte abre só o Holyrics. O PC do som roda uma versão antiga, fora da atualização |
| De longe | Uma senha para a equipe inteira e cerca de 20 ações. O painel do operador não chega à web |
| OBS | Troca imagem, corta, transmite e grava. Volume, mudo, transição e qualidade não existem no painel |
| Ajuda | Guia de chegada e um tour de oito passos. Não há manual de operação |

## 2. O que fica pronto no fim

- Uma Ponte só: o mesmo endereço abre a mesma coisa em todo PC, no celular e na web.
- Um lugar só para ajustar, por tela, de qualquer aparelho com permissão. Nenhum arquivo editado à mão.
- Tudo o que se faz no PC da igreja se faz de longe, com confirmação no que mexe no culto no ar.
- Um PC formatado volta a funcionar com um código de instalação, sem o dono por perto.
- Um culto inteiro transmitido sem abrir o OBS.
- Ajuda na tela, treino por missões e caderno impresso, os três da mesma fonte.

## 3. Decisões do dono (20/12/2026)

O dono aprovou o desenho inteiro. As propostas da tabela de decisões do canvas
valem como decisão.

| Tema | Decisão |
|---|---|
| Caminho | Trocar por dentro, área por área. Cada entrega remove a tela que substitui. Sem reescrever do zero e sem conviver com duas Pontes |
| Replicável | Qualquer PC desta igreja agora. Os dados da igreja saem do programa, o que deixa outra igreja possível depois |
| Quem controla | Quatro perfis: Dono, Técnico, Operador e Acompanhar |
| Nomes | Os da seção 5 |
| Caderno | Fichário A4: uma folha por posto e uma de emergência |
| Ordem | A da seção 6. Alicerce e casca primeiro |
| OBS primeiro | Volume e mudo por fonte, transição, qualidade e troca de dispositivo |
| Equipe dividida | Cada tela tem uma função: Tudo, Projeção, Transmissão ou Luz e som. Dá para um PC ficar só na projeção, outro só na transmissão, ou uma pessoa fazer tudo |
| Momentos | Os momentos do culto são ajustáveis por tela, e cada um diz se o conteúdo é sempre igual ou vem do Plano do dia |
| Foco | Cada momento tem o seu foco: o que fica em evidência e o que fica ao lado. Exemplo do dono: no Louvor, o telão abre e transmissão e luz ficam secundárias |

## 4. Como fica por dentro

### 4.1 Quatro lugares para os dados

| Lugar | O que guarda | Quem muda | Onde vive |
|---|---|---|---|
| Programa | O código. Igual em todo PC | A atualização | Pasta do programa |
| Base da igreja | Tudo o que é desta igreja: equipamentos, momentos, cenas de luz, pessoas, passos do Preparar | Qualquer tela com permissão, pela Ponte | Uma fonte só, com histórico e desfazer. Cópia em todo PC e na nuvem |
| Este PC | O pouco que é da máquina: o posto, onde estão os programas, quem é o principal | O instalador e a tela do PC | Só naquele PC |
| Hoje | O culto do dia: ordem, plano do dia, em que momento está, quem está em cada função | A operação | PC principal, espelhado na web |

### 4.2 Casca única

Um trilho de ícones com nove áreas: Culto, Telão, Transmissão, Luz, Som,
Teatro, Preparar, Ajustes e Ajuda. Um visual e um vocabulário. As telas de
hoje vão para dentro dessas áreas; o quadro "Para onde vai cada tela" do
canvas diz qual vai para onde e qual some. Músico e Pregador continuam com os
seus links de celular.

### 4.3 Função, momento e foco

A Ponte é a mesma em toda tela. O que aparece primeiro depende de duas coisas.

**Função da tela.** O que a pessoa naquela tela cuida hoje: `Tudo`,
`Projeção`, `Transmissão` ou `Luz e som`. Em Preparar escolhe-se a equipe de
hoje (1, 2 ou 3 pessoas), que dá a função de cada posto de uma vez; a Ponte
lembra a última escolha. Cada tela também troca a própria função na barra de
cima, até no meio do culto. Posto sem ninguém continua ligado e obedecendo.
A função é estado do dia (Hoje), não da Base.

**Foco do momento.** Cada momento da Base guarda o que fica em evidência (uma
área, ou nenhuma) e o que fica ao lado (áreas resumidas numa linha, que abrem
por cima com um toque). O resto continua no trilho.

Como a tela se resolve:

- Função `Tudo`: vale o foco do momento.
- Função de uma área só: a área dela fica em evidência em todo momento. Nos
  momentos em que o foco é Preparar, ela vê o Preparar do seu posto. Ao lado
  fica o mínimo para acompanhar: quem está na Projeção vê o estado da
  transmissão; quem está na Transmissão ou em Luz e som vê o que está no telão.
- "Ver tudo" desfaz o foco na hora, e ele volta no momento seguinte.
- Se uma área ao lado falhar, a linha dela fica vermelha, diz o motivo e
  oferece Consertar.

Função não é permissão: muda o que aparece primeiro, e o que a pessoa pode
fazer vem do perfil dela.

O foco de hoje (`operador.js`, `focoAutomatico`) vira o padrão de cada
momento: pré-culto e encerramento com Preparar em evidência; Louvor, Pregação
e culto em andamento com o Telão em evidência e Transmissão e Luz ao lado.

**Conteúdo do momento.** Cada momento diz se o conteúdo é "sempre igual" ou
"do Plano do dia". As vagas do Plano do dia, hoje um padrão no código
(`ponte/plano_do_dia.py`) que só se troca pelo `config.yaml`, passam a ser dados
do momento. O plano se preenche em
Preparar ou chega do ChurchManager (culto montado), e o Preparar avisa antes
do culto se faltar algo obrigatório.

### 4.4 Ação única

Toda tela pede as coisas do mesmo jeito, por um catálogo de ações. Cada ação
diz o perfil mínimo, se mexe no culto no ar e o que entra no registro. A
Ponte confere quem pediu e o que pode, executa e registra o autor. É isso que
faz a web e o celular alcançarem o que o PC alcança: a web repassa a mesma
ação, em vez de manter uma lista própria.

### 4.5 Pessoas, aparelhos e perfis

Cada pessoa entra com o seu aparelho pareado, no lugar da senha única da
equipe. Pessoas e aparelhos ficam na Base, então parear num PC vale em todos.

| Perfil | Pode |
|---|---|
| Dono | Tudo, incluindo pessoas, acessos e cópias da Base |
| Técnico | Operar e ajustar equipamentos e momentos |
| Operador | Operar o culto |
| Acompanhar | Só ver |

De longe, o que mexe no culto no ar pede confirmação.

### 4.6 Postos e o agente do PC

Três postos: Projeção, Transmissão e Som e luz. Em cada PC, a Ponte liga com o
Windows, abre os programas daquele posto (Holyrics, OBS, Reaper), confere,
conserta o que souber e se atualiza. O instalador pede só um código e o posto.

### 4.7 De longe

O sentido das conexões não muda: é a igreja que liga na web, e nenhuma porta é
aberta no roteador. O que muda é o que passa por essa conexão: as mesmas ações
e os mesmos ajustes do PC, com a identidade de quem pediu.

### 4.8 Ajuda, treino e caderno

Uma ficha de ajuda é escrita uma vez e aparece em quatro lugares: dica na
tela, central de ajuda, missão de treino e folha A4 do caderno. A folha
impressa traz a data, e a central avisa quando ela ficou desatualizada.

## 5. Nomes

| Hoje se diz | Passa a ser |
|---|---|
| momentos, etapas, cues, ordem do culto | Momento |
| cenas, looks, climas, presets de luz | Cena de luz |
| cena do OBS | Imagem |
| cue do teatro | Deixa |
| templo, mesa de luz, estúdio do templo | Mesa de luz |
| luzes do templo (Smart Life) | Luzes do salão |
| luzes, DMX, luz do teto | Luzes do palco |
| chegada, aqui, guia, preparação | Preparar |
| teatro, apresentação, modo apresentação | Teatro |
| telão, projeção | Telão |
| retorno, TV do altar, TV de retorno | Retorno |
| PC principal, PC do Holyrics, notebook, PC do som | Posto Projeção, Transmissão, Som e luz |
| configurações, config, ajustes | Ajustes |
| papel do PC, painel do operador ou ao vivo | Função: Tudo, Projeção, Transmissão, Luz e som |
| modo foco, ver tudo | Foco do momento |

Os nomes valem para as telas, a ajuda e o caderno. No código, os
identificadores de hoje ficam até a etapa que tocar em cada parte.

## 6. Etapas

Cada etapa entra pela `qa`, vai para a `main` e só então a seguinte começa.
Cada uma remove o que substitui.

| Etapa | O que entra | O que some | Pronto quando |
|---|---|---|---|
| 1. Alicerce | Base da igreja com histórico, cópia em todo PC e na nuvem. O que existe hoje é importado sozinho. Pessoas e aparelhos na Base. Registro em arquivo | Nada que se veja. Os arquivos de hoje ficam guardados como cópia | O culto roda igual, e um ajuste mudado num PC aparece no outro |
| 2. Casca única | Trilho, visual e vocabulário únicos. Mesmo endereço em todo PC, celular e web. Catálogo de ações. Função da tela e foco do momento, com os padrões de hoje | Painel antigo, painel ao vivo e as telas sem caminho | Nenhuma tela fica sem caminho pelo trilho. Web e PC mostram a mesma coisa |
| 3. Ajustes por tela e de longe | Tudo o que é arquivo vira tela em Ajustes. Momentos do culto com ações, Plano do dia e foco. Equipe e funções. Perfis. Confirmação no que mexe no culto no ar | Editar arquivo à mão. A senha única da web | Muda-se um endereço de luz ou um momento pelo celular, de casa |
| 4. PC que se prepara sozinho | Instalador com código, testado em Windows de verdade. Liga com o Windows, abre Holyrics, OBS e Reaper, confere e conserta. Tela dos PCs, com atualizar e voltar versão | A instalação antiga do PC do som. Os passos manuais de partida | Um PC formatado volta a funcionar sem o dono por perto |
| 5. Transmissão completa | Áudio do OBS por fonte, transição, qualidade, troca de dispositivo e o botão que devolve o OBS ao jeito da igreja | Abrir o OBS para o ajuste do dia a dia | Um culto inteiro transmitido sem tocar no OBS |
| 6. Ajuda, treino e caderno | Fichas, central de ajuda, missões de treino e folhas A4, da mesma fonte | O tour escrito à mão e o guia impresso de hoje | Um voluntário novo faz as missões e opera um culto com o caderno ao lado |
| 7. Luz e som, uma tela cada | Um editor de cena de luz só. Uma tela de som para PC e celular | A tela Cenas, a mesa canal a canal fora dos Ajustes e o som de longe como tela separada | Cada coisa tem um só lugar para ser feita |

As etapas 5 e 6 só dependem das etapas 1 e 2 e podem trocar de lugar com a 4
se o caderno ou o OBS ficarem urgentes.

## 7. O que não muda

- A igreja liga na web; a web nunca chama a igreja. Sem internet, o culto não sente.
- Se a rede entre os PCs cair, a luz fica como estava.
- A guarda da mesa de som continua. O som segue sem homologação por etapas.
- Estrobo, transmitir e gravar continuam botões próprios, com confirmação.
- Os links de celular do Músico e do Pregador.
- O contrato do culto montado no ChurchManager (`docs/api/ponte-acoes.md`, no
  ramo `feat/culto-montado-qa`): as ações de um momento têm o mesmo formato na
  Base, na tela de Momentos e no ChurchManager.
- A Ponte continua sem banco de dados e independente da API e do painel.

## 8. Fora do escopo

- Duas igrejas na mesma instalação. A separação entre Programa e Base deixa
  isso possível, mas nada é construído para isso agora.
- Mudanças na API, no painel ou no site.
- Trocar o Flask ou partir o `app.py` de uma vez. Cada etapa tira dele o que
  for tocar.

## 9. Riscos

| Risco | Como se trata |
|---|---|
| `pc/app.py` tem quase 12 mil linhas e cerca de 250 rotas | Troca por dentro: cada etapa mexe só na sua parte e mantém as rotas que as telas ainda usam |
| Quase nada da Ponte foi conferido em equipamento real nas últimas entregas | Cada etapa termina com uma conferência na igreja, e a etapa 1 roda um culto em paralelo antes de valer |
| O PC do som está numa versão antiga | Não bloqueia a etapa 1: ele continua como está até se atualizar. A etapa 4 o traz para o ciclo |
| Outras frentes mexem na Ponte ao mesmo tempo (culto montado, templo 3D) | A Base guarda as ações no formato do contrato já combinado. Cada etapa parte da `qa` do dia |

## 10. Pendências com o dono

- Confirmar que o caderno é fichário A4.
- Onde está o Manual Geral da Equipe Multimídia, citado no guia de chegada e
  ausente do repositório. Ele é a fonte das primeiras fichas da etapa 6.
