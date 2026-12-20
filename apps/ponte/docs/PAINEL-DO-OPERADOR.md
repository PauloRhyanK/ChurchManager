# Painel do operador (`/operador`) — P0 do redesenho

Primeira fatia do redesenho (especificação v1.0, 29/11/2026). Convive com o
painel ao vivo (`/`) e o antigo (`/painel-antigo`), que **não mudaram**: se
algo falhar no culto, volte para eles ou para OBS/Holyrics direto.

Abra no PC da projeção (o principal): `http://localhost:8700/operador`.

## O que muda em relação ao painel de hoje

| Regra | Como ficou |
|---|---|
| Momento executa | Tocar num momento roda os passos dele (OBS, telão, luz, mídia, música). Transmitir, gravar e parar pedem um **Sim**. **Desfazer** por 8 s, um nível só; não desfaz transmissão, gravação nem música. `operador.momento_executa: false` volta ao antigo (só muda o contexto). O painel antigo `/` e a web não rodam críticos, exceto cue com `confirmar: true` no painel local |
| Busca não projeta | Digitar só busca (música do acervo do Holyrics, música do dia, versículo por referência: `Jo 3:16`, `Sl 23`, `1Co 13:4-7`, `I Pedro 5:7`). Projetar é o botão **Projetar** ou Enter |
| Câmera | Alternador **Direto no ar** (padrão) / **Com prévia** + **Pôr no ar**. Cena no ar = borda vermelha e "NO AR"; prévia = verde e "PRÉVIA" |
| Gravação independente | Gravar e transmitir são botões separados. Parar a transmissão não para a gravação |
| Canal certo | Aba Preparação → **Conferir** compara a chave do OBS com as chaves do canal da igreja (sem mostrar a chave). Se for de outro canal e o OBS não estiver transmitindo: **Corrigir chave**. Transmitir com chave de outro canal pede confirmação extra |
| Encerrar culto | Para transmissão e gravação (resultado de cada uma). **Não apaga a luz nem fecha o telão** |
| Luz | Miniaturas das cenas prontas (Lumikit/driver atual), clique aplica. "Apagar tudo" pede confirmação. Estrobo não aparece. A tela diz "enviado, sem confirmação física" |
| Estado do culto | Preparação / Culto em andamento / Pós-culto, só por ação explícita, guardado em disco. Com culto em andamento, gravação ou transmissão ativas, **Atualizar a Ponte fica bloqueado** |
| Quem comanda | Só o próprio PC (`127.0.0.1`). Outros endereços: `operador.permitir` no `config.yaml`. A versão web **não** repassa nada deste painel. POST exige o cabeçalho do painel (barra CSRF) |
| Música do dia | Projetar uma música do dia marca o momento de louvor (sem acionar nada) e mantém a luz na mão do operador |

Contexto (abas): segue o tipo do momento — Preparação, Louvor (músicas do
dia; "Editar letra" e "+ Nova letra" abrem o editor de letra), Avisos
(texto digitado na hora ou pré-set salvo, para o palco ou para o telão),
Ofertório (Pix e as cenas do OBS, com a de "Ofertório" primeiro), Palavra
(slides da pregação), Encerrar. Trocar de aba à mão não envia nada.

Transmissão: a prévia (Modo Estúdio) e o que está no ar aparecem lado a lado,
pelo mesmo botão "Ver imagem" (`/api/painel/video-previa`). Cenas do OBS,
cenas de luz e movimentos ficam numa linha só, que rola para o lado.

Luz › Detalhes: cada cena salva no desenho do templo visto de cima (modelo de
`/templo`) e a cor de cada grupo. Só mostra; "Aplicar esta cena" é o único
botão que manda para a luz. Os pré-sets de aviso ficam em `_avisos.json`.

Editor de letra (`letra.js`): cria ou edita uma letra sem sair do painel.
A letra vem colada, do acervo do Holyrics, de um PDF ou de um link do Drive;
a Ponte separa as partes e monta os slides (`/api/conteudo/mapa`, que só
calcula). Partes coloridas à esquerda, slides do telão à direita. Gravar no
Holyrics sempre pede confirmação; sem Holyrics Plan, abre o editor do Holyrics
preenchido ou entrega o texto pronto para colar. Também abre pela busca.

