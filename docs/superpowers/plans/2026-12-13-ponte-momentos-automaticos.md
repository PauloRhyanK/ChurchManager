# Momentos automáticos e Plano do dia — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No `/operador`, tocar num momento executa a cue (com confirmação só para transmitir/gravar/parar e um Desfazer de 8 s), e uma tela Plano do dia guarda as mídias, músicas, hora, ordem, título do YouTube e conferência que os momentos usam.

**Architecture:** Duas unidades puras novas e testáveis sem servidor (`ponte/plano_do_dia.py`: dados e vagas do dia; `ponte/momentos.py`: separar críticos, foto do estado, passos de desfazer). `ponte/cues.py` ganha três tipos de passo que falam com o resto por funções em `contexto`. O `app.py` só liga as peças (`_entrar_no_momento`, ações novas do operador, rotas do plano) e o `operador.js` desenha o Desfazer, a pergunta e a tela do Plano.

**Tech Stack:** Python 3 + Flask (app.py), JS puro (operador.js/operador.html/operador.css), testes como scripts `_testar_*.py` com `conferir()`.

**Spec:** `docs/superpowers/specs/2026-12-13-ponte-momentos-automaticos-design.md`

## Global Constraints

- Tudo em `apps/ponte/pc/`. Os gates da API/admin do AGENTS.md não se aplicam à Ponte.
- Trabalho na branch `docs/ponte-momentos-automaticos` (worktree `.worktrees/momentos-auto`, base `origin/qa`). PR para `qa`; nunca push na `main`.
- Textos de interface em pt-BR; tela enxuta: ícone + dica (`data-dica`), status em ponto colorido.
- "Um passo que falha não para o momento" (`cues.executar` nunca levanta exceção).
- Passo crítico = `operador.passo_critico(p)` **ou** `obs.requestType == "StartRecord"`. Nunca roda sem `confirmado`.
- Desfazer: janela de **8 s**, um nível só; **não** desfaz transmissão, gravação nem música.
- `operador.momento_executa` padrão **true**; `false` = comportamento atual (`_marcar_momento`, nada acionado).
- Luz fixa continua tirando a luz dos momentos, exceto cue com `luz_do_momento: true`.
- Pedido pela web (`ACOES_DA_WEB`) não executa nada disto. Agendador automático continua sem críticos.
- Simulação: `PONTE_SIMULAR=1 PONTE_CONFIG=config.exemplo.yaml PONTE_PORTA=8711 python app.py` (nunca com o `config.yaml` real: mexe na luz).

## Review Focus

1. Dois toques rápidos em momentos diferentes: o segundo descarta a foto e a pergunta do primeiro; Desfazer volta ao estado **antes do segundo**, nunca a um misto.
2. Desfazer pedido depois dos 8 s (relógio do servidor) → 409 "o tempo para desfazer passou", nada executado.
3. Confirmar críticos de um momento que já não é o atual (operador trocou no meio) → 409, nada executado.
4. Dia novo com plano de ontem no disco: vagas semanais copiadas, vagas do dia vazias, `conferidos` zerados — mesmo que a Ponte fique ligada da noite para o dia.
5. Vaga apontando para arquivo que sumiu da pasta do Holyrics → passo `midia` "erro: arquivo não está na pasta do Holyrics", resto do momento roda.

---

### Task 1: Dados do Plano do dia (`ponte/plano_do_dia.py`)

**Files:**
- Create: `apps/ponte/pc/ponte/plano_do_dia.py`
- Test: `apps/ponte/pc/_testar_plano_do_dia.py`

