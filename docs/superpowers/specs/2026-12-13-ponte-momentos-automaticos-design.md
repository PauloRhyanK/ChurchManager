# Ponte — momentos automáticos e Plano do dia

Data: 13/12/2026 · Status: desenho aprovado na conversa, aguardando revisão desta spec.

## 1. Objetivo

Voltar a usar os momentos (cues) já configurados: **tocar no momento já faz tudo**,
sem o segundo clique em "Ações do momento". Ao mesmo tempo, criar os momentos novos
do culto e uma tela **Plano do dia** para deixar o culto pronto antes de começar
(mídias, músicas, ordem, hora, título do YouTube, conferência de equipamentos).

Sucesso = no culto, o operador toca Pré-culto → Abertura → Louvor → Ofertório →
Pregação → Pós-culto e cada toque deixa OBS, telão, luz e música no estado certo,
com a mídia escolhida no Plano do dia, e um toque errado se desfaz em um toque.

## 2. O que o usuário decidiu

| Pergunta | Decisão |
|---|---|
| Transmitir/gravar | O Pré-culto liga, **com confirmação** ("Começar transmissão e gravação?"). O Pós-culto para, também com confirmação |
| Vídeo do pré-culto | Vídeo em **loop** + **contagem** até a hora do culto, **só no telão** |
| Toque errado | Roda na hora + botão **Desfazer** por alguns segundos |
| Plano do dia | Mídias de cada momento, músicas do louvor, ordem e horário, checklist de equipamentos e **título do YouTube** |
| Caminho técnico | Momentos continuam no `config.yaml` (cues), com **vagas** preenchidas pelo Plano do dia |
| Luz | Uma luz só para o culto todo. Exceção: o Pré-culto usa a cena **Oração** e a Abertura volta para a **luz do culto** |

## 3. Momentos

| Momento | OBS | Telão (Holyrics) | Luz | Outros |
|---|---|---|---|---|
| **Plano do dia** | — | — | — | Só abre a tela do Plano. Não aciona equipamento |
| **Pré-culto** | cena "Abertura" | vídeo em loop (vaga) + contagem até a hora do culto | cena Oração | abre a playlist do pré-culto (vaga); pergunta "Começar transmissão e gravação?" |
| **Abertura** | cena da abertura | tira vídeo e contagem | luz do culto | pausa a música ambiente |
| **Louvor** | cena "Louvor" + fonte da letra visível | letra (o operador escolhe a música) | luz do culto (sem troca) | abre o painel de **movimento** da luz |
| **Ofertório** | cena "Ofertório" | imagem do ofertório/Pix (vaga) | sem troca | — |
| **Pregação** | cena "Pregação", letra oculta | fecha a apresentação; **não** projeta slide | sem troca | abre o painel da **Palavra** (slides ficam à mão) |
| **Pós-culto** | — | imagem de despedida (vaga, opcional) ou tela preta | sem troca | pergunta "Parar transmissão e gravação?"; abre a playlist do pós-culto (vaga). **Não** apaga a luz nem desliga nada |

O "Encerrar" que já existe (apaga a luz, desligamento assistido em `encerramento.py`)
continua separado, depois do Pós-culto.

Os nomes reais das cenas do OBS e das cenas de luz ficam no `config.yaml` de cada PC,
como hoje. O `config.exemplo.yaml` ganha os momentos novos como modelo, e a ordem
`domingo_manha` vira `[plano_do_dia, pre_culto, abertura, louvor, avisos, ofertorio, pregacao, pos_culto, encerrar]`.

## 4. Momento = comando

### 4.1 Comportamento no `/operador`

- Tocar num momento da linha superior **muda o contexto e executa a cue**, pelo mesmo
  caminho do painel `/` (`_transicionar`), com o mesmo resultado por passo (ok/pulado/erro).
