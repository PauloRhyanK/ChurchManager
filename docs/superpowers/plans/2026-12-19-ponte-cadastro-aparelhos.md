# Cadastro de aparelhos da Ponte: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tela `/aparelhos` cadastra luzes e câmeras por modelo, modo e
endereço. Ao ativar, o cadastro gera o `grupos_de_luz`, as travas, os rótulos
e o endereço do Beam que a Ponte já usa.

**Architecture:**
- **Núcleo puro:** `ponte/aparelhos_catalogo.py` e `ponte/aparelhos.py`
  guardam o catálogo, a validação, a derivação e o repositório. Não dependem
  de Flask.
- **Estado em uso:** `mapa_luz.py` e `beam.py` passam a ler o derivado
  ativo; sem cadastro, ficam como hoje.
- **Rotas:** um Blueprint, `ponte/aparelhos_rotas.py`, que o `app.py` só
  registra.
- **PC do som:** busca o cadastro pelo seguidor.

**Tech Stack:** Python 3.12, Flask (Blueprint), JSON em disco, HTML, CSS e JS
puros como as outras telas da Ponte. Testes no padrão `_testar_*.py`
(`confere(nome, ok)`), rodados por `rodar_testes_offline.py`.

**Spec:** `docs/superpowers/specs/2026-12-19-ponte-cadastro-aparelhos-design.md`.
Protótipo: https://claude.ai/artifact/CCxCx7wXVM47tsCG2vDtMQ

## Global Constraints

- **Pasta de trabalho:** `apps/ponte/pc`. Os comandos abaixo rodam dela.
- **Python:** a máquina não tem flask nem yaml. Use um venv fora do repo:
  `python3 -m venv /private/tmp/claude-501/s/935167642965/scratchpad/venv && /private/tmp/claude-501/s/935167642965/scratchpad/venv/bin/pip install -r requirements.txt`.
  Nos comandos abaixo, `PY` é esse python.
- **Textos** de interface e mensagens em pt-BR. Na tela, ícone com dica e
  pouco texto. Alvos de 44 px.
- **Sem cadastro ativo, nada muda.** Os testes atuais passam como hoje.
- **Teste de ouro exato:** a semente gera exatamente `mapa_luz.GRUPOS`,
  `TRAVAS`, `ROTULOS`, `beam.BASE` = 209 e `beam.CANAIS` = 20.
- **Funções sempre 0:** `reset`, `lampada`, `macro`, `programa`,
  `vel_programa`, `modo` e `sem_uso`. Elas não destravam.
- **Estrobo e faixas proibidas** saem 0 em cena, mesa e rede.
- **`a_medir`** não trava e não ganha rótulo.
- **`config.yaml`** nunca é reescrito. O corpo de escrita vem campo a campo,
  e campo desconhecido é recusado.
- **Câmeras:** sem controle e sem tela de presets. O controle ONVIF existe
  fora do git, no PC da igreja.
- **Conflitos de merge:** não tocar em `cues.py`, `ajustes.py` nem
  `apresentacao.py`. Em `app.py`, só o registro do Blueprint, o gancho de
  `carregar_config` e a chave do quadro. Em `movimento.py`, só
  `trocar_grupos`, combinado antes com a sessão `ponte-movimentos-simples`
  (`local_818814fd-005a-443a-a8e5-b560d2d4d9d1`).
- **Git:** commits no branch `claude/ponte-cadastro-aparelhos-568b68`. O PR
  vai para `qa` com o rótulo `fila`. Nunca push na `main`.

## Review Focus

1. **Cadastro corrompido ou de versão desconhecida** em disco, ou JSON torto
   vindo do principal. Esperado: ignorar, avisar e seguir no v3 fixo, nunca
   derrubar a Ponte. O teste fica na Tarefa 3.
2. **Luz movida para cima dos canais do Beam** (209–228). Esperado:
   conflito, com Ativar bloqueado. O teste fica na Tarefa 2.
3. **Identificar com a cena trocada no meio dos 20 s.** Esperado: não
   devolver o quadro antigo por cima da cena nova. O teste fica na Tarefa 6.
4. **Modelo do usuário em uso sendo apagado ou mudando de tamanho.**
   Esperado: apagar é recusado; mudar o tamanho revalida os conflitos das
   luzes que usam o modelo. O teste fica na Tarefa 2.