**Interfaces:**
- Produces:
  - `VAGAS_PADRAO: tuple[dict]` — cada vaga `{id, rotulo, tipo, momento, obrigatoria: bool, semanal: bool}`; `tipo ∈ {"video","imagem","playlist","luz","slides","versiculos"}`. Ids fixos: `video_pre_culto`(video, pre_culto, obrig., semanal), `playlist_pre_culto`(playlist, pre_culto, obrig., semanal), `luz_oracao`(luz, pre_culto, obrig., semanal), `luz_do_culto`(luz, abertura, obrig., semanal), `imagem_ofertorio`(imagem, ofertorio, obrig., semanal), `slides_pregacao`(slides, pregacao, opcional, do dia), `versiculos_pregacao`(versiculos, pregacao, opcional, do dia), `playlist_pos_culto`(playlist, pos_culto, obrig., semanal), `imagem_pos_culto`(imagem, pos_culto, opcional, semanal).
  - `vagas_do_config(config: dict) -> list[dict]` — `config["plano"]["vagas"]` se houver, senão `VAGAS_PADRAO`; descarta vaga sem `id`.
  - `class PlanoDoDia(caminho: str, vagas: list[dict], hoje: Callable[[], str] = None)` com:
    - `retrato() -> dict` — `{dia, hora, ordem, titulo_youtube, vagas: {id: ref|None}, conferidos: {id: bool}}`; vira o dia sozinho se `hoje()` mudou.
    - `vaga(id: str) -> str|None`
    - `definir_vaga(id, ref: str|None)`, `definir_hora("HH:MM")` (ValueError fora do formato), `definir_ordem(id)`, `definir_titulo(texto)` (corta em 100), `marcar_conferido(id, bool)`.
    - `prontos(momentos: list[str]) -> dict` — `{prontos: int, total: int, faltam: {momento_id: [vaga_id]}}`; conta só momentos da lista; um momento sem vagas obrigatórias conta como pronto.
  - `titulo_sugerido(data_iso: str, nome_do_culto: str = "Culto", igreja: str = "Igreja Paraíso") -> str` → `"Culto · 14/12/2026 · Igreja Paraíso"`.
- Persistência: JSON no `caminho`, gravação atômica (escrever `.tmp` e `os.replace`), `threading.Lock` como em `encerramento.py`.

- [ ] **Step 1: Escrever `_testar_plano_do_dia.py`** (mesmo molde de `_testar_operador.py`: `conferir(nome, condicao)`, sai com código 1 se houver falha). Casos:
  - `vagas_do_config({})` tem os 9 ids acima; `vagas_do_config({"plano": {"vagas": [{"id": "x", "tipo": "imagem", "momento": "m"}, {"rotulo": "sem id"}]}})` → só `x`.
  - Plano novo: `retrato()["vagas"]["video_pre_culto"] is None`, `prontos(["pre_culto","abertura"]) == {"prontos": 0, "total": 2, ...}`.
  - Depois de preencher `video_pre_culto`, `playlist_pre_culto`, `luz_oracao` → `prontos(["pre_culto"])["prontos"] == 1`; `pregacao` sem slides conta como pronto.
  - Virada de dia: com `hoje` trocando de `"2026-12-13"` para `"2026-12-14"` numa mesma instância, `video_pre_culto` mantém o valor, `slides_pregacao` volta a `None`, `conferidos == {}`, `titulo_youtube == ""`.
  - Reabrir do disco no mesmo dia mantém tudo; arquivo corrompido → plano vazio, sem exceção.
  - `definir_hora("7:5")` levanta `ValueError`; `definir_hora("19:00")` grava.
  - `titulo_sugerido("2026-12-14") == "Culto · 14/12/2026 · Igreja Paraíso"`; `definir_titulo("a"*150)` guarda 100 caracteres.
- [ ] **Step 2:** `cd apps/ponte/pc && python _testar_plano_do_dia.py` → falha no import.
- [ ] **Step 3:** Implementar o módulo com as interfaces acima (sem importar `app.py`).
- [ ] **Step 4:** `python _testar_plano_do_dia.py` → todos `OK`, exit 0.
- [ ] **Step 5:** `git add ponte/plano_do_dia.py _testar_plano_do_dia.py && git commit -m "feat(ponte): dados do Plano do dia com vagas semanais e do dia"`

### Task 2: Passos novos nas cues (`midia`, `abrir_painel`, `musica`)

**Files:**
- Modify: `apps/ponte/pc/ponte/cues.py` (`ROTULOS`, `_um_passo`, três funções `_passo_*`)
- Test: `apps/ponte/pc/_testar_momentos.py` (criar; seção `== passos novos`)

