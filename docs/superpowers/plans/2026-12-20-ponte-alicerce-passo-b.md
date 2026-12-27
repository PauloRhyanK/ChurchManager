# Ponte: Alicerce, passo B (a Base valendo, documento por documento) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fazer a Base valer de verdade. As telas passam a ler e gravar pela Base, com autor exato e desfazer. Os PCs secundários leem a sua cópia e mandam ao principal o que gravam. Pessoas e aparelhos pareados entram na Base, e um PC novo recebe a Base pelo instalador. Nesta entrega todo documento continua no modo `arquivo` (o comportamento do passo A); a virada é uma entrega própria (Task 13), depois do culto com zero diferença.

**Architecture:** Uma porta (`ponte/base/porta.py`) fica entre cada módulo e os seus dados. Ela lê e grava pelo arquivo (modo `arquivo`, o de hoje) ou pela Base (modo `base`), conforme a marca do documento no catálogo, que o `maquina.yaml` pode ligar ou desligar por PC. No modo `base` a Base é a fonte, e o arquivo antigo vira espelho: é por ele que dá para voltar atrás sem perder nada. Cada mudança na Base, inclusive a cópia que chega do principal, avisa o módulo. Num PC secundário a porta manda ao principal só as mudanças e espera a cópia voltar.

**Tech Stack:** Python 3 (biblioteca padrão), Flask e PyYAML, que já são dependências. Sem banco e sem dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-20-ponte-alicerce-design.md` (seções 7, 8.1 e o passo B da seção 9). Continua o plano `docs/superpowers/plans/2026-12-20-ponte-alicerce-passo-a.md`, já em produção (#335/#336).

## Global Constraints

- Esta entrega não muda o comportamento de nenhuma tela: todo documento sai do catálogo com `vale="arquivo"`. O modo `base` liga por documento de três jeitos:
  - no catálogo (Task 13, entrega própria);
  - num PC, por `base_valendo` no `maquina.yaml`;
  - pela variável `PONTE_BASE_VALENDO`.

  As duas últimas aceitam uma lista de nomes ou `todos`. `base_arquivo` no `maquina.yaml` e `PONTE_BASE_ARQUIVO` desligam o modo `base` e sempre vencem. `base: desligada` continua desligando tudo.
- `config` e `chegada` ficam no modo `arquivo` neste passo: são YAML escritos à mão, com comentários, e é assim que a equipe configura hoje. Os documentos de destino `segredos` também ficam. `config` e `ajustes` têm `onde="principal"`: num PC secundário estão sempre no modo `arquivo`, porque cada secundário tem o seu `config.yaml` de posto (`config.secundaria.yaml`).
- No modo `base`, uma gravação que falha:
  - responde erro à tela;
  - não grava nada;
  - deixa a cópia local como estava.

  Fora isso vale a regra do passo A: nenhuma exceção da porta, da Base ou da cópia derruba a partida, uma rota ou um laço.
- Segredos nunca viajam entre PCs. Também nunca aparecem no diário, no registro, numa resposta de rota nem no espelho de um PC secundário. O instalador entrega segredos só ao papel `holyrics`, como faz hoje com o `config.yaml`.
- Só um aparelho pareado com o perfil `pc` grava pela Base a partir de outro PC.
- Tudo o que entra na Base passa por `formas.para_json` e pela separação de segredos do importador, e tudo o que sai passa por `formas.de_json`. Assim `porta.ler(nome)` devolve exatamente o que `porta.gravar(nome, x)` recebeu.
- Arquivos em JSON UTF-8, com gravação em arquivo provisório seguida de `os.replace`. YAML por `yaml.safe_dump(..., allow_unicode=True, sort_keys=False)`, salvo onde o módulo tem escritor próprio.
- Textos de mensagem em pt-BR. Identificadores e comentários no estilo do código vizinho (português sem acento no código).
- Testes no formato da casa: `_testar_<nome>.py` em `apps/ponte/pc/` (ou `apps/ponte/web/`), com:
  - `conferir(nome, condicao, detalhe="")`, a lista `FALHAS` e `sys.exit(1 if FALHAS else 0)`;
  - `PONTE_SIMULAR=1`, `PONTE_ESTADO` numa pasta temporária e `PONTE_CONFIG` no `config.exemplo.yaml`.

  Rodam por `python rodar_testes_offline.py <filtro>`.
- Os gates do `AGENTS.md` não valem para `apps/ponte`. Vale `python rodar_testes_offline.py` inteiro sem falha nova. Já falham na `qa` limpa, por ambiente:
  - `_testar_som_canais_operador.py`, `_testar_som_acoes.py` e `_testar_som_estudio.py`;
  - `_testar_camera_ptz.py`, sem `cv2`.
- Ramo `feat/ponte-alicerce-b-qa`, a partir de `origin/qa`, num worktree em `~/worktrees/churchmanager/ponte-alicerce-b-feat`. PR para a `qa`, depois PR para a `main` com o rótulo `fila-direta`. A web na VPS sobe antes dos PCs.
- O repositório é público: nada de valor real de igreja em teste ou exemplo, e nada que descreva brecha de acesso.

## Review Focus

1. **Duas pessoas salvando o mesmo documento ao mesmo tempo, em PCs diferentes.** As duas mudanças ficam: o secundário manda só o que mudou, aplicado sobre a versão atual do principal. Exceção: uma lista é trocada inteira. Teste na Task 3.
2. **PC principal desligado quando alguém salva num secundário no modo `base`.** A tela recebe "sem contato com o PC principal; nada foi gravado" e a cópia local fica como estava. Teste na Task 3.
3. **Documento que volta para `arquivo` depois de semanas no modo `base`.** O arquivo já tem o último valor (espelho), e o importador não traz de volta um valor velho. Teste na Task 1.
4. **Uso frequente que grava sem mudar nada** (o `visto` de um aparelho a cada minuto, um laço que regrava o mesmo valor). Nenhuma revisão nova. Testes nas Tasks 1 e 9.
5. **PC novo instalado com o `looks_salvas.yaml` e o `patch.yaml` de exemplo do pacote.** A Base do instalador vence o exemplo, e o importador não leva o exemplo de volta à Base. Teste na Task 11.

## Fora deste plano (passo C e etapas seguintes)

- Mover os arquivos de culto para `hoje/` e os da máquina para `este-pc/`. Fica para o passo C, porque voltar a versão do programa depois da mudança perderia o estado do culto do dia.
- `config`, `chegada` e os documentos de segredos pela Base. Dependem da tela de Ajustes e da reorganização por área (etapa 3).
- Tirar o cofre antigo, as listas escritas à mão e a leitura dos arquivos antigos (passo C).
- Telas novas: histórico de mudanças, pessoas, Ajustes. Neste passo o histórico e o desfazer existem pela rota e pelo `verificar_base.py`.

## Ordem e paralelismo

| Quando | Tarefas | Por quê |
|---|---|---|
| Primeiro, numa sessão | 1 e 2 | A porta e a ligação no app são a base de todas as outras |
| Depois, em paralelo, cada uma num ramo a partir de `feat/ponte-alicerce-b-qa` já com 1 e 2 | A: 3 e 10 (PC a PC). B: 4, 5 e 6 (módulos com arquivo próprio). C: 7 e 8 (documentos gravados direto no `app.py`). D: 9 e 11 (pessoas e instalador) | Mexem em arquivos diferentes; no `app.py`, em trechos diferentes |
| No fim | 12 | Rodada de testes, simulação com dois PCs, entrega |
| Depois do culto com zero diferença | 13 | A virada, entrega própria |

---

## Estrutura de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `pc/ponte/base/porta.py` (novo) | Lê e grava cada documento pelo arquivo ou pela Base; espelho; aviso de mudança |
| `pc/ponte/base/catalogo.py` | Marcas `vale` e `onde`; documento `pessoas` |
| `pc/ponte/base/loja.py` | Aviso de mudança; marca da revisão; conflito |
| `pc/ponte/base/importar.py` | Separação de segredos reaproveitável pela porta |
| `pc/ponte/base/copia.py` | Esperar uma revisão; encaminhar gravação; divergência |
| `pc/ponte/base/formas.py` | Marca de uma linha do diário |
| `pc/ponte/acesso.py` | Pessoas e aparelhos na Base; perfis `dono`, `tecnico` e `pc` |
| `pc/ponte/mesa.py`, `ajustes.py`, `aparelhos.py`, `templo.py`, `avisos.py`, `trajetos.py` | Leitura e gravação pela porta |
| `pc/app.py` | Liga a porta; rotas `/api/base/gravar`, `/api/base/historico` e `/api/base/desfazer`; documentos lidos direto |
| `pc/verificar_base.py`, `pc/parear_este_pc.py` | Histórico, desfazer e uso sem pareamento; parear com o perfil `pc` |
| `web/app.py` | A Base no pacote do instalador, por papel |

---

### Task 1: Marcas no catálogo, aviso de mudança e a porta

**Files:**
- Modify: `apps/ponte/pc/ponte/base/catalogo.py`, `apps/ponte/pc/ponte/base/loja.py`, `apps/ponte/pc/ponte/base/importar.py`
- Create: `apps/ponte/pc/ponte/base/porta.py`
- Test: `apps/ponte/pc/_testar_base_porta.py`

**Interfaces:**
- Consumes:
  - `Base` (`ler`, `gravar`, `rev`, `revisoes`);
  - `formas.para_json`, `formas.de_json`, `formas.diferencas`;
  - `conferir.documento_com_segredos(base, nome)`;
  - `catalogo.arquivos(doc, raiz, caminhos)`.
- Produces, no catálogo:
  - `Documento` ganha os campos `vale` (`"arquivo"` ou `"base"`, padrão `"arquivo"`) e `onde` (`"todos"` ou `"principal"`, padrão `"todos"`).
  - `config` e `ajustes` com `onde="principal"`.
  - `catalogo.documento(nome) -> Documento | None`; casa `youtube_token*` por `fnmatch`.
- Produces, na Base:
  - `Base.ao_mudar(fn) -> None`. `fn(nomes: list[str], rev: int)` é chamada depois de `gravar`, `mudar`, `desfazer` e `aplicar_de_fora`, só quando a revisão mudou, fora da tranca.
  - Exceção de `fn` vai para `avisar` e não interrompe a gravação.
- Produces, no importador: `importar.gravar_com_segredos(base, doc, nome, dados, quem) -> list[tuple[str, int | None]]`, tirado de `Importador._gravar`. `dados` já vem na forma JSON e `quem` é um `dict`. O `Importador` passa a chamar esta função.
- Produces, em `ponte/base/porta.py`:
  - `SO_ARQUIVO = ("config", "chegada")`.
  - `Porta(raiz, caminhos=None, registrar=None)`. Nasce sem Base, todo documento no modo `arquivo`.
  - `Porta.ligar(base, principal, valendo=(), arquivo=(), encaminhar=None, quem_agora=None) -> None`. Liga a Base depois da partida; os módulos já criados passam a usá-la sem ser recriados.
  - `modo(nome) -> str`. Devolve `"base"` só quando todas estas condições valem; senão `"arquivo"`:
    - há Base;
    - o destino é `base`;
    - o nome não está em `SO_ARQUIVO`;
    - a marca do catálogo é `base`, ou o nome (ou `todos`) está em `valendo`;
    - nem o nome nem `todos` estão em `arquivo`;
    - o PC é o principal, ou o documento tem `onde == "todos"`.
  - `modos() -> dict[str, str]`, de todo documento de destino `base`.
  - `ler(nome, padrao=None)`.
    - No modo `base`: o documento com os segredos juntados, por `formas.de_json`. Documento que a Base ainda não tem é lido do arquivo.
    - No modo `arquivo`: o arquivo (JSON ou YAML).
    - Arquivo ausente ou ilegível devolve `padrao`. Guarda em memória a última leitura de cada documento, apaga ao mudar e devolve sempre uma cópia funda.
  - `gravar(nome, dados, quem=None) -> int | None`.
    - Modo `arquivo`: grava o arquivo (escritor do documento, ou JSON/YAML padrão) e devolve `None`.
    - Modo `base` no principal: `gravar_com_segredos`, devolve a revisão e anota `"revisão da Base"` no registro.
    - O autor é `quem`. Sem `quem`, é `quem_agora()`. Sem `quem_agora`, é `{"pessoa": None, "aparelho": "a própria Ponte", "posto": None}`.
    - Modo `base` num secundário: calcula `formas.diferencas(atual, novo)`. Sem diferença devolve a revisão atual sem usar a rede; com diferença devolve `encaminhar(nome, mudancas, base.rev(), quem)` (Task 3). Sem `encaminhar`, levanta `ErroDaBase("este PC ainda não grava pela Base")`.
    - `ErroDaBase` sobe para quem chamou.
  - `escritor(nome, fn) -> None`: `fn(caminho, dados)` grava o arquivo daquele documento (a mesa usa para manter o cabeçalho).
  - `ao_mudar(nome, fn) -> None`: `fn()` sem argumentos, chamada quando a Base muda aquele documento no modo `base`.
  - Espelho: o ouvinte de `Base.ao_mudar` grava o arquivo de cada documento mudado que está no modo `base`, com o escritor dele. Um `<nome>_segredos` conta como mudança de `<nome>`. Falha do espelho vai para o registro e não desfaz a revisão.
  - `documento(nome) -> Alca`, com `ler(padrao=None)`, `gravar(dados, quem=None)` e `ao_mudar(fn)` ligados à porta.
  - `materializar(sobrescrever=False, exceto=()) -> list[str]` (usado na Task 11). Grava o arquivo de cada documento que a Base tem e que pode valer neste PC, conforme as regras de `modo` menos a marca. Sem `sobrescrever`, só os arquivos que não existem. Devolve os nomes gravados.

- [ ] **Step 1: Escrever o teste que falha**

Base e porta numa pasta temporária `t`, sem o app:

```python
base = Base(os.path.join(t, "base"))
porta = Porta(t)
porta.ligar(base, principal=True, valendo=("cores_salvas", "looks_salvas", "luz_nomes"))

