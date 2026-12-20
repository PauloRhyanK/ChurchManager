# Ponte: Alicerce, passo A (a Base em paralelo) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Criar a Base da igreja ao lado dos arquivos de hoje, mantê-la em dia sozinha, copiá-la para os outros PCs e para a web, registrar em arquivo o que a Ponte faz e provar que a Base gera a mesma configuração que o programa já usa. Nenhuma tela muda.

**Architecture:** No passo A os arquivos de hoje continuam sendo a fonte. Um catálogo dá o destino de cada arquivo de dados; um importador leva os de destino `base` e `segredos` para a pasta `base/` e repete isso a cada 5 s no PC principal; cada mudança vira uma revisão com autor. `como_config()` refaz o `_config` a partir da Base pelo mesmo caminho de `carregar_config()`, e a partida registra os caminhos em que os dois diferem. PCs secundários buscam a cópia no principal; o cofre leva a Base à web num pacote só.

**Tech Stack:** Python 3 (biblioteca padrão), Flask e PyYAML, que já são dependências. Sem banco e sem dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-20-ponte-alicerce-design.md` (seções 3 a 8 e o passo A da seção 9). Desenho geral em `docs/superpowers/specs/2026-12-20-ponte-base-unica-macro-design.md`.

## Global Constraints

- Nenhuma tela, rota existente ou resposta de rota muda de comportamento. O programa continua lendo os arquivos de hoje.
- Nenhuma exceção da Base, do importador, da cópia ou do registro pode derrubar a partida, uma rota ou um laço: todo ponto de ligação no `app.py` cai num `except Exception` que anota no registro e segue.
- `maquina.yaml` com `base: desligada` desliga Base, importador e cópia naquele PC. O registro continua. O padrão é ligada.
- Segredos nunca aparecem no diário, no registro nem em resposta de rota. Entre PCs eles não viajam; vão só do principal para a web, pelo cofre.
- Arquivos da Base e do registro: JSON em UTF-8, gravação em arquivo provisório seguida de `os.replace`.
- Textos de mensagem em pt-BR. Identificadores e comentários no estilo do código vizinho (português sem acento no código).
- Testes no formato da casa: `_testar_<nome>.py` em `apps/ponte/pc/`, com a função `conferir(nome, condicao, detalhe="")`, a lista `FALHAS` e `sys.exit(1 if FALHAS else 0)`, como em `_testar_plano_do_dia.py`. Rodam por `python rodar_testes_offline.py <filtro>`, com `PONTE_SIMULAR=1`, `PONTE_ESTADO` numa pasta temporária e `PONTE_CONFIG` no `config.exemplo.yaml`.
- Os gates do `AGENTS.md` não valem para `apps/ponte`. O que vale é `python rodar_testes_offline.py` inteiro sem falha nova.
- Ramo `feat/ponte-alicerce-a-qa`, a partir de `origin/qa`, num worktree em `~/worktrees/churchmanager/ponte-alicerce-a`. PR para a `qa`. A `main` é produção.
- O repositório é público: nada de valor real de igreja em teste ou exemplo.

## Review Focus

1. YAML com chave que não é texto (`1: vermelho`) ou com data: a Base tem de devolver exatamente o mesmo valor depois de gravar e ler, senão `como_config()` difere para sempre. Teste na Task 2.
2. `config.yaml` salvo pela metade ou com erro de formatação enquanto a Ponte roda: o documento fica como estava, sai uma linha no registro, nenhuma revisão é escrita e o laço continua. Teste na Task 5.
3. Segredo em lugar inesperado, como um campo `chave` dentro de `_ajustes.json`: o diário guarda o caminho e nunca o valor. Testes nas Tasks 3 e 7.
4. Arquivo mudado duas vezes no mesmo segundo, com o mesmo tamanho: a mudança tem de ser vista (a assinatura é o conteúdo, não a data). Teste na Task 5.
5. Disco cheio ou pasta sem permissão: a gravação da Base falha com erro claro e deixa o documento anterior inteiro; o registro engole o erro; a rota que causou a mudança responde como sempre. Testes nas Tasks 3, 4 e 7.

## Fora deste plano (fica para o passo B)

- Ler ou gravar qualquer coisa pela Base no lugar dos arquivos de hoje.
- Encaminhar ao principal a gravação feita num PC secundário.
- Pessoas e aparelhos pareados na Base; perfis Dono e Técnico; parear os aparelhos que o registro mostrar nas rotas antigas.
- Mover arquivos para `hoje/` e `este-pc/` (o passo A só cria `este-pc/par.json`).
- Entregar a Base pelo instalador; juntar revisões divergentes de dois principais.

---

## Estrutura de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `pc/ponte/base/__init__.py` | Exporta `Base`, `ErroDaBase`, `CATALOGO` |
| `pc/ponte/base/catalogo.py` | O destino de cada arquivo de dados |
| `pc/ponte/base/formas.py` | Funções puras: JSON fiel, diferenças, segredos |
| `pc/ponte/base/loja.py` | A Base no disco: documentos, revisão, diário |
| `pc/ponte/base/importar.py` | Dos arquivos de hoje para a Base |
| `pc/ponte/base/conferir.py` | `como_config()` e a comparação sem valores |
| `pc/ponte/base/copia.py` | O PC secundário busca a Base no principal |
| `pc/ponte/registro.py` | O registro em arquivo |
| `pc/verificar_base.py`, `pc/parear_este_pc.py` | Comandos para rodar no PC da igreja |
| `pc/app.py`, `pc/ponte/cofre.py`, `pc/ponte/versao.py`, `pc/ponte/historico.py`, `web/app.py` | Ligações |

---

### Task 1: Catálogo dos dados

**Files:**
- Create: `apps/ponte/pc/ponte/base/__init__.py`, `apps/ponte/pc/ponte/base/catalogo.py`
- Modify: `apps/ponte/pc/ponte/versao.py:23-31` (`PASTAS_FORA`)
- Test: `apps/ponte/pc/_testar_base_catalogo.py`

**Interfaces:**
- Produces:
  - `Documento = namedtuple("Documento", "nome destino origem formato")`; `formato` é `"json"` ou `"yaml"`; `origem` é relativa à pasta de dados e pode ter `*`.
  - `DESTINOS = ("base", "segredos", "hoje", "este_pc", "fora")`
  - `CATALOGO: tuple[Documento, ...]`
  - `PASTAS_DE_DADOS = ("base", "hoje", "este-pc", "registro", "antes-da-base")`
  - `do_destino(*destinos) -> list[Documento]`
  - `por_origem(relativo: str) -> Documento | None` (casa o `*`)
  - `arquivos(doc: Documento, raiz: str, caminhos: dict | None = None) -> list[tuple[str, str]]`: `[(nome do documento, caminho no disco)]` dos que existem. Com `*`, o nome é o do arquivo sem `_` inicial e sem extensão. `caminhos` troca a origem por um caminho absoluto (o `config.yaml` de um teste mora fora da pasta de dados).
  - `sem_destino(raiz: str) -> list[str]`

O catálogo, na íntegra:

| destino | nome ← origem |
|---|---|
| `base` (yaml) | `config` ← `config.yaml`, `looks_salvas` ← `looks_salvas.yaml`, `patch` ← `patch.yaml`, `chegada` ← `chegada.yaml` |
| `base` (json) | `ajustes` ← `_ajustes.json`, `aparelhos` ← `aparelhos/atual.json`, `templo` ← `templo/atual.json`, `templo_calibracao` ← `templo/calibracao.json`, `beam` ← `_beam.json`, `camera_posicoes` ← `_camera_posicoes.json`, `cenas_meta` ← `_cenas_meta.json`, `cores_salvas` ← `_cores_salvas.json`, `hora_do_culto` ← `_hora_do_culto.json`, `luz_nomes` ← `_luz_nomes.json`, `luz_ocultas` ← `_luz_ocultas.json`, `luz_suave` ← `_luz_suave.json`, `luz_teatro` ← `_luz_teatro.json`, `marcas_louvor` ← `_marcas_louvor.json`, `marcas_palco` ← `_marcas_palco.json`, `movimentos_criados` ← `_movimentos_criados.json`, `seguir_calibracao` ← `_seguir_calibracao.json`, `trajetos` ← `_trajetos.json`, `tv_ip` ← `_tv_ip.json` |
| `segredos` (json) | `google_oauth` ← `_google_oauth.json`, `youtube_token*` ← `_youtube_token*.json`, `luzes_templo` ← `luzes_templo.json` |
| `hoje` (json) | `_agenda_projetor.json`, `_avisos.json`, `_chegada.json`, `_culto_do_dia.json`, `_encerramento.json`, `_lista_do_culto.json`, `_louvor_atual.json`, `_luz_fixa.json`, `_musicas_preparadas.json`, `_operador.json`, `_ordem_atual.json`, `_palavra_do_dia.json`, `_plano_do_dia.json`, `_remoto.json`, `_seguir.json`, `_slides_da_palavra.json` |
| `este_pc` | `maquina.yaml`, `_aparelhos.json`, `_atualizou.json`, `_obs_stream_anterior.json`, `_luz_ultimo_quadro.json`, `_telas_boas.json` |
| `fora` | `_lista.json` (só existe na pasta do treino), `aparelhos/rascunho.json`, `templo/rascunho.json` |

Nos destinos `hoje`, `este_pc` e `fora`, o nome do documento é o do arquivo sem `_` e sem extensão. A regra de destino: vale para todos os cultos → `base`; muda a cada culto ou descreve o que está no ar → `hoje`; só faz sentido naquela máquina → `este_pc`. Cinco entradas foram classificadas pelo nome e pelo uso à vista e têm de ser confirmadas lendo quem grava o arquivo, trocando o destino pela regra se for o caso: `_agenda_projetor.json`, `_avisos.json`, `_marcas_louvor.json`, `_musicas_preparadas.json` e `_tv_ip.json`.

- [ ] **Step 1: Escrever o teste que falha**

```python
from ponte.base import catalogo as cat
from ponte import versao