**Interfaces:**
- Consumes (todas em `contexto`, ausentes → passo "pulado"):
  - `contexto["vaga"]: Callable[[str], str|None]`
  - `contexto["projetar_midia"]: Callable[[str tipo, str ref, bool loop, bool contagem], str detalhe]` (levanta exceção em falha)
  - `contexto["abrir_no_pc"]: Callable[[str endereco, bool tocar], tuple[bool, str]]`
  - `contexto["tecla_play_pause"]: Callable[[], None]`
  - `contexto["tela_preta"]: Callable[[], None]` (Holyrics `SetF10 enable true`)
- Produces:
  - `midia: "<vaga>"` ou `midia: {vaga, loop?: bool, contagem?: "culto"}` → tipo da mídia vem do prefixo da ref (`"video:pasta/x.mp4"`, `"imagem:..."`); vaga vazia → `pulado`, detalhe `"nada escolhido no Plano do dia"`; com `senao: "tela_preta"` e vaga vazia → chama `contexto["tela_preta"]()` e fica `ok` com detalhe `"sem imagem: tela preta"`.
  - `abrir_painel: "movimento"|"palavra"|"plano"` → sempre `ok`, e o resultado do passo ganha `"painel": "<nome>"`; outro valor → `erro`.
  - `musica: {vaga, acao: "tocar"|"pausar"}` → `tocar` chama `abrir_no_pc(ref, True)`; `pausar` chama `tecla_play_pause()`; vaga vazia em `tocar` → `pulado`.
  - Rótulos: `"midia": "Telão (mídia)"`, `"abrir_painel": "Painel"`, `"musica": "Música ambiente"`.

- [ ] **Step 1:** Em `_testar_momentos.py`, seção `== passos novos`, com `contexto` falso (listas que gravam as chamadas):
  - `executar({"passos": [{"midia": "video_pre_culto"}]}, ctx)` com vaga `None` → `estado == "pulado"`.
  - Com vaga `"video:Fundos/azul.mp4"` e `{"midia": {"vaga": "video_pre_culto", "loop": True, "contagem": "culto"}}` → `projetar_midia` chamada com `("video", "Fundos/azul.mp4", True, True)`, estado `ok`.
  - `projetar_midia` levantando `Exception("arquivo não está na pasta do Holyrics")` → `erro` com esse texto, e um passo `{"abrir_painel": "plano"}` depois ainda roda (`ok`, `painel == "plano"`).
  - `{"abrir_painel": "foguete"}` → `erro`.
  - `{"musica": {"vaga": "playlist_pos_culto", "acao": "tocar"}}` → `abrir_no_pc` chamado com `(ref, True)`; `acao: "pausar"` → `tecla_play_pause` chamada uma vez.
  - `{"midia": {"vaga": "imagem_pos_culto", "senao": "tela_preta"}}` com vaga `None` → `tela_preta` chamada, estado `ok`.
  - Sem `vaga` no contexto → `pulado`.
- [ ] **Step 2:** `python _testar_momentos.py` → falha ("tipo de passo desconhecido").
- [ ] **Step 3:** Implementar em `cues.py`, seguindo `_passo_agenda`/`_passo_abrir` como modelo; `_resultado` aceita campo extra `painel`.
- [ ] **Step 4:** `python _testar_momentos.py` → OK; rodar também `python _testar_condutor.py` e `python _testar_operador.py` (não podem regredir).
- [ ] **Step 5:** Commit `feat(ponte): passos midia, abrir_painel e musica nas cues`.

### Task 3: Lógica pura do momento (`ponte/momentos.py`)

**Files:**
- Create: `apps/ponte/pc/ponte/momentos.py`
- Test: `apps/ponte/pc/_testar_momentos.py` (seção `== criticos e desfazer`)