5. **Principal ativa um endereço novo com o PC do som antigo.** Esperado: o
   quadro vai com `modo` "parado" e o painel avisa, como no `mapa3`. O teste
   fica na Tarefa 7.

---

### Tarefa 1: Catálogo embutido

**Files:**
- Create: `ponte/aparelhos_catalogo.py`
- Test: `_testar_aparelhos.py` (criar; as próximas tarefas acrescentam seções)

**Interfaces:**
- Produces:
  - `FUNCOES_LUZ: tuple[str]` e `FUNCOES_CAMERA: tuple[str]`, as listas da
    spec §3.1;
  - `SEMPRE_ZERO_POR_NATUREZA = frozenset({"reset","lampada","macro","programa","vel_programa","modo","sem_uso","gravar_preset"})`;
  - `MODELOS: dict[str, dict]`, os protegidos, com estes ids:
    `sog-h200rgb`, `sog-1465`, `st-710`, `hb-230-7r`, `pls-propar`,
    `ptz-4k-conference` e `camera-generica`;
  - o formato de um canal:
    `{"funcao": str, "rotulo"?: str, "sempre_zero"?: bool, "proibido"?: [[a,b]], "aberto"?: int, "nota"?: str}`;
  - o formato de um modelo:
    `{"id","nome","categoria":"luz"|"camera","confianca":"conferido"|"manual"|"a_medir","fonte":str,"protegido":True,"motor"?: "beam","modos"?: {nome: [canal]},"recursos"?: {...},"controles"?: [...],"protocolo"?: str,"ligacao"?: [str]}`.

**Tabelas de canais** (o `rotulo` copia o texto exato de `mapa_luz.ROTULOS`
quando difere da função):

| Modelo | Canais |
|---|---|
| `pls-propar` 9CH | `forca`, `estrobo`, `programa`, `vel_programa`, `vermelho`, `verde`, `azul`, `branco`, `ambar` |
| `st-710` 14CH | `pan`, `pan_fino`, `tilt`, `tilt_fino`, `vel_pan_tilt`, `obturador` (`aberto` 255, `proibido` [[135, 239]]), `vermelho`, `verde`, `azul`, `branco`, `cor_pronta` (`sempre_zero`), `vel_cor` (`sempre_zero`), `modo`, `reset` |
| `st-710` 9CH | `pan`, `tilt`, `obturador` (`proibido` [[140, 250]]), `vermelho`, `verde`, `azul`, `branco`, `sem_uso`, `reset` |
| `sog-1465` 9CH | `vermelho`, `verde`, `azul`, `branco`, `ambar`, `sem_uso` ×4 (confiança `conferido`) |
| `sog-h200rgb` 16CH | `vermelho`, `verde`, `azul`, `branco` (rótulos "… (a confirmar)"), `a_medir` ×12 (confiança `a_medir`) |
| `hb-230-7r` 20CH e 16CH | `motor: "beam"`; funções da página 6 do catálogo v3; 16CH = os 16 primeiros |
| `ptz-4k-conference` | `protocolo: "onvif"`; `ligacao` ["sdi", "rede"]; `recursos` {pan, tilt, zoom, foco, presets: 128, home}; `controles` (pan -1..1, tilt -0,33..1, zoom 0..1, foco e exposição AUTO/MANUAL, `goto_preset` 1–128); `nota` com as manias do `AbsoluteMove` e do `ContinuousMove`; sem `modos` |

- [ ] **Step 1: Escrever os testes**

Crie `_testar_aparelhos.py` com o cabeçalho de `_testar_mapa_luz.py`
(`PONTE_SIMULAR=1`, `confere`, `sys.exit(1 if falhas else 0)` no fim) e a
seção `[1] catalogo`:
- `len(MODELOS["st-710"]["modos"]["14CH"]) == 14`;
- `MODELOS["st-710"]["modos"]["14CH"][5] == {"funcao":"obturador","aberto":255,"proibido":[[135,239]], ...}`
  (confira `aberto` e `proibido`);
- `[c["funcao"] for c in MODELOS["sog-1465"]["modos"]["9CH"]][5:] == ["sem_uso"]*4`;
- `len(MODELOS["hb-230-7r"]["modos"]["20CH"]) == 20` e
  `MODELOS["hb-230-7r"]["motor"] == "beam"`;