conferir("todo arquivo de dados citado no codigo tem destino", cat.sem_destino(AQUI) == [], cat.sem_destino(AQUI))
conferir("nomes unicos", len({d.nome for d in cat.CATALOGO}) == len(cat.CATALOGO))
conferir("destinos validos", all(d.destino in cat.DESTINOS for d in cat.CATALOGO))
conferir("config e da base", cat.por_origem("config.yaml").destino == "base")
conferir("token de outro canal e segredo", cat.por_origem("_youtube_token_sexta.json").destino == "segredos")
conferir("arquivo inventado nao tem destino", cat.por_origem("_inventado.json") is None)
conferir("pastas de dados fora da atualizacao", set(cat.PASTAS_DE_DADOS) <= set(versao.PASTAS_FORA))
conferir("arquivo da Base nao e do projeto", not versao.e_do_projeto("base/config.json"))
conferir("registro nao e do projeto", not versao.e_do_projeto("registro/2026-12-27.log"))
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd apps/ponte/pc && python rodar_testes_offline.py base_catalogo`
Expected: FALHA (`No module named 'ponte.base'`)

- [ ] **Step 3: Implementar `catalogo.py` e acrescentar `PASTAS_DE_DADOS` a `versao.PASTAS_FORA`**

`sem_destino(raiz)` procura em `app.py` e em `ponte/**/*.py` os literais entre aspas que casam `_[a-z0-9_{}]+\.json` ou `[a-z_]+\.yaml`, troca `{}` por `*` e devolve, em ordem, os que `por_origem` não reconhece. `versao.py` copia os nomes das pastas (não importa `ponte.base`, para a web continuar importando `versao` sozinho); o teste garante que as duas listas batem.

- [ ] **Step 4: Rodar e ver passar**

Run: `python rodar_testes_offline.py base_catalogo`
Expected: `1 testes, 0 falhas`

- [ ] **Step 5: Commit**

```bash
git add apps/ponte/pc/ponte/base apps/ponte/pc/ponte/versao.py apps/ponte/pc/_testar_base_catalogo.py
git commit -m "feat(ponte): catalogo com o destino de cada arquivo de dados"
```

---

### Task 2: Formas (funções puras)

**Files:**
- Create: `apps/ponte/pc/ponte/base/formas.py`
- Test: `apps/ponte/pc/_testar_base_formas.py`

**Interfaces:**
- Produces:
  - `para_json(valor) -> object` e `de_json(valor) -> object`. Dicionário com chave que não é `str` vira `{"__chaves__": [[chave, valor], ...]}`; `datetime.date` vira `{"__data__": "AAAA-MM-DD"}`; `datetime.datetime` vira `{"__datahora__": isoformat}`. Outro tipo que o JSON não aceita: `TypeError`.
  - `diferencas(antes, depois) -> list[dict]`: itens `{"caminho": [chaves], "antes": x, "depois": y}`. Desce só em dicionários; lista é folha. Chave que some tem `"depois"` ausente; chave nova tem `"antes"` ausente. Raiz trocada de tipo: um item com `"caminho": []`.
  - `aplicar(documento, mudancas) -> object` (cópia com as mudanças) e `inverter(mudancas) -> list[dict]`.
  - `e_segredo(caminho: list) -> bool`: a última chave, sem diferenciar maiúsculas, casa `^(senha|token|chave|segredo|secret|password|api_?key|client_secret)$`.
  - `ocultar(mudancas) -> list[dict]`: tira `antes` e `depois` dos itens em que `e_segredo(caminho)` e de todo item abaixo de um caminho assim.
  - `separar_segredos(config) -> tuple[object, list]`: devolve o config sem as folhas secretas e a lista `[[caminho, valor], ...]`. Desce em dicionários e em listas (índice da lista entra no caminho). Só folha `str` não vazia conta.
  - `juntar_segredos(limpo, segredos) -> object`
  - `texto_do_caminho(caminho: list) -> str` (`"luz.frente.endereco"`)

- [ ] **Step 1: Escrever o teste que falha**

```python
import datetime
from ponte.base import formas as f

torto = {"canais": {1: "vermelho", 2: "verde"}, "desde": datetime.date(2026, 12, 20), "lista": [1, {"a": 2}]}
conferir("ida e volta fiel", f.de_json(json.loads(json.dumps(f.para_json(torto)))) == torto)
try:
    f.para_json({"x": b"bytes"}); conferir("tipo sem suporte e recusado", False)
except TypeError:
    conferir("tipo sem suporte e recusado", True)

a = {"luz": {"frente": {"endereco": 97}, "teto": 1}, "obs": {"porta": 4455}}
b = {"luz": {"frente": {"endereco": 113}}, "obs": {"porta": 4455}, "novo": [1]}
d = f.diferencas(a, b)
conferir("tres mudancas", sorted(m["caminho"] for m in d) == [["luz", "frente", "endereco"], ["luz", "teto"], ["novo"]], d)
conferir("aplicar leva de a para b", f.aplicar(a, d) == b)
conferir("inverter volta", f.aplicar(b, f.inverter(d)) == a)
conferir("sem mudanca, lista vazia", f.diferencas(a, a) == [])
conferir("lista e folha", f.diferencas({"l": [1, 2]}, {"l": [1, 3]}) == [{"caminho": ["l"], "antes": [1, 2], "depois": [1, 3]}])

conferir("senha e segredo", f.e_segredo(["obs", "senha"]) and f.e_segredo(["web", "Chave"]))
conferir("porta nao e segredo", not f.e_segredo(["obs", "porta"]))
oc = f.ocultar([{"caminho": ["obs", "senha"], "antes": "a", "depois": "b"}, {"caminho": ["obs", "porta"], "antes": 1, "depois": 2}])
conferir("ocultar tira so o valor do segredo", oc == [{"caminho": ["obs", "senha"]}, {"caminho": ["obs", "porta"], "antes": 1, "depois": 2}], oc)