**Interfaces:**
- Consumes: `ponte.operador.passo_critico`.
- Produces:
  - `JANELA_DESFAZER_S = 8`
  - `critico(passo: dict) -> bool` — `passo_critico` ou StartRecord.
  - `separar(passos: list) -> tuple[list, list]` — (normais, críticos), na ordem original.
  - `pergunta(criticos: list) -> str` — `"Começar transmissão e gravação?"` se só Start*; `"Parar transmissão e gravação?"` se só Stop*; `"Apagar a luz?"` para luz apagar; mistura → `"Confirmar: " + rótulos separados por ", "`.
  - `fontes_tocadas(passos) -> list[tuple[str, str]]` — pares (cena, fonte) dos `obs_fonte`.
  - `foto(ler: dict, passos: list) -> dict` — `ler` tem `obs_programa()`, `obs_previa()`, `obs_fonte(cena, fonte) -> bool|None`, `telao() -> {"preto": bool, "apresentacao": bool}`, `luz() -> str|None`, `momento() -> str|None`; cada leitura que levanta vira `None` na foto (não restaura aquilo).
  - `passos_de_desfazer(foto: dict) -> tuple[list, list[str]]` — (passos no formato das cues, avisos "não voltou: …"). Ordem: OBS prévia, OBS programa (`SetCurrentPreviewScene`/`SetCurrentProgramScene`), `obs_fonte` com o valor da foto, telão (`SetF10` com `enable = preto`; se não havia apresentação → `CloseCurrentPresentation`; se havia → aviso "não voltou: o que estava no telão"), `luzes: <cena>` se conhecida. Nada de StartStream/StopStream/StartRecord/StopRecord nem música.

- [ ] **Step 1:** Casos em `_testar_momentos.py`:
  - `separar` de `[obs Scene, StartStream, StartRecord, holyrics]` → normais 2, críticos 2, ordem mantida; `pergunta(criticos) == "Começar transmissão e gravação?"`; com `[StopStream, StopRecord]` → `"Parar transmissão e gravação?"`.
  - `foto` com `obs_previa` levantando → `foto["obs_previa"] is None` e `passos_de_desfazer` não contém `SetCurrentPreviewScene`.
  - Foto `{obs_programa: "2. Louvor", obs_previa: "3. Pregação", fontes: {("2. Louvor","Letras - Holyrics"): True}, telao: {preto: False, apresentacao: False}, luz: "culto", momento: "louvor"}` → passos exatamente nessa ordem: preview `3. Pregação`, program `2. Louvor`, `obs_fonte visivel True`, `SetF10 enable False`, `CloseCurrentPresentation`, `luzes: culto`; nenhum passo para o qual `critico()` é True.
  - Telão com apresentação → aviso `"não voltou: o que estava no telão"`.
- [ ] **Step 2:** Rodar → falha no import.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar → OK.
- [ ] **Step 5:** Commit `feat(ponte): criticos, foto do estado e desfazer do momento`.

### Task 4: Momento executa no `/operador` (app.py)

**Files:**
- Modify: `apps/ponte/pc/app.py` — `_sem_luz` (~3105), ramo `tipo == "momento"` em `_acao_do_operador` (~6589), `_retrato_do_operador` (~6058), `_contexto` (montagem dos clientes), `mod_operador.ACOES`.
- Modify: `apps/ponte/pc/ponte/operador.py` — `ACOES` ganha `"momento_criticos"`, `"momento_desfazer"`.
- Test: `apps/ponte/pc/_testar_momentos.py` (seção `== servidor`, com `ponte.app.test_client()` como em `_testar_operador.py`), e ajustar o caso "momento sem comando" de `_testar_operador.py`.