- toda função de canal de luz está em `FUNCOES_LUZ`;
- toda faixa `proibido` está dentro de 0..255;
- `MODELOS["ptz-4k-conference"]["recursos"]["presets"] == 128` e não há
  `modos`.

- [ ] **Step 2:** `PY _testar_aparelhos.py`. Esperado: falha no import de
  `aparelhos_catalogo`.
- [ ] **Step 3:** Criar `ponte/aparelhos_catalogo.py` com os dados acima.
  São só dados, com docstring que cita o catálogo v3 de 16/12 e a ficha
  `cameras-ponte.md` de 19/12.
- [ ] **Step 4:** `PY _testar_aparelhos.py`. Esperado: `[1]` todo `ok`.
- [ ] **Step 5:** Commit `feat(ponte): catalogo de modelos de aparelhos (v3 e PTZ do teto)`.

### Tarefa 2: Cadastro, validação e derivação (teste de ouro)

**Files:**
- Create: `ponte/aparelhos.py`
- Test: `_testar_aparelhos.py`, seções `[2]` a `[4]`

**Interfaces:**
- Consumes: `aparelhos_catalogo.MODELOS` e `SEMPRE_ZERO_POR_NATUREZA`.
- Produces:
  - `FORMATO = 1`;
  - `semente() -> dict`: o cadastro da spec §3 com o v3. As luzes FR1–3,
    F1–6, T1–6, HB1 e C1–4 nos endereços de `mapa_luz.GRUPOS` e
    `beam.BASE`. Os grupos `frente` (`sem_movimento`), `barra`, `teto`
    (`passos` [1,0,0,2,2,1]), `beam` e `cortina`, com os `nome` de `GRUPOS`.
    O `equipamento` de cada luz é `frente-N`, `fixa-N`, `teto-N`, `cortina-N`
    (o HB1 não tem). A câmera é `cam-1`, modelo `ptz-4k-conference`, com
    `rede` {"ip": "192.168.1.189", "porta": 8000}, `fonte_obs`
    "Blackmagic - Camera" e `equipamento` "camera-1";
  - `modelo_de(cad, mid) -> dict | None`: procura primeiro nos protegidos,
    depois em `cad["modelos"]`. Um id do usuário igual ao de um protegido é
    problema de validação;
  - `largura(cad, luz) -> int`;
  - `ocupacao(cad) -> dict[int, list[str]]`: canal → ids das luzes e das
    câmeras DMX;
  - `primeiro_livre(cad, n: int, ignorar: str | None = None) -> int | None`;
  - `validar(cad) -> list[str]`: os problemas, em pt-BR. São as regras da
    spec §8, mais: modelo do usuário em uso não pode sumir, e os ids dos
    grupos `frente`, `barra`, `teto` e `cortina` não mudam de sentido;
  - `avisos(cad) -> list[str]`;
  - `derivar(cad) -> dict` com estas chaves:
    `{"grupos": {gid: grupo no formato mapa_luz.GRUPOS}, "tamanho": {gid: n},
    "sempre_zero": [int], "estrobos": [int], "proibidos": {int: [[a,b]]},
    "rotulos": {int: str}, "beam": {"base": int, "canais": int} | None,
    "vinculos": [{"id": "dmx-<end>", "adaptador": "dmx", "universo": 1,
    "endereco": int, "nome": str, "equipamento": str}], "hash": str}`.
    O `hash` é o sha1 do JSON canônico das luzes, grupos e modelos usados;
  - `mudancas(antes: dict | None, depois: dict) -> list[str]`: as linhas da
    revisão, por exemplo "T3: endereço 145 → 281". Mais os avisos
    "movimento no ar vai parar" quando grupos mudam, e "refaça a calibração
    de T3" quando o endereço de uma luz móvel muda.

As regras da derivação estão na tabela da spec §4. Um rótulo vazio
(`a_medir`) não entra em `rotulos`. Os canais de `motor: "beam"` viram
`"Beam (só pela tela Beam)"` e não entram nas travas, porque o `beam.py` já
os descarta.

- [ ] **Step 1: Escrever os testes**