cfg = {"obs": {"senha": "S3", "porta": 4455}, "youtube": {"canais": [{"id": "x", "token": "_t.json"}]}, "holyrics": {"token": ""}}
limpo, seg = f.separar_segredos(cfg)
conferir("limpo nao tem o segredo", "S3" not in json.dumps(limpo) and limpo["obs"]["porta"] == 4455)
conferir("vazio nao e segredo", limpo["holyrics"] == {"token": ""})
conferir("juntar devolve o original", f.juntar_segredos(limpo, seg) == cfg)
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python rodar_testes_offline.py base_formas`
Expected: FALHA (`cannot import name 'formas'`)

- [ ] **Step 3: Implementar `formas.py` com as assinaturas acima**

- [ ] **Step 4: Rodar e ver passar**

Run: `python rodar_testes_offline.py base_formas`
Expected: `1 testes, 0 falhas`

- [ ] **Step 5: Commit**

```bash
git add apps/ponte/pc/ponte/base/formas.py apps/ponte/pc/_testar_base_formas.py
git commit -m "feat(ponte): formas da Base (JSON fiel, diferencas e segredos)"
```

---

### Task 3: A Base no disco

**Files:**
- Create: `apps/ponte/pc/ponte/base/loja.py`
- Modify: `apps/ponte/pc/ponte/base/__init__.py`
- Test: `apps/ponte/pc/_testar_base.py`

**Interfaces:**
- Consumes: `formas.para_json`, `de_json`, `diferencas`, `aplicar`, `inverter`, `ocultar`; `catalogo.CATALOGO`.
- Produces:
  - `class ErroDaBase(ValueError)`
  - `IMPORTACAO = {"pessoa": "importação"}`, `A_MAO = {"pessoa": "arquivo editado à mão"}`
  - `class Base(pasta, sensiveis=(), validadores=None, agora=time.time, avisar=None)`; `sensiveis` são nomes de documento que já nascem sensíveis; `avisar(texto)` recebe os avisos (documento ruim, diário velho apagado).
  - `Base.declarar_sensivel(documento) -> None` e `Base.sensiveis() -> tuple[str, ...]`
  - `Base.id() -> str` (12 hexadecimais, criados com a pasta), `Base.rev() -> int`, `Base.nomes() -> list[str]`
  - `Base.ler(documento) -> object | None` (cópia; `None` se não existe)
  - `Base.gravar(documento, dados, quem) -> int`: devolve a revisão. Sem diferença, não grava nada e devolve a revisão atual.
  - `Base.mudar(documento, caminho: list, valor, quem) -> int`
  - `Base.desfazer(rev, quem) -> int`
  - `Base.revisoes(desde=0, limite=500) -> list[dict]`
  - `Base.desde(rev, com_segredos=False, de_id=None) -> dict`: `{"id", "rev", "documentos": {nome: dados em para_json}, "revisoes": [...]}`, só com o que mudou depois de `rev`. Com `de_id` diferente do `id` daqui, manda tudo, como se `rev` fosse 0.
  - `Base.aplicar_de_fora(pacote) -> int`

Regras que o teste não deixa óbvias:
- No disco: `<documento>.json`, `<documento>.anterior.json`, `segredos.json` (um dicionário com todos os documentos sensíveis), `_rev.json` (`{"id", "rev", "documentos": {nome: rev}, "sensiveis": [nomes]}`) e `revisoes/AAAA-MM.jsonl`.
- A lista de sensíveis fica guardada: quem reabre a pasta não precisa repeti-la. `declarar_sensivel` num documento que já existe como arquivo comum leva o conteúdo para `segredos.json` e apaga o arquivo e o `.anterior`.
- Nome de documento: `^[a-z0-9_]{1,60}$`; outro nome é `ErroDaBase`.
- Linha do diário: `{"rev", "quando" (ISO com fuso local), "quem", "documento", "mudancas"}`. As mudanças passam por `ocultar`; em documento sensível ficam só os caminhos. Com mais de 200 mudanças, ou linha acima de 64 kB, a linha leva `"inteiro": true` no lugar das mudanças, e o documento de antes vai para `revisoes/antes/<rev>-<documento>.json`.
- Validação: `validadores[nome](dados)` devolve os dados limpos ou levanta `ValueError`. Sem validador, a regra é o tipo da raiz não mudar (dicionário continua dicionário). Recusa vira `ErroDaBase` e nada é escrito.
- Documento que não abre: usa o `.anterior.json` e chama `avisar`. Se nenhum dos dois abre, `ler` devolve `None` e chama `avisar`.
- `desfazer(rev)`: revisão nova com o inverso. Linha `"inteiro"` repõe o arquivo de `revisoes/antes/`. Revisão que não está no diário: `ErroDaBase`.
- `aplicar_de_fora`: pacote de `id` igual e `rev` maior grava os documentos, acrescenta as linhas e adota as revisões do pacote. `rev` menor ou igual: não faz nada. `id` diferente: move a pasta atual para `<pasta>/../antes-da-base/copia-<AAAA-MM-DD-HHMMSS>/` e recomeça do pacote; uma Base ainda na revisão 0 só adota o `id`, sem guardar cópia.
- Na criação, apaga arquivos de diário de mais de 12 meses.
- Uma tranca (`threading.Lock`) em volta de toda leitura e gravação.

- [ ] **Step 1: Escrever o teste que falha**

```python
from ponte.base import Base, ErroDaBase

pasta = tempfile.mkdtemp()
quem = {"pessoa": "Ana", "aparelho": "Celular da Ana", "posto": "Projeção"}
b = Base(os.path.join(pasta, "base"), sensiveis=("luzes_templo",))
conferir("nasce na revisao 0", b.rev() == 0 and b.nomes() == [])
r1 = b.gravar("config", {"luz": {"frente": {"endereco": 97}}, "canais": {1: "vermelho"}}, quem)
conferir("primeira gravacao e a revisao 1", r1 == 1 and b.rev() == 1)
conferir("le o que gravou, com chave numerica", b.ler("config")["canais"] == {1: "vermelho"})
conferir("gravar igual nao cria revisao", b.gravar("config", b.ler("config"), quem) == 1)
r2 = b.mudar("config", ["luz", "frente", "endereco"], 113, quem)
linha = b.revisoes()[-1]
conferir("mudar cria a revisao 2 com autor", r2 == 2 and linha["quem"] == quem and linha["documento"] == "config")
conferir("diario guarda antes e depois", linha["mudancas"] == [{"caminho": ["luz", "frente", "endereco"], "antes": 97, "depois": 113}], linha)
r3 = b.desfazer(2, quem)
conferir("desfazer e revisao nova com o valor de antes", r3 == 3 and b.ler("config")["luz"]["frente"]["endereco"] == 97)

b.gravar("ajustes", {"web.chave": "S3GREDO", "obs.porta": 4455}, quem)
texto = open(glob.glob(os.path.join(pasta, "base", "revisoes", "*.jsonl"))[0], encoding="utf-8").read()
conferir("segredo em documento comum nao vai ao diario", "S3GREDO" not in texto)
b.gravar("luzes_templo", {"credencial": "TUYA-XYZ", "grupos": {"amarelas": ["T1"]}}, quem)
texto = open(glob.glob(os.path.join(pasta, "base", "revisoes", "*.jsonl"))[0], encoding="utf-8").read()
conferir("documento sensivel fica em segredos.json", not os.path.exists(os.path.join(pasta, "base", "luzes_templo.json")))
conferir("documento sensivel nao deixa valor no diario", "TUYA-XYZ" not in texto and "amarelas" not in texto)
b.gravar("token_novo", {"refresh_token": "YT-XYZ"}, quem)
b.declarar_sensivel("token_novo")
conferir("declarar sensivel tira o arquivo comum", not os.path.exists(os.path.join(pasta, "base", "token_novo.json"))
         and not os.path.exists(os.path.join(pasta, "base", "token_novo.anterior.json")) and b.ler("token_novo") == {"refresh_token": "YT-XYZ"})
conferir("a lista de sensiveis sobrevive a reabrir", set(Base(os.path.join(pasta, "base")).sensiveis()) == {"luzes_templo", "token_novo"})

for nome in ("../fora", "Config", ""):
    try:
        b.gravar(nome, {}, quem); conferir("nome recusado: " + repr(nome), False)
    except ErroDaBase:
        conferir("nome recusado: " + repr(nome), True)
try:
    b.gravar("config", ["virou lista"], quem); conferir("troca de tipo recusada", False)
except ErroDaBase:
    conferir("troca de tipo recusada", b.ler("config")["luz"]["frente"]["endereco"] == 97)

with open(os.path.join(pasta, "base", "config.json"), "w") as arq:
    arq.write("{quebrado")
