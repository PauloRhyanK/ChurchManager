"""Interface USB-DMX (SL3000 e parecidas): ADAPTADOR AINDA NAO VALIDADO.

Spec §2/§5.5: a SL3000 foi comprada e ainda sera instalada. A Lumikit por
Art-Net continua sendo a luz do culto. Este adaptador so existe para a
subetapa isolada de teste, FORA de culto, com volta garantida a Lumikit
(trocar luzes.driver de volta para artnet/agente e reabrir a Ponte).

O protocolo da SL3000 NAO foi identificado. Pesquisa de 29/11/2026: nao ha
documentacao publica; a familia Nicolaudie/Sunlite usa um protocolo USB
proprio (o OLA tem uma implementacao, "SIUDI") e exige o quadro inteiro
reenviado o tempo todo, senao entra em espera. Antes de escrever o protocolo
real, conferir no Gerenciador de Dispositivos do Windows o VID/PID e o
driver (docs/LUZ-USB-DMX.md).

Protocolos aqui:
  arquivo     ENSAIO: grava cada quadro num arquivo; nao fala com hardware.
  enttec_pro  candidato generico (Enttec DMX USB Pro e clones FTDI com o
              mesmo protocolo: label 6). Precisa do pyserial. Nao e o da
              SL3000 a menos que o teste diga.
Mesma interface dos outros drivers: aplicar(canais), reenviar(),
descrever(). Reenvia o quadro inteiro de tempos em tempos.
"""

import json
import os
import threading
import time

PROTOCOLOS = ("arquivo", "enttec_pro")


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
    def __init__(self, protocolo, porta=None, arquivo=None, reenvio_segundos=0.5, abrir=None):
        if protocolo not in PROTOCOLOS:
            raise ErroUsbDmx("protocolo USB-DMX desconhecido: {} (conhecidos: {})".format(protocolo, ", ".join(PROTOCOLOS)))
        self.protocolo = protocolo
        self._porta = porta
        self._arquivo = arquivo
        self._reenvio = max(0.05, float(reenvio_segundos))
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
        self._serial = serial.Serial(self._porta, baudrate=57600, timeout=1)
        return self._serial

    def _enviar(self):
        with self._tranca:
            quadro = self._quadro
        try:
            if self.protocolo == "arquivo":
                if self._arquivo:
                    with open(self._arquivo, "w", encoding="utf-8") as arq:
                        json.dump({"em": time.time(), "canais": {i + 1: v for i, v in enumerate(quadro) if v}}, arq)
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
        return "USB-DMX ({}{}) — NÃO VALIDADO; {}".format(
            self.protocolo, ", " + self._porta if self._porta else "",
            "erro: " + self._erro if self._erro else "{} quadros enviados".format(self._enviados))
