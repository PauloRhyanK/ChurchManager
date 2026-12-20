"""Testes de mirar pela camera (/calibrar, 20/12/2026). Sem luz e sem OBS: um
"mundo" falso diz onde o feixe aparece na imagem para cada pan/tilt.

    python _testar_mira_camera.py

As partes com imagem de verdade (achar a mancha, rotas) precisam do OpenCV
(requirements-seguir.txt) e sao puladas sem ele.
"""

import json
import math
import os
import sys
import tempfile
import threading

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import calibracao, mira_camera as mc, templo_fiel as tf   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe and not condicao else ""))
    if not condicao:
        FALHAS.append(nome)


class Mundo:
    """A cabeca, a cerca e a camera. A mancha anda torta (girada, escalas
    diferentes, um pouco curva) com pan/tilt; fora da imagem, nao aparece."""

    def __init__(self, pan=128, tilt=128, ang=35, cerca=(64, 192)):
        self.pan, self.tilt, self.acesa, self.ang, self.cerca = pan, tilt, True, math.radians(ang), cerca
        self.movimentos = 0

    def mancha(self):
        a, b = self.pan - 128, self.tilt - 128
        x = 0.45 + 0.010 * (a * math.cos(self.ang) - b * math.sin(self.ang)) + 0.00003 * a * a
        y = 0.55 + 0.014 * (a * math.sin(self.ang) + b * math.cos(self.ang))
        return (x, y) if 0 <= x <= 1 and 0 <= y <= 1 else None

    def foto(self):
        return {"acesa": self.acesa, "mancha": self.mancha()}

    def mover(self, dp, dt):
        lo, hi = self.cerca
        self.pan = max(lo, min(hi, self.pan + dp))
        self.tilt = max(lo, min(hi, self.tilt + dt))
        self.movimentos += 1

    def luz(self, acesa):
        self.acesa = acesa


def achar_falso(acesa, escura):
    if acesa["acesa"] and not escura["acesa"] and acesa["mancha"]:
        return acesa["mancha"] + (200.0,)
    return None


def servo(m):
    return mc.Servo(m.foto, m.mover, m.luz, dormir=lambda s: None, achar=achar_falso)


print("1. O laço leva o feixe até o X da imagem")
m = Mundo()
alvo = (0.62, 0.31)
r = servo(m).mirar(alvo, threading.Event())
conferir("chega no X", r["ok"] and r["erro"] <= mc.TOLERANCIA, r)
conferir("em poucas voltas", r["voltas"] <= 8, r)
conferir("deixa a luz acesa", m.acesa)

m = Mundo(pan=100, tilt=150, ang=-120)
r = servo(m).mirar((0.3, 0.7), threading.Event())
conferir("câmera virada ao contrário também", r["ok"], r)

print("\n2. Quando não dá")
m = Mundo(pan=192, tilt=192)          # mancha fora da imagem
r = servo(m).mirar((0.5, 0.5), threading.Event())
conferir("sem a luz na imagem: diz para trazer com o joystick", not r["ok"] and "joystick" in r["motivo"], r)

m = Mundo(pan=156, tilt=128, ang=0, cerca=(100, 156))   # no limite do pan: a sonda tenta o outro lado
r = servo(m).mirar((0.5, 0.45), threading.Event())
conferir("na cerca, a sonda anda para o outro lado e chega", r["ok"], r)

m = Mundo(cerca=(120, 136))           # cerca curta: o X fica longe demais
r = servo(m).mirar((0.95, 0.05), threading.Event())
conferir("X fora do alcance: para e diz", not r["ok"] and m.movimentos < 40, (r, m.movimentos))

parar = threading.Event()
parar.set()
r = servo(Mundo()).mirar((0.9, 0.1), parar)
conferir("o Parar interrompe", not r["ok"] and r["motivo"] == "parado", r)

print("\n3. Mirador (thread) e marcar ao chegar")
m = Mundo()
mir = mc.Mirador()
marcou = []
mir.comecar(servo(m), (0.6, 0.4), "1", "P1", lambda: marcou.append(1) or {"marcou": True})
mir._thread.join(5)
e = mir.retrato()
conferir("termina com ok e marca", e["estado"] == "ok" and e.get("marcou") and marcou == [1], e)
m2 = Mundo(pan=192, tilt=192)
mir.comecar(servo(m2), (0.6, 0.4), "1", "P2", lambda: marcou.append(2))
mir._thread.join(5)
conferir("sem chegar, não marca", mir.retrato()["estado"] == "falhou" and marcou == [1], mir.retrato())

print("\n4. Sessão: escurecer só a cabeça e acender de novo")
canais = {}
s = calibracao.Sessao({"aplicar": canais.update, "quadro_atual": lambda: {119: 90}, "parar_movimento": lambda: None, "bloqueio": lambda: None,
                       "origem": lambda: "simulado", "anotar": lambda *a: None,
                       "enderecos": lambda: [{"endereco": 113, "pan": 0, "tilt": 2, "acender": {5: 255, 6: 8}},
                                             {"endereco": 129, "pan": 0, "tilt": 2, "acender": {5: 255}}]})
s.iniciar({c: True for c in calibracao.CONFIRMACOES}, tf.FAIXA)
s.acender([113])
conferir("acende", canais.get(118) == 255 and canais.get(119) == 8 and s.acesos() == ["113"], canais)
s.escurecer([113])
conferir("escurece só os canais de acender", canais.get(118) == 0 and canais.get(119) == 0 and s.acesos() == [] and 134 not in canais, canais)
s.mover_juntos([113], 3, 0)
conferir("mexer acende de novo", canais.get(118) == 255 and s.acesos() == ["113"], canais)
s.terminar("teste")
conferir("terminar devolve o quadro de antes", canais.get(119) == 90, canais)