conferir("marca padrão é arquivo", porta.modo("luz_ocultas") == "arquivo")
conferir("valendo liga", porta.modo("cores_salvas") == "base")
todos = Porta(t); todos.ligar(base, True, valendo=("todos",), arquivo=("cores_salvas",))
conferir("config nunca vale pela Base", todos.modo("config") == "arquivo" and todos.modo("chegada") == "arquivo")
conferir("arquivo vence valendo", todos.modo("cores_salvas") == "arquivo")
sec = Porta(t); sec.ligar(base, False, valendo=("todos",))
conferir("secundário não usa os ajustes da cópia", sec.modo("ajustes") == "arquivo" and sec.modo("luz_nomes") == "base")
conferir("sem Base tudo é arquivo", Porta(t).modo("cores_salvas") == "arquivo")

VERMELHO = [{"hex": "#ff0000", "nome": "Vermelho"}]
rev = porta.gravar("cores_salvas", VERMELHO, {"aparelho": "teste"})
conferir("gravar soma revisão", rev == base.rev() and base.ler("cores_salvas") == VERMELHO)
conferir("diário com o autor", base.revisoes()[-1]["quem"] == {"aparelho": "teste"})
conferir("espelho no arquivo", _json(t, "_cores_salvas.json") == VERMELHO)
conferir("gravar sem mudança não soma revisão", porta.gravar("cores_salvas", VERMELHO, {"aparelho": "teste"}) == rev)

