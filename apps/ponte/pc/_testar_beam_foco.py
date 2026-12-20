"""Foco do beam (19/12/2026): o canal escolhido leva so o valor do foco.

    python _testar_beam_foco.py
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import beam   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:160] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


relogio = {"t": 1000.0}
motor = beam.MotorBeam(relogio=lambda: relogio["t"])
caminho = os.path.join(tempfile.mkdtemp(), "_beam.json")
ctl = beam.Controle(caminho, motor, relogio=lambda: relogio["t"])
ctl.ligar(True)
ctl.d["lados"] = None
ctl._ler_lados({"esquerda": 40, "direita": 200, "alto": 60, "baixo": 200})


def quadro(passos=60):
    s = None
    for _ in range(passos):
        relogio["t"] += 0.1
        s = motor.canais()
    return s


ctl.mudar({"pan": 120, "tilt": 120, "forca": 80}, aberto=True)
s = quadro()
conferir("sem foco: como antes (os dois dimmers juntos, 215 em zero)",
         s[beam.OBTURADOR] == beam.ABERTO and s[beam.DIMMER] == s[beam.DIMMER2] == 204 and s[beam._NULO] == 0, s[:9])
ctl.focar(8, 90)
s = quadro(3)
conferir("foco no 217: ele leva só o foco", s[beam.DIMMER2] == 90 and s[beam.DIMMER] == 204, s[:9])
ctl.focar(6, 30)
s = quadro(3)
conferir("foco no 215: o 217 volta a ser dimmer", s[beam._NULO] == 30 and s[beam.DIMMER2] == 204, s[:9])
ctl.fechar()
s = quadro(10)
conferir("fechado, o foco continua no lugar", s[beam.OBTURADOR] == 0 and s[beam._NULO] == 30, s[:9])
for ruim in (1, 2, 13, 14, 15, 99):
    try:
        ctl.focar(ruim, 200)
        recusou = False
    except beam.ErroBeam:
        recusou = True
    conferir("canal {} (209+{}) nunca vira foco".format(209 + ruim, ruim), recusou)
ctl.focar(None, None)
s = quadro(3)
conferir("sem ajuste: some do fio", "foco" not in ctl.para_o_fio() and s[beam._NULO] == 0)
ctl.focar(8, 300)
conferir("valor limitado a 255", ctl.para_o_fio()["foco"] == {"indice": 8, "valor": 255})
ctl2 = beam.Controle(caminho, None)
conferir("o foco fica gravado", ctl2.d["foco"] == {"indice": 8, "valor": 255}, ctl2.d.get("foco"))

print("\nFALHAS:", len(FALHAS))
sys.exit(1 if FALHAS else 0)