**Interfaces:**
- Consumes: Task 1 (`PlanoDoDia`, instância global `_plano` em `DADOS/_plano_do_dia.json`), Task 2 (chaves de `contexto`), Task 3 (`separar`, `pergunta`, `foto`, `passos_de_desfazer`, `JANELA_DESFAZER_S`).
- Produces:
  - `_contexto["vaga"] = _plano.vaga`; `_contexto["projetar_midia"]` reusa o ramo `midia_projetar` (extrair para `_projetar_midia(tipo, ref, loop, contagem) -> str`; `contagem` → depois do vídeo, passo `ShowCountdown` com `time` = `_hora_do_culto()`; `loop` passa adiante para `_projecao.mostrar` como `{"loop": True}` — a conferir, spec §8.1); `_contexto["abrir_no_pc"] = _abrir_no_pc`; `_contexto["tecla_play_pause"] = lambda: mod_sistema.tecla_play_pause(False)`; `_contexto["tela_preta"]` manda `SetF10 {enable: true}` ao Holyrics.
  - `_sem_luz(cue)`: se `cue.get("luz_do_momento")` é True, mantém os passos de luz mesmo com luz fixa; passo `luzes: "@luz_do_culto"` / `"@luz_oracao"` resolve pela vaga do plano (vaga vazia → passo sai).
  - `_entrar_no_momento(momento_id: str, versao) -> (corpo, codigo)`: tira `foto`, chama `_marcar_momento`, executa `separar(...)[0]` via `executar(_sem_luz(...))` sob `_tranca_de_cue` (409 `ocupado` se ocupada), guarda `_momento_pendente = {momento, criticos, pergunta, foto, desfazer_ate: time.time()+JANELA_DESFAZER_S}` (substitui o anterior). Corpo: `{ok, titulo, detalhe, passos, paineis: [..], pergunta|None, desfazer_ate}`.
  - Ramo `momento`: com `_config["operador"].get("momento_executa", True)` → `_entrar_no_momento`; senão `_marcar_momento` (como hoje).
  - Ação `momento_criticos {momento, confirmado: true}`: momento ≠ `_momento_pendente["momento"]` → 409 `"o momento mudou; toque nele de novo"`; sem `confirmado` → 409 `confirmar`; senão executa os críticos e limpa a pergunta.
  - Ação `momento_desfazer {momento}`: fora da janela ou momento diferente → 409 `"o tempo para desfazer passou"`; senão executa `passos_de_desfazer(foto)`, volta o ponteiro para `foto["momento"]` via `_marcar_momento` (ou zera se era `None`), e devolve os avisos no `detalhe`.
  - `_retrato_do_operador()` ganha `"momento_executa": bool` e `"pendente": {momento, pergunta, desfazer_ate}|None`.

- [ ] **Step 1:** Testes no `test_client` (OBS/Holyrics simulados, cliente de luz simulado gravando a última cena):
  - Tocar `louvor` com `momento_executa` padrão → o OBS simulado recebeu `SetCurrentPreviewScene "2. Louvor"`; corpo tem `desfazer_ate` e `pergunta is None`.
  - Tocar `pre_culto` → corpo `pergunta == "Começar transmissão e gravação?"` e o OBS simulado **não** recebeu StartStream/StartRecord; `momento_criticos` sem `confirmado` → 409; com → recebeu os dois.
  - `momento_criticos` para `pre_culto` depois de tocar `abertura` → 409 e nada enviado (Review Focus 3).
  - `momento_desfazer` logo após `louvor` → OBS recebeu a cena de antes, ponteiro voltou; com relógio adiantado 9 s → 409 (Review Focus 2).
  - Tocar `louvor` e depois `ofertorio`, desfazer → volta ao estado depois do `louvor` (Review Focus 1).
  - Com luz fixa ligada: `pre_culto` (`luz_do_momento: true`) manda a cena da vaga `luz_oracao`; `louvor` não manda luz.
  - `operador.momento_executa: false` → tocar momento não envia nada (o caso atual de `_testar_operador.py` passa a setar essa chave).
  - Vaga `imagem_ofertorio` apontando para arquivo inexistente → passo `midia` com erro, passo OBS do ofertório ok (Review Focus 5).
- [ ] **Step 2:** `python _testar_momentos.py` → falhas na seção servidor.
- [ ] **Step 3:** Implementar conforme as interfaces.
- [ ] **Step 4:** `python _testar_momentos.py && python _testar_operador.py && python _testar_painel_ao_vivo.py` → todos OK.
- [ ] **Step 5:** Commit `feat(ponte): tocar no momento executa, com confirmacao dos criticos e desfazer`.

### Task 5: Tela do operador — Desfazer, pergunta e painéis

**Files:**
- Modify: `apps/ponte/pc/operador.js` (botões de momento ~342/355; função que trata a resposta de `agir`), `apps/ponte/pc/operador.css`.