LOOKS = {"looks": {"Culto": {1: 255, 2: 0}}}
porta.gravar("looks_salvas", LOOKS)
conferir("YAML com chave número vai e volta igual", porta.ler("looks_salvas") == LOOKS)

avisos = []
porta.ao_mudar("cores_salvas", lambda: avisos.append(1))
base.gravar("cores_salvas", [], {"aparelho": "de fora"})
conferir("mudança de fora avisa o módulo", avisos == [1])
conferir("mudança de fora apaga a memória", porta.ler("cores_salvas") == [])
conferir("mudança de fora vai ao espelho", _json(t, "_cores_salvas.json") == [])

# Review Focus 3: voltar ao arquivo
imp = Importador(base, t); imp.importar_tudo()
volta = Porta(t); volta.ligar(base, True)                       # cores_salvas volta a arquivo
imp.acompanhar()
conferir("voltar ao arquivo não traz valor velho", volta.ler("cores_salvas") == [] and base.ler("cores_salvas") == [])

antes = (base.rev(), _json(t, "_luz_nomes.json"))
base.gravar = lambda *a, **k: (_ for _ in ()).throw(ErroDaBase("disco cheio"))
try:
    porta.gravar("luz_nomes", {"1": "Frente"}); falhou = False
except ErroDaBase:
    falhou = True
conferir("falha na gravação não muda nada", falhou and (base.rev(), _json(t, "_luz_nomes.json")) == antes)
conferir("ler sem arquivo nem Base devolve o padrão", porta.ler("luz_suave", {"x": 1}) == {"x": 1})
copia = porta.ler("cores_salvas"); copia.append("lixo")
conferir("ler devolve cópia", porta.ler("cores_salvas") == [])
```

Mais duas conferências:
- `_testar_base_importar.py` continua passando depois de extrair `gravar_com_segredos`;
- `_testar_base_catalogo.py` confere que todo `Documento` tem `vale` em `("arquivo", "base")` e `onde` em `("todos", "principal")`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd apps/ponte/pc && python rodar_testes_offline.py base_porta`
Expected: FALHA, `ModuleNotFoundError: ponte.base.porta`.

- [ ] **Step 3: Implementar catálogo, `Base.ao_mudar`, `gravar_com_segredos` e `ponte/base/porta.py`**

A porta guarda a memória e as marcas sob uma `threading.Lock` própria e nunca chama a Base com ela na mão. O ouvinte da Base é registrado uma vez, em `ligar`.

- [ ] **Step 4: Rodar e ver passar**

Run: `python rodar_testes_offline.py base_`
Expected: todos os `_testar_base_*.py` passam.

- [ ] **Step 5: Commit**

```bash
git add apps/ponte/pc/ponte/base apps/ponte/pc/_testar_base_porta.py apps/ponte/pc/_testar_base_catalogo.py
git commit -m "feat(ponte): porta da Base, com marca por documento e espelho"
```

---

### Task 2: A porta no app: modos, estado, histórico e desfazer

**Files:**
- Modify: `apps/ponte/pc/app.py` (`_carregar_maquina`, `_ligar_base`, rotas `/api/base/*`), `apps/ponte/pc/verificar_base.py`, `apps/ponte/README.md`
- Test: `apps/ponte/pc/_testar_base_porta_no_app.py`

**Interfaces:**
- Consumes: `Porta`, `Porta.ligar`, `Base.revisoes`, `Base.desfazer(rev, quem)`, `_quem_pediu()`, `_barrar_base()`, `_e_local()`.
- Produces, em `app.py`:
  - `_porta = Porta(DADOS, caminhos={"config.yaml": CAMINHO_CONFIG}, registrar=...)`, criada quando o módulo é importado, antes dos objetos que a usam, e ligada em `_ligar_base`. Com a Base desligada, continua sem Base.
  - `_maquina["base_valendo"]` e `_maquina["base_arquivo"]`, tuplas lidas do `maquina.yaml` (lista de nomes ou o texto `todos`). `PONTE_BASE_VALENDO` e `PONTE_BASE_ARQUIVO` (nomes separados por vírgula) passam por cima.
  - `_quem_da_gravacao() -> dict`. Dentro de um pedido, `_quem_pediu()`. Fora, `{"pessoa": None, "aparelho": "a própria Ponte", "posto": <posto deste PC>}`.
  - `GET /api/base/estado` ganha `"modos": _porta.modos()`.
  - `GET /api/base/historico?n=50` devolve `{"revisoes": [as n últimas linhas do diário]}`, para quem passa por `_barrar_base()`, com `n` entre 1 e 500. As linhas já vêm sem valor de segredo.
  - `POST /api/base/desfazer` com `{"rev": int}`. Só no principal e só do próprio PC (`_e_local()`); senão 403. Devolve `{"ok": True, "rev": nova}`; `ErroDaBase` vira 400 `{"erro": texto}`. O autor é `_quem_pediu()`.
  - `verificar_base.py --historico [n]` e `verificar_base.py --desfazer <rev>` chamam essas rotas em `http://127.0.0.1:<porta>`. A porta vem do `servidor.porta` do config, com `PONTE_PORTA` por cima.

- [ ] **Step 1: Escrever o teste que falha**

`PONTE_BASE_VALENDO=cores_salvas` e o config com `S3GREDO-DE-TESTE` em `obs.senha`, antes de importar o `app`, como em `_testar_base_no_app.py`:

```python
conferir("porta ligada", app._porta.modo("cores_salvas") == "base" and app._porta.modo("luz_nomes") == "arquivo")
estado = cliente.get("/api/base/estado").get_json()
conferir("estado mostra os modos", estado["modos"]["cores_salvas"] == "base")
antes = app._porta.ler("cores_salvas", [])
rev = app._porta.gravar("cores_salvas", [{"hex": "#00ff00", "nome": "Verde"}])
conferir("fora de pedido o autor é a própria Ponte", app._base.revisoes()[-1]["quem"]["aparelho"] == "a própria Ponte")
hist = cliente.get("/api/base/historico?n=5").get_json()
conferir("histórico traz a revisão", hist["revisoes"][-1]["rev"] == rev)
conferir("histórico sem segredo", "S3GREDO" not in json.dumps(hist))
fora = cliente.post("/api/base/desfazer", json={"rev": rev}, environ_base={"REMOTE_ADDR": "10.0.0.9"})
conferir("desfazer só no próprio PC", fora.status_code == 403)
r = cliente.post("/api/base/desfazer", json={"rev": rev})
conferir("desfazer devolve o valor de antes", r.status_code == 200 and app._porta.ler("cores_salvas", []) == antes)
conferir("desfazer de revisão que não existe é 400", cliente.post("/api/base/desfazer", json={"rev": 99999}).status_code == 400)
os.environ["PONTE_BASE_ARQUIVO"] = "cores_salvas"; app._carregar_maquina(); app._ligar_base(lacos=False)
conferir("PONTE_BASE_ARQUIVO vence", app._porta.modo("cores_salvas") == "arquivo")
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python rodar_testes_offline.py base_porta_no_app`
Expected: FALHA, `AttributeError: _porta`.

