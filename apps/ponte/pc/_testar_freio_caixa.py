"""Freio das cabecas e caixa-preta da troca de movimento: python _testar_freio_caixa.py"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import dmx_usb, movimento, seguidor  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


class Porta:
    def __init__(self): self.frames = []; self.break_condition = False
    def write(self, b): self.frames.append(bytes(b))
    def flush(self): pass
    def close(self): pass


GRUPOS = {"cortina": {"bases": [49], "brilho": 0}, "teto": {"bases": [113], "pan": 0, "tilt": 1}}
MODOS = {"lento": {"nome": "Lento", "efeitos": [{"grupo": "teto", "tipo": "circulo", "periodo": 14.0, "raio": 40}]}}
mot = movimento.Movimento(GRUPOS, MODOS)
conferir("canais de cabeca: pan 113 e tilt 114", mot.canais_de_cabeca() == [112, 113], mot.canais_de_cabeca())

print("\n1. Freio")
porta = Porta()
cli = dmx_usb.ClienteUsbDmx("open_dmx", porta="COM3", abrir=lambda: porta, modulador=mot)
cli.parar()
cli.aplicar({113: 0, 114: 0, 49: 255})
cli.aplicar({113: 255, 114: 200, 49: 0})          # salto de cena
pan = [f[113] for f in porta.frames]
conferir("pan nao salta de 0 a 255 num quadro", pan[-1] == 8, pan)
conferir("brilho (nao e cabeca) muda na hora", porta.frames[-1][49] == 0)
for _ in range(40):
    cli.reenviar()
conferir("chega ao alvo em ~1 s de quadros", porta.frames[-1][113] == 255 and porta.frames[-1][114] == 200, porta.frames[-1][113])

print("\n2. Caixa-preta")
resumos = []
porta2 = Porta()
cli2 = dmx_usb.ClienteUsbDmx("open_dmx", porta="COM3", abrir=lambda: porta2, modulador=None)
cli2.parar()
cli2.ao_gravar = resumos.append
cli2.aplicar({49: 255})
cli2.gravar_trecho(0.3, "lento → respiro")
cli2.aplicar({49: 0, 55: 200})
time.sleep(0.35)
cli2.reenviar()
conferir("resumo com o maior salto", resumos and resumos[0]["saltos"][0]["canal"] in (49, 55), resumos)
conferir("rotulo da troca", resumos and resumos[0]["rotulo"] == "lento → respiro")

print("\n3. Seguidor liga a caixa-preta na troca de movimento")
porta3 = Porta()
mot3 = movimento.Movimento(GRUPOS, MODOS)
cli3 = dmx_usb.ClienteUsbDmx("open_dmx", porta="COM3", abrir=lambda: porta3, modulador=mot3)
cli3.parar()
s = seguidor.Seguidor("http://x", cli3, movimento=mot3)
conferir("o seguidor se pendura na caixa-preta", cli3.ao_gravar == s._relatar)
s._aplicar({"versao": 1, "canais": {"49": 255}, "modo": "parado"})
conferir("sem troca ainda: nao grava", cli3._gravando is None)
s._aplicar({"versao": 1, "canais": {"49": 255}, "modo": "lento"})
conferir("troca de movimento: grava", cli3._gravando is not None and cli3._gravando["rotulo"] == "parado → lento")

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