Seção `[2] ouro`:
- `d = derivar(semente())`;
- `d["grupos"] == mapa_luz.GRUPOS`, comparando dict a dict;
- `d["tamanho"] == mapa_luz.TAMANHO`;
- `set(d["sempre_zero"]) == {b+o for g,os_ in mapa_luz.TRAVAS.items() for b in mapa_luz.GRUPOS[g]["bases"] for o in os_}`;
- `set(d["estrobos"]) == {242, 252, 262, 272}`;
- `d["proibidos"] == {c: [[135,239]] for c in (118,134,150,166,182,198)}`;
- `d["rotulos"] == mapa_luz.rotulos()`;
- `d["beam"] == {"base": 209, "canais": 20}`;
- `validar(semente()) == []`.

Seção `[3] validacao` (cada caso é uma cópia da semente):
- T3 em 140: aparece o problema com "T2" e "T3";
- T3 em 500: aparece o problema "passa do 512";
- C1 em 215 (em cima do Beam): conflito com HB1;
- T3 com modelo `st-710` e modo `9CH`: problema "grupo teto";
- uma segunda luz `hb-230-7r`: problema;
- modo `"30CH"`: problema;
- um modelo do usuário com canal `reset` e `"sempre_zero": false`: continua
  em `derivar()["sempre_zero"]`;
- luz que usa um modelo do usuário ausente: problema;
- duplicar `pls-propar` como `minha-par`, acrescentar um canal e mudar C1
  para ela: `largura` = 10, e o conflito com C2 em 251 aparece se C1 estiver
  em 242.

Seção `[4] movida`:
- T3 em 281: `150 not in d["proibidos"]`, `286 in d["proibidos"]` e
  `294 in d["sempre_zero"]` (o reset, +13);
- `primeiro_livre(semente(), 14) == 280` (o 280, logo depois do último
  canal da cortina, 279, cabe);
- `mudancas(semente(), cad_movida)` contém `"T3: endereço 145 → 281"`.

- [ ] **Step 2:** `PY _testar_aparelhos.py`. Esperado: falha no import.
- [ ] **Step 3:** Implementar `ponte/aparelhos.py` com as funções acima.
- [ ] **Step 4:** `PY _testar_aparelhos.py`. Esperado: `[1]` a `[4]` `ok`.
  Se `[2]` falhar, o erro está na derivação ou no catálogo, nunca em
  `mapa_luz`.
- [ ] **Step 5:** Commit `feat(ponte): cadastro de aparelhos gera o mapa v3 exato`.

### Tarefa 3: Repositório (rascunho, ativo, versões)

**Files:**
- Modify: `ponte/aparelhos.py` (classe nova)
- Test: `_testar_aparelhos.py`, seção `[5]`

**Interfaces:**
- Produces: `class Repositorio(pasta: str)`, com estes métodos:
  - `ativo() -> dict | None`: devolve None quando não há cadastro ou o
    arquivo é inválido;
  - `rascunho() -> dict`: o rascunho, senão o ativo, senão a `semente()`;
  - `tem_rascunho() -> bool`;
  - `salvar_rascunho(cad) -> list[str]`: limpa as chaves desconhecidas e
    devolve os problemas;
  - `descartar_rascunho()`;
  - `ativar() -> tuple[dict, list[str]]`: devolve (ativo novo, mudanças).
    Levanta `ErroCadastro` se houver problema. `versao` +1,
    `atualizado_em`, e o anterior vai para `versoes/`;
  - `versoes() -> list[str]`;
  - `versao_para_rascunho(nome) -> list[str]`;
  - `guardar_copia(cad) -> bool`: para o PC do som. Valida e grava como
    ativo sem criar versão.
- O nome do arquivo de versão segue o desenho do templo:
  `^\d{8}-\d{6}-v\d+$`. Guarda as 40 últimas. Escrita atômica
  (`.tmp` + `os.replace`) e um `threading.Lock`.

- [ ] **Step 1:** Seção `[5] repositorio`, numa pasta temporária:
  - sem arquivo: `ativo() is None` e `rascunho() == semente()`;
  - salvar a T3 movida e `ativar()`: `ativo()["versao"] == 1`, e as
    mudanças contêm a T3;
  - rascunho com conflito: `ativar()` levanta `ErroCadastro` e o ativo
    continua com a versão 1;
  - `versao_para_rascunho("../x")` levanta `ErroCadastro`;
  - `atual.json` com `"{torto"`: `ativo() is None`, sem exceção (Review
    Focus 1);
  - `guardar_copia({"formato": 99})` devolve False.