- [ ] **Step 3: Implementar a ligação, as rotas e os comandos**

No README, uma seção curta "Base valendo" explica:
- `base_valendo` e `base_arquivo` no `maquina.yaml`;
- o histórico e o desfazer pelo `verificar_base.py`.

- [ ] **Step 4: Rodar e ver passar**

Run: `python rodar_testes_offline.py base_`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(ponte): porta ligada no app, historico e desfazer da Base"
```

---

### Task 3: Gravar a partir de um PC secundário

**Files:**
- Modify: `apps/ponte/pc/ponte/base/copia.py`, `apps/ponte/pc/ponte/acesso.py` (perfil `pc`), `apps/ponte/pc/app.py` (rota e ligação no secundário), `apps/ponte/pc/parear_este_pc.py`
- Test: `apps/ponte/pc/_testar_base_gravar_de_fora.py`

**Interfaces:**
- Consumes: `Porta.ligar(encaminhar=...)`, `Copia.uma_vez()`, `formas.aplicar(documento, mudancas)`, `_pedir_ao_principal(metodo, caminho, corpo, timeout, cabecalhos=...) -> (corpo, codigo)`, `copia.ler_token(dados)`.
- Produces:
  - Perfis:
    - `acesso.PERFIS["pc"] = "Outro PC da Ponte: recebe a Base e manda o que grava"`;
    - `Acesso.pode_comandar` devolve `False` para `pc`.
  - `parear_este_pc.py` passa a pedir um código com o perfil `pc`.
  - `Copia.esperar(rev, ate=5.0) -> bool`: chama `uma_vez()` até a revisão local chegar a `rev`, ou até o tempo acabar.
  - `copia.Encaminhador(pedir, copia, token)`. É chamável como `(nome, mudancas, rev_da_copia, quem) -> int`:
    - faz `POST /api/base/gravar` com `Cookie: ponte_aparelho=<token>` e `timeout=10.0`;
    - com 200, chama `copia.esperar(rev)`. Se a cópia não voltar a tempo, anota `"cópia ainda não voltou"` e devolve a revisão assim mesmo;
    - outro código levanta `ErroDaBase(corpo["erro"])`;
    - exceção de rede levanta `ErroDaBase("sem contato com o PC principal; nada foi gravado")`.
  - `_ligar_base` no secundário: `_porta.ligar(_base, False, ..., encaminhar=Encaminhador(_pedir_ao_principal, _copia, ler_token(DADOS)))`.
  - `POST /api/base/gravar`, corpo `{"documento", "mudancas", "rev_da_copia", "quem"}`, só no principal (senão 409). O aparelho do cookie precisa ter o perfil `pc`; senão 403 `{"erro": "só um PC pareado como PC grava pela Base"}`. O documento precisa estar no modo `base` no principal; senão 409 `{"erro": "esse documento ainda vale pelo arquivo no PC principal"}`. Aplica `formas.aplicar` sobre a versão atual e grava com a porta. O autor é `{"pessoa", "aparelho", "posto"}` vindos do corpo (texto cortado em 60), mais `"via": <nome do PC pareado>`. Devolve `{"ok": True, "rev": n}`. `ErroDaBase` vira 400. O registro ganha `"gravação de outro PC"`.

- [ ] **Step 1: Escrever o teste que falha**

O `app` é o principal (`PONTE_BASE_VALENDO=todos`). Uma segunda Base, numa pasta temporária, faz o papel do secundário, com `Copia`, `Porta.ligar(..., principal=False, valendo=("todos",))` e um `Encaminhador`. O `pedir` desse encaminhador manda o pedido ao `app.app.test_client()`. O token vem de pareamento real:

```python
codigo = app._acesso.gerar_codigo("pc")
r = cliente.post("/api/parear", json={"codigo": codigo, "nome": "PC: Transmissão"})
token = _cookie(r, "ponte_aparelho")

porta2.gravar("cores_salvas", [{"hex": "#0000ff", "nome": "Azul"}], {"aparelho": "Celular"})
conferir("secundário grava pelo principal", app._porta.ler("cores_salvas") == [{"hex": "#0000ff", "nome": "Azul"}])
conferir("cópia voltou ao secundário", porta2.ler("cores_salvas") == app._porta.ler("cores_salvas"))
conferir("autor com o PC que encaminhou", app._base.revisoes()[-1]["quem"]["via"] == "PC: Transmissão")

# Review Focus 1
app._porta.gravar("luz_nomes", {"1": "Frente"}); copia2.uma_vez()
app._porta.gravar("luz_nomes", {"1": "Frente", "2": "Fundo"})     # o secundário ainda não copiou
porta2.gravar("luz_nomes", {"1": "Palco"})
conferir("as duas mudanças ficam", app._porta.ler("luz_nomes") == {"1": "Palco", "2": "Fundo"})

# Review Focus 2
antes = base2.rev()
enc_fora = Encaminhador(lambda *a, **k: (_ for _ in ()).throw(OSError("recusado")), copia2, token)
porta2.ligar(base2, False, valendo=("todos",), encaminhar=enc_fora)
erro = _erro_de(lambda: porta2.gravar("luz_nomes", {"1": "Altar"}))
conferir("principal fora: erro claro", erro == "sem contato com o PC principal; nada foi gravado")
conferir("principal fora: nada muda aqui", base2.rev() == antes and porta2.ler("luz_nomes") == {"1": "Palco", "2": "Fundo"})

conferir("aparelho comum não grava", _gravar_com(token_operador).status_code == 403)
conferir("documento em arquivo no principal: 409", _gravar_doc("luz_suave_em_arquivo").status_code == 409)
conferir("sem mudança não vai à rede", chamadas_depois == chamadas_antes)
conferir("perfil pc não comanda", app._acesso.pode_comandar({"perfil": "pc"}) is False)
```

`_gravar_doc("luz_suave_em_arquivo")`: liga o `app` de novo com `PONTE_BASE_ARQUIVO=luz_suave` e posta uma mudança de `luz_suave`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `python rodar_testes_offline.py base_gravar_de_fora`
Expected: FALHA, `ImportError: Encaminhador`.

- [ ] **Step 3: Implementar perfil, `esperar`, `Encaminhador`, a rota e a ligação**

- [ ] **Step 4: Rodar e ver passar**

Run: `python rodar_testes_offline.py base_`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(ponte): PC secundario grava pela Base do principal"
```

---

### Task 4: Cenas e patch da mesa

**Files:**
- Modify: `apps/ponte/pc/ponte/mesa.py`, `apps/ponte/pc/app.py`
- Test: `apps/ponte/pc/_testar_base_mesa.py`

**Interfaces:**
- Consumes: `Alca`, `Porta.escritor`.
- Produces:
  - `mesa.usar_documentos(looks=None, patch=None) -> None`. Recebe uma `Alca` ou `None`; com `None` volta aos arquivos de hoje.
  - `mesa.escrever_looks(caminho, dados)` e `mesa.escrever_patch(caminho, dados)`: o escritor de hoje, com o cabeçalho.
  - Toda leitura e gravação de `looks_salvas.yaml` e `patch.yaml` passa pelas funções da mesa. Para achar todos os pontos: `grep -n "CAMINHO_LOOKS\|CAMINHO_PATCH\|looks_salvas.yaml\|patch.yaml" app.py ponte/*.py`.
  - No `app.py`:
    - `mesa.usar_documentos(_porta.documento("looks_salvas"), _porta.documento("patch"))`;
    - `_porta.escritor("looks_salvas", mesa.escrever_looks)` e o mesmo para `patch`.

