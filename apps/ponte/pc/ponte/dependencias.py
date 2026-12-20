"""Dependencias extras que a Ponte instala SOZINHA, em segundo plano.

Ficam fora do requirements.txt de proposito: o atualizador desfaz a
atualizacao inteira se o pip falhar, e uma internet ruim travaria todos os
PCs. Aqui, cada grupo e instalado depois que a Ponte ja subiu; se falhar, so
aquela funcao fica sem o pacote, o motivo aparece em /api/dependencias e a
proxima partida tenta de novo.

Quem precisa de que (decidido em app.py, pelo papel e pelo config):
  letras   PC principal: ler PDF de letras e converter PDF de slides em imagens
  usb_dmx  PC com luzes.driver usb_dmx (o PC do som): pyserial para a SL3000
  som      PC do som / som.ativo: numpy, scipy e sounddevice do estudio
"""

import importlib
import importlib.util
import os
import subprocess
import sys
import threading
import time

GRUPOS = {
    "letras": {"arquivo": "requirements-letras.txt", "modulos": ("pypdf", "fitz"),
               "para": "ler PDF de letras e converter PDF em slides"},
    "usb_dmx": {"arquivo": "requirements-usb-dmx.txt", "modulos": ("serial",),
                "para": "luz pela interface USB-DMX (SL3000)"},
    "som": {"arquivo": "requirements-som.txt", "modulos": ("numpy", "scipy", "sounddevice"),
            "para": "estúdio de som (/som)"},
    # Mirar pela camera no /calibrar (ponte/mira_camera.py): o mesmo OpenCV do
    # Seguir. So instala quando alguem abre o /calibrar neste PC.
    "camera": {"arquivo": "requirements-seguir.txt", "modulos": ("cv2", "numpy"),
               "para": "mirar as cabeças pela câmera do OBS (/calibrar)"},
}


def faltando(nome, achar=importlib.util.find_spec):
    """Modulos do grupo que este Python ainda nao tem."""
    saida = []
    for m in GRUPOS[nome]["modulos"]:
        try:
            if achar(m) is None:
                saida.append(m)
        except (ImportError, ValueError):
            saida.append(m)
    return saida


class Instalador:
    def __init__(self, raiz, rodar=subprocess.run, python=sys.executable, achar=importlib.util.find_spec,
                 timeout=900):
        self.raiz = raiz
        self._rodar = rodar
        self._python = python
        self._achar = achar
        self._timeout = timeout
        self._tranca = threading.Lock()
        self.estado = {}

    def _marcar(self, nome, estado, detalhe=""):
        with self._tranca:
            self.estado[nome] = {"estado": estado, "detalhe": detalhe[:200], "para": GRUPOS[nome]["para"],
                                 "em": time.time()}

    def instalar(self, nome):
        """Instala o grupo se faltar algo. Devolve True se ficou tudo presente."""
        falta = faltando(nome, self._achar)
        if not falta:
            self._marcar(nome, "ok")
            return True
        self._marcar(nome, "instalando", "faltava: " + ", ".join(falta))
        print("[dependencias] instalando {} ({}), só na primeira vez...".format(nome, ", ".join(falta)))
        try:
            r = self._rodar([self._python, "-m", "pip", "install", "--disable-pip-version-check", "-q",
                             "-r", os.path.join(self.raiz, GRUPOS[nome]["arquivo"])],
                            capture_output=True, text=True, timeout=self._timeout)
            ok = r.returncode == 0
            detalhe = "" if ok else ((r.stderr or r.stdout or "").strip().splitlines() or ["erro desconhecido"])[-1]
        except Exception as erro:
            ok, detalhe = False, str(erro)
        importlib.invalidate_caches()
        if ok and not faltando(nome, self._achar):
            self._marcar(nome, "ok", "instalado agora")
            print("[dependencias] {} instalado".format(nome))
            return True
        self._marcar(nome, "falhou", "não consegui instalar ({}). Tento de novo quando a Ponte reiniciar.".format(detalhe or "pacote não apareceu"))
        print("[dependencias] {}: {}".format(nome, self.estado[nome]["detalhe"]))
        return False

    def em_segundo_plano(self, nomes, depois=None):
        """Instala os grupos em sequencia numa thread. depois(nome, ok) roda
        apos cada grupo (ex.: ligar o estudio sem reiniciar a Ponte)."""
        for n in nomes:
            if n in GRUPOS and n not in self.estado:
                self._marcar(n, "na_fila")

        def trabalhar():
            for n in nomes:
                if n not in GRUPOS:
                    continue
                ok = self.instalar(n)
                if depois is not None:
                    try:
                        depois(n, ok)
                    except Exception as erro:
                        print("[dependencias] depois de {}: {}".format(n, erro))
        t = threading.Thread(target=trabalhar, name="dependencias", daemon=True)
        t.start()
        return t

    def retrato(self):
        with self._tranca:
            return {n: dict(v) for n, v in self.estado.items()}


def grupos_para(papel, e_principal, config, simulando):
    """Quais grupos este PC precisa. Simulacao/treino nao instala nada."""
    if simulando:
        return []
    config = config or {}
    grupos = []
    if e_principal:
        grupos.append("letras")
    if papel == "som" or str((config.get("luzes") or {}).get("driver") or "") == "usb_dmx":
        grupos.append("usb_dmx")
    if papel == "som" or (config.get("som") or {}).get("ativo"):
        grupos.append("som")
    return grupos
