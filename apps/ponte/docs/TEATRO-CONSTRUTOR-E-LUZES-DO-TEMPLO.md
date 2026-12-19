# Construtor de apresentação e luzes do templo (19/12/2026)

Pedido do dono (voz, 19/12/2026): teatro amanhã, sem fase de teste; criar e revisar cenas do
teatro com facilidade e controlar as luzes do templo pela Ponte. Esta especificação divide o
trabalho em duas frentes independentes (A e B) que só se tocam por **dois contratos**.

## Frente A — luzes do templo (liga/desliga)

8 luzes do templo: módulos Nova Digital MS 105 (1 canal, app Módulo Mini) e um relé Wi-Fi, todos
no app **Smart Life (Tuya)**. Não são DMX e **não** entram em `mapa_luz.py`. São liga/desliga.

- Módulo `pc/ponte/luzes_templo.py` (sem Flask). Driver `simulado` (memória) e `tuya_nuvem`
  (API REST da Tuya Cloud com `requests`, assinatura HMAC-SHA256 v2; regiões us/eu/cn/in; token
  em cache; comandos `switch_1` true/false; leitura do estado; listar os dispositivos da conta
  vinculada via `uid`). Sem dependência nova.
- Config em `<DADOS>/luzes_templo.json` (fora do git): `{"driver","tuya":{"regiao","client_id",
  "client_secret","uid"},"luzes":[{"id":"T1","nome":"Entrada","device_id":"..."}]}`. O segredo
  nunca volta em GET (devolve `tem_segredo: true`) nem entra em log.
- Nunca levanta exceção para quem chama; tempo limite 6 s por chamada; as luzes de um mesmo
  pedido vão em paralelo (8 luzes não demoram 8x). Luz sem `device_id` = "a configurar".
- API pública do módulo: `listar() -> [{"id","nome","configurada","ligada":bool|None,
  "online":bool|None,"erro":str|None}]`, `aplicar(estado: {id: bool}) -> {id: {"ok":bool,
  "detalhe":str}}`, `descobrir() -> [{"device_id","nome","online"}]`, `salvar_config(dados)`,
  `testar(id, ligada)`, `retrato_config() -> dict sem segredo`.

### Contrato 1 (A entrega, B consome): adaptador do templo
`_contexto["luzes_templo"]` é um objeto com `aplicar(estado: {id: bool}) -> {id: {"ok","detalhe"}}`
e `ids() -> [str]`. Em simulação/treino o app liga o driver `simulado`.

### Contrato 2 (B entrega a execução, A não toca em apresentacao.py)
Campo de cena `templo`: `null` (manter como está) ou `{"T1": true, "T2": false, ...}` (só as luzes
citadas mudam). Fica em `apresentacao.py` (normalização, validação, execução como parte
`"templo"` do pacote do GO, `Adaptadores.templo(estado, ctx)`), de posse da frente B.

### Rotas e telas da frente A
- `GET /luzes-templo` → `luzes-templo.html` (+ `.js`, `.css`). Tela: 8 cartões, cada um com nome,
  situação (ligada / desligada / a configurar / sem resposta), botões **Ligar** e **Desligar**,
  e **Testar**; atalhos **Todas ligadas / Todas desligadas / Meia (as pares) / Penumbra
  (só 2)**; área "Conectar ao Smart Life" (só no PC da projeção): região, Access ID, Access
  Secret, UID, botão **Procurar luzes** que lista os dispositivos da conta para escolher qual é
  cada luz. Poucos textos, ícones com dica ao passar o mouse, pt-BR, celular primeiro.