- [ ] **Step 1: Escrever o teste que falha**

```python
mesa.usar_documentos(porta.documento("looks_salvas"), porta.documento("patch"))   # porta com valendo=("todos",)
rev = base.rev(); mesa.salvar_look("Teste", {1: 255})
conferir("cena salva vira revisão", base.rev() == rev + 1 and "Teste" in mesa.carregar_looks())
conferir("espelho mantém o cabeçalho", _texto(t, "looks_salvas.yaml").startswith(mesa.CABECALHO_LOOKS.splitlines()[0]))
base.gravar("looks_salvas", formas.para_json({"looks": {"De fora": {2: 128}}}), {"aparelho": "x"})
conferir("cena vinda da cópia aparece sem reiniciar", "De fora" in mesa.carregar_looks())
mesa.salvar_rotulo(1, "Frente")
conferir("rótulo do patch vira revisão", base.ler("patch") is not None)
mesa.usar_documentos(None, None)
conferir("sem porta lê o arquivo como hoje", "De fora" in mesa.carregar_looks())
```

- [ ] **Step 2: Rodar e ver falhar** — `python rodar_testes_offline.py base_mesa`, FALHA: `AttributeError: usar_documentos`.
- [ ] **Step 3: Implementar.** Se a mesa guarda as cenas em memória, apagar essa memória em `Alca.ao_mudar`.
- [ ] **Step 4: Rodar e ver passar** — `python rodar_testes_offline.py "base_\|mesa\|mapa_luz\|templo_luz"`, sem falha nova.
- [ ] **Step 5: Commit** — `git commit -am "feat(ponte): cenas e patch da mesa pela porta da Base"`

---

### Task 5: Ajustes e a configuração montada

**Files:**
- Modify: `apps/ponte/pc/ponte/ajustes.py`, `apps/ponte/pc/app.py`
- Test: `apps/ponte/pc/_testar_base_ajustes.py`

**Interfaces:**
- Consumes: `Alca`, `conferir.como_config`, `conferir.comparar`, `_derivar_config`.
- Produces:
  - `Ajustes(pasta, documento=None)`. Com documento, `atuais()` lê e `salvar(limpos)` grava pela alça, com o autor do pedido. `versoes()` e `restaurar()` continuam com a pasta `ajustes_versoes/` deste PC.
  - No `app.py`:
    - `_ajustes` é criado com `_porta.documento("ajustes")`.
    - `_porta.ao_mudar("ajustes", ...)` chama a mesma função que a rota de Configurações chama depois de salvar, para refazer o `_config`. Assim um desfazer ou uma edição à mão no `_ajustes.json` valem sem reiniciar.

- [ ] **Step 1: Escrever o teste que falha**

`PONTE_BASE_VALENDO=ajustes`, `H = {"X-Ponte-Operador": "1"}`:

```python
r = cliente.post("/api/configuracoes", json={"mudancas": {"operador.versiculo.formato": "referencia"}}, headers=H)
ultima = app._base.revisoes()[-1]
conferir("ajuste vira revisão com autor exato", r.status_code == 200 and ultima["documento"] == "ajustes" and ultima["quem"]["aparelho"] == "este PC")
conferir("_config usa o ajuste", app._config["operador"]["versiculo"]["formato"] == "referencia")
cliente.post("/api/configuracoes", json={"mudancas": {"obs.senha": "S3GREDO-AJUSTE"}, "confirmado": True}, headers=H)
conferir("segredo do ajuste fica à parte", "S3GREDO" not in json.dumps(app._base.ler("ajustes")) and "S3GREDO" not in _texto_do_diario())
cliente.post("/api/base/desfazer", json={"rev": ultima["rev"]})
conferir("desfazer volta o _config sem reiniciar", app._config["operador"]["versiculo"]["formato"] != "referencia")
conferir("conferência continua zerada", conferir_mod.comparar(conferir_mod.como_config(app._base, app._derivar_config), app._config) == [])
conferir("modo arquivo grava o _ajustes.json como hoje", _com_arquivo_grava_ajustes_json())
```

- [ ] **Step 2: Rodar e ver falhar** — `python rodar_testes_offline.py base_ajustes`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — `python rodar_testes_offline.py "base_\|gestao\|configurac"`, sem falha nova.
- [ ] **Step 5: Commit** — `git commit -am "feat(ponte): ajustes pela porta da Base"`

---

### Task 6: Cadastro de aparelhos e templo

**Files:**
- Modify: `apps/ponte/pc/ponte/aparelhos.py`, `apps/ponte/pc/ponte/templo.py`, `apps/ponte/pc/app.py`
- Test: `apps/ponte/pc/_testar_base_templo.py`

**Interfaces:**
- Consumes: `Alca`.
- Produces:
  - `aparelhos.Repositorio(pasta, documento=None)`. Com documento, `atual.json` vai pela alça; `rascunho.json` continua arquivo (destino `fora`).
  - `ponte/templo.py`, no mesmo molde: `templo/atual.json` pelo documento `templo`, `rascunho.json` como hoje.
  - `templo/calibracao.json` (documento `templo_calibracao`) pela porta em todo ponto que o lê ou grava: `grep -rn "calibracao.json" app.py ponte/`. Arquivo de mesmo nome em outra pasta, como o do som, não é este documento e não muda.
  - `_cadastro_ativo()` continua igual por fora, e lê pelo repositório.

- [ ] **Step 1: Escrever o teste que falha**

`PONTE_BASE_VALENDO=aparelhos,templo,templo_calibracao`:

```python
_publicar_cadastro_de_exemplo(cliente)        # pelo caminho que a tela /aparelhos usa
conferir("cadastro publicado vira revisão", app._base.ler("aparelhos") is not None)
conferir("rascunho nunca vai à Base", "aparelhos_rascunho" not in app._base.nomes())
conferir("_config usa o cadastro da Base", _canais_do_config(app.carregar_config()) == _canais_do_cadastro(app._base.ler("aparelhos")))
_salvar_templo_de_exemplo(cliente)
conferir("templo salvo vira revisão", app._base.ler("templo") is not None)
app._base.gravar("templo", _templo_mudado(), {"aparelho": "de fora"})
conferir("templo vindo da cópia aparece na tela", _templo_da_rota(cliente) == _templo_mudado())
```

- [ ] **Step 2: Rodar e ver falhar** — `python rodar_testes_offline.py base_templo`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — `python rodar_testes_offline.py "base_\|aparelhos\|templo"`, sem falha nova.
- [ ] **Step 5: Commit** — `git commit -am "feat(ponte): cadastro de aparelhos e templo pela porta da Base"`

---

### Task 7: Luzes gravadas direto no app

**Files:**
- Modify: `apps/ponte/pc/app.py` e o módulo do beam que recebe o caminho do `_beam.json` (perto da linha 392 do `app.py`)
- Test: `apps/ponte/pc/_testar_base_luzes.py`

**Interfaces:**
- Consumes: `_porta.ler(nome, padrao)`, `_porta.gravar(nome, dados)`, `_porta.ao_mudar`.
- Produces: os documentos `luz_nomes`, `luz_ocultas`, `luz_suave`, `luz_teatro`, `cores_salvas`, `cenas_meta`, `beam` e `camera_posicoes` lidos e gravados só pela porta.
  - Para achar os pontos: `grep -n "_luz_nomes.json\|_luz_ocultas.json\|_luz_suave.json\|_luz_teatro.json\|_cores_salvas.json\|_cenas_meta.json\|_beam.json\|_camera_posicoes.json" app.py ponte/*.py`.
  - Cada função de leitura troca o `open` por `_porta.ler`, com o mesmo padrão de hoje.
  - Cada gravação troca o arquivo provisório por `_porta.gravar`. `OSError` e `ErroDaBase` caem na resposta de erro que a rota já tem, com o texto do erro.
  - Objeto que guarda o documento em memória (o do beam) se inscreve em `ao_mudar`.

