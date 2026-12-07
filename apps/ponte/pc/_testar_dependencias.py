"""Dependencias instaladas sozinhas (ponte/dependencias.py), sem rede: pip e
importacao de mentira.   python _testar_dependencias.py"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import dependencias as dep  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


class Pip:
    def __init__(self, instalados, falhar=False):
        self.instalados = set(instalados)
        self.falhar = falhar
        self.chamadas = []

    def achar(self, m):
        return object() if m in self.instalados else None

    def rodar(self, cmd, **kw):
        self.chamadas.append(cmd[-1])
        if self.falhar:
            return type("R", (), {"returncode": 1, "stderr": "ERROR: No matching distribution", "stdout": ""})()
        arq = os.path.basename(cmd[-1])
        for nome, g in dep.GRUPOS.items():
            if g["arquivo"] == arq:
                self.instalados |= set(g["modulos"])
        return type("R", (), {"returncode": 0, "stderr": "", "stdout": ""})()


print("\n1. Quem precisa de quê")
conferir("principal: PDF", dep.grupos_para("holyrics", True, {}, False) == ["letras"])
conferir("PC do som: SL3000 e estúdio", dep.grupos_para("som", False, {}, False) == ["usb_dmx", "som"])
conferir("notebook com usb_dmx no config: pyserial", dep.grupos_para("transmissao", False, {"luzes": {"driver": "usb_dmx"}}, False) == ["usb_dmx"])
conferir("som.ativo em qualquer PC: estúdio", "som" in dep.grupos_para("holyrics", True, {"som": {"ativo": True}}, False))
conferir("simulação/treino não instala nada", dep.grupos_para("som", False, {}, True) == [])
conferir("PDF inclui o conversor de slides (PyMuPDF)", "pymupdf" in open("requirements-letras.txt").read() and "fitz" in dep.GRUPOS["letras"]["modulos"])

print("\n2. Instalar")
pip = Pip({"pypdf"})
ins = dep.Instalador(".", rodar=pip.rodar, achar=pip.achar)
conferir("pypdf sem PyMuPDF ainda instala (antes parava no pypdf)", ins.instalar("letras") and pip.chamadas[-1].endswith("requirements-letras.txt"))
n = len(pip.chamadas)
conferir("já presente: não chama o pip", ins.instalar("letras") and len(pip.chamadas) == n)
avisos = []
t = ins.em_segundo_plano(["usb_dmx", "som"], depois=lambda nome, ok: avisos.append((nome, ok)))
t.join(5)
conferir("em segundo plano, em sequência, e avisa ao terminar", avisos == [("usb_dmx", True), ("som", True)], avisos)
conferir("retrato para a tela", all(v["estado"] == "ok" for v in ins.retrato().values()), ins.retrato())

print("\n3. Falhar não derruba nada")
pip2 = Pip(set(), falhar=True)
ins2 = dep.Instalador(".", rodar=pip2.rodar, achar=pip2.achar)
conferir("pip falhou: devolve False sem levantar", ins2.instalar("som") is False)
conferir("motivo legível e promessa de nova tentativa", "tento de novo" in ins2.retrato()["som"]["detalhe"].lower(), ins2.retrato()["som"])


def explode(*a, **k):
    raise OSError("sem internet")


ins3 = dep.Instalador(".", rodar=explode, achar=Pip(set()).achar)
conferir("exceção do pip vira estado falhou", ins3.instalar("usb_dmx") is False and ins3.retrato()["usb_dmx"]["estado"] == "falhou")

print("\nFALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