- [ ] **Step 2:** Rodar. Esperado: falha (`Repositorio` não existe).
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: `[5]` `ok`.
- [ ] **Step 5:** Commit `feat(ponte): rascunho, ativacao e versoes do cadastro de aparelhos`.

### Tarefa 4: `mapa_luz` e `beam` usam o cadastro em uso

**Files:**
- Modify: `ponte/mapa_luz.py`, `ponte/beam.py`
- Test: `_testar_aparelhos.py`, seção `[6]`; regressão em
  `_testar_mapa_luz.py`, `_testar_beam.py` e `_testar_grupos_de_luz.py`

**Interfaces:**
- Consumes: o `derivar()` da Tarefa 2.
- Produces:
  - `mapa_luz.usar(derivado: dict | None) -> None`. None volta ao v3
    fixo. Com derivado:
    - liga `ativo()`;
    - `seguro()` passa a usar `sempre_zero`, `estrobos` e `proibidos`;
    - `rotulos()` passa a devolver `derivado["rotulos"]`;
    - `grupos_em_uso()` passa a devolver `derivado["grupos"]`;
    - `hash_em_uso()` passa a devolver `derivado["hash"]` (None sem
      cadastro);
  - `mapa_luz.grupos_em_uso() -> dict`: sem cadastro, `GRUPOS`;
  - `mapa_luz.adaptar_modelo(modelo)`: além do que faz hoje, quando há
    cadastro em uso e `modelo.get("aparelhos") != hash_em_uso()`, refaz os
    `vinculos` pelo `derivado["vinculos"]` (casando por `equipamento`) e
    carimba `modelo["aparelhos"] = hash`;
  - `beam.usar_endereco(base: int, canais: int) -> None`: troca `BASE` e
    `CANAIS` do módulo. `beam.usar_endereco(209, 20)` é o padrão.
- `GRUPOS`, `TRAVAS`, `ROTULOS`, `ANTIGO`, `traduzir`, `adaptar_config` e
  `mesmo_grupo` ficam como estão: são a história de 08/11 → v3 e a semente.

- [ ] **Step 1:** Seção `[6] em uso`:
  - `usar(derivar(movida))` com a T3 em 281:
    - `seguro(150, 180) == 180` (o canal antigo da T3, que agora não é
      obturador de ninguém);
    - `seguro(286, 180) == 0` e `seguro(286, 255) == 255`;
    - `seguro(294, 200) == 0`;
    - `rotulos()[281] == "T3 pan"`;
  - um desenho do templo com `teto-3` vinculado a `dmx-145`: depois de
    `adaptar_modelo`, ele está em `dmx-281`, com `modelo["aparelhos"]`
    carimbado;
  - `usar(None)` devolve `seguro(150, 180) == 0` (o v3);
  - o Beam movido para 300 com `usar_endereco(300, 20)`:
    `beam.e_do_beam(300)` e `not beam.e_do_beam(209)`. No fim,
    `usar_endereco(209, 20)`.
- [ ] **Step 2:** Rodar. Esperado: falha (`usar` não existe).
- [ ] **Step 3:** Implementar. O estado vive num dict de módulo
  (`_uso = {"derivado": None}`). `seguro()` lê dele a cada chamada.
- [ ] **Step 4:** Rodar
  `PY _testar_aparelhos.py && PY _testar_mapa_luz.py && PY _testar_beam.py && PY _testar_grupos_de_luz.py && PY _testar_templo_luz.py`.
  Esperado: exit 0 em todos.
- [ ] **Step 5:** Commit `feat(ponte): travas, rotulos e beam seguem o cadastro de aparelhos`.

### Tarefa 5: Aplicar ao config e ao motor de movimento

**Files:**
- Modify: `ponte/aparelhos.py`, `ponte/movimento.py` (só `trocar_grupos`),
  `app.py` (`carregar_config`, linhas 183–197)
- Test: `_testar_aparelhos.py`, seção `[7]`

