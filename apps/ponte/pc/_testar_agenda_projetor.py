"""Agenda no projetor sem Windows: python _testar_agenda_projetor.py"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import agenda_projetor as ag  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


TELAS = [{"nome": r"\\.\DISPLAY1", "monitor": "Operador", "x": 0, "y": 0, "largura": 1600, "altura": 900, "principal": True},
         {"nome": r"\\.\DISPLAY2", "monitor": "Projetor", "x": 1600, "y": 0, "largura": 1920, "altura": 1080, "principal": False},
         {"nome": r"\\.\DISPLAY3", "monitor": "TV", "x": 3520, "y": 0, "largura": 1280, "altura": 720, "principal": False}]

args = ag.argumentos("chrome.exe", ag.URL_PADRAO, TELAS[1], "C:/perfil")
conferir("app + kiosk na posicao do projetor", "--app=" + ag.URL_PADRAO in args and "--kiosk" in args
         and "--window-position=1600,0" in args and "--window-size=1920,1080" in args, args)
conferir("perfil proprio (nao mexe no Chrome de ninguem)", "--user-data-dir=C:/perfil" in args)

pasta = tempfile.mkdtemp()
a = ag.AgendaNoProjetor(pasta, lambda: TELAS, simular=True)
t = a.abrir()
conferir("sem escolha: a maior tela que nao e a principal", t["nome"] == r"\\.\DISPLAY2", t["nome"])
conferir("aberta", a.retrato()["aberta"])
t = a.abrir(r"\\.\DISPLAY3")
b = ag.AgendaNoProjetor(pasta, lambda: TELAS, simular=True)
conferir("a escolha fica guardada", b.retrato()["tela"] == r"\\.\DISPLAY3", b.retrato())
conferir("fechar", a.fechar() and not a.retrato()["aberta"])
try:
    a.abrir(r"\\.\DISPLAY9")
    conferir("tela desligada e recusada", False)
except ag.ErroAgenda:
    conferir("tela desligada e recusada", True)
try:
    a.abrir(None, url="javascript:alert(1)")
    conferir("endereco estranho e recusado", False)
except ag.ErroAgenda:
    conferir("endereco estranho e recusado", True)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
