# Ponte · Modo Apresentação · Editar cenas na tela do GO

Data: 13/12/2026 · Branch: `feat/ponte-modo-apresentacao-qa` · Esboços aprovados no quadro
"Modo Apresentação — arquitetura e fluxos", seção "Proposta: modo Editar".

## Objetivo

Quem coordena a peça cria e acerta cenas com poucos toques, sem conhecer códigos
(`P04`, `parar_teatro`), na mesma tela onde executa. Serve aos dois momentos:

- **Antes** (planejando, sem palco): monta um esboço cena por cena.
- **No ensaio** (vendo o palco): ajusta a cena no ar e grava.

Sucesso: acertar uma cena no ensaio em até 3 toques; criar uma cena nova em menos
de 1 minuto; nenhum campo de texto pede um código.

Fora do escopo: mapear equipamento, aprovar versão, importar (continuam na área
técnica); animações de luz; movimentos (escolher e aprovar continua na área técnica).

## O que é uma cena

A cue já existente: `nome`, `gatilho` (mostrado como **Quando**), `look`, `audio`,
`mics_abertos`, `projecao`, `confirmacoes`, `movimento`. Nada muda no formato salvo,
exceto o descrito em "Dados".

## Telas (frontend)

Arquivos: `apresentacao.html/.css/.js` e um novo `apresentacao-editar.js` (a parte de
edição, para o `apresentacao.js` não crescer). Paleta de cores extraída de
`cenas.html` para `luz-paleta.js`, usada pelas duas telas (sem copiar).

1. **Botão Editar** no topo da tela do GO (ícone lápis + dica). Ligado: faixa laranja
   "Editando · o GO está desligado", botão **Concluir**. O GO e os atalhos de execução
   ficam desabilitados. Some quando o modo é ao vivo.
2. **Cartão da cena** (a selecionada no roteiro; por padrão a no ar): nome e Quando
   editáveis tocando neles; quatro blocos grandes — **Luz** (prévia das cores), **Som**,
   **Microfones**, **Telão** — cada um com o resumo em uma linha; linha de
   confirmações; botões **+ Nova cena depois desta**, **Duplicar**, **Apagar**
   (confirma).
3. **Painel Luz** (gaveta): "Mostrar no palco enquanto mexo" (ligado por padrão no
   ensaio); "Começar de uma pronta" (as looks do projeto por nome); uma linha por
   área que existe: **Fundo (barras)** com cor da paleta + força, **Cortina** força,
   cada **zona** com mapa confirmado força. Áreas sem aparelho aparecem cinza com
   "sem aparelho ligado" e não editam. **Guardar o que está no palco**.
4. **Painel Som**: Continua o que está tocando · Toca um áudio (lista por nome e
   duração, botão Ouvir no tocador; ausentes em cinza, não escolhíveis) · Para
   devagar · Para na hora · Volume desta cena (−12 a +6 dB).
5. **Painel Microfones, telão e confirmações**: 6 botões (tocar abre/fecha, com o
   nome de quem usa); telão: Manter ou uma das projeções do mapeamento, por nome;
   confirmações como etiquetas com × e "+ adicionar".
6. **Roteiro no modo Editar**: alça ≡ para arrastar (com ↑ ↓ como alternativa no
   celular) e "+ cena aqui".
7. **No ensaio, sem ligar Editar**: o cartão "No ar" ganha **Acertar esta cena**, que
   abre os mesmos painéis já com a prévia no palco; **Guardar nesta cena** grava.
   Enquanto um painel está aberto o GO fica desabilitado; fechar o painel o libera.
8. **Tela inicial sem sessão**: botão **Planejar** abre uma sessão de simulação já no
   modo Editar (um toque).

Cada mudança é gravada na hora no rascunho (sem botão salvar por campo). **Concluir**
salva uma versão com nota automática ("modo Editar: cenas 12, 13") se houve mudança.

## Dados

