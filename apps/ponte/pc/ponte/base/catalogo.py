"""O catalogo dos dados: o destino de cada arquivo de dados da Ponte.

Alicerce, passo A (docs/superpowers/specs/2026-12-20-ponte-alicerce-design.md,
secao 4). Hoje tres listas escritas a mao dizem o que e da igreja (a da
atualizacao, a do cofre e a do instalador) e elas ja nao batem. Esta e a lista
fechada que vai substitui-las: todo arquivo de dados tem UM destino.

    base      vale para todos os cultos: vai para a Base e para todo PC
    segredos  credenciais: vao para base/segredos.json e nunca para o diario
    hoje      muda a cada culto ou descreve o que esta no ar
    este_pc   so faz sentido naquela maquina
    fora      nao e dado da igreja (rascunho, treino)

`origem` e relativa a pasta de dados, com barra normal, e pode ter `*` (os
tokens do YouTube, um por canal). O teste _testar_base_catalogo.py varre o
codigo atras de nomes de arquivos de dados e falha se algum nao estiver aqui:
arquivo de dados novo ganha a sua linha neste catalogo.

Este modulo nao importa nada da Base: o importador e a copia importam dele.
"""

import ast
import collections
import fnmatch
import glob
import os
import re

Documento = collections.namedtuple("Documento", "nome destino origem formato vale onde")

DESTINOS = ("base", "segredos", "hoje", "este_pc", "fora")
# Alicerce, passo B. `vale`: de onde o programa le e para onde grava o
# documento. "arquivo" e o de hoje (a Base so acompanha, passo A); "base" faz
# a Base ser a fonte, e o arquivo vira espelho (ponte/base/porta.py). A marca
# do catalogo e o padrao; o maquina.yaml liga ou desliga por PC.
VALES = ("arquivo", "base")
# `onde`: "principal" quando cada PC tem o seu (o config.yaml de um secundario
# e o do posto dele): num secundario o documento fica sempre no arquivo.
ONDES = ("todos", "principal")

# As pastas que a Ponte cria para os dados, sempre na raiz da pasta de dados.
# A atualizacao nunca toca nelas: ponte/versao.py repete estes nomes (sem
# importar este pacote, para a web continuar importando versao sozinho) e o
# teste confere que as duas listas batem.
PASTAS_DE_DADOS = ("base", "hoje", "este-pc", "registro", "antes-da-base")


def _doc(nome, destino, origem, formato="json", vale="arquivo", onde="todos"):
    return Documento(nome, destino, origem, formato, vale, onde)