**Interfaces:**
- Produces:
  - `aparelhos.aplicar(config: dict, cad: dict | None, movimento=None) -> dict`:
    - com `cad`: `derivar`; troca, em `config["grupos_de_luz"]`, os grupos
      de mesmo id (mantém os outros); `mapa_luz.usar(d)`;
      `beam.usar_endereco(**d["beam"])` quando houver Beam; e
      `movimento.trocar_grupos(config["grupos_de_luz"])` quando o motor
      existe e os grupos mudaram;
    - sem `cad`: `mapa_luz.usar(None)` e `beam.usar_endereco(209, 20)`;
    - devolve o config;
  - `Movimento.trocar_grupos(grupos: dict) -> None`: sob `self._lock`, faz
    `self._grupos = self._validar_grupos(grupos)`, recalcula
    `self._canais_suaves` e zera o movimento em curso (`self._atual = None`
    e `self._transicao = None`);
  - em `carregar_config()`, depois de `adaptar_config`: um repositório de
    módulo `_aparelhos = mod_aparelhos.Repositorio(os.path.join(DADOS, "aparelhos"))`
    e `lido = mod_aparelhos.aplicar(lido, _aparelhos.ativo())`. O motor
    ainda não existe nessa hora, e tudo bem: ele nasce dos grupos já
    trocados.

- [ ] **Step 0:** Antes de tocar em `movimento.py`, mande `SendMessage` a
  `local_818814fd-005a-443a-a8e5-b560d2d4d9d1` dizendo o método que vai
  entrar e onde. Espere a resposta, ou use o lugar que ela indicar.
- [ ] **Step 1:** Seção `[7] aplicar`:
  - o config do exemplo (`config.exemplo.yaml` com os grupos v3) mais o
    cadastro com a T3 em 281: `config["grupos_de_luz"]["teto"]["bases"][2] == 281`;
  - um grupo `extra` do config continua igual;
  - um `Movimento` real, criado com os grupos v3, recebe `trocar_grupos`:
    o próximo quadro do primeiro modo de `config.exemplo.yaml` que move o
    `teto` escreve pan em 281 e não em 145;
  - `aplicar(cfg, None)` deixa `mapa_luz.hash_em_uso() is None`.
- [ ] **Step 2:** Rodar. Esperado: falha.
- [ ] **Step 3:** Implementar `aplicar`, `trocar_grupos` e o gancho.
- [ ] **Step 4:** Rodar `_testar_aparelhos.py`, `_testar_movimento*.py`
  (os que estiverem fora de `EQUIPAMENTO`) e `_testar_estudio.py`.
  Esperado: `ok`.
- [ ] **Step 5:** Commit `feat(ponte): cadastro ativo vale ao abrir e ao ativar, sem reiniciar`.

### Tarefa 6: Rotas, Identificar e chave do quadro

**Files:**
- Create: `ponte/aparelhos_rotas.py`
- Modify: `app.py`: registro do Blueprint perto de `_som_registrar_rotas`,
  `corpo["aparelhos"]` e `_estudio_visto["aparelhos"]` em `/api/luz/quadro`
  (linhas 1405–1420 e 1516–1535), e `_som_sem_cadastro()`
- Test: `_testar_aparelhos_rotas.py` (cria o `app` com `PONTE_SIMULAR=1`,
  como `_testar_estudio.py`)

