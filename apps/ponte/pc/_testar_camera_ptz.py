"""Camera PTZ e o seguir o pastor (19/12/2026):

    python _testar_camera_ptz.py

ONVIF com um "abrir" falso, a decisao do Controle, o laco do SeguirPastor com
camera/imagem/detector falsos, o passo `camera` das cues, a ida e volta da
tela de acoes (ajustes.py) e as rotas /api/camera. Nada sai para equipamento."""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())

import numpy as np  # noqa: E402

from ponte import ajustes, cues  # noqa: E402
from ponte import camera_ptz as cam  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:160] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


# -- ONVIF --------------------------------------------------------------------
print("== ONVIF")


class Resposta:
    def __init__(self, texto):
        self._texto = texto.encode()

    def read(self):
        return self._texto

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


enviados = []
STATUS = ('<s:Envelope><s:Body><tptz:GetStatusResponse><tptz:PTZStatus><tt:Position>'
          '<tt:PanTilt x="-0.046" y="0.118" space="x"/><tt:Zoom x="0.495" space="y"/></tt:Position>'
          '</tptz:PTZStatus></tptz:GetStatusResponse></s:Body></s:Envelope>')


def abrir(pedido, timeout):
    corpo = pedido.data.decode()
    enviados.append(corpo)
    if "GetStatus" in corpo:
        return Resposta(STATUS)
    return Resposta("<ok/>")


o = cam.Onvif("10.0.0.9", 8000, abrir=abrir)
conferir("le pan, tilt e zoom", o.posicao() == (-0.046, 0.118, 0.495), o.posicao())
o.ir(0.2, 2.0)
conferir("AbsoluteMove sem <Speed> (trava a camera)", "AbsoluteMove" in enviados[-1] and "Speed" not in enviados[-1])
conferir("tilt fora da faixa e cortado", 'y="1.0000"' in enviados[-1], enviados[-1][-200:])
conferir("sem zoom quando nao pedido", "Zoom" not in enviados[-1])
o.ir_preset(3)
conferir("GotoPreset", "<GotoPreset" in enviados[-1] and "<PresetToken>3<" in enviados[-1])
o.salvar_preset(4)
conferir("SetPreset", "<SetPreset" in enviados[-1] and "<PresetToken>4<" in enviados[-1])
o.parar()
conferir("Stop", "<Stop" in enviados[-1])


def quebrado(pedido, timeout):
    raise OSError("sem rede")


try:
    cam.Onvif("10.0.0.9", abrir=quebrado).posicao()
    conferir("camera fora vira ErroCamera", False)
except cam.ErroCamera as erro:
    conferir("camera fora vira ErroCamera", "não respondeu" in str(erro), erro)

# -- campo e controle ---------------------------------------------------------
print("\n== campo de visao e decisao")
conferir("campo nos pontos medidos", abs(cam.campo(cam.CAMPO_PAN, 0.5) - 7.48) < 1e-6)
conferir("campo cresce com o zoom", cam.campo(cam.CAMPO_PAN, 0.1) < cam.campo(cam.CAMPO_PAN, 0.3) < cam.campo(cam.CAMPO_PAN, 0.9))
conferir("tilt tem sinal negativo", cam.campo(cam.CAMPO_TILT, 0.4) < 0)