- [ ] **Step 1: Escrever o teste que falha**

`PONTE_BASE_VALENDO=todos`. Uma tabela no teste dá, para cada um dos oito documentos, a rota que grava, um corpo de exemplo e a rota (ou função) que lê:

```python
for nome, gravar, ler in CASOS:
    antes = app._base.rev()
    r = gravar(cliente)
    conferir(nome + ": rota grava pela Base", r.status_code < 400 and app._base.rev() > antes)
    app._base.gravar(nome, MUDADO[nome], {"aparelho": "de fora"})
    conferir(nome + ": mudança de fora aparece", ler(cliente) == ESPERADO[nome])
os.environ["PONTE_BASE_ARQUIVO"] = "todos"; app._carregar_maquina(); app._ligar_base(lacos=False)
r = CASOS[0][1](cliente)
conferir("modo arquivo grava o arquivo como hoje", r.status_code < 400 and os.path.isfile(os.path.join(app.DADOS, "_luz_nomes.json")))
```

- [ ] **Step 2: Rodar e ver falhar** — `python rodar_testes_offline.py base_luzes`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — `python rodar_testes_offline.py "base_\|beam\|luz\|painel_ao_vivo\|templo"`, sem falha nova.
- [ ] **Step 5: Commit** — `git commit -am "feat(ponte): luzes do app pela porta da Base"`

---

### Task 8: Palco, movimentos e culto gravados no app

**Files:**
- Modify: `apps/ponte/pc/app.py`, `apps/ponte/pc/ponte/trajetos.py`, `apps/ponte/pc/ponte/avisos.py`
- Test: `apps/ponte/pc/_testar_base_palco_culto.py`

**Interfaces:**
- Consumes: as mesmas da Task 7.
- Produces:
  - Os documentos `marcas_palco`, `movimentos_criados`, `trajetos`, `seguir_calibracao`, `avisos`, `hora_do_culto`, `marcas_louvor` e `musicas_preparadas` lidos e gravados só pela porta.
  - `trajetos.Cenas(caminho, documento=None)` e `avisos.Avisos(caminho, documento=None)`: com documento, usam a alça e se inscrevem em `ao_mudar`.
  - Para achar os pontos, o mesmo `grep` da Task 7 com estes oito nomes de arquivo.
  - Gravação feita por um laço (as marcas do louvor sincronizadas sozinhas) leva o autor `"a própria Ponte"`, por `_quem_da_gravacao()`.

- [ ] **Step 1: Escrever o teste que falha**

O mesmo molde da Task 7, com os oito documentos. Mais estas conferências:

```python
conferir("laço que grava leva a própria Ponte", _ultima_do("marcas_louvor")["quem"]["aparelho"] == "a própria Ponte")
conferir("aviso salvo aparece no outro objeto", mod_avisos.Avisos(caminho, documento=app._porta.documento("avisos")).listar() == app._avisos.listar())
```

- [ ] **Step 2: Rodar e ver falhar** — `python rodar_testes_offline.py base_palco_culto`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — `python rodar_testes_offline.py "base_\|avisos\|movimentos\|seguir\|plano_do_dia\|musico\|palavra"`, sem falha nova.
- [ ] **Step 5: Commit** — `git commit -am "feat(ponte): palco, movimentos e culto pela porta da Base"`

---

### Task 9: Pessoas e aparelhos pareados na Base

**Files:**
- Modify: `apps/ponte/pc/ponte/acesso.py`, `apps/ponte/pc/ponte/base/catalogo.py`, `apps/ponte/pc/app.py` (criação do `_acesso`, `/api/parear`), `apps/ponte/pc/parear_este_pc.py`, `apps/ponte/pc/verificar_base.py`
- Test: `apps/ponte/pc/_testar_base_pessoas.py`

**Interfaces:**
- Consumes: `Alca`, o registro (`registro/AAAA-MM-DD.log`).
- Produces:
  - Catálogo:
    - `aparelhos_pareados` (destino `este_pc`) dá lugar a `_doc("pessoas", "base", "_aparelhos.json")`;
    - entra `_doc("acesso_deste_pc", "este_pc", "este-pc/acesso.json")`.
  - Forma de `_aparelhos.json` (documento `pessoas`):
    - `{"pessoas": [{"id", "nome", "perfil"}], "aparelhos": [{"id", "nome", "perfil", "hash", "criado", "de", "posto"}]}`;
    - `de` (id da pessoa) e `posto` podem ser `None`;
    - `posto` só vale para o perfil `pc`, e vem do papel enviado pelo `parear_este_pc.py`.
  - Forma de `este-pc/acesso.json`: `{"codigos": [...], "visto": {id: instante}, "intervencao_ate": instante}`. Nada disso entra na Base.
  - `Acesso(caminho, agora=time.time, documento=None, caminho_local=None)`. `caminho_local` vale, por padrão, `<pasta de caminho>/este-pc/acesso.json`.
    - Na primeira abertura com a forma antiga, separa os dois arquivos: grava primeiro o local, depois o compartilhado.
    - `visto` só vai ao arquivo local.
    - `parear`, `revogar` e a troca de perfil gravam pela alça; com a alça, `quem()` lê da porta.
  - Perfis:
    - `PERFIS["dono"] = "Dono: tudo, inclusive pessoas e ajustes"`;
    - `PERFIS["tecnico"] = "Técnico: opera e ajusta os equipamentos"`;
    - `pode_comandar` devolve `True` para `dono`, `tecnico` e `operador`. Os outros perfis seguem como hoje.
  - `verificar_base.py --sem-par [dias]` (padrão 7) lê o registro e imprime, por dia e rota, quantos comandos chegaram com `quem.aparelho == "sem identificação"`.

- [ ] **Step 1: Escrever o teste que falha**

Duas Bases em pastas temporárias, `p` (principal) e `s` (cópia). Um `_aparelhos.json` na forma antiga, com dois aparelhos e um código:

```python
acesso_p = Acesso(os.path.join(p, "_aparelhos.json"), agora=relogio, documento=porta_p.documento("pessoas"))
conferir("forma antiga separada", set(_json(p, "_aparelhos.json")) == {"pessoas", "aparelhos"} and "codigos" in _json(p, "este-pc/acesso.json"))
conferir("aparelhos de hoje continuam com o perfil", [a["perfil"] for a in acesso_p.retrato()["aparelhos"]] == PERFIS_DE_ANTES)
rev = base_p.rev()
for _ in range(3):
    relogio.passar(61); acesso_p.quem(TOKEN_ANTIGO)
conferir("visto não cria revisão", base_p.rev() == rev and TOKEN_ANTIGO_ID in _json(p, "este-pc/acesso.json")["visto"])
token, _ = acesso_p.parear(acesso_p.gerar_codigo("tecnico"), "Celular do Técnico")
base_s.aplicar_de_fora(base_p.desde(0))
acesso_s = Acesso(os.path.join(s, "_aparelhos.json"), documento=porta_s.documento("pessoas"))
conferir("pareado num PC vale no outro", acesso_s.quem(token)["nome"] == "Celular do Técnico")
conferir("técnico comanda", acesso_s.pode_comandar(acesso_s.quem(token)))
acesso_p.revogar(acesso_s.quem(token)["id"]); base_s.aplicar_de_fora(base_p.desde(base_s.rev()))
conferir("revogar vale no outro", acesso_s.quem(token) is None)
conferir("programa antigo ainda lê", all({"id", "nome", "perfil", "hash"} <= set(a) for a in _json(p, "_aparelhos.json")["aparelhos"]))
conferir("o token nunca vai à Base", token not in json.dumps(base_p.desde(0, com_segredos=True)))
saida = _rodar("verificar_base.py", "--sem-par", "7", estado=pasta_com_registro_de_exemplo)
conferir("relatório conta os comandos sem identificação", "/api/luz/cena" in saida and "3" in saida)
```