**Interfaces:**
- Consumes: `Repositorio` e `aplicar`.
- Produces:
  - `aparelhos_rotas.criar(repo, raiz, barrar, aplicar_ativo, luz, simulando, calibrando) -> Blueprint`:
    - `barrar(escrita: bool)` é o `_barrar_operador`;
    - `aplicar_ativo(cad)` aplica no `_config` e no `_contexto["movimento"]`;
    - `luz()` devolve o cliente de luz ou None;
    - `simulando()` e `calibrando()` devolvem bool;
  - as rotas da spec §7:
    - `GET /api/aparelhos` devolve `{"ativo", "rascunho", "catalogo", "problemas", "avisos", "ocupacao", "mudancas", "som_desatualizado"}`;
    - `PUT /api/aparelhos/rascunho` aceita só `modelos`, `grupos`, `luzes`
      e `cameras`, com cada item limpo campo a campo, e responde 400 a
      campo desconhecido;
    - `POST /api/aparelhos/ativar` responde 400 sem `confirmado: true` e
      409 com problemas;
  - Identificar:
    - `POST /api/aparelhos/identificar {"luz", "confirmado"}`;
    - em simulação responde `{"so_desenho": true}`;
    - recusa (409) em calibração e para modelo `motor: "beam"`;
    - no real: guarda os valores atuais dos canais da luz, aplica a
      sobreposição da spec §6 com `luz().aplicar({...})` e arma um
      `threading.Timer(20)`;
    - ao vencer ou em `/identificar/apagar`, devolve os valores guardados só
      se o quadro no ar ainda tiver a sobreposição; senão não mexe;
    - pedir outra luz desfaz a primeira antes;
  - quadro: com `sabe` contendo `aparelhos` e cadastro ativo,
    `corpo["aparelhos"] = {"versao": n, "hash": h}`;
  - `_som_sem_cadastro()` é verdadeira quando o PC do som buscou há menos de
    10 s, não disse `aparelhos` e o cadastro ativo tem endereço diferente
    do v3. Nesse caso o quadro vai com `modo` "parado", como o `mapa3`.

- [ ] **Step 1:** Testes:
  - `GET /api/aparelhos` sem cadastro: `rascunho == semente()` e
    `ativo is None`;
  - PUT com `{"luzes": [...], "senha": 1}`: 400;
  - ativar sem `confirmado`: 400;
  - ativar o rascunho com conflito: 409, e o ativo não muda;
  - ativar a T3 em 281: 200; depois `app._config["grupos_de_luz"]["teto"]["bases"][2] == 281`
    e `mapa_luz.seguro(286, 180) == 0`;
  - identificar em simulação: `so_desenho`, e o cliente falso não recebeu
    nada;
  - os testes do Blueprint usam um `Flask()` próprio, com `criar(...)`
    recebendo falsos (cliente de luz com `aplicar` e `retrato`,
    `simulando=lambda: False`). Só a chave do quadro usa o `app` inteiro;
  - identificar no real: a sobreposição em T3 tem 150 = 255
    (obturador aberto) e 154 = 77 (branco);
  - **Review Focus 3:** troque o quadro no ar no meio e chame `apagar`: os
    valores novos ficam;
  - quadro com `sabe=aparelhos`: tem a chave `aparelhos`. Sem `aparelhos`,
    com a T3 movida e IP remoto: `modo == "parado"` (Review Focus 5,
    metade do principal).
- [ ] **Step 2:** Rodar. Esperado: falha.
- [ ] **Step 3:** Implementar o Blueprint e as linhas do `app.py`.
- [ ] **Step 4:** `PY _testar_aparelhos_rotas.py && PY rodar_testes_offline.py luz`.
  Esperado: exit 0.
- [ ] **Step 5:** Commit `feat(ponte): rotas do cadastro de aparelhos e identificar luz`.

### Tarefa 7: PC do som busca o cadastro

**Files:**
- Modify: `ponte/seguidor.py` (o `sabe` e `_aplicar`), `app.py` (onde o
  seguidor é criado: passar o repositório e a função de aplicar)
- Test: `_testar_aparelhos.py`, seção `[8]`

**Interfaces:**
- Produces:
  - `Seguidor(..., aparelhos=None)`. `aparelhos` é um objeto com
    `hash() -> str | None` e `receber(cad: dict) -> bool`;
  - com ele presente, o seguidor pede `sabe=…,aparelhos`;
  - quando `corpo["aparelhos"]["hash"]` é diferente do `hash()` local, o
    seguidor faz `GET <principal>/api/aparelhos/ativo` (mesmo host do
    quadro, timeout 3 s) e chama `receber`;
  - `receber` faz `repo.guardar_copia` e `aplicar`;
  - qualquer erro: aviso no log, a luz continua, e tenta de novo na próxima
    mudança de hash.

- [ ] **Step 1:** Seção `[8] pc do som`, com um principal falso
  (`http.server` em thread, como os testes do seguidor):
  - hash novo: busca uma vez e aplica. Depois disso,
    `mapa_luz.seguro(286, 180) == 0`;
  - mesmo hash: não busca de novo;
  - JSON torto: não aplica e não levanta exceção;
  - seguidor sem `aparelhos`: a URL não tem `aparelhos`.
