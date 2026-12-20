"""A Base da igreja refaz o config de hoje (Alicerce, passo A). Sem equipamento:

    python _testar_base_conferir.py
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())

from ponte.base import Base                         # noqa: E402
from ponte.base import conferir as conf             # noqa: E402
from ponte.base import importar as imp              # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("\n== comparar")
conferir("comparar devolve so caminhos",
         conf.comparar({"a": {"b": 1, "c": [1]}, "s": "x"}, {"a": {"b": 2, "c": [1]}, "t": 1}) == ["a.b", "s", "t"])
conferir("iguais, lista vazia", conf.comparar({"a": 1}, {"a": 1}) == [])
conferir("tipo diferente conta", conf.comparar({"a": 1}, {"a": 1.0}) == ["a"])

print("\n== como_config")
import app   # noqa: E402  sobe em simulacao, com o config.exemplo.yaml
raiz = tempfile.mkdtemp()
base = Base(os.path.join(raiz, "base"))
imp.Importador(base, app.DADOS, caminhos={"config.yaml": app.CAMINHO_CONFIG}).importar_tudo()
igual = conf.comparar(app.carregar_config(), conf.como_config(base, app._derivar_config))
conferir("a Base gera o mesmo config do exemplo", igual == [], igual[:10])
conferir("o config da Base nao tem a senha do OBS", "senha" not in (base.ler("config").get("obs") or {}))
base.mudar("config", ["servidor", "porta"], 9999, {"pessoa": "teste"})
diferente = conf.comparar(app.carregar_config(), conf.como_config(base, app._derivar_config))
conferir("mudanca na Base aparece na comparacao", diferente == ["servidor.porta"], diferente)
conferir("derivar nao mexe no que recebe", (lambda lido: (app._derivar_config(lido, {}, None), lido)[1])({"a": 1}) == {"a": 1})

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
