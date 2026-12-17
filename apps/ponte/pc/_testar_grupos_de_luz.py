"""O config antigo da igreja (sem `paleta`) e a mesa de luz: python _testar_grupos_de_luz.py"""
import copy
import os
import sys

os.environ.setdefault("PONTE_SIMULAR", "1")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import app as ponte  # noqa: E402
from ponte import luz_ajustes, mapa_luz  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


ANTIGO = {"grupos_de_luz": {
    "cortina": {"bases": [49, 65, 81, 97], "brilho": 0, "obturador": 1},
    "teto": {"bases": [113, 129, 145], "pan": 0, "tilt": 1, "obturador": 2},
    "outro": {"bases": [200], "brilho": 0},
}}
# Uma cena azul: cortina com brilho cheio e azul; teto azul.
LOOK = {49: 255, 49 + 6: 255, 113 + 2: 255, 113 + 5: 255}

print("\n1. Config antigo, sem completar: o defeito de 06/12")
cru = {g["id"]: g for g in luz_ajustes.ler(LOOK, copy.deepcopy(ANTIGO)["grupos_de_luz"])}
conferir("teto apagado", cru["teto"]["intensidade"] == 0, cru["teto"])
conferir("cortina sem cor (branca)", cru["cortina"]["cor"] is None, cru["cortina"])

print("\n2. Completado pelo patch da igreja")
# A mesma ordem do carregar_config: completar e depois por no mapa v3.
conf = mapa_luz.adaptar_config(ponte.completar_grupos_de_luz(copy.deepcopy(ANTIGO)))
g = conf["grupos_de_luz"]
conferir("teto ganhou a paleta", g["teto"].get("paleta") == [6, 7, 8, 9], g["teto"])
conferir("cortina ganhou a paleta", g["cortina"].get("paleta") == [4, 5, 6, 7, 8], g["cortina"])
conferir("cada cabeca com o endereco dela", g["teto"]["bases"] == [113, 129, 145, 161, 177, 193])
conferir("grupo que o exemplo nao conhece fica igual", g["outro"] == ANTIGO["grupos_de_luz"]["outro"])
lido = {x["id"]: x for x in luz_ajustes.ler(mapa_luz.traduzir(LOOK), g)}
conferir("teto aceso e azul", lido["teto"]["intensidade"] > 0 and lido["teto"]["cor"] == "#0000ff", lido["teto"])
conferir("cortina azul", lido["cortina"]["cor"] == "#0000ff", lido["cortina"])

print("\n3. Nunca troca o que o PC tem")
proprio = copy.deepcopy(ANTIGO)
proprio["grupos_de_luz"]["teto"]["paleta"] = [6, 7, 8]
proprio["grupos_de_luz"]["teto"]["bases"] = [113, 129, 145, 161, 177, 193]
proprio["grupos_de_luz"]["cortina"]["bases"] = [1, 2]
c = ponte.completar_grupos_de_luz(proprio)["grupos_de_luz"]
conferir("paleta do PC fica", c["teto"]["paleta"] == [6, 7, 8])
conferir("enderecos diferentes: nao completa", "paleta" not in c["cortina"], c["cortina"])
conferir("sem grupos_de_luz: nada", ponte.completar_grupos_de_luz({}) == {})

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