avisos = []
b2 = Base(os.path.join(pasta, "base"), sensiveis=("luzes_templo",), avisar=avisos.append)
conferir("documento ruim cai para o anterior e avisa", isinstance(b2.ler("config"), dict) and len(avisos) == 1, avisos)

fora = b.desde(0)
conferir("pacote sem segredos por padrao", "luzes_templo" not in fora["documentos"] and "config" in fora["documentos"])
conferir("pacote com segredos quando pedido", "luzes_templo" in b.desde(0, com_segredos=True)["documentos"])
conferir("desde a revisao atual nao traz nada", b.desde(b.rev())["documentos"] == {})
conferir("quem tem outra Base recebe tudo", "config" in b.desde(b.rev(), de_id="outra-base")["documentos"])
c = Base(os.path.join(pasta, "copia"))
conferir("copia adota a revisao do pacote", c.aplicar_de_fora(fora) == b.rev() and c.ler("config") == b.ler("config"))
conferir("pacote repetido nao muda nada", c.aplicar_de_fora(fora) == b.rev())

# disco cheio: a gravacao falha e o documento anterior continua inteiro
antes = b.ler("config")
os.chmod(os.path.join(pasta, "base"), 0o500)
try:
    b.mudar("config", ["luz", "frente", "endereco"], 1, quem); conferir("gravacao sem permissao levanta ErroDaBase", False)
except ErroDaBase:
    conferir("gravacao sem permissao levanta ErroDaBase", True)
finally:
    os.chmod(os.path.join(pasta, "base"), 0o700)
conferir("documento continua como estava", Base(os.path.join(pasta, "base"), sensiveis=("luzes_templo",)).ler("config") == antes)
```

O último bloco usa `chmod`, que no Windows não bloqueia a gravação: lá o teste troca `os.replace` por uma função que levanta `OSError` e confere a mesma coisa.

- [ ] **Step 2: Rodar e ver falhar**

Run: `python rodar_testes_offline.py testar_base.py`
Expected: FALHA (`cannot import name 'Base'`)

- [ ] **Step 3: Implementar `loja.py` e exportar `Base`, `ErroDaBase`, `IMPORTACAO`, `A_MAO` e `CATALOGO` em `__init__.py`**

- [ ] **Step 4: Rodar e ver passar**

Run: `python rodar_testes_offline.py testar_base.py`
Expected: `1 testes, 0 falhas`

- [ ] **Step 5: Commit**

```bash
git add apps/ponte/pc/ponte/base apps/ponte/pc/_testar_base.py
git commit -m "feat(ponte): a Base no disco, com revisao, diario e desfazer"
```

---

### Task 4: Registro em arquivo

**Files:**
- Create: `apps/ponte/pc/ponte/registro.py`
- Modify: `apps/ponte/pc/ponte/historico.py` (`limpar`)
- Test: `apps/ponte/pc/_testar_registro.py`

**Interfaces:**
- Produces:
  - `historico.limpar(texto, limite=300)`: o mesmo de hoje, com o corte configurável.
  - `class Registro(pasta, agora=time.time, reter_dias=30)`
  - `Registro.anotar(o_que, nivel="info", origem="ponte", quem=None, **campos) -> None`
  - `Registro.erro(o_que, excecao=None, origem="ponte") -> None` (nível `erro`, com o rastro em `rastro`, limpo e cortado em 4000 caracteres)
  - `Registro.caminho_de_hoje() -> str` (`<pasta>/AAAA-MM-DD.log`)

Uma linha JSON por chamada: `{"quando", "nivel", "origem", "o_que", "quem", ...campos}`. Todo valor de texto passa por `historico.limpar`. Nenhum método levanta exceção. Arquivos de mais de `reter_dias` saem na criação e na virada do dia.

- [ ] **Step 1: Escrever o teste que falha**

```python
from ponte import registro as reg, historico

conferir("limpar continua cortando em 300", len(historico.limpar("a" * 20 + " b" * 400)) == 300)
pasta = tempfile.mkdtemp()
relogio = {"t": time.mktime((2026, 12, 27, 18, 0, 0, 0, 0, -1))}
r = reg.Registro(pasta, agora=lambda: relogio["t"])
r.anotar("comando", origem="rota", quem="Celular da Ana", rota="/api/operador/acao", resultado=200, ms=12)
linhas = [json.loads(l) for l in open(r.caminho_de_hoje(), encoding="utf-8")]
conferir("uma linha por acontecimento", len(linhas) == 1 and linhas[0]["o_que"] == "comando" and linhas[0]["rota"] == "/api/operador/acao")
conferir("arquivo leva a data", os.path.basename(r.caminho_de_hoje()) == "2026-12-27.log")
r.anotar("config", detalhe="senha=abc123 token: zzz")
conferir("segredo nao entra", "abc123" not in open(r.caminho_de_hoje(), encoding="utf-8").read())
try:
    raise RuntimeError("quebrou")
except RuntimeError as e:
    r.erro("falha no laco", e, origem="importador")
ultima = json.loads(open(r.caminho_de_hoje(), encoding="utf-8").read().splitlines()[-1])
conferir("erro leva o rastro", ultima["nivel"] == "erro" and "RuntimeError" in ultima["rastro"])
relogio["t"] += 31 * 86400
r.anotar("outro dia")
conferir("arquivo de mais de 30 dias sai", sorted(os.listdir(pasta)) == ["2027-01-27.log"], os.listdir(pasta))
ruim = reg.Registro(os.path.join(pasta, "2027-01-27.log", "nao-e-pasta"))
ruim.anotar("nao pode levantar"); ruim.erro("nem isto", RuntimeError("x"))
conferir("pasta impossivel nao levanta excecao", True)
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python rodar_testes_offline.py registro`
Expected: FALHA (`cannot import name 'registro'`)

- [ ] **Step 3: Implementar `registro.py` e o parâmetro `limite` em `historico.limpar`**

- [ ] **Step 4: Rodar e ver passar**

Run: `python rodar_testes_offline.py registro` e `python rodar_testes_offline.py historico`
Expected: nenhuma falha nos dois

- [ ] **Step 5: Commit**

```bash
git add apps/ponte/pc/ponte/registro.py apps/ponte/pc/ponte/historico.py apps/ponte/pc/_testar_registro.py
git commit -m "feat(ponte): registro em arquivo, um por dia, sem segredos"
```

---

### Task 5: Importador

**Files:**
- Create: `apps/ponte/pc/ponte/base/importar.py`
- Test: `apps/ponte/pc/_testar_base_importar.py`

**Interfaces:**
- Consumes: `Base`, `Base.declarar_sensivel`, `IMPORTACAO`, `A_MAO`, `catalogo.do_destino`, `catalogo.arquivos`, `formas.separar_segredos`.
- Produces:
  - `class Importador(base, raiz, caminhos=None, autor_recente=None, registrar=None, pausa=5.0)`; `autor_recente()` devolve o `quem` de um pedido de escrita terminado há menos de 10 s, ou `None`, e fica no atributo público `autor_recente`; `registrar(o_que, **campos)` é o `Registro.anotar`.
  - `Importador.importar_tudo(quem=IMPORTACAO) -> dict`: `{"importados": [nomes], "falhas": {nome: motivo}}`
  - `Importador.acompanhar() -> list[str]`: os documentos que mudaram desde a última conferência.
  - `Importador.guardar_originais() -> str | None`: copia os arquivos de origem para `<raiz>/antes-da-base/AAAA-MM-DD/`, uma vez; devolve a pasta, ou `None` se já existia uma cópia.
  - `Importador.comecar() -> None`: laço em linha de fundo que chama `acompanhar()` a cada `pausa`. `Importador.parar() -> None` encerra o laço e espera a linha terminar. `Importador.vivo() -> bool`.
  - `Importador.retrato() -> dict`: `{"em", "documentos", "falhas"}`

Regras:
- Só os destinos `base` e `segredos` entram.
- `config.yaml`: `yaml.safe_load`, depois `separar_segredos`; o limpo vai para o documento `config`, e a lista de segredos, para o documento sensível `config_segredos`.
- A assinatura de um arquivo é o SHA-256 do conteúdo. Só se interpreta o arquivo quando ela muda.
- Arquivo que não abre ou não interpreta: o documento fica como estava, sai uma linha `"documento não importado"` no registro com o nome e o tipo do erro, e a assinatura é guardada para não repetir a linha a cada 5 s. Os outros documentos seguem.
- Arquivo de origem que some: o documento fica como estava.
- Autor de uma mudança vista por `acompanhar`: `autor_recente()` ou, sem ele, `A_MAO`.
- Antes de gravar `config_segredos` ou qualquer documento de destino `segredos`, o importador chama `base.declarar_sensivel(nome)`. Isso cobre o token de um canal do YouTube criado com a Ponte já rodando.
- Exceção dentro do laço: a linha de fundo continua, e sai `"importador falhou"` no registro, na primeira vez e depois no máximo uma vez por hora.

- [ ] **Step 1: Escrever o teste que falha**

```python
from ponte.base import Base, A_MAO, IMPORTACAO
from ponte.base import importar as imp