## Prévia, Bíblia e Mídia (13/12/2026)

- **Prévia (olhar antes de exibir):** tocar numa música (do dia, da lista do
  Holyrics ou da lista do culto), numa pasta de imagens, numa imagem ou num
  vídeo — ou no ícone de olho da linha — abre a PRÉVIA (borda azul) no lugar
  da letra, ao lado do telão. O telão **não muda**. Tocar num slide escolhe;
  **Projetar** (ou duplo toque no slide) exibe a partir dele. Esc ou ✕ fecham
  a prévia sem tirar o telão. O play da linha continua projetando direto.
- **Bíblia:** com um versículo no telão, quadradinhos de capítulo e versículo
  aparecem por cima do texto. Capítulo só troca os números (não projeta);
  versículo projeta, na versão do chip escolhido. As versões ficam numa linha;
  o que não cabe vira "+N".
- **Aba Mídia:** todas as pastas de imagens, imagens soltas e vídeos da pasta
  de mídia do Holyrics (antes só as pastas "Pregação"/"Palavra"). A pasta
  `Ponte` (importações) continua em Conteúdo. Rotas: `GET /api/midia`,
  `/api/midia/pasta?nome=`, `/api/midia/arquivo?ref=` (miniatura, só de dentro
  da pasta de mídia) e a ação `midia_projetar`.
- **Não validado no PC da igreja:** a ordem das imagens de uma pasta no
  Holyrics (a Ponte usa a ordem natural do nome: "2" antes de "10") — conferir
  que "Projetar do N" cai na imagem certa.

## Momentos automáticos e Plano do dia (13/12/2026)

| Momento | OBS | Telão | Luz | Outros |
|---|---|---|---|---|
| Plano do dia | — | — | — | Só abre a tela do Plano. Com o culto andando, abre a tela sem mudar o momento |
| Pré-culto | prévia "1. Abertura" | vídeo em loop + contagem até o culto | Oração | playlist do pré-culto (tocar de novo não pausa); pergunta "Começar transmissão e gravação?" |
| Abertura | prévia "2. Louvor", letra oculta | tira vídeo e contagem | luz do culto | pausa a música ambiente (só se a Ponte abriu) |
| Louvor | "Louvor" + letra visível | letra (o operador escolhe) | sem troca (luz fixa) | abre o painel de movimento |
| Ofertório | "Ofertório" | imagem do Pix | sem troca (luz fixa) | — |
| Pregação | "Pregação", letra oculta | fecha a apresentação | sem troca (luz fixa) | abre a Palavra |
| Pós-culto | para transmissão e gravação (com Sim) | despedida ou tela preta | sem troca | despedida e playlist do pós-culto já no toque; pergunta "Parar transmissão e gravação?". Não apaga a luz |

"Encerrar" continua separado, depois do Pós-culto, e agora **espera o Sim antes
de fazer qualquer coisa**: tocar nele só pergunta; o Sim para transmissão e
gravação, fecha o telão e apaga a luz, nessa ordem. Numa cue com
`confirmar: true`, tudo do primeiro passo crítico em diante espera o Sim. O Sim
de começar a transmissão confere a chave do canal como o botão Transmitir.
Desfazer volta só o que o momento mexeu (OBS, telão, luz). Os nomes reais das cenas
ficam no `config.yaml` de cada PC; `config.exemplo.yaml` traz o modelo.

**Plano do dia** (`/operador#plano`, primeiro momento): data e hora do culto,
título do YouTube (sugestão "Culto de … · dd/mm/aaaa · Igreja Paraíso"),
conferência (OBS, Holyrics, Luz, Som, Canal, Disco e itens manuais), e uma
linha por momento com as vagas (vídeo do pré-culto, playlists, luz, Pix,
slides) e "N de M prontos". Vagas semanais passam para o dia seguinte; as do
dia começam vazias. Dados em `_plano_do_dia.json`. Vaga vazia: o passo é
pulado e o momento segue.

### A conferir no PC da igreja