- **Luz própria da cena (copiar ao editar)**: a look do pacote é compartilhada por
  várias cenas. Ao mexer na luz de uma cena, ela passa a ter uma look própria
  `"<cue>-luz"` (nome "Cena 12 · Nazaré"), copiada da atual; as outras cenas não
  mudam. O painel diz "esta luz é só desta cena". "Começar de uma pronta" copia a look
  escolhida para a look própria.
- A look própria usa o formato existente: `barras.rgbw_0_255` (cor da paleta × força),
  `cortina.intensidade_pct` (a `cor_intencao` é mantida como estava), `zonas.<z>` (%),
  `teto` mantido, `fade_s` mantido. Também guarda `barras.cor` (nome da paleta) e
  `barras.forca_pct` para reabrir o painel como estava.
- **Áudio**: o painel grava `audio` estruturado `{acao, asset}` com as ações
  existentes. "Continua" mantém `hold_end` se a cena já era `hold_end`, senão `manter`.
  Novo campo opcional `audio.ganho_db` (−12..+6), somado ao nível de ensaio e ao trim
  no tocador.
- Apagar cena: nova função `excluir_cue` (recusa a cena no ar numa sessão aberta).
- Inserir: `duplicar_cue` + mover para depois da atual, com id novo `"<id>.n"` livre.
- Reordenar por arraste: nova `mover_cue_para(projeto, cue_id, posicao)`.

## Servidor

- `POST /api/apresentacao/<pid>/editar` (aparelho pareado, marca do painel, **só o
  operador** da sessão aberta, modo ≠ ao vivo). Corpo `{op, cue, campos|posicao|…}`;
  ops: `campos`, `luz`, `audio`, `inserir`, `duplicar`, `excluir`, `mover`. Grava no
  rascunho e devolve o rascunho resumido. As ops existentes de `_apres_editar`
  continuam para a área técnica (local).
- `POST /api/apresentacao/<pid>/concluir` (operador, ≠ ao vivo): salva versão se o
  rascunho difere da versão da sessão.
- **A sessão segue o rascunho** em simulação e ensaio técnico: depois de cada edição,
  `Sessao.usar_projeto(rascunho)` troca o projeto em memória (sob a trava; o índice da
  cena no ar é refeito pelo id). Ao vivo nunca troca e recusa edição (423).
- `POST /api/apresentacao/<pid>/previa-luz` `{look}`: aplica a look pelo adaptador do
  modo (simulação: quadro virtual; ensaio: luz real, fade 0,3 s), registra no log, guarda
  em `estado.luz_previa`. Recusada ao vivo e com a calibração aberta. Sair do painel sem
  guardar reaplica a luz da cena no ar (o "recompor" que já existe).
- **Guardar o que está no palco** = gravar `estado.luz_previa` como look própria (é a
  look lógica, não o quadro DMX bruto).

## Segurança (nada muda)

Plano de luz continua filtrando obturador/pan/tilt e zonas sem mapa; a prévia passa
pelo mesmo `apresentacao_luz.plano` e nunca liga movimento. Log append-only
registra cada edição (`subsistema: "edicao"`, antes/depois). Ao vivo: sem Editar, sem
prévia, só versão aprovada.

## Testes

- `_testar_apresentacao.py`: look própria não altera outras cenas; "começar de uma
  pronta" copia; áudio estruturado e `ganho_db`; inserir/duplicar/excluir/mover;
  sessão segue o rascunho e o próximo GO usa a edição; ao vivo recusa editar, prévia e
  concluir; só o operador edita; prévia nunca emite canal proibido; concluir sem mudança
  não cria versão.
- `rodar_testes_offline.py` sem regressão; `/cenas` continua funcionando com a paleta
  extraída.
- Navegador (simulação): celular 390×844 e tablet 1180×820 — planejar uma cena nova do
  zero, acertar a cena no ar no ensaio, reordenar, concluir; prints no quadro.
