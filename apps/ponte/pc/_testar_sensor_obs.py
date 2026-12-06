"""Sensor de camera e audio travados: python _testar_sensor_obs.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import obs_ouvinte, sensor_obs  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


relogio = [1000.0]
agora = lambda: relogio[0]  # noqa: E731


class OBS:
    def __init__(self):
        self.foto = "AAA"
        self.mudo = False
        self.ativa = True
        self.reativados = []
        self.conf = {"Mesa": {"device_id": "{mesa}"}, "Camera": {"video_device_id": "cam1"}}

    def pedir(self, tipo, dados=None):
        if tipo == "GetInputList":
            return {"inputs": [{"inputName": "Mesa", "inputKind": "wasapi_input_capture"},
                               {"inputName": "Camera", "inputKind": "dshow_input", "unversionedInputKind": "dshow_input"}]}
        if tipo == "GetInputSettings":
            return {"inputSettings": self.conf[dados["inputName"]]}
        if tipo == "SetInputSettings":
            if list(dados["inputSettings"].values())[0]:
                self.reativados.append(dados["inputName"])
            return {}
        if tipo == "GetInputMute":
            return {"inputMuted": self.mudo}
        if tipo == "GetSourceActive":
            return {"videoActive": self.ativa}
        if tipo == "GetSourceScreenshot":
            return {"imageData": self.foto}
        return {}


obs = OBS()
med = obs_ouvinte.Medidor(agora=agora)
notas = []
sensor = sensor_obs.Sensor(lambda: obs, lambda: med, lambda t, ok, d: notas.append((t, ok, d)), agora=agora)
sensor_obs.obs_dispositivos.time = type("T", (), {"sleep": staticmethod(lambda s: None)})


def som(cru):
    med.receber([{"inputName": "Mesa", "inputLevelsMul": [[0.1, 0.1, cru]]}])


print("\n1. Audio")
som(0.001)
for _ in range(3):
    relogio[0] += 4; som(0.001); obs.foto = str(relogio[0]); sensor.olhar()
conferir("mesa com ruido: nada", obs.reativados == [], obs.reativados)
for _ in range(3):
    relogio[0] += 4; som(0.0); obs.foto = str(relogio[0]); sensor.olhar()
conferir("12 s em zero absoluto: reativa a mesa", obs.reativados == ["Mesa"], obs.reativados)
conferir("anotou no Aconteceu agora", notas and "Mesa" in notas[-1][0], notas)
obs.reativados.clear(); obs.mudo = True
for _ in range(40):
    relogio[0] += 5; som(0.0); obs.foto = str(relogio[0]); sensor.olhar()
conferir("silenciada no OBS de proposito: nao mexe", obs.reativados == [], obs.reativados)

print("\n2. Video")
obs.mudo = False; obs.reativados.clear(); notas.clear()
sensor = sensor_obs.Sensor(lambda: obs, lambda: None, lambda t, ok, d: notas.append((t, ok, d)), agora=agora)
obs.foto = "PARADA"
for _ in range(5):
    relogio[0] += 4; sensor.olhar()
conferir("imagem igual 16 s: reativa a camera", obs.reativados == ["Camera"], obs.reativados)
obs.reativados.clear()
for _ in range(60):
    relogio[0] += 5; sensor.olhar()
conferir("no maximo 3 tentativas, com intervalo", len(obs.reativados) == 2, obs.reativados)
obs.reativados.clear(); obs.ativa = False
sensor = sensor_obs.Sensor(lambda: obs, lambda: None, lambda *a: None, agora=agora)
for _ in range(10):
    relogio[0] += 5; sensor.olhar()
conferir("camera fora de todas as cenas: nao mexe", obs.reativados == [])

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