- [ ] Holyrics mostrar a **contagem por cima de vídeo em loop** (senão: vídeo
  em loop e contagem como texto/alerta, ou contagem no fundo do Holyrics).
- [ ] **Spotify tocar sozinho** (sem Premium + API a Ponte abre a playlist e
  manda a tecla de play do Windows; ver se o Spotify Web obedece).
- [ ] **Desfazer** da visibilidade de fonte e da prévia do OBS com o Modo
  Estúdio ligado.
- [ ] **Nomes reais** das cenas do OBS (`/api/cenas-obs`) e da cena de luz
  Oração.

### Testes dos momentos

```bash
cd apps/ponte/pc
PONTE_CONFIG=config.exemplo.yaml python verificar.py
python _testar_momentos.py && python _testar_plano_do_dia.py
python _testar_operador.py && python _testar_condutor.py
python _testar_musico.py && python _testar_horarios.py
rm -rf _treino && python _testar_painel_ao_vivo.py
node --check operador.js
```

## Configuração (opcional)

Bloco `operador:` comentado no fim de `config.exemplo.yaml`. Para o tipo de
cada momento, acrescente `tipo:` à cue (ex.: `tipo: louvor`); sem isso vale
`painel.momento_do_louvor` / `momento_da_palavra` e o id da cue.
`operador.momento_executa`, `plano.vagas` e `plano.conferencia_manual`
estão documentados no mesmo bloco.

## Testes

```bash
cd apps/ponte/pc && python _testar_operador.py
```

Sem equipamento: referências bíblicas, tipos de momento, busca, conferência
do canal, permissão por endereço, estado do culto, e o servidor com OBS e
Holyrics simulados (momento sem comando, busca sem projetar, confirmações,
prévia × direto, encerrar sem apagar a luz, atualização travada).

Simulação para olhar a tela:

```bash
cd apps/ponte/pc && PONTE_SIMULAR=1 PONTE_CONFIG=config.exemplo.yaml PONTE_PORTA=8711 python app.py
```

**Atenção:** a simulação não simula a luz. Com o `config.yaml` real, ela
mexe nos refletores. Use só `config.exemplo.yaml`.

## Checklist na igreja (antes de usar no culto)

1. Instalar no PC da projeção **sem** atualização automática de produção:
   copiar os arquivos desta branch (ou a atualização pela VPS só depois de
   revisada). Confirmar que `/` e `/painel-antigo` continuam abrindo.
2. Abrir `/operador` no próprio PC. Abrir de um celular na rede: deve
   aparecer "não autorizado".
3. **Momento:** com `momento_executa: false`, tocar em vários momentos não
   pode mudar nada no OBS, Holyrics, TV ou luz. Com o padrão, ver a seção abaixo.
4. **Holyrics:** buscar e projetar uma música do acervo; passar, voltar,
   tirar, tela preta. Buscar `Jo 3:16` e projetar: conferir se abre na
   Bíblia/tema da igreja. Se não abrir, testar `operador.versiculo`
   (`formato: texto` ou `campo: ids` + `formato: ids`) e a permissão
   `ShowVerse` no token. Testar o passador com o painel em foco (não pode
   passar dois slides).
5. **OBS:** Direto no ar e Com prévia (Modo Estúdio ligado), conferir a troca
   de áudio por cena. Gravar e parar; conferir o arquivo no notebook.
6. **Canal:** Conferir com o canal da igreja (deve dar "certo"). Se possível,
   simular a chave de sexta-feira e ver "outro canal" + Corrigir (com o OBS
   parado). Transmissão de teste só não listada.
7. **Luz (Lumikit):** aplicar 2–3 cenas com o palco seguro e olhar. Apagar
   pede confirmação. **Não** trocar para a SL3000 neste teste.
8. **Encerrar culto:** confirmar que para transmissão e gravação e que a luz
   e o telão ficam.
9. Gate: só usar no culto se tudo acima passar e o painel anterior estiver
   aberto em outra aba como reserva.

## Não validado / limites conhecidos

- Formato do `ShowVerse` no Holyrics da igreja.
- Conferência do canal depende do YouTube autorizado no PC (`/youtube`); sem
  isso a tela diz "desconhecido" e a conferência é à mão no OBS.