- [ ] **Step 2: Rodar e ver falhar** — `python rodar_testes_offline.py base_pessoas`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — `python rodar_testes_offline.py "base_\|aovivo_pareado\|gestao\|parear"`, sem falha nova.
- [ ] **Step 5: Commit** — `git commit -am "feat(ponte): pessoas e aparelhos pareados na Base, perfis dono e tecnico"`

---

### Task 10: Volta do principal com divergência

**Files:**
- Modify: `apps/ponte/pc/ponte/base/formas.py`, `apps/ponte/pc/ponte/base/loja.py`, `apps/ponte/pc/ponte/base/copia.py`, `apps/ponte/pc/app.py` (`/api/base/desde`, `_buscar_base`, estado)
- Test: `apps/ponte/pc/_testar_base_conflito.py`

**Interfaces:**
- Consumes: `Base.desde`, `Base.aplicar_de_fora`, `Copia`.
- Produces:
  - `formas.marca_da_linha(linha) -> str`: os 16 primeiros hexadecimais do sha256 do JSON canônico de `{"rev", "quando", "documento"}`.
  - `Base.marca(rev=None) -> str | None`: a marca da linha daquela revisão (padrão: a atual), ou `None` quando a linha não existe.
  - `Base.aplicar_de_fora(pacote, substituir=False)`. Com `substituir=True`, troca tudo pelo pacote mesmo com revisão menor, pelo mesmo caminho de "id diferente": a pasta antiga vai para `antes-da-base/copia-...`.
  - `Base.guardar_conflito(pacote) -> str | None`. Separa as linhas do diário local cuja marca não está nas linhas do pacote: são as mudanças "só daqui". Grava em `base/conflito/AAAA-MM-DD-HHMMSS/`:
    - essas linhas em `revisoes.jsonl`;
    - a versão local de cada documento que elas tocaram, em `<documento>.json`, sem documento sensível.

    Devolve a pasta, ou `None` se não havia nada só daqui.
  - `GET /api/base/desde?rev=&id=&marca=`. Quando a marca vem e o principal não tem aquela revisão, ou tem outra marca para ela, devolve `desde(0)` com `"divergiu": true`.
  - `_buscar_base(rev, id_da_base, marca)`. A `Copia` manda `base.marca()`. Ao receber `"divergiu"`:
    - `guardar_conflito`;
    - `aplicar_de_fora(pacote, substituir=True)`;
    - anota `"a Base deste PC tinha mudanças que o principal não tem"`, nível aviso, com a pasta e o número de linhas;
    - guarda `{"em", "pasta", "revisoes"}` em `retrato()["conflito"]`, que `/api/base/estado` mostra.

- [ ] **Step 1: Escrever o teste que falha**

Duas Bases do mesmo id: A é o principal, B a cópia. Um `buscar` liga B a A sem rede:

```python
_gravar(A, 5); copia_b.uma_vez()                              # B em dia com A
_gravar_como_principal(B, ["cores_salvas", "luz_nomes"])      # A caiu; B assumiu e gravou duas revisões
_gravar(A, 1, documento="luz_suave")                          # A voltou com uma mudança
copia_b.uma_vez()                                             # B volta a ser secundário de A
conflito = copia_b.retrato()["conflito"]
conferir("as duas mudanças só de B vão para conflito", conflito["revisoes"] == 2 and os.path.isfile(os.path.join(conflito["pasta"], "revisoes.jsonl")))
conferir("documentos tocados guardados", {"cores_salvas.json", "luz_nomes.json"} <= set(os.listdir(conflito["pasta"])))
conferir("B fica igual a A", B.rev() == A.rev() and B.ler("luz_suave") == A.ler("luz_suave") and B.marca() == A.marca())
conferir("registro avisa", _no_registro("a Base deste PC tinha mudanças que o principal não tem"))
_gravar(A, 1); copia_b.uma_vez()
conferir("sem divergência segue incremental", copia_b.retrato()["ok"] and _ultimo_pedido_sem_divergiu())
```

- [ ] **Step 2: Rodar e ver falhar** — `python rodar_testes_offline.py base_conflito`.
- [ ] **Step 3: Implementar.** As linhas comparadas são as que o pacote traz (até `LIMITE_DO_PACOTE`); uma linha local mais velha que o pacote conta como comum. Os testes do passo A que passam um `buscar` de dois argumentos (`_testar_base_copia.py`) ganham o terceiro.
- [ ] **Step 4: Rodar e ver passar** — `python rodar_testes_offline.py base_`.
- [ ] **Step 5: Commit** — `git commit -am "feat(ponte): mudancas so do PC que voltou ficam em base/conflito"`

---

### Task 11: A Base no instalador e o PC novo completo

**Files:**
- Modify: `apps/ponte/web/app.py`, `apps/ponte/pc/app.py` (`_ligar_base`)
- Test: `apps/ponte/web/_testar_instalador_base.py`, `apps/ponte/pc/_testar_base_instalador.py`

**Interfaces:**
- Consumes:
  - `PASTA_BASE` e `_ARQ_DA_BASE` da web;
  - `Base.aplicar_de_fora`, `Importador.guardar_originais`, `Importador.importar_tudo`, `Porta.materializar`.
- Produces, na web:
  - `_base_mais_nova() -> dict | None`: o JSON de maior revisão em `PASTA_BASE`.
  - `_base_do_papel(pacote, papel) -> dict`. Para `holyrics`, o pacote inteiro. Para qualquer outro papel, sem os documentos listados em `pacote["sensiveis"]` e sem nenhum nome terminado em `_segredos`; `sensiveis` continua com os nomes.
  - `/api/instalar/pacote` põe `_do_instalador/base.json` nos extras quando há Base. O `base.json` cru do cofre continua sem sair (`_do_papel` igual).
- Produces, no PC, em `_ligar_base`: com `_do_instalador/base.json` presente e a Base na revisão 0, faz, nesta ordem:
  1. `aplicar_de_fora(pacote)`;
  2. no principal, `guardar_originais()`;
  3. `_porta.materializar(sobrescrever=True, exceto=("config",))`;
  4. no principal, `importar_tudo()`;
  5. anota `"Base recebida do instalador"` com a revisão;
  6. apaga o arquivo.

  Falha em qualquer passo: anota, deixa o arquivo para a próxima partida e segue como hoje.

- [ ] **Step 1: Escrever os testes que falham**

Na web, uma revisão guardada em `PASTA_BASE`, com `config_segredos` sensível e o valor `S3GREDO-DE-TESTE`:

