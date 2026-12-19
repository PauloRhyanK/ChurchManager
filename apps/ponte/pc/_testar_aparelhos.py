"""O cadastro de aparelhos (ponte/aparelhos_*): catalogo, mapa, ativacao. Offline."""

import os
import sys

os.environ["PONTE_SIMULAR"] = "1"
RAIZ = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, RAIZ)

falhas = 0


def confere(nome, ok, detalhe=""):
    global falhas
    print(("  ok    " if ok else "  FALHA ") + nome + ("" if ok else "  -> " + str(detalhe)[:300]))
    falhas += 0 if ok else 1


print("[1] catalogo")
from ponte.aparelhos_catalogo import FUNCOES_CAMERA, FUNCOES_LUZ, MODELOS, SEMPRE_ZERO_POR_NATUREZA  # noqa: E402

st = MODELOS["st-710"]["modos"]
confere("st-710 14CH tem 14 canais", len(st["14CH"]) == 14, len(st["14CH"]))
ob = st["14CH"][5]
confere("st-710 14CH +5 e o obturador aberto em 255, estrobo 135-239 proibido",
        ob["funcao"] == "obturador" and ob["aberto"] == 255 and ob["proibido"] == [[135, 239]], ob)
confere("st-710 9CH tem 9 canais e obturador proibido 140-250",
        len(st["9CH"]) == 9 and st["9CH"][2]["proibido"] == [[140, 250]], st["9CH"][2])
confere("sog-1465 9CH: +5 a +8 sem uso",
        [c["funcao"] for c in MODELOS["sog-1465"]["modos"]["9CH"]][5:] == ["sem_uso"] * 4)
confere("sog-1465 e conferido", MODELOS["sog-1465"]["confianca"] == "conferido")
h = MODELOS["sog-h200rgb"]["modos"]["16CH"]
confere("sog-h200rgb 16CH: 4 cores e 12 a_medir sem rotulo",
        len(h) == 16 and [c["funcao"] for c in h][4:] == ["a_medir"] * 12 and not any("rotulo" in c for c in h[4:]))
confere("sog-h200rgb a_medir", MODELOS["sog-h200rgb"]["confianca"] == "a_medir")
hb = MODELOS["hb-230-7r"]
confere("hb-230-7r 20CH e motor beam", len(hb["modos"]["20CH"]) == 20 and hb["motor"] == "beam")
confere("hb-230-7r 16CH sao os 16 primeiros do 20CH", hb["modos"]["16CH"] == hb["modos"]["20CH"][:16])
confere("pls-propar 9CH", len(MODELOS["pls-propar"]["modos"]["9CH"]) == 9)
confere("modelos protegidos, ids esperados",
        set(MODELOS) == {"sog-h200rgb", "sog-1465", "st-710", "hb-230-7r", "pls-propar", "ptz-4k-conference",
                         "camera-generica"} and all(m["protegido"] is True for m in MODELOS.values()))
fora = [(i, c["funcao"]) for i, m in MODELOS.items() if m["categoria"] == "luz"
        for modo in m["modos"].values() for c in modo if c["funcao"] not in FUNCOES_LUZ]
confere("toda funcao de luz esta em FUNCOES_LUZ", not fora, fora)
faixas = [f for m in MODELOS.values() for modo in (m.get("modos") or {}).values()
          for c in modo for f in c.get("proibido", [])]
confere("toda faixa proibida esta em 0..255", faixas and all(0 <= a <= b <= 255 for a, b in faixas), faixas)
confere("sempre-zero por natureza",
        SEMPRE_ZERO_POR_NATUREZA == {"reset", "lampada", "macro", "programa", "vel_programa", "modo", "sem_uso",
                                     "gravar_preset"})
confere("funcoes de camera", {"zoom", "chamar_preset", "gravar_preset"} <= set(FUNCOES_CAMERA))
ptz = MODELOS["ptz-4k-conference"]
confere("ptz: 128 presets, sem modos, onvif",
        ptz["recursos"]["presets"] == 128 and "modos" not in ptz and ptz["protocolo"] == "onvif"
        and ptz["ligacao"] == ["sdi", "rede"], ptz)
from ponte import mapa_luz  # noqa: E402
for g, modelo, modo in (("cortina", "pls-propar", "9CH"), ("teto", "st-710", "14CH"), ("barra", "sog-1465", "9CH"),
                        ("frente", "sog-h200rgb", "16CH")):
    r = tuple(c["rotulo"] for c in MODELOS[modelo]["modos"][modo] if "rotulo" in c)
    confere("rotulos de " + modelo + " = mapa_luz.ROTULOS[" + g + "]", r == mapa_luz.ROTULOS[g], r)
confere("camera-generica sem modos", "modos" not in MODELOS["camera-generica"])

sys.exit(1 if falhas else 0)
