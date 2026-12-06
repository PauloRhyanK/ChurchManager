"""Luz 06/12/2026: somar movimentos e trocar sem piscar. python _testar_luz_somar.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import movimento, seguidor  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


GRUPOS = {"cortina": {"bases": [49, 65], "brilho": 0}, "teto": {"bases": [113], "pan": 0, "tilt": 1}}
MODOS = {"respiro": {"nome": "Respiro", "efeitos": [{"grupo": "cortina", "tipo": "respirar", "periodo": 5.0, "minimo": 0.5}]},
         "lento": {"nome": "Lento", "efeitos": [{"grupo": "teto", "tipo": "circulo", "periodo": 14.0, "raio": 40}]},
         "estrobo": {"nome": "Estrobo", "perigoso": True, "efeitos": []}}
m = movimento.Movimento(GRUPOS, MODOS)

print("\n1. Somar")
conferir("lento+respiro aceito", m.escolher("lento+respiro") == "lento+respiro")
q = bytearray(512)
q[48] = 255; q[112] = 128; q[113] = 128
saida = m.aplicar(bytearray(q), 2.0)
conferir("os dois mexem: cortina respira e teto anda", saida[48] != 255 and (saida[112], saida[113]) != (128, 128), (saida[48], saida[112], saida[113]))
conferir("repetido vira um so", m.escolher("lento+lento") == "lento")
for ruim in ("lento+estrobo", "lento+naoexiste"):
    try:
        m.escolher(ruim)
        conferir(ruim + " recusado", False)
    except movimento.ErroMovimento:
        conferir(ruim + " recusado", True)
conferir("estrobo numa soma conta como perigoso", m.e_perigoso("lento+estrobo") and not m.e_perigoso("lento+respiro"))

print("\n2. PC do som: trocar so o movimento nao reaplica a cena")


class Cliente:
    def __init__(self):
        self.aplicados = []

    def aplicar(self, quadro):
        self.aplicados.append(dict(quadro))


cli = Cliente()
mov = movimento.Movimento(GRUPOS, MODOS)
s = seguidor.Seguidor("http://x", cli, movimento=mov)
cena = {"versao": 7, "canais": {"49": 255}, "modo": "parado"}
s._aplicar(cena)
conferir("cena nova aplica uma vez", len(cli.aplicados) == 1)
s._aplicar(dict(cena, modo="lento"))
conferir("so o movimento mudou: nao reaplica a cena", len(cli.aplicados) == 1 and mov.atual() == "lento", (len(cli.aplicados), mov.atual()))
s._aplicar(dict(cena, modo="lento+respiro"))
conferir("somado tambem passa", mov.atual() == "lento+respiro" and len(cli.aplicados) == 1)
s._aplicar({"versao": 8, "canais": {"49": 100}, "modo": "respiro"})
conferir("cena nova: aplica e o movimento ja esta trocado", len(cli.aplicados) == 2 and mov.atual() == "respiro")

print("\n3. O PC do som se apresenta com a versao (o painel avisa se estiver atrasado)")
import urllib.request  # noqa: E402
vistos = []


class Resp:
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def read(self): return b'{"versao": 1, "canais": {}, "modo": "parado"}'


_abrir = urllib.request.urlopen
urllib.request.urlopen = lambda req, timeout=None: (vistos.append(dict(req.header_items())) or Resp())
s2 = seguidor.Seguidor("http://x", Cliente(), movimento=movimento.Movimento(GRUPOS, MODOS))
s2.apresentar = lambda: {"X-Ponte-Maquina": "PC do som", "X-Ponte-Papel": "som", "X-Ponte-Versao": "abc123"}
s2._buscar()
urllib.request.urlopen = _abrir
cab = {k.lower(): v for k, v in vistos[0].items()}
conferir("manda nome, papel e versao", cab.get("x-ponte-versao") == "abc123" and cab.get("x-ponte-papel") == "som", cab)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