c = cam.Controle()
parado = (0.0, 0.1, 0.0)
conferir("cabeca na mira: nada", c.decidir((0.52, 0.32), parado, parado) is None)
alvo = c.decidir((0.8, 0.3), parado, parado)
conferir("cabeca a direita: pan diminui (camera vira para a direita)", alvo is not None and alvo[0] < 0, alvo)
conferir("altura certa: tilt nao muda", alvo is not None and abs(alvo[1] - 0.1) < 1e-9, alvo)
c.zerar()
alvo = c.decidir((0.5, 0.6), parado, parado)
conferir("cabeca baixa: tilt aumenta", alvo is not None and alvo[1] > 0.1, alvo)
# A posicao de quando a foto foi tirada manda, nao a de agora.
c.zerar()
a1 = c.decidir((0.8, 0.3), (0.0, 0.1, 0.0), (-0.05, 0.1, 0.0))
c.zerar()
a2 = c.decidir((0.8, 0.3), (-0.05, 0.1, 0.0), (-0.05, 0.1, 0.0))
conferir("usa a posicao da foto (atraso da imagem)", a1 and a2 and a1[0] > a2[0], (a1, a2))
# Zoom fechado: o mesmo erro na imagem pede um giro menor.
c.zerar()
aberto = c.decidir((0.8, 0.3), parado, parado)
c.zerar()
fechado = c.decidir((0.8, 0.3), (0.0, 0.1, 0.8), (0.0, 0.1, 0.8))
conferir("zoom fechado gira menos", abs(fechado[0]) < abs(aberto[0]), (aberto, fechado))
# Folga: depois de andar, so para de corrigir quando volta bem para perto.
c.zerar()
c.decidir((0.8, 0.3), parado, parado)
conferir("andando, continua corrigindo dentro da zona", c._andando[0] is True)
c.decidir((0.56, 0.3), parado, parado)
conferir("ainda andando a 6% da mira", c._andando[0] is True)
c.decidir((0.51, 0.3), parado, parado)
conferir("parou perto da mira", c._andando[0] is False)
c2 = cam.Controle(cerca={"pan_min": -0.1, "pan_max": 0.1})
alvo = c2.decidir((1.0, 0.3), (-0.09, 0.1, 0.0), (-0.09, 0.1, 0.0))
conferir("cerca segura o pan", alvo and alvo[0] >= -0.1, alvo)
c3 = cam.Controle(seguir_altura=False)
conferir("sem seguir altura: cabeca baixa nao mexe", c3.decidir((0.5, 0.9), parado, parado) is None)

# -- o laco -------------------------------------------------------------------
print("\n== SeguirPastor (falsos)")


class Relogio:
    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


class CameraFalsa:
    def __init__(self):
        self.pos = (0.0, 0.1, 0.0)
        self.idas = []
        self.paradas = 0

    def posicao(self):
        return self.pos

    def ir(self, pan, tilt, zoom=None):
        self.idas.append((pan, tilt))

    def parar(self):
        self.paradas += 1

    def ir_preset(self, n):
        self.idas.append(("preset", n))

    def salvar_preset(self, n):
        self.idas.append(("salvar", n))


class ImagemFalsa:
    def __init__(self, relogio):
        self.relogio = relogio

    def foto(self):
        return np.zeros((360, 640, 3), np.uint8), self.relogio()


class DetectorFalso:
    def __init__(self):
        self.pessoas = []

    def detectar(self, imagem):
        return [dict(p) for p in self.pessoas]


def pessoa(x1, y1, x2, y2):
    return {"caixa": [x1, y1, x2, y2], "nota": 0.9}