raiz = tempfile.mkdtemp()
def escrever(nome, texto):
    os.makedirs(os.path.dirname(os.path.join(raiz, nome)) or raiz, exist_ok=True)
    with open(os.path.join(raiz, nome), "w", encoding="utf-8") as arq:
        arq.write(texto)
escrever("config.yaml", "obs:\n  senha: S3GREDO-DE-TESTE\n  porta: 4455\ncanais:\n  1: vermelho\n")
escrever("_ajustes.json", '{"obs.porta": 4456}')
escrever("looks_salvas.yaml", "cenas:\n  louvor: {cor: ambar}\n")
escrever("aparelhos/atual.json", '{"versao": 1, "luzes": []}')
escrever("_youtube_token_sexta.json", '{"refresh_token": "YT-XYZ"}')
escrever("_operador.json", '{"estado": "culto"}')

registro = []
base = Base(os.path.join(raiz, "base"))
i = imp.Importador(base, raiz, registrar=lambda o_que, **c: registro.append((o_que, c)))
feito = i.importar_tudo()
conferir("o importador declara os sensiveis", {"config_segredos", "youtube_token_sexta"} <= set(base.sensiveis()), base.sensiveis())
conferir("token do canal fora do disco comum", "YT-XYZ" not in "".join(open(c, encoding="utf-8").read() for c in glob.glob(os.path.join(raiz, "base", "*.json")) if not c.endswith("segredos.json")))
conferir("importa os da base e os segredos", {"config", "ajustes", "looks_salvas", "aparelhos", "youtube_token_sexta"} <= set(feito["importados"]), feito)
conferir("estado do dia nao entra", base.ler("operador") is None)
conferir("config sem o segredo, com chave numerica", base.ler("config") == {"obs": {"porta": 4455}, "canais": {1: "vermelho"}}, base.ler("config"))
conferir("segredo fica so em segredos.json", "S3GREDO-DE-TESTE" not in open(os.path.join(raiz, "base", "config.json")).read()
         and "S3GREDO-DE-TESTE" in open(os.path.join(raiz, "base", "segredos.json")).read())
conferir("autor da primeira carga", base.revisoes()[0]["quem"] == IMPORTACAO)
conferir("nada mudou, nada a acompanhar", i.acompanhar() == [])

escrever("_ajustes.json", '{"obs.porta": 4457}')          # mesmo tamanho, mesmo segundo
conferir("mudanca no mesmo segundo e vista", i.acompanhar() == ["ajustes"] and base.ler("ajustes") == {"obs.porta": 4457})
conferir("sem autor recente, foi a mao", base.revisoes()[-1]["quem"] == A_MAO)
i.autor_recente = lambda: {"pessoa": None, "aparelho": "este PC", "posto": "Projeção"}
escrever("_ajustes.json", '{"obs.porta": 4458}')
i.acompanhar()
conferir("com autor recente, leva o autor", base.revisoes()[-1]["quem"]["aparelho"] == "este PC")

antes, rev = base.ler("config"), base.rev()
escrever("config.yaml", "obs:\n  porta: [4455\n")          # salvo pela metade
conferir("yaml quebrado nao muda nada", i.acompanhar() == [] and base.ler("config") == antes and base.rev() == rev)
conferir("yaml quebrado sai no registro uma vez", [o for o, _ in registro].count("documento não importado") == 1 and i.acompanhar() == []
         and [o for o, _ in registro].count("documento não importado") == 1, registro)
conferir("os outros documentos seguem", (escrever("_ajustes.json", '{"obs.porta": 4459}'), i.acompanhar())[1] == ["ajustes"])

pasta = i.guardar_originais()
conferir("originais guardados uma vez", os.path.isfile(os.path.join(pasta, "config.yaml")) and i.guardar_originais() is None)
i.acompanhar = lambda: (_ for _ in ()).throw(OSError("disco cheio"))
i.pausa = 0.01
i.comecar(); time.sleep(0.2)
conferir("laco sobrevive a excecao e avisa uma vez", i.vivo() and [o for o, _ in registro].count("importador falhou") == 1, registro)
i.parar()
conferir("parar encerra o laco", not i.vivo())
conferir("config de fora da pasta entra pelo caminho dado",
         "config" in imp.Importador(Base(os.path.join(raiz, "b2")), tempfile.mkdtemp(), caminhos={"config.yaml": os.path.join(raiz, "looks_salvas.yaml")}).importar_tudo()["importados"])
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python rodar_testes_offline.py base_importar`
Expected: FALHA (`cannot import name 'importar'`)

- [ ] **Step 3: Implementar `importar.py`**

- [ ] **Step 4: Rodar e ver passar**

Run: `python rodar_testes_offline.py base_importar`
Expected: `1 testes, 0 falhas`

- [ ] **Step 5: Commit**

```bash
git add apps/ponte/pc/ponte/base/importar.py apps/ponte/pc/_testar_base_importar.py
git commit -m "feat(ponte): importador que leva os arquivos de hoje para a Base"
```

---

### Task 6: `como_config()` e a conferência

**Files:**
- Create: `apps/ponte/pc/ponte/base/conferir.py`, `apps/ponte/pc/verificar_base.py`
- Modify: `apps/ponte/pc/app.py:225-256` (`carregar_config`), `apps/ponte/pc/ponte/aparelhos.py` (`Repositorio.ativo`)
- Test: `apps/ponte/pc/_testar_base_conferir.py`

**Interfaces:**
- Consumes: `Base.ler`, `formas.juntar_segredos`.
- Produces:
  - `aparelhos.ativo_de(cadastro) -> dict | None`: a parte de `Repositorio.ativo()` que valida um dicionário já lido, tirada para função de módulo; `Repositorio.ativo()` passa a chamá-la.
  - Em `app.py`, `_derivar_config(lido, ajustes, cadastro) -> dict`: tudo o que `carregar_config()` faz depois do `yaml.safe_load` (completar grupos, adaptar o mapa, aplicar o cadastro, isolar na simulação, aplicar os ajustes). Não escreve em nenhuma variável global e não muda os argumentos. `carregar_config()` passa a chamá-la, com o mesmo resultado e os mesmos avisos, e continua sendo quem guarda `_config_base["valor"]`.
  - `conferir.comparar(a, b) -> list[str]`: caminhos em texto (`"luz.frente.endereco"`) em que os dois diferem, em ordem; nunca valores. Desce em dicionários; lista é folha.
  - `conferir.como_config(base, derivar) -> dict`: `derivar(juntar_segredos(base.ler("config"), base.ler("config_segredos") or []), base.ler("ajustes") or {}, base.ler("aparelhos"))`. O filtro dos ajustes por `CAMPOS` e o `ativo_de` do cadastro ficam dentro de `derivar`, como hoje.
  - `python verificar_base.py`: no principal, importa a Base numa pasta temporária a partir dos arquivos deste PC e imprime `Base igual à configuração de hoje.` ou a lista de caminhos diferentes; sai com 0 ou 1. Num secundário (com `principal` no `maquina.yaml`), imprime `Caminhos em que este PC difere do principal:` com a comparação entre o `config.yaml` daqui e o documento `config` da cópia em `base/`, e sai com 0. Nunca imprime valor.

- [ ] **Step 1: Escrever o teste que falha**

```python
from ponte.base import Base, conferir as conf, importar as imp