- `GET /api/luzes-templo` → `{"driver","configurado":bool,"luzes":[...listar...],"config":retrato}`
- `POST /api/luzes-templo/aplicar` `{"luzes":{"T1":true}}` (operador pareado ou local)
- `POST /api/luzes-templo/config` (só local) · `POST /api/luzes-templo/descobrir` (só local)
- `POST /api/luzes-templo/<id>/testar` `{"ligada":true}`
- Passo de cue: `- templo: {T1: true}` ou `- templo: todas_ligadas|todas_desligadas`
  (`cues.py`, rótulo "Luzes do templo"), mais ação na tela de ações dos momentos
  (`ajustes.py` TIPOS_DE_PASSO ganha `"templo"` com `{"tipo":"templo","luzes":{...}}`).
- Link "Luzes do templo" no `operador.html`.

## Frente B — construtor de apresentação

Hoje só se cria apresentação importando ZIP. O modo Editar do GO (apresentacao-editar.js) já edita
cenas existentes. Falta: criar do zero, e blocos novos.

- `apresentacao.py`: `projeto_novo(nome, local)` (projeto vazio válido, `status: rascunho`);
  `validar` aceita cena sem look (= manter a luz); cena nova via funções existentes; novos campos
  de cena (todos opcionais, com normalização e validação):
  - `templo` (Contrato 2) — execução parte `"templo"` no GO; em simulação só anota;
  - `mesa`: lista de ids de ação do estúdio de som (`som_acao`), ex.: `["micpastor"]`;
    executada só fora da simulação e só pelos caminhos de guarda já existentes;
  - `transmissao`: `null|"iniciar_transmissao"|"parar_transmissao"|"iniciar_gravacao"|
    "parar_gravacao"` (OBS StartStream etc.), com `confirmacoes` obrigatória (cena pede
    confirmação antes de executar); nunca roda em simulação.
  - `projecao` (telão) já existe: a tela só lista as opções do projeto.
- Rotas (todas em `/api/apresentacao/...`, a `POST /<pid>/<acao>` já existente ganha ações):
  - `POST /api/apresentacao/criar` `{"nome","local"}` → `{"id"}` (só local ou operador)
  - ações novas em `POST /<pid>/<acao>`: `cena-nova`, `look-salvar`, `audio-enviar`
    (multipart: grava o arquivo no projeto e cria o asset), `movimento-escolher`; as de editar
    cena existentes (`editar`, mover, duplicar, apagar) passam a aceitar `templo`, `mesa`,
    `transmissao`.
  - `GET /api/apresentacao/<pid>/opcoes` → `{"looks":[{id,nome}],"movimentos":[{id,nome}],
    "audios":[{id,rotulo,estado}],"projecoes":[str],"acoes_som":[{id,nome}],
    "luzes_templo":[{id,nome}],"mics":[int]}`
- Tela `GET /apresentacao/montar` → `apresentacao-montar.html/.js/.css`: lista de apresentações
  (abrir, **+ Nova apresentação**, importar pacote), e o editor de roteiro: cenas como cartões com
  6 blocos (Luz, Movimento, Áudio, Telão, Mesa de som, Luzes do templo/Transmissão), botões
  duplicar / subir / descer / apagar / **+ cena depois desta**, **Salvar versão**, e
  **Testar esta cena** (abre a sessão em Treino e dá GO só nela). Linguagem simples, poucos
  textos, ícones com dica. Reaproveita o que `apresentacao-editar.js` já faz (não duplicar lógica).
- Link "Montar" na tela `/apresentacao` e em `/apresentacao/tecnica`.

## Regras comuns
- pt-BR; sem segredo no git; nada novo fala com equipamento fora dos caminhos de guarda; modo
  Treino/simulação nunca toca equipamento; `ao_vivo_autorizado` e versão aprovada continuam
  mandando no ao vivo.
- Testes: um `_testar_*.py` por frente (padrão do repositório) e entrada no
  `rodar_testes_offline.py`; rodar também `_testar_apresentacao.py`, `_testar_operador.py`,
  `_testar_momentos.py` e `python -m py_compile` nos arquivos tocados.
- Nada commitado pelos agentes: quem integra é a sessão principal.