rel = Relogio()
camera, detector = CameraFalsa(), DetectorFalso()
s = cam.SeguirPastor(camera, ImagemFalsa(rel), detector, cam.Controle(), agora=rel, aviso=lambda *_: None)
s._thread = object()        # sem thread: o teste chama passo() na mao
conferir("vem desligado", s.situacao() == "desligado")
detector.pessoas = [pessoa(0.05, 0.2, 0.2, 0.9), pessoa(0.62, 0.2, 0.78, 0.9)]
s.passo()
conferir("desligado nao mexe a camera", camera.idas == [])
s.ligar(True)
s.passo()
conferir("ligado pega quem esta mais perto do centro", s.alvo.caixa == [0.62, 0.2, 0.78, 0.9], s.alvo.caixa)
conferir("e manda a camera para a direita (pan menor)", camera.idas and camera.idas[-1][0] < 0, camera.idas)
conferir("situacao seguindo", s.situacao() == "seguindo")
conferir("imagem desenhada para a tela", s.imagem()[0] is not None)
# Perdeu a pessoa: a camera fica onde esta.
idas = len(camera.idas)
detector.pessoas = []
rel.t += 2.0
s.passo()
conferir("perdido: nenhum comando", len(camera.idas) == idas and s.situacao() == "perdido", s.situacao())
# Volta perto de onde sumiu: reencontra.
detector.pessoas = [pessoa(0.6, 0.2, 0.76, 0.9)]
rel.t += 0.2
s.passo()
conferir("reencontra perto de onde sumiu", s.situacao() == "seguindo", s.situacao())
# Joystick: a camera andou sem a ponte mandar nada ha mais de 1,5 s.
camera.idas.clear()
s.controle.zerar()
detector.pessoas = [pessoa(0.45, 0.2, 0.55, 0.9)]     # na mira: a ponte nao manda nada
rel.t += 3.0
s.passo()
camera.pos = (0.2, 0.1, 0.0)
rel.t += 0.2
s.passo()
conferir("joystick mexeu: pausa", s.situacao() == "pausado", s.situacao())
detector.pessoas = [pessoa(0.7, 0.2, 0.85, 0.9)]
rel.t += 0.2
s.passo()
conferir("pausado nao manda comando", camera.idas == [], camera.idas)
rel.t += cam.SeguirPastor.PAUSA_JOYSTICK + 0.1
s.passo()
conferir("depois da pausa volta a seguir", s.situacao() == "seguindo" and camera.idas, (s.situacao(), camera.idas))
# Tocar numa pessoa na imagem troca o alvo.
detector.pessoas = [pessoa(0.1, 0.2, 0.25, 0.9), pessoa(0.7, 0.2, 0.85, 0.9)]
s.passo()
conferir("escolher pela tela", s.escolher(0.18, 0.5) and s.alvo.caixa[0] == 0.1, s.alvo.caixa)
s.ligar(False)
conferir("desligar manda a camera parar", camera.paradas == 1 and s.situacao() == "desligado")
# A camera gira: a pessoa (parada no palco) pula na imagem, e o alvo vai junto.
class Palco(CameraFalsa, DetectorFalso):
    """Duas pessoas paradas no palco (em unidades de pan); a camera chega
    onde a ponte manda e a imagem mostra cada uma onde o giro deixa."""

    def __init__(self, pastor, outro, zoom=0.5):
        CameraFalsa.__init__(self)
        self.pos = (0.0, 0.1, zoom)
        self.mundo = (pastor, outro)

    def ir(self, pan, tilt, zoom=None):
        CameraFalsa.ir(self, pan, tilt)
        self.pos = (pan, tilt, self.pos[2])

    def detectar(self, imagem):
        k = cam.campo(cam.CAMPO_PAN, self.pos[2])
        saida = []
        for p in self.mundo:
            x = 0.5 + (self.pos[0] - p) * k          # pan maior -> imagem para a direita
            if -0.05 < x < 1.05:
                saida.append(pessoa(x - 0.05, 0.25, x + 0.05, 0.95))
        return saida


rel3 = Relogio()
palco = Palco(pastor=-0.03, outro=0.055)    # zoom 0,5: pastor em x~0,72, o outro em ~0,09
s3 = cam.SeguirPastor(palco, ImagemFalsa(rel3), palco, cam.Controle(), agora=rel3, aviso=lambda *_: None)
s3._thread = object()
s3.ligar(True)
for _ in range(8):
    s3.passo()
    rel3.t += 0.25
conferir("girando, continua no pastor e o poe no centro",
         s3.situacao() == "seguindo" and abs(palco.pos[0] - (-0.03)) < 0.01 and abs(cam._centro(s3.alvo.caixa)[0] - 0.5) < 0.08,
         (s3.situacao(), palco.pos, s3.alvo.caixa))
for passo in range(16):                     # o pastor anda para a direita da camera
    palco.mundo = (max(-0.08, -0.03 - 0.005 * (passo + 1)), 0.055)
    s3.passo()
    rel3.t += 0.25
for _ in range(4):
    s3.passo()
    rel3.t += 0.25
conferir("o pastor anda e a camera vai junto (e nao troca de pessoa)",
         s3.situacao() == "seguindo" and abs(palco.pos[0] - (-0.08)) < 0.012, (s3.situacao(), palco.pos, s3.alvo.caixa))