conferir("comparar devolve so caminhos", conf.comparar({"a": {"b": 1, "c": [1]}, "s": "x"}, {"a": {"b": 2, "c": [1]}, "t": 1}) == ["a.b", "s", "t"])
conferir("iguais, lista vazia", conf.comparar({"a": 1}, {"a": 1}) == [])

import app   # sobe em simulacao, com o config.exemplo.yaml
raiz = tempfile.mkdtemp()
base = Base(os.path.join(raiz, "base"))
imp.Importador(base, app.DADOS, caminhos={"config.yaml": app.CAMINHO_CONFIG}).importar_tudo()
igual = conf.comparar(app.carregar_config(), conf.como_config(base, app._derivar_config))
conferir("a Base gera o mesmo config do exemplo", igual == [], igual[:10])
base.mudar("config", ["servidor", "porta"], 9999, {"pessoa": "teste"})
conferir("mudanca na Base aparece na comparacao", conf.comparar(app.carregar_config(), conf.como_config(base, app._derivar_config)) == ["servidor.porta"])
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python rodar_testes_offline.py base_conferir`
Expected: FALHA (`cannot import name 'conferir'`)

- [ ] **Step 3: Tirar `_derivar_config` de `carregar_config()` e `ativo_de` de `Repositorio.ativo()`, sem mudar o que devolvem**

- [ ] **Step 4: Implementar `conferir.py` e `verificar_base.py`**

- [ ] **Step 5: Rodar e ver passar, e conferir que nada antigo quebrou**

Run: `python rodar_testes_offline.py base_conferir`, depois `python rodar_testes_offline.py aparelhos` e `python rodar_testes_offline.py ajustes`
Expected: nenhuma falha

- [ ] **Step 6: Commit**

```bash
git add apps/ponte/pc/ponte/base/conferir.py apps/ponte/pc/verificar_base.py apps/ponte/pc/app.py apps/ponte/pc/ponte/aparelhos.py apps/ponte/pc/_testar_base_conferir.py
git commit -m "feat(ponte): a Base refaz o config de hoje e a conferencia aponta diferencas"
```

---

### Task 7: Ligar a Base e o registro no PC principal

**Files:**
- Modify: `apps/ponte/pc/app.py` (objetos perto da linha 149; ganchos perto de `@app.before_request`, linhas 4525-4575; partida, linhas 11772-11855; `_carregar_maquina`, linha 3004)
- Test: `apps/ponte/pc/_testar_base_no_app.py`

**Interfaces:**
- Consumes: `Base`, `Importador` (com `parar`), `conferir.como_config`, `conferir.comparar`, `Registro`.
- Produces, em `app.py`:
  - `_registro: Registro`, em `os.path.join(DADOS, "registro")`
  - `_base: Base | None` e `_importador: Importador | None`, em `os.path.join(DADOS, "base")`; `None` com `base: desligada` no `maquina.yaml` ou num PC secundário
  - `_maquina["base"]: bool`
  - `_conferencia = {"em": float | None, "diferencas": list[str]}`
  - `_quem_pediu() -> dict`: `{"pessoa": None, "aparelho": ..., "posto": ...}`. O aparelho, nesta ordem: `"este PC"` para pedido local; `g.autor` quando a rota o definiu; o nome do aparelho pareado; `"sem identificação"`. O posto vem do papel da máquina: `holyrics` → `"Projeção"`, `transmissao` → `"Transmissão"`, `som` → `"Som e luz"`.
  - `GET /api/base/estado` → `{"ligada", "id", "rev", "documentos", "falhas", "diferencas", "conferida_em"}`; só para pedido local ou aparelho pareado, senão 403.

O que ligar:
- **Partida (principal).** Criar a Base, `guardar_originais()`, `importar_tudo()`, comparar `como_config(_base, _derivar_config)` com `_config` e anotar `"conferência da Base"` com `diferencas` (lista de caminhos, no máximo 50) e `total`. Depois `_importador.comecar()`. Na simulação tudo isso roda dentro de `DADOS`, que já é a pasta do treino.
- **Autor recente.** Um `@app.after_request` guarda `(_quem_pediu(), time.time())` quando o método é POST, PUT, PATCH ou DELETE e a resposta é menor que 400; `Importador(autor_recente=...)` devolve esse autor se tiver menos de 10 s.
- **Comandos no registro.** O mesmo `after_request` anota `"comando"`, com `origem="rota"`, `rota=request.path`, `quem`, `resultado` e `ms`, para POST, PUT, PATCH e DELETE. Pedido com o cabeçalho `X-Ponte-Maquina` (conversa entre PCs) só entra se a resposta for 500 ou mais.
- **Erros.** `flask.got_request_exception` e `threading.excepthook` anotam com `_registro.erro` e deixam o comportamento de hoje seguir (o gancho antigo do `threading` é chamado depois).
- **Partida e parada.** `"partida"` com a versão, o papel e o nome da máquina; `"parada"` por `atexit`.
- **Equipamentos.** Só no principal, um laço de 5 s lê `_sistemas_do_painel()` e anota `"equipamento"` com `nome`, `de`, `para` e `detalhe` quando o `estado` de um item muda. A primeira leitura só guarda o estado.
- **Revisões.** `Importador(registrar=_registro.anotar)`; a cada documento mudado, o laço anota `"revisão da Base"` com `documento`, `rev` e `quem`.

- [ ] **Step 1: Escrever o teste que falha**

O teste troca `PONTE_CONFIG` por uma cópia do `config.exemplo.yaml` com `S3GREDO-DE-TESTE` em `obs.senha`, antes de importar o `app`. Para pedido de fora do PC, use `environ_base={"REMOTE_ADDR": "10.0.0.9"}`, como em `_testar_aovivo_pareado.py`. `H` é o cabeçalho do painel do operador, como em `_testar_gestao.py`.

```python
import app
cliente = app.app.test_client()
app._importador.parar()      # o teste chama acompanhar() na mao, sem corrida com o laco
H = {"X-Ponte-Operador": "1"}
AJUSTE = {"mudancas": {"operador.versiculo.formato": "referencia"}}
pasta_base, pasta_reg = os.path.join(app.DADOS, "base"), os.path.join(app.DADOS, "registro")

conferir("a Base nasce na pasta de dados", os.path.isfile(os.path.join(pasta_base, "_rev.json")) and app._base.rev() >= 1)
conferir("originais guardados", os.path.isdir(os.path.join(app.DADOS, "antes-da-base")))
conferir("conferencia sem diferenca", app._conferencia["diferencas"] == [], app._conferencia)
conferir("estado local responde", cliente.get("/api/base/estado").get_json()["rev"] == app._base.rev())
conferir("estado de fora sem pareamento e 403", cliente.get("/api/base/estado", environ_base={"REMOTE_ADDR": "10.0.0.9"}).status_code == 403)

r = cliente.post("/api/configuracoes", json=AJUSTE, headers=H)
conferir("salvar ajuste continua respondendo igual", r.status_code == 200)
conferir("o ajuste chega a Base", "ajustes" in app._importador.acompanhar())
do_ajuste = [l for l in app._base.revisoes() if l["documento"] == "ajustes"][-1]
conferir("com o autor do pedido", do_ajuste["quem"]["aparelho"] == "este PC", do_ajuste["quem"])

linhas = [json.loads(l) for l in open(app._registro.caminho_de_hoje(), encoding="utf-8")]
conferir("partida registrada", any(l["o_que"] == "partida" for l in linhas))
conferir("comando registrado com a rota", any(l["o_que"] == "comando" and l.get("rota") == "/api/configuracoes" for l in linhas))
conferir("leitura nao e registrada", not any(l.get("rota") == "/api/base/estado" for l in linhas))

tudo = ""
for pasta, _, nomes in os.walk(app.DADOS):
    for n in nomes:
        if n != "segredos.json" and os.path.join(pasta, n) != os.environ["PONTE_CONFIG"]:
            tudo += open(os.path.join(pasta, n), encoding="utf-8", errors="replace").read()
conferir("o segredo so existe em segredos.json", "S3GREDO-DE-TESTE" not in tudo)
conferir("e esta la", "S3GREDO-DE-TESTE" in open(os.path.join(pasta_base, "segredos.json"), encoding="utf-8").read())

