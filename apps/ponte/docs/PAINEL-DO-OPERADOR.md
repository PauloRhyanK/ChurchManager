# Painel do operador (`/operador`) — P0 do redesenho

Primeira fatia do redesenho (especificação v1.0, 29/11/2026). Convive com o
painel ao vivo (`/`) e o antigo (`/painel-antigo`), que **não mudaram**: se
algo falhar no culto, volte para eles ou para OBS/Holyrics direto.

Abra no PC da projeção (o principal): `http://localhost:8700/operador`.

## O que muda em relação ao painel de hoje

| Regra | Como ficou |
|---|---|
| Momento ≠ comando | Tocar num momento da linha superior só muda o contexto da tela. Câmera, telão e luz **não mudam**. As ações configuradas rodam só por **Ações do momento**, com a lista do que vai acontecer e a escolha do que aplicar |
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

## Configuração (opcional)

Bloco `operador:` comentado no fim de `config.exemplo.yaml`. Para o tipo de
cada momento, acrescente `tipo:` à cue (ex.: `tipo: louvor`); sem isso vale
`painel.momento_do_louvor` / `momento_da_palavra` e o id da cue.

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
3. **Momento:** tocar em vários momentos. Nada pode mudar no OBS, Holyrics,
   TV ou luz.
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