# Erro na camera nao derruba o laco: vira texto.
class CameraQuebrada(CameraFalsa):
    def posicao(self):
        raise cam.ErroCamera("a câmera não respondeu (timeout)")


s2 = cam.SeguirPastor(CameraQuebrada(), ImagemFalsa(rel), detector, cam.Controle(), agora=rel, aviso=lambda *_: None)
try:
    s2.passo()
    conferir("erro de camera sobe como ErroCamera", False)
except cam.ErroCamera:
    conferir("erro de camera sobe como ErroCamera", True)

# -- passo das cues -----------------------------------------------------------
print("\n== passo camera das cues")


class PortaFalsa:
    def __init__(self):
        self.log = []

    def disponivel(self):
        return True

    def seguir(self, ligar):
        self.log.append(("seguir", ligar))

    def preset(self, n):
        self.log.append(("preset", n))


porta = PortaFalsa()
r = cues.executar({"passos": [{"camera": {"seguir": True}}]}, {"camera": porta})
conferir("seguir: true", r[0]["estado"] == "ok" and porta.log == [("seguir", True)], r)
porta.log.clear()
r = cues.executar({"passos": [{"camera": {"preset": 2, "seguir": True}}]}, {"camera": porta})
conferir("preset e seguir: para, vai, segue", porta.log == [("seguir", False), ("preset", 2), ("seguir", True)], porta.log)
porta.log.clear()
r = cues.executar({"passos": [{"camera": {"preset": 5, "seguir": False}}]}, {"camera": porta})
conferir("preset sem seguir", porta.log == [("seguir", False), ("preset", 5)], porta.log)
r = cues.executar({"passos": [{"camera": {"preset": 200}}]}, {"camera": porta})
conferir("preset fora da faixa: erro", r[0]["estado"] == "erro", r)
r = cues.executar({"passos": [{"camera": "seguir"}]}, {"camera": porta})
conferir("mal escrito: erro", r[0]["estado"] == "erro", r)
r = cues.executar({"passos": [{"camera": {"seguir": True}}, {"esperar": 0}]}, {})
conferir("sem camera: pulado e a cue segue", r[0]["estado"] == "pulado" and len(r) == 2, r)

# -- tela de acoes ------------------------------------------------------------
print("\n== ajustes.py: ida e volta")
tela = ajustes._acoes_dos_momentos({"pregacao": [{"tipo": "ptz", "acao": "preset_seguir", "preset": "3"}],
                                    "teatro": [{"tipo": "ptz", "acao": "parar"}],
                                    "louvor": [{"tipo": "ptz", "acao": "preset", "preset": 1}],
                                    "palavra": [{"tipo": "ptz", "acao": "seguir"}]})
conferir("validacao", tela["pregacao"] == [{"tipo": "ptz", "acao": "preset_seguir", "preset": 3}], tela)
juntos = tela["pregacao"] + tela["teatro"] + tela["louvor"] + tela["palavra"]
motor = ajustes.passos_da_cue(juntos)
conferir("passos_da_cue", motor == [{"camera": {"preset": 3, "seguir": True}}, {"camera": {"seguir": False}},
                                     {"camera": {"preset": 1, "seguir": False}}, {"camera": {"seguir": True}}], motor)
volta, perdidos = ajustes.tela_da_cue(motor)
conferir("tela_da_cue devolve o mesmo", volta == juntos and perdidos == 0, (volta, perdidos))
for ruim, nome in (({"tipo": "ptz"}, "sem acao"), ({"tipo": "ptz", "acao": "girar"}, "acao desconhecida"),
                   ({"tipo": "ptz", "acao": "preset", "preset": 0}, "preset 0"),
                   ({"tipo": "ptz", "acao": "preset"}, "preset sem numero")):
    try:
        ajustes._acoes_dos_momentos({"x": [ruim]})
        conferir(nome + " e recusado", False)
    except ValueError:
        conferir(nome + " e recusado", True)