# o registro quebrado nao derruba a rota
app._registro.anotar = lambda *a, **k: (_ for _ in ()).throw(OSError("disco cheio"))
conferir("rota responde com o registro falhando", cliente.post("/api/configuracoes", json=AJUSTE, headers=H).status_code == 200)
```

Um segundo arquivo, `_testar_base_desligada.py`, grava um `maquina.yaml` com `base: desligada` na pasta de estado antes de importar o `app` e confere `app._base is None`, que não existe a pasta `base/`, que `/api/base/estado` devolve `{"ligada": false}` e que o registro tem a linha de partida. Se o `maquina.yaml` só é lido da pasta do programa, o teste usa a variável de ambiente `PONTE_BASE=desligada`, que passa a valer o mesmo.

- [ ] **Step 2: Rodar e ver falhar**

Run: `python rodar_testes_offline.py base_no_app` e `python rodar_testes_offline.py base_desligada`
Expected: FALHA (`module 'app' has no attribute '_base'`)

- [ ] **Step 3: Implementar as ligações da lista acima**

- [ ] **Step 4: Rodar e ver passar**

Run: os dois comandos do Step 2
Expected: nenhuma falha

- [ ] **Step 5: Rodar a suíte inteira**

Run: `python rodar_testes_offline.py`
Expected: as mesmas falhas que a `qa` tem antes deste ramo, e nenhuma nova. Anote a contagem de antes e a de depois na descrição do PR.

- [ ] **Step 6: Commit**

```bash
git add apps/ponte/pc/app.py apps/ponte/pc/_testar_base_no_app.py apps/ponte/pc/_testar_base_desligada.py
git commit -m "feat(ponte): Base em paralelo e registro ligados no PC principal"
```

---

### Task 8: Cópia para os PCs secundários

**Files:**
- Create: `apps/ponte/pc/ponte/base/copia.py`, `apps/ponte/pc/parear_este_pc.py`
- Modify: `apps/ponte/pc/app.py` (`_pedir_ao_principal`, linha 3031; rota nova; partida)
- Test: `apps/ponte/pc/_testar_base_copia.py`

**Interfaces:**
- Consumes: `Base.desde`, `Base.aplicar_de_fora`, `Base.rev`; `_acesso.quem`; `Registro`.
- Produces:
  - `GET /api/base/desde?rev=N&id=X` no principal → `_base.desde(N, com_segredos=False, de_id=X)`. Só para pedido local ou aparelho pareado; senão 403 com `{"erro": ..., "nao_autorizado": true}`. Com a Base desligada, 404.
  - `_pedir_ao_principal(metodo, caminho, corpo=None, timeout=4.0, cru=False, cabecalhos=None)`: `cabecalhos` se soma aos de hoje.
  - `class Copia(base, buscar, registrar=None, pausa=5.0, pausa_com_erro=30.0)`; `buscar(rev, id_da_base) -> tuple[dict, int]` (corpo e código HTTP).
  - `Copia.uma_vez() -> int | None`: a revisão depois de aplicar; `None` se falhou.
  - `Copia.comecar() -> None` e `Copia.retrato() -> dict` (`{"ok", "em", "rev", "erro"}`)
  - `python parear_este_pc.py <código>`: lê o `principal` do `maquina.yaml`, faz `POST /api/parear` com `{"codigo", "nome": "PC: <nome da máquina>"}`, tira o valor do cookie `ponte_aparelho` do `Set-Cookie` e grava `este-pc/par.json` (`{"token"}`), com permissão só do dono onde o sistema permitir. Imprime `Este PC foi pareado com o principal.` ou o erro que o principal devolveu.

Regras:
- No secundário, a partida cria `_base` em `DADOS/base` (sem importador) e `Copia`, com `buscar` chamando `_pedir_ao_principal("GET", "/api/base/desde?rev=..&id=..")` com `cabecalhos={"Cookie": "ponte_aparelho=<token de este-pc/par.json>"}`. Sem `par.json`, o laço não busca e o `retrato()` diz `"erro": "este PC ainda não foi pareado com o principal"`.
- Resposta 403: mesmo erro de pareamento. 404: `"o principal está com a Base desligada"`. Qualquer exceção de rede: `uma_vez()` devolve `None`.
- O registro recebe `"cópia da Base"` quando a revisão muda, e `"cópia da Base falhou"` na primeira falha e depois no máximo uma vez por hora enquanto durar.
- `/api/base/estado`, no secundário, soma `"copia": Copia.retrato()`.

- [ ] **Step 1: Escrever o teste que falha**

```python
from ponte.base import Base
from ponte.base import copia as cp

raiz = tempfile.mkdtemp()
quem = {"pessoa": "teste"}
principal = Base(os.path.join(raiz, "p"), sensiveis=("luzes_templo",))
principal.gravar("config", {"obs": {"porta": 4455}}, quem)
principal.gravar("luzes_templo", {"credencial": "TUYA-XYZ"}, quem)
daqui = Base(os.path.join(raiz, "s"))
anotado = []
c = cp.Copia(daqui, lambda rev, i: (principal.desde(rev, de_id=i), 200), registrar=lambda o, **k: anotado.append(o))
conferir("primeira busca traz tudo", c.uma_vez() == principal.rev() and daqui.ler("config") == principal.ler("config"))
conferir("segredo nao viaja", daqui.ler("luzes_templo") is None and "TUYA-XYZ" not in json.dumps(principal.desde(0)))
principal.mudar("config", ["obs", "porta"], 4460, quem)
conferir("busca seguinte traz so a mudanca", c.uma_vez() == principal.rev() and daqui.ler("config")["obs"]["porta"] == 4460)
conferir("registro anota a copia", anotado.count("cópia da Base") == 2, anotado)

nao = cp.Copia(Base(os.path.join(raiz, "n")), lambda rev, i: ({"erro": "x", "nao_autorizado": True}, 403), registrar=lambda o, **k: anotado.append(o))
conferir("403 vira aviso de pareamento", nao.uma_vez() is None and "pareado" in nao.retrato()["erro"])
def caiu(rev, i):
    raise OSError("sem rede")
fora = cp.Copia(Base(os.path.join(raiz, "f")), caiu, registrar=lambda o, **k: anotado.append(o))
conferir("rede fora nao levanta", fora.uma_vez() is None and fora.uma_vez() is None)
conferir("falha repetida sai uma vez por hora", anotado.count("cópia da Base falhou") == 2, anotado)   # uma de `nao`, uma de `fora`

novo = Base(os.path.join(raiz, "p2")); novo.gravar("config", {"obs": {"porta": 1}}, quem)
c2 = cp.Copia(daqui, lambda rev, i: (novo.desde(rev, de_id=i), 200))
conferir("principal recriado: a copia recomeca dele", c2.uma_vez() == 1 and daqui.id() == novo.id() and daqui.ler("config")["obs"]["porta"] == 1)
conferir("a copia antiga fica guardada", len(glob.glob(os.path.join(raiz, "antes-da-base", "copia-*"))) == 1)

import app
cliente = app.app.test_client()
conferir("rota local responde sem segredos", "config_segredos" not in cliente.get("/api/base/desde?rev=0").get_json()["documentos"])
conferir("rota de fora sem pareamento e 403", cliente.get("/api/base/desde?rev=0", environ_base={"REMOTE_ADDR": "10.0.0.9"}).status_code == 403)
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python rodar_testes_offline.py base_copia`
Expected: FALHA (`cannot import name 'copia'`)

- [ ] **Step 3: Implementar `copia.py`, a rota, o parâmetro `cabecalhos`, a partida no secundário e `parear_este_pc.py`**

- [ ] **Step 4: Rodar e ver passar**

Run: `python rodar_testes_offline.py base_copia`
Expected: `1 testes, 0 falhas`

- [ ] **Step 5: Conferir com duas Pontes na mesma máquina**

Suba o principal em simulação na porta 8791 e um secundário na 8792 (`PONTE_PORTA`, `PONTE_ESTADO` em pastas diferentes, `PONTE_PRINCIPAL=http://127.0.0.1:8791` e `PONTE_SIMULAR=1` no segundo). O secundário fala de `127.0.0.1`, que o principal trata como local, então não precisa de pareamento neste teste.
Run: `curl -s http://127.0.0.1:8792/api/base/estado`
Expected: `"rev"` igual à do principal e `"copia": {"ok": true, ...}` em até 10 s. Salve um ajuste no principal e veja a revisão do secundário subir.

