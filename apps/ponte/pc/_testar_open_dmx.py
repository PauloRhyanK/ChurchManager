"""Testes do protocolo open_dmx (SL3000 da Sour Light). Rodam sem a interface:

    python _testar_open_dmx.py

A porta serial e de mentira (passada por abrir=): anota cada break e cada
escrita, para conferir o que iria para o fio.
"""

import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import dmx_usb, luzes  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


class PortaFalsa:
    """Anota a sequencia do fio: ('break', True/False) e ('write', bytes).
    Cada write e feito em pedacos, com uma pausa no meio, para que duas
    threads sem trava se intercalariam."""

    def __init__(self):
        self.eventos = []
        self.tempos = []          # ("break"|"flush", monotonic): a folga entre quadros
        self._tr = threading.Lock()
        self._break = False

    @property
    def break_condition(self):
        return self._break

    @break_condition.setter
    def break_condition(self, valor):
        self._break = valor
        with self._tr:
            self.eventos.append(("break", bool(valor)))
            if valor:
                self.tempos.append(("break", time.monotonic()))

    def write(self, dados):
        meio = len(dados) // 2
        with self._tr:
            self.eventos.append(("parte", bytes(dados[:meio])))
        time.sleep(0.001)
        with self._tr:
            self.eventos.append(("parte", bytes(dados[meio:])))
        return len(dados)

    def flush(self):
        with self._tr:
            self.eventos.append(("flush", None))
            self.tempos.append(("flush", time.monotonic()))

    def close(self):
        pass

    def quadros(self):
        """Junta as partes entre um flush e outro: cada um e um quadro."""
        with self._tr:
            evs = list(self.eventos)
        saida, atual = [], b""
        for tipo, dado in evs:
            if tipo == "parte":
                atual += dado
            elif tipo == "flush":
                saida.append(atual)
                atual = b""
        return saida


class ModuladorFalso:
    def __init__(self):
        self.ligado = True

    def ativo(self):
        return self.ligado

    def aplicar(self, quadro, t):
        quadro[9] = 77        # canal 10
        return quadro


def cliente(modulador=None, protocolo="open_dmx"):
    porta = PortaFalsa()
    c = dmx_usb.ClienteUsbDmx(protocolo, porta="COM3", abrir=lambda: porta, modulador=modulador)
    c.parar()          # o laco de reenvio nao atrapalha a contagem; o teste manda
    return c, porta


print("\n1. Cada quadro: break, start code 0, 512 canais")
c, porta = cliente()
c.aplicar({1: 255, 512: 9})
c.reenviar()
qs = porta.quadros()
conferir("dois quadros escritos", len(qs) == 2, len(qs))
conferir("cada quadro tem 513 bytes", all(len(q) == 513 for q in qs), [len(q) for q in qs])
conferir("cada quadro comeca com 0 (start code)", all(q[0] == 0 for q in qs))
conferir("canal 1 e 512 no lugar certo", qs[-1][1] == 255 and qs[-1][512] == 9)
seq = [e[0] if e[0] != "break" else ("break_on" if e[1] else "break_off") for e in porta.eventos]
blocos = " ".join(seq).split("flush")
conferir("break antes de cada quadro", all(b.strip().startswith("break_on break_off parte") for b in blocos if b.strip()), blocos)

print("\n2. Reenvio de 1/30 s")
conferir("intervalo do open_dmx e 1/30 s", abs(c._reenvio - 1.0 / 30.0) < 1e-9, c._reenvio)
c2 = dmx_usb.ClienteUsbDmx("open_dmx", porta="COM3", reenvio_segundos=5, abrir=lambda: PortaFalsa())
c2.parar()
conferir("ignora reenvio_segundos do config", abs(c2._reenvio - 1.0 / 30.0) < 1e-9, c2._reenvio)
porta3 = PortaFalsa()
c3 = dmx_usb.ClienteUsbDmx("open_dmx", porta="COM3", abrir=lambda: porta3)
time.sleep(0.5)
c3.parar()
n = len(porta3.quadros())
conferir("o laco reenvia sozinho (~15 em 0,5 s)", 8 <= n <= 20, n)

print("\n3. O modulador sai no fio, mas nao muda o quadro guardado")
mod = ModuladorFalso()
c, porta = cliente(modulador=mod)
c.aplicar({10: 5})
conferir("na saida, canal 10 = 77", porta.quadros()[-1][10] == 77, porta.quadros()[-1][10])
conferir("no quadro guardado, canal 10 = 5", c._quadro[9] == 5, c._quadro[9])
mod.ligado = False
c.reenviar()
conferir("modulador parado: volta a cena (5)", porta.quadros()[-1][10] == 5, porta.quadros()[-1][10])

print("\n4. Varias threads ao mesmo tempo nao misturam escritas")
c, porta = cliente()
threads = [threading.Thread(target=c.aplicar, args=({1: i},)) for i in range(1, 21)]
for t in threads:
    t.start()
for t in threads:
    t.join()
qs = porta.quadros()
conferir("20 quadros inteiros", len(qs) == 20 and all(len(q) == 513 and q[0] == 0 for q in qs), [len(q) for q in qs])
seq = [e[0] for e in porta.eventos]
padrao = ["break", "break", "parte", "parte", "flush"]
ok = len(seq) == 5 * 20 and all(seq[i:i + 5] == padrao for i in range(0, len(seq), 5))
conferir("sequencia break/escrita/flush nunca intercalada", ok)

print("\n4b. Folga entre quadros (a luz do teatro piscava, 13/12/2026)")
# O flush() do FTDI volta antes de os ultimos bytes sairem do chip. Um break
# logo em seguida corta o quadro anterior no meio: os refletores do fim do
# universo (o teto) recebem lixo. No fade do teatro o seguidor chama aplicar()
# 4 vezes por segundo, e cada aplicar mandava um quadro extra colado no outro.
c, porta = cliente()
for i in range(8):
    c.aplicar({1: i * 30})
folgas = []
ultimo_flush = None
for tipo, t in porta.tempos:
    if tipo == "flush":
        ultimo_flush = t
    elif ultimo_flush is not None:
        folgas.append((t - ultimo_flush) * 1000)
conferir("nenhum break colado no quadro anterior (folga >= {} ms)".format(int(dmx_usb.FOLGA_ENTRE_QUADROS * 1000)),
         folgas and min(folgas) >= dmx_usb.FOLGA_ENTRE_QUADROS * 1000 - 0.5, [round(f, 1) for f in folgas])
conferir("e o ultimo quadro sai com o valor pedido", porta.quadros()[-1][1] == 210, porta.quadros()[-1][1])

print("\n5. descrever()")
c, _ = cliente()
conferir("open_dmx nao diz NAO VALIDADO", "NÃO VALIDADO" not in c.descrever(), c.descrever())
c, _ = cliente(protocolo="enttec_pro")
conferir("enttec_pro continua dizendo NAO VALIDADO", "NÃO VALIDADO" in c.descrever(), c.descrever())

print("\n6. luzes.montar() entrega o modulador ao usb_dmx")
mod = ModuladorFalso()
cli = luzes.montar({"driver": "usb_dmx", "protocolo": "open_dmx", "porta": "COM3", "teste_usb_dmx": True}, modulador=mod)
cli.parar()
conferir("o cliente recebeu o modulador", getattr(cli, "_modulador", None) is mod)
try:
    luzes.montar({"driver": "usb_dmx", "protocolo": "open_dmx", "porta": "COM3"})
    conferir("sem teste_usb_dmx continua recusando", False)
except luzes.ErroLuzes:
    conferir("sem teste_usb_dmx continua recusando", True)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