CATALOGO = (
    # --- base: configuracao da igreja (yaml escrito a mao e pelas telas) ---
    _doc("config", "base", "config.yaml", "yaml", onde="principal"),
    _doc("looks_salvas", "base", "looks_salvas.yaml", "yaml"),
    _doc("patch", "base", "patch.yaml", "yaml"),
    _doc("chegada", "base", "chegada.yaml", "yaml"),
    # --- base: o que as telas gravam e vale para todos os cultos ---
    _doc("ajustes", "base", "_ajustes.json", onde="principal"),
    _doc("aparelhos", "base", "aparelhos/atual.json"),
    _doc("templo", "base", "templo/atual.json"),
    _doc("templo_calibracao", "base", "templo/calibracao.json"),
    _doc("avisos", "base", "_avisos.json"),                     # pre-sets dos avisos (ponte/avisos.py)
    _doc("beam", "base", "_beam.json"),
    _doc("camera_posicoes", "base", "_camera_posicoes.json"),
    _doc("cenas_meta", "base", "_cenas_meta.json"),
    _doc("cores_salvas", "base", "_cores_salvas.json"),
    _doc("hora_do_culto", "base", "_hora_do_culto.json"),
    _doc("luz_nomes", "base", "_luz_nomes.json"),
    _doc("luz_ocultas", "base", "_luz_ocultas.json"),
    _doc("luz_suave", "base", "_luz_suave.json"),
    _doc("luz_teatro", "base", "_luz_teatro.json"),
    _doc("marcas_louvor", "base", "_marcas_louvor.json"),       # segundos de cada parte, por musica
    _doc("marcas_palco", "base", "_marcas_palco.json"),
    _doc("movimentos_criados", "base", "_movimentos_criados.json"),
    _doc("musicas_preparadas", "base", "_musicas_preparadas.json"),  # fila para o Holyrics, nao zera por culto
    _doc("pessoas", "base", "_aparelhos.json"),                 # pessoas e aparelhos pareados (ponte/acesso.py)
    _doc("seguir_calibracao", "base", "_seguir_calibracao.json"),
    _doc("trajetos", "base", "_trajetos.json"),
    # --- segredos ---
    _doc("google_oauth", "segredos", "_google_oauth.json"),
    _doc("youtube_token*", "segredos", "_youtube_token*.json"),
    _doc("luzes_templo", "segredos", "luzes_templo.json"),
    # --- hoje: o culto do dia ---
    _doc("chegada_do_dia", "hoje", "_chegada.json"),            # "chegada" e o chegada.yaml
    _doc("culto_acoes", "hoje", "_culto_acoes.json"),           # mudancas do culto montado a enviar
    _doc("culto_do_dia", "hoje", "_culto_do_dia.json"),
    _doc("encerramento", "hoje", "_encerramento.json"),
    _doc("lista_do_culto", "hoje", "_lista_do_culto.json"),
    _doc("louvor_atual", "hoje", "_louvor_atual.json"),
    _doc("luz_fixa", "hoje", "_luz_fixa.json"),
    _doc("operador", "hoje", "_operador.json"),
    _doc("ordem_atual", "hoje", "_ordem_atual.json"),
    _doc("palavra_do_dia", "hoje", "_palavra_do_dia.json"),
    _doc("plano_do_dia", "hoje", "_plano_do_dia.json"),
    _doc("remoto", "hoje", "_remoto.json"),
    _doc("seguir", "hoje", "_seguir.json"),
    _doc("slides_da_palavra", "hoje", "_slides_da_palavra.json"),
    # --- este_pc: so faz sentido naquela maquina ---
    _doc("maquina", "este_pc", "maquina.yaml", "yaml"),
    _doc("agenda_projetor", "este_pc", "_agenda_projetor.json"),  # em qual monitor deste PC abre a agenda
    _doc("acesso_deste_pc", "este_pc", "este-pc/acesso.json"),  # codigos, ultimo uso e intervencao (ponte/acesso.py)
    _doc("atualizou", "este_pc", "_atualizou.json"),
    _doc("midia_links", "este_pc", "_midia_links.json"),        # downloads no disco deste PC
    _doc("obs_stream_anterior", "este_pc", "_obs_stream_anterior.json"),
    _doc("luz_ultimo_quadro", "este_pc", "_luz_ultimo_quadro.json"),
    _doc("telas_boas", "este_pc", "_telas_boas.json"),
    # --- fora: nao e dado da igreja ---
    _doc("lista", "fora", "_lista.json"),                       # so existe na pasta do treino
    _doc("aparelhos_rascunho", "fora", "aparelhos/rascunho.json"),
    _doc("templo_rascunho", "fora", "templo/rascunho.json"),
    _doc("tv_ip", "fora", "_tv_ip.json"),                       # nada no codigo le nem grava
)

_NOME_VALIDO = re.compile(r"[^a-z0-9_]")


def _normalizar(relativo):
    relativo = str(relativo or "").replace("\\", "/")
    while relativo.startswith("./"):
        relativo = relativo[2:]
    return relativo


def _casa(origem, relativo):
    """`relativo` casa a `origem` do catalogo, parte por parte: o `*` nunca
    atravessa uma pasta."""
    partes, alvo = origem.split("/"), relativo.split("/")
    return len(partes) == len(alvo) and all(fnmatch.fnmatchcase(a, p) for p, a in zip(partes, alvo))


def do_destino(*destinos):
    """Os documentos destes destinos, na ordem do catalogo."""
    desconhecidos = [d for d in destinos if d not in DESTINOS]
    if desconhecidos:
        raise ValueError("destino desconhecido: {}".format(", ".join(map(str, desconhecidos))))
    return [d for d in CATALOGO if d.destino in destinos]


def documento(nome):
    """O Documento de um nome de documento da Base, ou None. `youtube_token*`
    casa os nomes que `nome_do_arquivo` gera para cada canal."""
    for doc in CATALOGO:
        if doc.nome == nome:
            return doc
    for doc in CATALOGO:
        if "*" in doc.nome and fnmatch.fnmatchcase(str(nome), doc.nome):
            return doc
    return None


def por_origem(relativo):
    """O Documento de um arquivo (caminho relativo a pasta de dados), ou None.
    Nome exato primeiro; depois as origens com `*`."""
    alvo = _normalizar(relativo)
    for doc in CATALOGO:
        if doc.origem == alvo:
            return doc
    for doc in CATALOGO:
        if "*" in doc.origem and _casa(doc.origem, alvo):
            return doc
    return None