- [ ] **Step 6: Commit**

```bash
git add apps/ponte/pc/ponte/base/copia.py apps/ponte/pc/parear_este_pc.py apps/ponte/pc/app.py apps/ponte/pc/_testar_base_copia.py
git commit -m "feat(ponte): PCs secundarios buscam a copia da Base no principal"
```

---

### Task 9: A Base no cofre e na web

**Files:**
- Modify: `apps/ponte/pc/ponte/cofre.py` (`Cofre.__init__`, `_laco`, `_entregar`), `apps/ponte/pc/app.py:3232-3243` (quem cria o cofre), `apps/ponte/web/app.py:982-1031` (`_do_papel`, `cofre_guardar`)
- Test: `apps/ponte/pc/_testar_base_cofre.py`, `apps/ponte/web/_testar_cofre_base.py`

**Interfaces:**
- Consumes: `Base.desde(0, com_segredos=True)`, `Base.rev()`.
- Produces:
  - `Cofre(url, chave, raiz, nome="", timeout=30.0, base=None, registrar=None)`; depois de uma entrega com a Base, chama `registrar("Base entregue à web", rev=...)`.
  - `Cofre.pacote_da_base() -> bytes | None`: o JSON de `base.desde(0, com_segredos=True)` em UTF-8; `None` sem Base ou acima de `MAXIMO_POR_ARQUIVO`.
  - A entrega leva a entrada `"base.json"` junto das de hoje, e a assinatura que decide reentregar inclui `base.rev()`.
  - Na web: `base.json` recebido também é gravado em `PASTA_DADOS/base/<rev com 8 dígitos>.json`, com permissão `0600`; ficam as 21 mais novas. `_do_papel("base.json", papel)` devolve `False` para todo papel: no passo A o instalador ainda não a entrega.

Regras:
- Pacote grande demais: o cofre entrega o resto como hoje e avisa por `print` uma vez, no formato dos avisos do módulo.
- `base.json` que não é JSON, ou sem `rev` inteiro: a web guarda o cofre como hoje e não grava em `base/`.
- A resposta de `GET /api/cofre` não muda de forma (`base.json` aparece na lista de arquivos, como qualquer outro).

- [ ] **Step 1: Escrever os testes que falham**

No PC:

```python
from ponte.base import Base
from ponte import cofre as mod_cofre

raiz = tempfile.mkdtemp()
b = Base(os.path.join(raiz, "base"), sensiveis=("luzes_templo",))
b.gravar("config", {"obs": {"porta": 4455}}, {"pessoa": "t"})
b.gravar("luzes_templo", {"credencial": "TUYA-XYZ"}, {"pessoa": "t"})
c = mod_cofre.Cofre("http://127.0.0.1:1", "chave", raiz, base=b)
pacote = json.loads(c.pacote_da_base().decode("utf-8"))
conferir("pacote leva tudo, com segredos", pacote["rev"] == 2 and set(pacote["documentos"]) == {"config", "luzes_templo"})
conferir("sem Base, sem pacote", mod_cofre.Cofre("http://127.0.0.1:1", "chave", raiz).pacote_da_base() is None)
mod_cofre.MAXIMO_POR_ARQUIVO = 10
conferir("pacote grande demais fica de fora", c.pacote_da_base() is None)
```

Na web (o teste define `PONTE_DADOS` numa pasta temporária, que é a variável `dados`, e `PONTE_CHAVE=chave-de-teste` antes de importar o `app` da pasta `web` como `web`; `cliente = web.app.test_client()`. Se o módulo pedir outra variável para subir, defina no próprio teste):

```python
def entregar(rev):
    base = base64.b64encode(json.dumps({"id": "abc", "rev": rev, "documentos": {}, "revisoes": []}).encode()).decode()
    return cliente.post("/api/cofre", json={"maquina": "t", "arquivos": {"config.yaml": base64.b64encode(b"a: 1").decode(), "base.json": base}},
                        headers={"X-Ponte-Chave": "chave-de-teste"})
conferir("cofre com a Base e aceito", entregar(1).status_code == 200)
conferir("a Base e guardada pela revisao", os.listdir(os.path.join(dados, "base")) == ["00000001.json"])
for rev in range(2, 27):
    entregar(rev)
guardadas = sorted(os.listdir(os.path.join(dados, "base")))
conferir("ficam as 21 mais novas", len(guardadas) == 21 and guardadas[0] == "00000006.json" and guardadas[-1] == "00000026.json", guardadas)
conferir("o instalador nao entrega a Base no passo A", not any(web._do_papel("base.json", p) for p in ("holyrics", "transmissao", "som")))
ruim = cliente.post("/api/cofre", json={"maquina": "t", "arquivos": {"base.json": base64.b64encode(b"nao e json").decode()}}, headers={"X-Ponte-Chave": "chave-de-teste"})
conferir("Base ilegivel nao derruba o cofre", ruim.status_code == 200 and len(os.listdir(os.path.join(dados, "base"))) == 21)
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd apps/ponte/pc && python rodar_testes_offline.py base_cofre` e `cd apps/ponte/web && python _testar_cofre_base.py`
Expected: FALHA nos dois (`unexpected keyword argument 'base'`; pasta `base` inexistente)

- [ ] **Step 3: Implementar as mudanças em `cofre.py`, em quem cria o cofre no `app.py` e na web**

- [ ] **Step 4: Rodar e ver passar**

Run: os dois comandos do Step 2
Expected: nenhuma falha

- [ ] **Step 5: Commit**

```bash
git add apps/ponte/pc/ponte/cofre.py apps/ponte/pc/app.py apps/ponte/pc/_testar_base_cofre.py apps/ponte/web/app.py apps/ponte/web/_testar_cofre_base.py
git commit -m "feat(ponte): o cofre leva a Base a web, que guarda as ultimas revisoes"
```

---

### Task 10: Roteiro da igreja e fechamento

**Files:**
- Modify: `apps/ponte/README.md`

- [ ] **Step 1: Acrescentar ao README a seção "Base da igreja (passo A)"**

Conteúdo, nesta ordem: o que é a Base e que nada muda nas telas; as pastas novas (`base/`, `registro/`, `antes-da-base/`, `este-pc/`) e que a atualização não toca nelas; como desligar (`base: desligada` no `maquina.yaml`); e o roteiro da conferência:

1. Atualizar o PC principal e rodar `python verificar_base.py`. Esperado: `Base igual à configuração de hoje.`
2. Em cada PC secundário atualizado: gerar um código de pareamento no principal (Configurações › Aparelhos, perfil Acompanhar) e rodar `python parear_este_pc.py <código>`. Depois `python verificar_base.py`, que lista os caminhos em que aquele PC difere do principal; guardar essa lista, que é a entrada do passo B.
3. Rodar um culto normalmente.
4. Depois do culto, no principal: abrir `http://localhost:8700/api/base/estado` e conferir `"diferencas": []` e `"falhas": {}`; guardar o arquivo do dia em `registro/`.
5. O PC do som, enquanto estiver na versão antiga, fica fora deste roteiro.

- [ ] **Step 2: Rodar a suíte inteira e os dois testes da web**

Run: `cd apps/ponte/pc && python rodar_testes_offline.py` e `cd apps/ponte/web && python _testar_cofre_base.py`
Expected: nenhuma falha nova em relação à `qa`

- [ ] **Step 3: Commit e PR**

```bash
git add apps/ponte/README.md
git commit -m "docs(ponte): roteiro da conferencia da Base em paralelo"
git push -u origin feat/ponte-alicerce-a-qa
gh pr create --base qa --title "feat(ponte): Alicerce, passo A (a Base em paralelo)" --body-file <resumo>
```

O resumo do PR diz o que muda (nada visível), como desligar, a contagem de testes antes e depois, e que a web precisa ser atualizada na VPS à mão, com aviso ao dono antes de reiniciar o contêiner.