# -- rotas ----------------------------------------------------------------------
print("\n== rotas /api/camera e o painel")
import app as ponte  # noqa: E402

ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
ponte._pecas["camera"] = None
j = cli.get("/api/camera").get_json()
conferir("sem camera: disponivel falso com motivo", j.get("disponivel") is False and j.get("motivo"), j)
conferir("sem camera: ligar da 400", cli.post("/api/camera/seguir", json={"ligar": True}, headers=H).status_code == 400)
conferir("sem camera: o painel nao mostra", ponte._estado_da_camera() is None)
r = cues.executar({"passos": [{"camera": {"seguir": True}}]}, ponte._contexto)
conferir("sem camera: passo pulado", r[0]["estado"] == "pulado", r)

rel2 = Relogio()
cam2, det2 = CameraFalsa(), DetectorFalso()
falso = cam.SeguirPastor(cam2, ImagemFalsa(rel2), det2, cam.Controle(), agora=rel2, aviso=lambda *_: None)
falso._thread = object()
ponte._pecas["camera"] = falso
conferir("a pagina abre", cli.get("/camera").status_code == 200)
j = cli.get("/api/camera").get_json()
conferir("GET com camera", j.get("disponivel") is True and j.get("estado") == "desligado", j)
r = cli.post("/api/camera/seguir", json={"ligar": True}, headers=H)
conferir("ligar pela rota", r.status_code == 200 and falso.seguindo, r.get_json())
conferir("o painel mostra o estado", ponte._estado_da_camera() == {"estado": "ninguem"}, ponte._estado_da_camera())
corpo, codigo = ponte._acao_do_painel({"tipo": "camera_seguir", "ligar": False}, "local")
conferir("botao do painel desliga", codigo == 200 and not falso.seguindo, corpo)
corpo, codigo = ponte._acao_do_painel({"tipo": "camera_seguir", "ligar": True}, "local")
conferir("botao do painel liga", codigo == 200 and falso.seguindo, corpo)
r = cli.post("/api/camera/preset", json={"numero": 2}, headers=H)
conferir("preset pela rota desliga o seguir", r.status_code == 200 and not falso.seguindo, r.get_json())
r = cli.post("/api/camera/preset", json={"numero": 9, "salvar": True}, headers=H)
conferir("salvar preset", r.status_code == 200, r.get_json())
conferir("preset 0: 400", cli.post("/api/camera/preset", json={"numero": 0}, headers=H).status_code == 400)
det2.pessoas = [pessoa(0.4, 0.2, 0.6, 0.9)]
falso.passo()
r = cli.post("/api/camera/escolher", json={"x": 0.5, "y": 0.5}, headers=H)
conferir("escolher pela rota", r.status_code == 200, r.get_json())
conferir("escolher no vazio: 404", cli.post("/api/camera/escolher", json={"x": 0.05, "y": 0.05}, headers=H).status_code == 404)
conferir("escolher fora da faixa: 400", cli.post("/api/camera/escolher", json={"x": 2, "y": 0.5}, headers=H).status_code == 400)

# Nomes das posicoes (tela nova, 19/12/2026)
r = cli.post("/api/camera/nome", json={"numero": 2, "nome": "  Púlpito   central "}, headers=H)
conferir("dar nome a uma posicao", r.status_code == 200 and r.get_json()["nomes"].get("2") == "Púlpito central", r.get_json())
conferir("o estado leva os nomes", cli.get("/api/camera").get_json().get("nomes", {}).get("2") == "Púlpito central")
conferir("nome fora da faixa: 400", cli.post("/api/camera/nome", json={"numero": 9, "nome": "x"}, headers=H).status_code == 400)
r = cli.post("/api/camera/nome", json={"numero": 2, "nome": ""}, headers=H)
conferir("nome vazio apaga", "2" not in r.get_json()["nomes"], r.get_json())
r = cues.executar({"passos": [{"camera": {"preset": 4, "seguir": True}}]}, ponte._contexto)
conferir("passo das cues pela porta do app", r[0]["estado"] == "ok" and falso.seguindo, r)
ponte._pecas["camera"] = None

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