**Interfaces:**
- Consumes: corpo de Task 4 (`paineis`, `pergunta`, `desfazer_ate`), retrato `momento_executa`, `pendente`.
- Produces (UI):
  - Dica do botão de momento: com `momento_executa` → `"Toque para ir: aciona OBS, telão e luz"`; sem → texto atual.
  - Barra de resultado do momento: ícone `ti-arrow-back-up` "Desfazer" com contagem regressiva até `desfazer_ate` (some sozinha); chama `{tipo: "momento_desfazer", momento}`.
  - `pergunta` → diálogo existente (`perguntar({titulo: pergunta, sim: "Sim", ...})`); sim → `{tipo: "momento_criticos", momento, confirmado: true}`; não → nada. Pergunta também reaparece a partir de `pendente` ao recarregar a página.
  - `paineis`: `"movimento"` → aba Luz na área de movimentos; `"palavra"` → aba Palavra; `"plano"` → tela do Plano (Task 6).

- [ ] **Step 1:** Subir a simulação (`PONTE_SIMULAR=1 PONTE_CONFIG=config.exemplo.yaml PONTE_PORTA=8711 python app.py`) e, pelo navegador do app, tocar Pré-culto: aparece a pergunta e, depois de "Sim", o histórico mostra StartStream/StartRecord.
- [ ] **Step 2:** Tocar Louvor: abre a área de movimentos; "Desfazer" conta de 8 a 0 e some; tocar Desfazer antes disso volta o momento anterior na linha.
- [ ] **Step 3:** Tocar Pregação: abre a aba Palavra e nada vai ao telão.
- [ ] **Step 4:** `node --check operador.js` sem erro; screenshot 1280 px do resultado com Desfazer e da pergunta.
- [ ] **Step 5:** Commit `feat(ponte): operador mostra desfazer, confirmacao e abre o painel do momento`.

### Task 6: Tela Plano do dia

**Files:**
- Modify: `apps/ponte/pc/app.py` (rota `GET /api/operador/plano`; ações `plano_vaga`, `plano_hora`, `plano_ordem`, `plano_titulo`, `plano_titulo_aplicar`, `plano_conferido` em `_acao_do_operador` e `mod_operador.ACOES`).
- Modify: `apps/ponte/pc/operador.js`, `operador.css` (render do Plano no centro quando o momento for `plano_do_dia` ou `#plano`).
- Test: `apps/ponte/pc/_testar_plano_do_dia.py` (seção `== servidor`).

**Interfaces:**
- Consumes: Task 1 (`PlanoDoDia`, `prontos`, `titulo_sugerido`), `/api/midia` (escolha de vídeo/imagem), `_pastas_da_palavra()` (slides), repertório do dia (o que o painel já usa para "músicas do dia", com o aviso de letra ausente), `_retrato_do_operador()` (estado de OBS/Holyrics/luz/som/canal/disco), `youtube.atualizar`/`_preparar_live`.
- Produces:
  - `GET /api/operador/plano` → `{plano: PlanoDoDia.retrato(), vagas: [...definições], momentos: [{id, nome, hora_prevista, vagas: [id], estado: "pronto"|"falta"|"opcional"}], prontos: {...}, musicas: [{titulo, falta_letra: bool}], conferencia: [{id, rotulo, estado: "ok"|"atencao"|"erro"|"manual", dica, manual: bool}], titulo_sugerido}`. Mesma barreira de `operador_retrato`.
  - `plano_hora` também chama `_guardar_hora_do_culto` (a contagem usa a mesma hora).
  - `plano_titulo_aplicar` → `_preparar_live(titulo, ...)` ou `youtube.atualizar`; sem YouTube autorizado → 409 `"YouTube não autorizado neste PC: confira o título à mão"`.
  - Vaga de playlist aceita só o que `ajustes.endereco_para_abrir` aceita; senão 400.
  - Conferência manual: `plano.conferencia_manual` no config (lista de `{id, rotulo}`), padrão `[{"id": "microfones", "rotulo": "Microfones"}]`.