- A regra do `PAINEL-DO-OPERADOR.md` "Momento ≠ comando" é trocada por uma chave
  `operador.momento_executa` (padrão **true**). Com `false`, volta o comportamento atual
  (só muda a tela; ações pelo botão "Ações do momento"). O botão "Ações do momento"
  continua existindo para rodar de novo ou escolher passos à mão.
- Trocar de aba à mão (sem tocar no momento) continua **não** enviando nada.

### 4.2 Passos críticos com confirmação

Passos críticos (`operador.passo_critico`: StartStream, StopStream, StopRecord, luz
"apagar") e StartRecord, quando fazem parte do momento tocado:

1. O resto do momento roda na hora.
2. Os passos críticos ficam pendentes e o painel mostra **uma** pergunta com o que vai
   acontecer ("Começar transmissão e gravação?" / "Parar transmissão e gravação?").
3. Sim → roda só os críticos. Não → nada. A pergunta some ao trocar de momento.

O agendador automático (`_rodar_automatico`) continua deixando críticos de fora.

### 4.3 Desfazer

- Antes de rodar, a Ponte guarda uma **foto do estado**: cena de programa e de prévia do
  OBS, visibilidade das fontes que o momento mexe, apresentação/tela preta do Holyrics,
  última cena de luz enviada, momento anterior da ordem.
- Depois de rodar, o painel mostra **Desfazer** por 8 s.
- Desfazer = reaplica a foto (OBS, fontes, telão, luz) e volta o ponteiro da ordem.
  **Não** desfaz transmissão, gravação nem música (passos críticos e Spotify ficam como estão).
- Um só nível de desfazer. Ao tocar outro momento, a foto anterior é descartada.
- O que não se consegue restaurar (ex.: vídeo que estava tocando no telão) aparece no
  resultado como "não voltou: …", sem esconder.

### 4.4 Luz

- A "luz fixa" (`_sem_luz`) deixa de tirar a luz dos momentos que declaram
  `luz_do_momento: true` (Pré-culto e Abertura). Os outros momentos continuam sem
  passo de luz, como hoje.
- "Luz do culto" = cena configurável `luzes.luz_do_culto` (padrão: a que o momento
  Abertura declara). Escolhível no Plano do dia.

## 5. Tipos de passo novos (em `ponte/cues.py`)

| Passo | O que faz |
|---|---|
| `midia: <vaga>` | Projeta no Holyrics o que está na vaga do Plano do dia (vídeo, imagem). Vaga vazia → passo "pulado: nada escolhido no Plano do dia" |
| `midia: { vaga: <vaga>, loop: true, contagem: culto }` | Vídeo em loop com a contagem até a hora do culto por cima (ver §8, a conferir) |
| `abrir_painel: movimento \| palavra \| plano` | Só pede ao painel que abra aquela área. Não aciona equipamento; resultado sempre ok |
| `musica: { vaga: <vaga>, acao: tocar \| pausar }` | Abre a playlist da vaga (como o encerramento faz hoje) e/ou manda a tecla de mídia |

Regra mantida: **um passo que falha não para o momento**.

## 6. Plano do dia

### 6.1 Onde fica

Primeiro momento da ordem (`plano_do_dia`) no `/operador`. Tocar nele abre a tela do
Plano no centro. Também abre por `/operador#plano`. Só o próprio PC edita (mesma regra
de `operador.permitir` e cabeçalho CSRF).

### 6.2 Tela (enxuta, ícones com dica)

- **Cabeçalho do culto:** data, hora do culto (alimenta a contagem e
  `_hora_do_culto`), ordem do dia, selo "N de M prontos".
- **Título do YouTube:** campo com sugestão "Culto de … · dd/mm/aaaa · Igreja Paraíso"
  e miniatura. "Aplicar" usa `youtube.atualizar` (ou `preparar` se não houver
  transmissão agendada). Sem YouTube autorizado: o campo fica e aparece "conferir à mão".
- **Conferência:** uma linha de pontos coloridos com dica: OBS, Holyrics, Luz, Som,
  Canal (chave do canal certo), Disco do notebook, e itens manuais configuráveis
  (ex.: microfones, que se marcam com um toque). Medidos se atualizam sozinhos.
