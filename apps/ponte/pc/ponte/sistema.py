"""O que a Ponte faz no proprio Windows do PC da projecao (spec §3.3).

  * tocar/pausar a musica ambiente: tecla de midia do Windows. O Spotify
    Web no Chrome/Edge responde a ela (Media Session). E um ALTERNAR: a
    tela pede para conferir se tocou ou parou;
  * desligar ESTE PC com prazo (shutdown /s /t), e cancelar (shutdown /a);
  * listar as portas seriais/USB, para identificar a SL3000.

Nada disto roda na simulacao/treino, e fora do Windows responde que nao da.
NAO TESTADO NO PC DA IGREJA.
"""

import subprocess
import sys

VK_MEDIA_PLAY_PAUSE = 0xB3
KEYEVENTF_KEYUP = 0x0002


def no_windows():
    return sys.platform.startswith("win")


def tecla_play_pause(isolado=False):
    """(ok, texto)."""
    if isolado:
        return False, "treino: nenhuma tecla foi enviada"
    if not no_windows():
        return False, "só funciona no Windows"
    try:
        import ctypes
        usuario = ctypes.windll.user32
        usuario.keybd_event(VK_MEDIA_PLAY_PAUSE, 0, 0, 0)
        usuario.keybd_event(VK_MEDIA_PLAY_PAUSE, 0, KEYEVENTF_KEYUP, 0)
    except Exception as erro:
        return False, "não consegui mandar a tecla: {}".format(str(erro)[:80])
    return True, "tecla tocar/pausar enviada: confira se a música mudou"


def desligar(segundos=120, isolado=False):
    if isolado:
        return False, "treino: o PC não desliga"
    if not no_windows():
        return False, "só funciona no Windows"
    segundos = max(30, min(600, int(segundos)))
    try:
        subprocess.run(["shutdown", "/s", "/t", str(segundos), "/c", "Ponte do Culto: desligando em {} s. Para cancelar: Cancelar desligamento.".format(segundos)],
                       check=True, capture_output=True, timeout=15, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception as erro:
        return False, "o Windows não aceitou: {}".format(str(erro)[:80])
    return True, "o PC desliga em {} segundos".format(segundos)


def cancelar_desligamento(isolado=False):
    if isolado or not no_windows():
        return False, "nada a cancelar"
    try:
        subprocess.run(["shutdown", "/a"], check=True, capture_output=True, timeout=15,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception:
        return False, "não havia desligamento marcado"
    return True, "desligamento cancelado"


# VID conhecidos de interfaces DMX por USB (pista, nao prova).
FABRICANTES = {
    0x0403: "FTDI (Enttec Open DMX/DMX USB Pro e muitos clones): teste protocolo enttec_pro",
    0x6244: "Nicolaudie/Sunlite (protocolo próprio, SIUDI): não use enttec_pro",
    0x16C0: "Van Ooijen/Voti (Anyma uDMX, DMXIS e outros)",
    0x04D8: "Microchip (várias interfaces caseiras)",
}


def portas_usb():
    """[{porta, descricao, vid, pid, pista}] ou levanta RuntimeError."""
    try:
        from serial.tools import list_ports   # pyserial: opcional
    except ImportError:
        raise RuntimeError("falta o pyserial neste PC (pip install pyserial) para listar as portas")
    saida = []
    for p in list_ports.comports():
        saida.append({"porta": p.device, "descricao": p.description or "", "fabricante": p.manufacturer or "",
                      "vid": "{:04X}".format(p.vid) if p.vid is not None else None,
                      "pid": "{:04X}".format(p.pid) if p.pid is not None else None,
                      "pista": FABRICANTES.get(p.vid, "")})
    return saida