try:
    import cv2  # noqa: F401
    import numpy  # noqa: F401
    TEM_CV = True
except ImportError:
    TEM_CV = False
    print("\n(sem OpenCV: partes 5 e 6 puladas)")

if TEM_CV:
    print("\n5. Achar a mancha numa imagem")
    pos = {"113": {"pan": 140, "tilt": 120}}
    acesa = mc.imagem_simulada(pos, ["113"])
    escura = mc.imagem_simulada(pos, [])
    achada = mc.achar_mancha(acesa, escura)
    a, b = 12, -8
    ang = math.radians(25 + 113 % 7 * 9)
    esperado = (0.5 + 0.011 * (a * math.cos(ang) - b * math.sin(ang)) + 113 % 5 * 0.03, 0.55 + 0.016 * (a * math.sin(ang) + b * math.cos(ang)))
    conferir("acha onde o feixe está", achada and math.hypot(achada[0] - esperado[0], achada[1] - esperado[1]) < 0.01, (achada, esperado))
    conferir("sem feixe: nada", mc.achar_mancha(escura, mc.imagem_simulada(pos, [])) is None)
    conferir("o jpeg sai", mc.jpeg(acesa)[:2] == b"\xff\xd8")

    print("\n6. Rotas: escolher o X na câmera e mirar sozinha (simulação)")
    from flask import Flask
    from ponte import templo_fiel_rotas as rotas

    pasta = tempfile.mkdtemp()
    MODELO = json.load(open(os.path.join(AQUI, "modelos", "templo-paraiso.json"), encoding="utf-8"))

    class Base:
        def rascunho(self):
            return MODELO

        def ativo(self):
            return MODELO

    class Templo:
        base = Base()

        def rascunho(self):
            return MODELO

    canais = {}
    sessao = calibracao.Sessao({"aplicar": canais.update, "quadro_atual": lambda: {}, "parar_movimento": lambda: None,
                                "bloqueio": lambda: None, "origem": lambda: "simulado", "anotar": lambda *a: None,
                                "enderecos": lambda: [{"endereco": 113, "pan": 0, "tilt": 2, "acender": {5: 255}}]})
    fiel = tf.Fiel(os.path.join(pasta, "fiel.json"))
    app = Flask(__name__)
    app.register_blueprint(rotas.criar(
        AQUI, fiel, Templo(), lambda: [{"id": "1", "nome": "T1", "bases": [113]}], lambda: sessao,
        lambda e: None, lambda: None, lambda: None, lambda: True, lambda: True, lambda *a: None, lambda: None,
        obs=lambda: None, preparar_camera=lambda: None, caminho_camera=os.path.join(pasta, "camera.json")))
    cli = app.test_client()
    j = cli.get("/api/templo-fiel").get_json()
    conferir("a câmera simulada está pronta", j["camera"]["pronta"] and j["camera"]["fonte"], j["camera"])
    r = cli.get("/api/templo-fiel/camera.jpg")
    conferir("a imagem da câmera sai", r.status_code == 200 and r.data[:2] == b"\xff\xd8", r.status_code)
    r = cli.post("/api/templo-fiel/camera_marca", json={"marca": "P1", "x": 0.7, "y": 0.4})
    conferir("guarda onde o X aparece", r.status_code == 200 and r.get_json()["camera"]["marcas"]["P1"] == [0.7, 0.4], r.get_json())
    conferir("fica gravado", json.load(open(os.path.join(pasta, "camera.json")))["marcas"]["P1"] == [0.7, 0.4])
    r = cli.post("/api/templo-fiel/camera_mirar", json={"unidade": "1", "marca": "P1", "marcar": True})
    conferir("sem calibração aberta: recusa", r.status_code == 409, r.get_json())
    cli.post("/api/templo-fiel/iniciar", json={"confirmado": True})
    r = cli.post("/api/templo-fiel/camera_mirar", json={"unidade": "1", "marca": "P2"})
    conferir("X sem lugar na câmera: pede para mostrar", r.status_code == 409 and "câmera" in r.get_json()["erro"], r.get_json())
    r = cli.post("/api/templo-fiel/camera_mirar", json={"unidade": "1", "marca": "P1", "marcar": True})
    conferir("começa a mirar", r.status_code == 200, r.get_json())
    import time
    for _ in range(200):
        mira = cli.get("/api/templo-fiel").get_json()["camera"]["mira"]
        if mira["estado"] != "mirando":
            break
        time.sleep(0.05)
    conferir("chega no X e marca sozinha", mira["estado"] == "ok" and mira.get("marcou"), mira)
    conferir("o X ficou gravado na cabeça", [p["marca"] for p in fiel.cabeca("1").get("pontos") or []] == ["P1"])
    r = cli.post("/api/templo-fiel/camera_mirar", json={"unidade": "1", "x": 0.2, "y": 0.8})
    cli.post("/api/templo-fiel/mover", json={"unidade": "1", "dpan": 1, "dtilt": 0})
    mira = cli.get("/api/templo-fiel").get_json()["camera"]["mira"]
    conferir("mexer à mão para a mira", mira["estado"] != "mirando", mira)
    cli.post("/api/templo-fiel/terminar")

print("\n{} falha(s)".format(len(FALHAS)) if FALHAS else "\nTudo certo")
sys.exit(1 if FALHAS else 0)
