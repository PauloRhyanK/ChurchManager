"""Calibracao simples (19/12/2026): o par em uso acende em branco para a
pessoa ver o feixe, o anterior volta ao que tinha, terminar apaga o que foi
aceso, nada na faixa do estrobo; uma marca dada sem querer se desfaz.

    python _testar_calibrar_acende.py
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import calibracao as cal, trajetos   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:200] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


quadro = {113: 128, 115: 128, 193: 128, 195: 128, 49: 200}     # cena escura nas moveis


def aplicar(canais):
    quadro.update({int(c): int(v) for c, v in canais.items()})


ACENDE = {5: 255, 6: 255, 7: 255, 8: 255, 9: 255}
s = cal.Sessao({"aplicar": aplicar, "quadro_atual": lambda: {c: v for c, v in quadro.items() if v},
                "parar_movimento": lambda: None, "bloqueio": lambda: None, "origem": lambda: "simulado",
                "enderecos": lambda: [{"endereco": b, "pan": 0, "tilt": 2, "acender": {**ACENDE, 4: 200}} for b in (113, 193, 129)],
                "anotar": lambda *a: None})
s.iniciar({c: True for c in cal.CONFIRMACOES}, {"pan": [64, 192], "tilt": [64, 192]})
s.acender([113, 193])
conferir("o par acende: obturador aberto e branco", all(quadro.get(b + r) == 255 for b in (113, 193) for r in ACENDE), quadro)
conferir("valor da faixa do estrobo nunca sai", quadro.get(117) is None and quadro.get(197) is None, quadro)
conferir("as outras móveis ficam como estavam", quadro.get(129 + 5) is None)
s.mover_juntos([129], 4, 0)
conferir("outro par: este acende e o anterior volta (apaga)", quadro[129 + 5] == 255 and quadro[113 + 5] == 0 and quadro[193 + 9] == 0
         and quadro[129] == 132, quadro)
s.terminar("teste")
conferir("terminar apaga o que foi aceso e devolve a cena", all(quadro.get(129 + r) == 0 for r in ACENDE) and quadro[129] == 0 and quadro[49] == 200, quadro)

print("marca dada sem querer")
m = trajetos.Marcas(os.path.join(tempfile.mkdtemp(), "_marcas_palco.json"))
for k in ("centro", "esquerda", "direita"):
    m.marcar("p1", k, 100, 100)
m.desmarcar("p1", "esquerda")
conferir("desmarcar tira só aquela", sorted(m.retrato()["p1"]) == ["centro", "direita"], m.retrato())
conferir("e o par deixa de estar pronto", not m.pronta("p1"))

js = open(os.path.join(AQUI, "calibrar-palco.js"), encoding="utf-8").read()
for marca in ("pedir('acender'", "'desmarcar'", "touch-action:manipulation", "onpointerdown", "Refazer "):
    conferir("calibrar-palco.js: " + marca, marca in js)

print("\nFALHAS:", len(FALHAS))
sys.exit(1 if FALHAS else 0)