- **Momentos:** uma linha por momento da ordem, com ícone, hora prevista, as **vagas**
  (chips) e o estado (pronto / falta algo / opcional vazio).
  - Pré-culto: vídeo de fundo, playlist, luz (Oração).
  - Abertura: luz do culto.
  - Louvor: músicas do dia (do repertório do ChurchManager, como hoje), com aviso de
    letra que falta no Holyrics → abre o editor de letra existente.
  - Ofertório: imagem do Pix/ofertório.
  - Pregação (opcional): slides da Palavra, versículos.
  - Pós-culto: playlist, imagem de despedida (opcional).
- Tocar numa vaga abre a escolha: vídeos e imagens da pasta de mídia do Holyrics
  (`/api/midia`), link de playlist do Spotify, slides da Palavra.

### 6.3 Dados

- Arquivo `_plano_do_dia.json` (em `DADOS`), por data, no mesmo molde de
  `lista_do_culto.py` e `encerramento.py`: `{dia, hora, ordem, titulo_youtube, vagas: {id: ref}, conferidos: {...}}`.
- Vagas **de uso semanal** (vídeo do pré-culto, playlists, Pix, luz do culto) são
  copiadas do último plano quando um dia novo começa. Vagas do dia (slides, títulos)
  começam vazias.
- Vagas declaradas em `plano.vagas` no `config.yaml` (id, rótulo, tipo, momento,
  obrigatória/opcional, semanal ou do dia), com padrão no código para os momentos da §3.
- Módulo novo `ponte/plano_do_dia.py`, sem importar `app.py` (dependências por
  parâmetro, como `painel_ao_vivo.py`), para ser testado sem servidor.

## 7. Erros e limites

- Vaga obrigatória vazia não bloqueia o momento: o passo sai "pulado" e o Plano mostra
  amarelo antes do culto.
- OBS/Holyrics/luz fora: o passo sai com erro e o resto roda (regra atual).
- Pedido pela web (`ACOES_DA_WEB`) continua não executando nada disto.
- Com culto em andamento, Atualizar a Ponte continua bloqueado.

## 8. A conferir no PC da igreja (não validado)

1. Holyrics mostrar **contagem por cima de vídeo em loop**. Se não der, alternativa:
   vídeo em loop no Holyrics e contagem como texto/alerta, ou contagem com o fundo
   do próprio Holyrics (decidir no ensaio).
2. **Spotify tocar sozinho**: sem Premium + API, a Ponte abre a playlist e manda a
   tecla de play do Windows; conferir se o Spotify Web obedece.
3. Desfazer da visibilidade de fonte e da prévia do OBS com o Modo Estúdio ligado.
4. Nomes reais das cenas do OBS (`/api/cenas-obs`) e da cena de luz Oração.

## 9. Testes

- `_testar_momentos.py` (novo): momento executa ao tocar; críticos ficam pendentes e
  só rodam com o sim; desfazer restaura OBS/telão/luz e o ponteiro, e não mexe em
  transmissão; `momento_executa: false` volta ao comportamento antigo; luz do momento
  passa pela luz fixa só quando declarada.
- `_testar_plano_do_dia.py` (novo): vagas semanais copiadas no dia novo, do dia vazias;
  "N de M prontos"; passo `midia` pulado com vaga vazia; título do YouTube montado.
- `_testar_operador.py` e `_testar_painel_ao_vivo.py` continuam passando
  (ajustar o caso "momento sem comando" para a chave nova).
- Simulação com `PONTE_SIMULAR=1 PONTE_CONFIG=config.exemplo.yaml` e captura de tela
  do Plano do dia e da sequência de momentos.

## 10. Fora do escopo

- Editor de momentos na tela (caminho B).
- Luz diferente por momento além de Oração/luz do culto.
- Spotify pela API oficial (precisa de conta Premium e autorização).
- Escala da equipe e avisos no Plano do dia.