- A luz por Art-Net não confirma; o painel mostra a última cena enviada.
- O atalho de teclado é só `/` (busca). Setas/PageDown ficam para o
  passador, para não passar dois slides.
- Ajustes finos de luz (cor/intensidade por grupo), preparação guiada,
  Spotify, histórico por culto, modelo do templo e controle remoto ficam
  para as próximas etapas.

## Próximas etapas (spec §10)

| Etapa | Entrega |
|---|---|
| 1 (esta) | Painel do operador local, momentos sem comando, OBS direto/prévia, busca e projeção, cenas de luz, canal, gravação independente |
| 2 | Preparação rápida/guiada sobre o guia atual, desligamento assistido, Spotify com alternativa manual, histórico por culto |
| 3 | Lista própria do dia, assistente de mapa PDF/texto, imagens/PowerPoint convertidos, importação opcional do ChurchManager |
| 4 | Ajustes de luz por grupo, estúdio seguro, modelo configurável do templo, SL3000 em subetapa isolada |
| 5 | Configurações pela interface, controle remoto autorizado, treinamento isolado, atualização segura |

## Luz e Som no painel (20/12/2026)

Pedido do dono: "colocar melhor o painel de luz e de som". O desenho aprovado
mostrava as telas antes e depois. Nenhuma tela foi apagada; o que é de montar
foi para um menu com nomes.

**Luz** (altar e templo no mesmo painel):
- "Altar · cena" com as cenas; o "Apagar" saiu do meio delas e virou
  "Apagar o altar" no pé do painel (continua pedindo o Sim; as luzes do templo
  não mudam).
- Os 8 ícones do topo viraram **Ajustar** (força e cor de cada grupo) e
  **Montar ▾** (Mesa de luz, desenho do templo, Beam, Movimentos, Calibrar
  cabeças, Luzes do templo, Organizar cenas, Aparelhos, Etapas do culto).
- **Beam** com estado (desligado, fechado, aberto). Aberto: botão Fechar.
  Abrir leva a `/beam`, com as travas de lá (área, zonas, lâmpada).
- **Templo** com "N de M acesas": Acender todas, ou Apagar todas (pede o Sim).
  A seta abre `/luzes-templo` (uma a uma, grupos e cenas).

**Som** (decisão do dono em 20/12/2026: o operador liga microfone e mexe no
volume):
- Cada canal liberado é uma linha com o estado lido da mesa, uma chave de
  ligar/desligar e −/+ de 2 dB. A Transmissão é a última linha (−/+ no mix
  digital). Desfazer volta a última mudança. O ícone de faders abre `/som`.
- Por trás é uma ação de mesa de um passo (`POST /api/som/canal`
  `{id, verbo: ligar|desligar|mais|menos, idempotency_key}`), pelo mesmo
  executor das ações: allowlist, máximo combinado, nunca acima de 0 dB,
  leitura de volta, prioridade humana e desfazer. Canal fora da lista: 404.
- Quais canais: `som.operador_canais` no config (nome, alvos, ícone). Sem
  isso, cada `ch/` liberado com o nome da mesa e o par `auxin/01+02` como
  "Som do PC". As ações de `som.operador_acoes` continuam como ícones.

**Celular:** barra fixa embaixo com Live, Luz e Som e o que está valendo.
No foco, cada um abre uma folha de baixo na largura toda (antes a gaveta saía
cortada pela metade). A página não passa mais da largura da tela.

### A conferir na igreja (não dá para testar na simulação)
- [ ] Os canais que aparecem no Som são os certos e com os nomes certos
      (allowlist `som.x32.escrita` e, se preciso, `som.operador_canais`).
- [ ] Ligar/desligar o microfone do pastor e −/+ mudam a mesa de verdade, e
      mexer no fader da mesa à mão continua mandando.
- [ ] O estado das luzes do templo bate com o salão (Smart Life demora?).
- [ ] Fechar o beam pelo painel fecha o feixe no aparelho.
- [ ] No celular do operador: barra de baixo, folha da Luz e do Som.

Testes: `python _testar_som_canais_operador.py` (canais, guarda, máximo,
desfazer, fora da lista).