- [ ] **Step 1:** Testes de servidor: `GET /api/operador/plano` de `127.0.0.1` → 200 com 9 vagas e `prontos.total` = nº de momentos da ordem sem `plano_do_dia`; de outro endereço → 403; `plano_vaga` com playlist `"javascript:alert(1)"` → 400; `plano_hora "19:00"` → `_hora_do_culto() == "19:00"`; `plano_titulo_aplicar` sem YouTube → 409 com o texto acima.
- [ ] **Step 2:** Rodar → falha.
- [ ] **Step 3:** Implementar rota, ações e a tela (cabeçalho com data/hora/ordem/selo "N de M prontos"; campo do título + "Aplicar"; linha de pontos de conferência com dica; uma linha por momento com chips das vagas, tracejado para vaga vazia, ícone de estado; tocar na vaga abre a escolha correspondente; música sem letra abre o editor de letra existente).
- [ ] **Step 4:** `python _testar_plano_do_dia.py` OK; na simulação, preencher as vagas do pré-culto e ver o selo subir; screenshots 1280 px e 375 px.
- [ ] **Step 5:** Commit `feat(ponte): tela Plano do dia no operador`.

### Task 7: Momentos no `config.exemplo.yaml` e documentação

**Files:**
- Modify: `apps/ponte/pc/config.exemplo.yaml` (bloco `cues`, `ordens`, comentário do bloco `operador:`), `apps/ponte/docs/PAINEL-DO-OPERADOR.md` (trocar a linha "Momento ≠ comando", nova seção "Momentos automáticos e Plano do dia" com o checklist da spec §8).
- Test: `python verificar.py` com `PONTE_CONFIG=config.exemplo.yaml` e os `_testar_*` tocados.

**Interfaces:**
- Produces (cues, ids exatos): `plano_do_dia` (`tipo: preparacao`, passos `[{abrir_painel: plano}]`), `pre_culto` (`luz_do_momento: true`; `luzes: "@luz_oracao"`, OBS preview `"1. Abertura"`, `midia: {vaga: video_pre_culto, loop: true, contagem: culto}`, `musica: {vaga: playlist_pre_culto, acao: tocar}`, `obs StartStream`, `obs StartRecord`), `abertura` (`luz_do_momento: true`; `luzes: "@luz_do_culto"`, OBS da abertura, `holyrics CloseCurrentPresentation`, `musica: {vaga: playlist_pre_culto, acao: pausar}`), `louvor` (atual + `abrir_painel: movimento`), `ofertorio` (atual + `midia: imagem_ofertorio`), `pregacao` (atual + `abrir_painel: palavra`), `pos_culto` (`tipo: encerramento`; `obs StopStream`, `obs StopRecord`, `midia: {vaga: imagem_pos_culto, senao: tela_preta}`, `musica: {vaga: playlist_pos_culto, acao: tocar}`). `encerrar` fica como está.
  - `ordens.domingo_manha.momentos: [plano_do_dia, pre_culto, abertura, louvor, avisos, ofertorio, pregacao, pos_culto, encerrar]`; `quinta` ganha `plano_do_dia`, `pre_culto`, `pos_culto` no mesmo molde.

- [ ] **Step 1:** Editar o YAML; `PONTE_CONFIG=config.exemplo.yaml python verificar.py` → sem erro de id inexistente.
- [ ] **Step 2:** Rodar `_testar_momentos.py`, `_testar_plano_do_dia.py`, `_testar_operador.py`, `_testar_painel_ao_vivo.py`, `_testar_condutor.py` → todos OK.
- [ ] **Step 3:** Atualizar `PAINEL-DO-OPERADOR.md` (sem texto longo na tela, só no doc).
- [ ] **Step 4:** Passada completa na simulação: Plano do dia → Pré-culto (Sim) → Abertura → Louvor → Ofertório → Pregação → Pós-culto (Sim); conferir o histórico (`/historico`) com cada passo; screenshot final.
- [ ] **Step 5:** Commit `docs(ponte): momentos automaticos no config de exemplo e no guia do operador`; abrir PR para `qa` com o checklist "a conferir no PC da igreja" da spec §8.