- [ ] **Step 2:** Rodar. Esperado: falha.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `PY _testar_aparelhos.py && PY rodar_testes_offline.py seguidor`.
  Esperado: `ok`.
- [ ] **Step 5:** Commit `feat(ponte): PC do som segue o cadastro de aparelhos do principal`.

### Tarefa 8: A tela `/aparelhos`

**Files:**
- Create: `aparelhos.html`, `aparelhos.js`, `aparelhos.css`. As cores e
  classes vêm de `operador.css`, e o visual é o do protótipo.
- Modify: o menu da luz onde ficam `/beam` e `/templo` (um link, com ícone
  e dica)

**Interfaces:**
- Consumes: as rotas da Tarefa 6. Toda escrita leva o cabeçalho
  `X-Ponte-Operador: 1`, e o corpo é montado campo a campo, nunca o objeto
  lido.

**O que a tela faz:**
- três abas;
- o mapa 1–512, com a ocupação vinda do servidor depois de cada mudança e o
  rascunho salvo com debounce de 400 ms;
- ficha da luz: modelo e modo em botões, endereço com − e +, "No aparelho:
  dNNN", canais com cadeado e faixa, "Usar <livre>", Identificar
  (confirmação, depois a faixa azul) e "posicionar no desenho"
  (`/templo#modelo:<equipamento>`);
- Nova luz em 3 passos;
- faixa de rascunho → revisão (as `mudancas` do servidor e os avisos) →
  Ativar;
- "Voltar a uma versão": a lista de `GET /api/aparelhos/versoes`, que traz
  a escolhida como rascunho;
- aba Câmeras: cartão com o que o modelo diz (recursos e controles) e a
  frase "A Ponte ainda não comanda câmeras";
- aba Modelos: protegidos só leitura com Duplicar; os do usuário editáveis,
  com função em `<select>`, sem opção de destravar as funções sempre 0;
- a tela abre sem quebrar com a lista de modelos vazia e com o servidor
  fora do ar.

- [ ] **Step 1:** Subir a Ponte em simulação com um estado temporário
  (`PONTE_SIMULAR=1 PONTE_ESTADO=<tmp> PONTE_PORTA=5099 PY app.py`, em
  segundo plano) e abrir `http://localhost:5099/aparelhos` no navegador
  embutido.
- [ ] **Step 2:** Conferir no navegador o caminho do protótipo:
  1. T3 → 140: o conflito fica vermelho;
  2. "Usar 280";
  3. Revisar → Ativar;
  4. `GET /api/luz/quadro` mostra `teto` com a base 280;
  5. Nova luz com `sog-1465`, que sugere o endereço livre seguinte;
  6. Duplicar `pls-propar` e mudar um canal;
  7. Identificar em simulação mostra "só no desenho";
  8. a tela em 375 px de largura.
- [ ] **Step 3:** Sem erro no console (`read_console_messages` com
  `onlyErrors`). Tirar o screenshot do celular e o do PC.
- [ ] **Step 4:** Commit `feat(ponte): tela de cadastro de aparelhos`.

### Tarefa 9: Documentação, suíte completa e PR

**Files:**
- Create: `../docs/APARELHOS.md` (como usar, travas, PC do som, voltar
  atrás, câmeras e o controle ONVIF que está fora do git)
- Modify: `../docs/MAPA-DMX-V3.md` (uma linha: "agora se muda em
  `/aparelhos`") e `../README.md` (uma linha na lista de telas)

- [ ] **Step 1:** Escrever os docs.
- [ ] **Step 2:** `PY rodar_testes_offline.py`. Esperado: o resumo final sem
  falhas. Se algum teste já falhava antes, comparar com a `origin/main` e
  dizer qual.
- [ ] **Step 3:** Revisar o diff inteiro (`git diff origin/main...HEAD --stat`
  e a leitura dos arquivos tocados em `app.py`, `mapa_luz.py`,
  `movimento.py` e `seguidor.py`).
- [ ] **Step 4:** Commit `docs(ponte): cadastro de aparelhos`. Depois
  `git push -u origin claude/ponte-cadastro-aparelhos-568b68` e
  `gh pr create --base qa --label fila`, com o corpo em pt-BR (resumo, como
  testar, riscos e "produção só com o OK do dono").
