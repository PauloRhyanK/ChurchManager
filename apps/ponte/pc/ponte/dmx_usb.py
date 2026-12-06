"""Interface USB-DMX (SL3000 da Sour Light e parecidas).

Desde 06/12/2026 a luz da igreja sai pela SL3000, ligada no USB do PC do som
(protocolo open_dmx, abaixo). Ela NAO e Sunlite/SIUDI: e um conversor FTDI
FT232R (VID 0403, PID 6001), e quem gera o sinal DMX e o proprio PC.
A volta para a Lumikit continua sendo trocar luzes.driver para artnet/agente
e reabrir a Ponte (docs/LUZ-USB-DMX.md).

Protocolos aqui:
  arquivo     ENSAIO: grava cada quadro num arquivo; nao fala com hardware.
  enttec_pro  candidato generico (Enttec DMX USB Pro e clones FTDI com o
              mesmo protocolo: label 6). Precisa do pyserial. NAO VALIDADO.
  open_dmx    o da SL3000, testado na luz em 06/12/2026 (FTDI FT232R):
              Open DMX cru pela serial, 250000 baud 8N2, break +
              mark-after-break, start code 0, 512 canais, reenviado ~30 vezes
              por segundo. Precisa do pyserial (requirements-usb-dmx.txt).
Mesma interface dos outros drivers: aplicar(canais), reenviar(),
descrever(). Reenvia o quadro inteiro de tempos em tempos.
"""

import json
import os
import threading
import time

PROTOCOLOS = ("arquivo", "enttec_pro", "open_dmx")

# open_dmx — VALIDADO NA LUZ em 06/12/2026, PC do som, SL3000 da Sour Light
# (chip FTDI FT232R, VID 0403 PID 6001, COM3). A SL3000 e um conversor
# USB-serial "burro": quem gera o sinal DMX e o PC. 250000 baud, 8N2, break +
# mark-after-break, start code 0, 512 canais. A D1 acendeu vermelha no teste.
# O quadro precisa ser repetido SEM PARAR (sem fluxo, os refletores perdem o
# sinal), entao neste protocolo o reenvio e sempre de mesa: ~30 por segundo.
INTERVALO_OPEN_DMX = 1.0 / 30.0


class ErroUsbDmx(Exception):
    pass


def _quadro(canais):
    dados = bytearray(512)
    for c, v in (canais or {}).items():
        try:
            c, v = int(c), int(v)
        except (TypeError, ValueError):
            continue
        if 1 <= c <= 512:
            dados[c - 1] = max(0, min(255, v))
    return bytes(dados)


def pacote_enttec_pro(quadro):
    """Label 6 (Output Only Send DMX): 0x7E, 6, tamanho (LSB, MSB), start code 0, 512 canais, 0xE7."""
    corpo = b"\x00" + quadro
    return b"\x7e\x06" + bytes([len(corpo) & 0xFF, len(corpo) >> 8]) + corpo + b"\xe7"


class ClienteUsbDmx:
    def __init__(self, protocolo, porta=None, arquivo=None, reenvio_segundos=0.5, abrir=None,
                 modulador=None):
        if protocolo not in PROTOCOLOS:
            raise ErroUsbDmx("protocolo USB-DMX desconhecido: {} (conhecidos: {})".format(protocolo, ", ".join(PROTOCOLOS)))
        self.protocolo = protocolo
        self._porta = porta
        self._arquivo = arquivo
        self._reenvio = max(0.05, float(reenvio_segundos))
        if protocolo == "open_dmx":
            self._reenvio = INTERVALO_OPEN_DMX
        # Movimento: igual ao ClienteArtNet, calculado numa COPIA na hora de
        # enviar, nunca gravado no quadro base ("parado" devolve a cena).
        self._modulador = modulador
        self._nascimento = time.monotonic()
        # Uma escrita serial por vez: o laco e o aplicar() rodam em threads
        # diferentes, e dois quadros intercalados viram lixo no fio.
        self._envio = threading.Lock()
        self._quadro = bytes(512)
        self._tranca = threading.Lock()
        self._serial = None
        self._erro = None
        self._enviados = 0
        self._abrir = abrir            # para teste: funcao que devolve um objeto com write()
        self._parar = threading.Event()
        threading.Thread(target=self._laco, daemon=True).start()

    def _conectar(self):
        if self.protocolo == "arquivo":
            return None
        if self._serial is not None:
            return self._serial
        if self._abrir is not None:
            self._serial = self._abrir()
            return self._serial
        try:
            import serial   # pyserial: opcional, so para este adaptador
        except ImportError:
            raise ErroUsbDmx("falta o pyserial neste PC para a interface USB-DMX")
        if not self._porta:
            raise ErroUsbDmx("luzes.porta vazia (ex.: COM3)")
        if self.protocolo == "open_dmx":
            self._serial = serial.Serial(self._porta, baudrate=250000, bytesize=8,
                                         parity="N", stopbits=2, timeout=1, write_timeout=1)
        else:
            self._serial = serial.Serial(self._porta, baudrate=57600, timeout=1)
        return self._serial

    def _enviar(self):
        with self._envio:
            self._enviar_travado()

    def _enviar_travado(self):
        with self._tranca:
            quadro = self._quadro
        try:
            if self._modulador is not None and self._modulador.ativo():
                quadro = bytes(self._modulador.aplicar(
                    bytearray(quadro), time.monotonic() - self._nascimento))
            if self.protocolo == "arquivo":
                if self._arquivo:
                    with open(self._arquivo, "w", encoding="utf-8") as arq:
                        json.dump({"em": time.time(), "canais": {i + 1: v for i, v in enumerate(quadro) if v}}, arq)
            elif self.protocolo == "open_dmx":
                porta = self._conectar()
                porta.break_condition = True
                time.sleep(0.0002)          # break (minimo 88 us)
                porta.break_condition = False
                time.sleep(0.00002)         # mark after break
                porta.write(b"\x00" + quadro)
                porta.flush()
            else:
                self._conectar().write(pacote_enttec_pro(quadro))
            self._enviados += 1
            self._erro = None
        except Exception as erro:
            self._erro = str(erro)[:160]
            try:
                if self._serial is not None:
                    self._serial.close()
            except Exception:
                pass
            self._serial = None

    def _laco(self):
        while not self._parar.wait(self._reenvio):
            self._enviar()

    def aplicar(self, canais):
        """Como os outros drivers: so os canais pedidos mudam; o resto fica.
        (Cena inteira chega com os 512 canais, e entao substitui tudo.)"""
        novo = bytearray(self._quadro)
        for c, v in (canais or {}).items():
            try:
                c, v = int(c), int(v)
            except (TypeError, ValueError):
                continue
            if 1 <= c <= 512:
                novo[c - 1] = max(0, min(255, v))
        with self._tranca:
            self._quadro = bytes(novo)
        self._enviar()

    def reenviar(self):
        self._enviar()

    def parar(self):
        self._parar.set()

    def descrever(self):
        return "USB-DMX ({}{}){}; {}".format(
            self.protocolo, ", " + self._porta if self._porta else "",
            "" if self.protocolo == "open_dmx" else " — NÃO VALIDADO",
            "erro: " + self._erro if self._erro else "{} quadros enviados".format(self._enviados))
