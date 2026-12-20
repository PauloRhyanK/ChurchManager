"""Testes da impressao da versao e da atualizacao com o tocador do teatro aberto.

    python _testar_versao.py

20/12/2026: com o tocador do teatro aberto, o Chrome trava o cache do perfil
(_navegador_tocador). A versao lia esses arquivos: o "Reabrir a Ponte" caia
na subida e o "Atualizar agora" falhava, e o aviso de atualizacao nao sumia.
"""
import os
import stat
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import atualizar, versao  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def escrever(raiz, relativo, conteudo=b"x"):
    caminho = os.path.join(raiz, *relativo.split("/"))
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    with open(caminho, "wb") as arq:
        arq.write(conteudo)
    return caminho


def travar(caminho):
    os.chmod(caminho, 0)


raiz = tempfile.mkdtemp()
escrever(raiz, "app.py", b"print('velho')\n")
escrever(raiz, "requirements.txt", b"flask\n")
escrever(raiz, "ponte/__init__.py", b"")
travado = escrever(raiz, "_navegador_tocador/Default/Cache/Cache_Data/data_0", b"cache")
travar(travado)
agenda = escrever(raiz, "navegador-agenda/Default/Preferences", b"{}")
travar(agenda)
lidos_de_verdade = os.access(travado, os.R_OK)   # root le mesmo sem permissao

print("== o perfil do navegador nao e do projeto")
lista = versao.listar(raiz)
conferir("_navegador_tocador fica fora da lista", not any(r.startswith("_navegador_tocador/") for r in lista), lista)
conferir("navegador-agenda fica fora da lista", not any(r.startswith("navegador-agenda/") for r in lista), lista)
conferir("e o projeto continua na lista", "app.py" in lista and "ponte/__init__.py" in lista, lista)
conferir("outro perfil de navegador também fica fora", not versao.e_do_projeto("_navegador_outro/x") and not versao.e_do_projeto("navegador-x/y"))

print("\n== arquivo do projeto travado nao derruba")
outro = escrever(raiz, "ponte/travado.py", b"x = 1\n")
travar(outro)
try:
    v = versao.calcular(raiz)
    erro = None
except OSError as e:
    v, erro = None, e
conferir("calcular com um arquivo ilegível não levanta erro", erro is None and v and len(v) == 12, erro)
try:
    imp = versao.impressoes(raiz)
    erro = None
except OSError as e:
    imp, erro = {}, e
conferir("impressoes pula o ilegível", erro is None and "app.py" in imp and (lidos_de_verdade or "ponte/travado.py" not in imp), erro)
os.chmod(outro, stat.S_IRUSR | stat.S_IWUSR)
os.remove(outro)

print("\n== Atualizar agora com o tocador aberto")
novo = {"ponte-do-culto/app.py": b"print('novo')\n", "ponte-do-culto/requirements.txt": b"flask\n",
        "ponte-do-culto/ponte/__init__.py": b""}
atualizar._baixar = lambda endereco, timeout=60.0: {k[len(atualizar.PREFIXO):]: v for k, v in novo.items()}
try:
    r = atualizar.aplicar("http://web", raiz, instalar_dependencias=False)
    erro = None
except Exception as e:
    r, erro = None, e
conferir("a atualização termina com o cache do Chrome travado", erro is None, repr(erro))
conferir("e o arquivo novo entrou", open(os.path.join(raiz, "app.py"), "rb").read() == b"print('novo')\n")
web = {"app.py": versao.impressao(os.path.join(raiz, "app.py"))}
conferir("depois dela não falta nada (o aviso some)", versao.diferentes(raiz, web) == [])
conferir("o perfil do navegador continua lá", os.path.exists(travado))

for caminho in (travado, agenda):
    os.chmod(caminho, stat.S_IRUSR | stat.S_IWUSR)

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