```python
zip_t = _baixar_pacote(cliente, papel="transmissao")
conferir("secundário recebe a Base", "_do_instalador/base.json" in zip_t.namelist())
base_t = json.loads(zip_t.read("_do_instalador/base.json"))
conferir("secundário sem segredo", "S3GREDO" not in json.dumps(base_t) and not any(n.endswith("_segredos") for n in base_t["documentos"]))
zip_h = _baixar_pacote(cliente, papel="holyrics")
conferir("principal recebe os segredos", "S3GREDO-DE-TESTE" in zip_h.read("_do_instalador/base.json").decode())
conferir("sem Base guardada, sem arquivo", "_do_instalador/base.json" not in _baixar_pacote(cliente_sem_base, "som").namelist())
conferir("cofre cru continua fora", "base.json" not in zip_h.namelist())
```

No PC, uma pasta de dados nova, com os `looks_salvas.yaml` e `patch.yaml` de exemplo do pacote e um `_do_instalador/base.json` com cenas, cadastro, templo e luzes:

```python
app._carregar_maquina(); app._ligar_base(lacos=False)
conferir("Base recebida", app._base.rev() == REV_DO_PACOTE)
conferir("cadastro, templo e luzes chegaram", all(os.path.isfile(os.path.join(app.DADOS, f)) for f in ("aparelhos/atual.json", "templo/atual.json", "_luz_nomes.json")))
conferir("Base vence o exemplo do pacote", "Cena da Base" in _texto("looks_salvas.yaml"))
conferir("importador não leva o exemplo de volta", app._base.rev() == REV_DO_PACOTE and "Cena da Base" in json.dumps(app._base.ler("looks_salvas")))
conferir("exemplo guardado em antes-da-base", _tem_em_antes_da_base("looks_salvas.yaml"))
conferir("config.yaml não foi tocado", _texto("config.yaml") == CONFIG_DO_COFRE)
conferir("arquivo do instalador apagado", not os.path.exists(os.path.join(app.DADOS, "_do_instalador", "base.json")))
```

- [ ] **Step 2: Rodar e ver falhar** — `python rodar_testes_offline.py base_instalador` e `cd ../web && python _testar_instalador_base.py`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — os dois comandos, mais `python _testar_cofre_base.py` na web.
- [ ] **Step 5: Commit** — `git commit -am "feat(ponte): PC novo recebe a Base inteira pelo instalador"`

---

### Task 12: Rodada de testes, dois PCs e entrega

**Files:**
- Modify: `apps/ponte/README.md` (roteiro da igreja para o passo B)
- Test: suíte inteira e simulação com duas Pontes

- [x] **Step 1: Suíte inteira**

Run: `cd apps/ponte/pc && python rodar_testes_offline.py` e `cd ../web && python _testar_cofre_base.py && python _testar_instalador_base.py`
Expected: sem falha além das quatro já conhecidas na `qa` limpa (Global Constraints).

- [x] **Step 2: Duas Pontes na mesma máquina, com a Base valendo**

Subir as duas Pontes:
- Principal: porta 8791, `PONTE_ESTADO=<pasta>/p`, `PONTE_BASE_VALENDO=todos`.
- Secundário: porta 8792, `PONTE_PAPEL=transmissao`, `PONTE_PRINCIPAL=http://127.0.0.1:8791`, outra pasta, `PONTE_BASE_VALENDO=todos`.

Depois, nesta ordem:
1. Parear o secundário com `parear_este_pc.py` e um código `pc`.
2. Salvar uma cor pela rota do secundário. Ela aparece no principal em menos de 10 s.
3. Salvar um nome de luz no principal. Ele aparece no secundário em menos de 10 s.
4. Desligar o principal e salvar no secundário. A rota responde "sem contato com o PC principal; nada foi gravado".
5. Ligar o principal de novo. Uma gravação funciona.
6. Nenhum segredo em `<pasta>/s/base`: `grep -r S3GREDO`.
7. Desligar as duas.

- [x] **Step 3: Roteiro da igreja no README**

Três passos:
1. `verificar_base.py` em cada PC.
2. Parear cada secundário com um código `pc`.
3. `verificar_base.py --sem-par 7`, para parear os aparelhos que aparecerem.

E como ligar a Base num PC para ensaiar (`base_valendo: todos`) e como voltar (`base_arquivo: todos`).

- [ ] **Step 4: Entrega**

Na ordem:
1. `git fetch origin` e juntar a `origin/qa` atual. Resolver o `app.py` preservando o que as outras sessões mudaram. Rodar de novo `python rodar_testes_offline.py base_`.
2. PR para a `qa` e merge.
3. Ramo a partir da `origin/main` com o mesmo conteúdo. PR para a `main` com `fila-direta`.
4. Avisar antes de reiniciar a VPS. Atualizar a web e conferir o contêiner e o `/api/versao`.

Nesta entrega nada muda nas telas: todo documento está em `arquivo`.

---

### Task 13: A virada (entrega própria, depois do culto)

Só começa quando as três coisas valem:
- a entrega da Task 12 está em todos os PCs, menos um PC do som que ainda esteja na versão antiga;
- `verificar_base.py` no principal mostrou "Base igual à configuração de hoje." depois de um culto;
- os secundários estão pareados com o perfil `pc`.

Pendências que a junção (Task 12) deixou para esta entrega:
- **Partida com espelho atrasado.** Com a Ponte aberta, um espelho que não gravou é refeito e nunca volta à Base. Se ela fechar antes disso, a partida seguinte ainda lê o arquivo velho como edição à mão. Guardar a assinatura do último espelho em `este-pc/` resolve.
- **Principal lento.** Se o principal gravou e a resposta passou de 10 s, a tela diz "nada foi gravado", e a cópia traz a gravação na volta seguinte.
- **Aparelho pareado só num secundário** precisa ser pareado de novo no principal, porque a lista passa a vir da Base dele.
- **Primeiro cadastro de aparelhos desfeito** (a igreja fica sem cadastro): os grupos do `config.yaml` só voltam ao reiniciar.
- **PC novo:** os ajustes que pedem reinício (endereço do OBS, por exemplo) continuam pedindo depois da primeira partida.
- **Conflito sem tela:** só aparece em `/api/base/estado` e no registro.

**Files:**
- Modify: `apps/ponte/pc/ponte/base/catalogo.py`, `apps/ponte/pc/_testar_base_catalogo.py`

**Interfaces:**
- Produces: `vale="base"` no catálogo para `VIRADOS`, que são:
  - `ajustes`, `looks_salvas`, `patch`, `aparelhos`, `templo`, `templo_calibracao`;
  - `luz_nomes`, `luz_ocultas`, `luz_suave`, `luz_teatro`, `cores_salvas`, `cenas_meta`, `beam`, `camera_posicoes`;
  - `marcas_palco`, `movimentos_criados`, `trajetos`, `seguir_calibracao`, `avisos`, `hora_do_culto`, `marcas_louvor`, `musicas_preparadas`;
  - `pessoas`.

- [ ] **Step 1: Teste** — em `_testar_base_catalogo.py`: `sorted(d.nome for d in CATALOGO if d.vale == "base") == sorted(VIRADOS)`, e nenhum de `SO_ARQUIVO` nem de destino `segredos` em `VIRADOS`.
- [ ] **Step 2: Mudar as marcas, rodar a suíte inteira, commit** — `git commit -am "feat(ponte): documentos da igreja passam a valer pela Base"`
- [ ] **Step 3: Entrega** — o mesmo caminho da Task 12, passo 4.
- [ ] **Step 4: Conferir na igreja**
  1. Salvar uma cena no PC do som; ela aparece no principal em até 10 s.
  2. Desfazer pelo `verificar_base.py --desfazer`.
  3. Um culto no passo B.

  Para voltar atrás num PC, sem versão nova: `base_arquivo: todos` no `maquina.yaml` e reiniciar a Ponte.
