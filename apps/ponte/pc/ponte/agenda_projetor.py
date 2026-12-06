"""A agenda da semana direto no projetor (06/12/2026).

Antes, na abertura, o operador abria o link da agenda pelo Holyrics: o Holyrics
perguntava antes de por no projetor e o navegador abria atras, na barra de
tarefas. Aqui a Ponte abre a pagina numa janela PROPRIA do Chrome (ou Edge),
sem barra e em tela cheia (--kiosk), ja na posicao do monitor do projetor, e
fecha quando o operador tira. Usa um perfil de navegador separado (pasta de
dados da Ponte), para nao mexer no Chrome de ninguem e para o fechar ser so
desta janela.

So no Windows. NUNCA RODOU NO PC DA IGREJA ate a publicacao.
"""

import json
import os
import subprocess
import sys
import threading

URL_PADRAO = "https://igrejaparaiso.com.br/projecao-agenda"

NAVEGADORES = (
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
)


class ErroAgenda(Exception):
    pass


def achar_navegador(caminho=None):
    for c in ([caminho] if caminho else []) + list(NAVEGADORES):
        if c and os.path.exists(c):
            return c
    raise ErroAgenda("não achei o Chrome nem o Edge neste PC")


def argumentos(navegador, url, tela, perfil):
    """A linha de comando. `tela`: {x, y, largura, altura}."""
    return [navegador, "--app=" + url, "--kiosk", "--new-window",
            "--window-position={},{}".format(int(tela["x"]), int(tela["y"])),
            "--window-size={},{}".format(int(tela["largura"]), int(tela["altura"])),
            "--user-data-dir=" + perfil, "--no-first-run", "--no-default-browser-check",
            "--disable-session-crashed-bubble", "--disable-infobars",
            "--autoplay-policy=no-user-gesture-required"]


class AgendaNoProjetor:
    def __init__(self, pasta_dados, ler_telas, abrir=None, simular=False):
        self._pasta = pasta_dados
        self._ler_telas = ler_telas              # -> [{nome, monitor, x, y, largura, altura, principal}]
        self._abrir = abrir or (lambda args: subprocess.Popen(
            args, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)))
        self._simular = simular
        self._proc = None
        self._tranca = threading.Lock()
        self._arquivo = os.path.join(pasta_dados, "_agenda_projetor.json")
        self._escolha = {}
        try:
            with open(self._arquivo, "r", encoding="utf-8") as arq:
                self._escolha = json.load(arq) or {}
        except (OSError, ValueError):
            self._escolha = {}

    def telas(self):
        try:
            telas = self._ler_telas() or []
        except Exception as erro:
            raise ErroAgenda("não consegui ler as telas: " + str(erro)[:120])
        return [{"nome": t.get("nome"), "monitor": t.get("monitor") or "", "principal": bool(t.get("principal")),
                 "x": t.get("x"), "y": t.get("y"), "largura": t.get("largura"), "altura": t.get("altura")} for t in telas]

    def retrato(self):
        with self._tranca:
            aberta = self._proc is not None and (self._simular or self._proc.poll() is None)
        return {"aberta": aberta, "tela": self._escolha.get("tela"), "url": self._escolha.get("url") or URL_PADRAO}

    def _guardar(self):
        try:
            os.makedirs(self._pasta, exist_ok=True)
            with open(self._arquivo, "w", encoding="utf-8") as arq:
                json.dump(self._escolha, arq)
        except OSError:
            pass

    def _qual_tela(self, nome):
        telas = self.telas()
        if not telas:
            raise ErroAgenda("nenhuma tela ligada")
        if nome:
            achada = next((t for t in telas if t["nome"] == nome), None)
            if achada is None:
                raise ErroAgenda("essa tela não está ligada agora: escolha outra")
            return achada
        # Sem escolha: a maior tela que NAO e a principal (o projetor costuma
        # ser a segunda tela). A escolha do operador fica guardada.
        outras = [t for t in telas if not t["principal"]] or telas
        return max(outras, key=lambda t: (t["largura"] or 0) * (t["altura"] or 0))

    def abrir(self, tela=None, url=None, navegador=None):
        tela_escolhida = self._qual_tela(tela or self._escolha.get("tela"))
        url = str(url or self._escolha.get("url") or URL_PADRAO)
        if not url.startswith("https://") and not url.startswith("http://"):
            raise ErroAgenda("endereço inválido")
        self.fechar()
        perfil = os.path.join(self._pasta, "navegador-agenda")
        if self._simular:
            proc = _Simulado()
        else:
            if not sys.platform.startswith("win"):
                raise ErroAgenda("abrir no projetor só funciona no Windows")
            proc = self._abrir(argumentos(achar_navegador(navegador), url, tela_escolhida, perfil))
        with self._tranca:
            self._proc = proc
        self._escolha.update({"tela": tela_escolhida["nome"], "url": url})
        self._guardar()
        return tela_escolhida

    def fechar(self):
        with self._tranca:
            proc, self._proc = self._proc, None
        if proc is None:
            return False
        try:
            if sys.platform.startswith("win") and not self._simular:
                subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, timeout=10,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            else:
                proc.terminate()
        except Exception:
            pass
        return True


class _Simulado:
    pid = 0

    def poll(self):
        return None

    def terminate(self):
        pass