def nome_do_arquivo(relativo):
    """O nome de documento de um arquivo achado por `*`: o nome do arquivo sem
    o `_` inicial e sem extensao, em minusculas, com o que nao for [a-z0-9_]
    trocado por `_` (a Base so aceita esses nomes)."""
    nome = os.path.basename(_normalizar(relativo))
    if nome.startswith("_"):
        nome = nome[1:]
    nome = os.path.splitext(nome)[0]
    return _NOME_VALIDO.sub("_", nome.lower())[:60]


def arquivos(doc, raiz, caminhos=None):
    """[(nome do documento, caminho no disco)] dos arquivos de `doc` que
    existem em `raiz`, em ordem.

    `caminhos` ({origem: caminho absoluto}) troca a origem de um documento sem
    `*`: o config.yaml de um teste (PONTE_CONFIG) mora fora da pasta de dados.
    Com `*`, cada arquivo achado vira um documento, com o nome de
    `nome_do_arquivo`. Pasta que nao abre levanta OSError."""
    caminhos = caminhos or {}
    if "*" not in doc.origem:
        caminho = caminhos.get(doc.origem) or os.path.join(raiz, *doc.origem.split("/"))
        return [(doc.nome, caminho)] if os.path.isfile(caminho) else []
    padrao = os.path.join(glob.escape(raiz), *doc.origem.split("/"))
    achados = []
    for caminho in sorted(glob.glob(padrao)):
        relativo = os.path.relpath(caminho, raiz).replace(os.sep, "/")
        # glob nao diferencia maiusculas no Windows; o catalogo diferencia.
        if os.path.isfile(caminho) and _casa(doc.origem, relativo):
            achados.append((nome_do_arquivo(relativo), caminho))
    return achados


# Textos do codigo que parecem arquivo de dados: "_algo.json" (com "{}" de
# format, ou o `*` que um f-string vira) ou "algo.yaml".
_LITERAL = re.compile(r"""(["'])([^"'\n]{1,200})\1""")
_DE_DADOS = re.compile(r"_[a-z0-9_{}*]+\.json|[a-z_]+\.yaml")
_FORMATO = re.compile(r"\{[^}]*\}")


def _textos(texto):
    """Os textos entre aspas de um arquivo Python. Pela arvore do `ast`, que
    nao se confunde com aspas dentro de comentario; um f-string vira texto com
    `*` no lugar de cada `{...}`. Arquivo que nao compila cai numa busca por
    aspas."""
    try:
        arvore = ast.parse(texto)
    except (SyntaxError, ValueError):
        return [casado.group(2) for casado in _LITERAL.finditer(texto)]
    achados = []
    for no in ast.walk(arvore):
        if isinstance(no, ast.Constant) and isinstance(no.value, str):
            achados.append(no.value)
        elif isinstance(no, ast.JoinedStr):
            achados.append("".join(p.value if isinstance(p, ast.Constant) and isinstance(p.value, str) else "*"
                                   for p in no.values))
    return achados


def _codigo(raiz):
    """app.py e ponte/**/*.py. Fica de fora o proprio pacote da Base: os
    arquivos dela (_rev.json, segredos.json) nao sao os dados de hoje, e este
    catalogo ja cita todos eles."""
    yield os.path.join(raiz, "app.py")
    pacote = os.path.join(raiz, "ponte")
    for pasta, subpastas, nomes in os.walk(pacote):
        subpastas[:] = sorted(d for d in subpastas
                              if d != "__pycache__" and not (pasta == pacote and d == "base"))
        for nome in sorted(nomes):
            if nome.endswith(".py"):
                yield os.path.join(pasta, nome)


def sem_destino(raiz):
    """Os nomes de arquivo de dados citados no codigo de `raiz` (pc/) que o
    catalogo nao reconhece, em ordem. [] = todo arquivo tem destino."""
    achados = set()
    for caminho in _codigo(raiz):
        try:
            with open(caminho, "r", encoding="utf-8") as arq:
                texto = arq.read()
        except OSError:
            continue
        for literal in _textos(texto):
            if len(literal) <= 200 and _DE_DADOS.fullmatch(literal):
                achados.add(_FORMATO.sub("*", literal))
    return sorted(a for a in achados if por_origem(a) is None)
