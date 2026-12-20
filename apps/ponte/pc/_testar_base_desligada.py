"""`base: desligada` tira a Base do PC e deixa o registro (Alicerce, passo A).
Sem equipamento:

    python _testar_base_desligada.py
"""

import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())
os.environ["PONTE_BASE"] = "desligada"

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


import app as ponte   # noqa: E402
ponte._config = ponte.carregar_config()
ponte._carregar_maquina()
ponte._ligar_registro()
ponte._ligar_base(lacos=False)

conferir("maquina sabe que a Base esta desligada", ponte._maquina["base"] is False)
conferir("sem Base", ponte._base is None and ponte._importador is None)
conferir("sem pasta base", not os.path.exists(os.path.join(ponte.DADOS, "base")))
conferir("estado diz desligada", ponte.app.test_client().get("/api/base/estado").get_json() == {"ligada": False})
conferir("copia diz desligada", ponte.app.test_client().get("/api/base/desde?rev=0").status_code == 404)
linhas = [json.loads(l) for l in open(ponte._registro.caminho_de_hoje(), encoding="utf-8")]
conferir("registro continua", any(l["o_que"] == "partida" for l in linhas))

for valor, esperado in (("ligada", True), ("false", False), ("Desligada", False), ("sim", True)):
    os.environ["PONTE_BASE"] = valor
    ponte._carregar_maquina()
    conferir("PONTE_BASE={} -> {}".format(valor, esperado), ponte._maquina["base"] is esperado)

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
