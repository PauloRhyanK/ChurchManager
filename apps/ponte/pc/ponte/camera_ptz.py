"""A camera PTZ do teto (ONVIF) e o SEGUIR O PASTOR. Sem Flask.

A CAMERA (medida em 19/12/2026, "4K Conference Camera", firmware V252):
  - ONVIF sem senha em http://<ip>:8000/onvif/ptz_service, perfil PROFILE_000.
  - Pan e tilt de -1 a 1 (tilt de -0,33 a 1), zoom de 0 a 1, 128 presets, home.
  - Responde em 0,03-0,1 s e DIZ ONDE ESTA (GetStatus), mas o MoveStatus vem
    sempre IDLE: nao serve para saber se ela esta andando.
  - ContinuousMove IGNORA o Timeout: anda ate alguem mandar Stop. Por isso o
    seguir NAO usa movimento continuo: se a ponte travasse no meio, a camera
    sairia girando ate o batente.
  - AbsoluteMove ("va ate X") repetido de 4 em 4 por segundo anda LISO, sem
    parar entre um comando e outro. E o que o seguir usa: cada comando tem um
    fim, e a camera para sozinha nele.
  - AbsoluteMove COM <Speed> TRAVA a resposta da camera (timeout). Nunca mandar.
  - Imagem: RTSP rtsp://<ip>:554/stream/sub (640x360). Por UDP perde pacote o
    tempo todo; por TCP, nao. Chega ~0,4 s atrasada (o SDI no OBS, ~0,27 s).

O SEGUIR, em uma frase: acha a pessoa na imagem, ve quanto a cabeca dela esta
fora da mira e manda a camera ir para a posicao que a poe na mira. A conta da
posicao usa ONDE A CAMERA ESTAVA quando a foto foi tirada (a imagem chega
atrasada), entao a camera nao passa do ponto nem fica balancando.

REGRAS:
  - Vem DESLIGADO e nao liga sozinho ao reiniciar a ponte (teatro!). Liga pelo
    painel, pela tela /camera ou por um passo `camera` dos momentos.
  - O zoom e de quem opera: o seguir nunca mexe nele, e se adapta a ele.
  - Perdeu a pessoa: a camera FICA ONDE ESTA. Nao sai procurando.
  - Alguem mexeu no joystick: o seguir espera (PAUSA_JOYSTICK) e depois pega
    quem estiver mais perto do centro da imagem que a pessoa enquadrou.
"""

import math
import os
import re
import threading
import time
import urllib.request
from collections import deque

from . import rastreio


class ErroCamera(Exception):
    pass


# -- ONVIF ----------------------------------------------------------------------

_ENVELOPE = ('<?xml version="1.0" encoding="UTF-8"?>'
             '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" '
             'xmlns:tt="http://www.onvif.org/ver10/schema"><s:Body>{}</s:Body></s:Envelope>')
_PTZ = 'xmlns="http://www.onvif.org/ver20/ptz/wsdl"'


def _num(valor, lo, hi):
    return max(lo, min(hi, float(valor)))


class Onvif:
    """O pouco de ONVIF que a ponte usa. Sem senha (a camera nao pede)."""

    def __init__(self, host, porta=8000, perfil="PROFILE_000", timeout=2.0, abrir=None):
        self.host = str(host)
        self._url = "http://{}:{}/onvif/ptz_service".format(host, int(porta or 8000))
        self._perfil = str(perfil or "PROFILE_000")
        self._timeout = float(timeout)
        self._abrir = abrir or urllib.request.urlopen
        self._tranca = threading.Lock()     # um pedido por vez: a camera e pequena

    def _pedir(self, corpo):
        pedido = urllib.request.Request(self._url, _ENVELOPE.format(corpo).encode("utf-8"),
                                        {"Content-Type": "application/soap+xml; charset=utf-8"})
        with self._tranca:
            try:
                with self._abrir(pedido, timeout=self._timeout) as resposta:
                    return resposta.read().decode("utf-8", "replace")
            except Exception as erro:
                raise ErroCamera("a câmera não respondeu ({})".format(type(erro).__name__))

    def _perfil_xml(self):
        return "<ProfileToken>{}</ProfileToken>".format(self._perfil)

    def posicao(self):
        """(pan, tilt, zoom)."""
        texto = self._pedir("<GetStatus {}>{}</GetStatus>".format(_PTZ, self._perfil_xml()))
        pt = re.search(r'PanTilt[^>]*\bx="([-\d.]+)"[^>]*\by="([-\d.]+)"', texto)
        zoom = re.search(r'<(?:\w+:)?Zoom[^>]*\bx="([-\d.]+)"', texto)
        if not pt:
            raise ErroCamera("a câmera não disse onde está")
        return float(pt.group(1)), float(pt.group(2)), float(zoom.group(1)) if zoom else 0.0

    def ir(self, pan, tilt, zoom=None):
        """AbsoluteMove, SEM <Speed> (trava esta camera). Zoom None = nao mexe."""
        z = '<tt:Zoom x="{:.4f}"/>'.format(_num(zoom, 0, 1)) if zoom is not None else ""
        self._pedir('<AbsoluteMove {}>{}<Position><tt:PanTilt x="{:.4f}" y="{:.4f}"/>{}</Position>'
                    '</AbsoluteMove>'.format(_PTZ, self._perfil_xml(), _num(pan, -1, 1),
                                             _num(tilt, -1, 1), z))

    def parar(self):
        self._pedir("<Stop {}>{}<PanTilt>true</PanTilt><Zoom>true</Zoom></Stop>".format(
            _PTZ, self._perfil_xml()))

    def ir_preset(self, numero):
        self._pedir("<GotoPreset {}>{}<PresetToken>{}</PresetToken></GotoPreset>".format(
            _PTZ, self._perfil_xml(), int(numero)))

    def salvar_preset(self, numero):
        self._pedir("<SetPreset {}>{}<PresetToken>{}</PresetToken></SetPreset>".format(
            _PTZ, self._perfil_xml(), int(numero)))

    def casa(self):
        self._pedir("<GotoHomePosition {}>{}</GotoHomePosition>".format(_PTZ, self._perfil_xml()))


# -- o campo de visao -----------------------------------------------------------
#
# Quanto a imagem anda (em larguras/alturas da imagem) para 1 unidade de pan/
# tilt, em cada zoom. MEDIDO em 19/12/2026 com phaseCorrelate na imagem da rede
# (o zoom 1,0 foi estimado: a medida la nao deu confianca). O sinal diz o
# sentido: pan maior -> a imagem anda para a direita; tilt maior -> para cima.

CAMPO_PAN = ((0.0, 2.54), (0.25, 4.08), (0.5, 7.48), (0.75, 17.8), (1.0, 45.0))
CAMPO_TILT = ((0.0, -2.35), (0.25, -3.71), (0.5, -6.73), (0.75, -15.6), (1.0, -42.0))


def campo(tabela, zoom):
    """Interpola a tabela em escala logaritmica (o zoom e quase exponencial)."""
    z = _num(zoom, 0, 1)
    for (z0, k0), (z1, k1) in zip(tabela, tabela[1:]):
        if z <= z1:
            f = (z - z0) / (z1 - z0)
            sinal = 1 if k0 > 0 else -1
            return sinal * math.exp(math.log(abs(k0)) + f * (math.log(abs(k1)) - math.log(abs(k0))))
    return tabela[-1][1]


# -- a decisao --------------------------------------------------------------------

def cabeca(caixa):
    """O ponto que o seguir poe na mira: o meio do rosto, mais ou menos."""
    x1, y1, x2, y2 = caixa
    return ((x1 + x2) / 2.0, y1 + (y2 - y1) * 0.12)


class Controle:
    """Decide para onde a camera vai. Puro: sem rede, sem imagem (testavel).

    Cada eixo tem uma zona morta com folga: so comeca a andar quando a cabeca
    sai ZONA da mira, e para de corrigir quando volta a menos de um terco
    disso. Sem a folga a camera ficaria tremendo atras de cada respiro.
    """

    def __init__(self, mira=(0.5, 0.3), zona=0.08, zona_tilt=0.12, suavizar=0.5,
                 seguir_altura=True, cerca=None, passo_maximo=0.5,
                 campo_pan=CAMPO_PAN, campo_tilt=CAMPO_TILT):
        self.mira = (float(mira[0]), float(mira[1]))
        self.zona = float(zona)
        self.zona_tilt = float(zona_tilt)
        self.suavizar = _num(suavizar, 0.05, 1.0)
        self.seguir_altura = bool(seguir_altura)
        c = cerca or {}
        self.cerca = (_num(c.get("pan_min", -1), -1, 1), _num(c.get("pan_max", 1), -1, 1),
                      _num(c.get("tilt_min", -0.33), -1, 1), _num(c.get("tilt_max", 1), -1, 1))
        self.passo_maximo = float(passo_maximo)
        self._campo_pan = campo_pan
        self._campo_tilt = campo_tilt
        self.zerar()

    def zerar(self):
        self._andando = [False, False]
        self._alvo = None           # o ultimo (pan, tilt) mandado

    def decidir(self, ponto, na_foto, agora):
        """`ponto` (x, y de 0 a 1) e onde a cabeca esta na imagem; `na_foto` e
        (pan, tilt, zoom) da camera quando a foto foi tirada; `agora`, a posicao
        de agora. Devolve (pan, tilt) para mandar, ou None (fica como esta)."""
        ex = ponto[0] - self.mira[0]
        ey = ponto[1] - self.mira[1]
        erros = (ex, ey if self.seguir_altura else 0.0)
        zonas = (self.zona, self.zona_tilt)
        for eixo in (0, 1):
            if self._andando[eixo]:
                if abs(erros[eixo]) < zonas[eixo] / 3.0:
                    self._andando[eixo] = False
            elif abs(erros[eixo]) > zonas[eixo]:
                self._andando[eixo] = True
        if not any(self._andando):
            return None
        kx = campo(self._campo_pan, na_foto[2])
        ky = campo(self._campo_tilt, na_foto[2])
        anterior = self._alvo or (agora[0], agora[1])
        novo = list(anterior)
        for eixo, (k, erro) in enumerate(((kx, ex), (ky, erros[1]))):
            if not self._andando[eixo]:
                continue
            # Cabeca a direita da mira (erro > 0): a imagem tem de andar para a
            # esquerda, -erro larguras; k diz quantas larguras e 1 de pan.
            passo = max(-self.passo_maximo, min(self.passo_maximo, -erro))
            destino = na_foto[eixo] + passo / k
            novo[eixo] = anterior[eixo] + (destino - anterior[eixo]) * self.suavizar
        pmin, pmax, tmin, tmax = self.cerca
        novo = (max(pmin, min(pmax, novo[0])), max(tmin, min(tmax, novo[1])))
        # Mudanca menor que 1,5% da imagem nao vale um comando.
        if self._alvo is not None and abs((novo[0] - self._alvo[0]) * kx) < 0.015 \
                and abs((novo[1] - self._alvo[1]) * ky) < 0.015:
            return None
        self._alvo = novo
        return novo


# -- a imagem -------------------------------------------------------------------

class ImagemRTSP:
    """Le o RTSP numa thread e guarda so o quadro mais novo (sem fila: fila e
    atraso). Abre sob demanda e fecha quando ninguem pede (FECHAR_EM)."""

    FECHAR_EM = 10.0

    def __init__(self, url, agora=time.monotonic):
        self.url = str(url)
        self._agora = agora
        self._tranca = threading.Lock()
        self._quadro = None
        self._em = None
        self._pedido_em = None
        self._thread = None
        self._erro = None

    def foto(self):
        """(imagem BGR, quando chegou) do quadro mais novo. Levanta ErroCamera."""
        self._pedido_em = self._agora()
        if self._thread is None or not self._thread.is_alive():
            self._thread = threading.Thread(target=self._ler, daemon=True)
            self._thread.start()
        with self._tranca:
            quadro, em, erro = self._quadro, self._em, self._erro
        if quadro is None or em is None or self._agora() - em > 3.0:
            raise ErroCamera(erro or "esperando a imagem da câmera")
        return quadro, em

    def _ler(self):
        cv2, _ = rastreio._cv()
        # TCP: por UDP esta camera perde pacote o tempo todo (medido 19/12).
        os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
        captura = None
        try:
            while self._pedido_em is not None and self._agora() - self._pedido_em < self.FECHAR_EM:
                if captura is None:
                    captura = cv2.VideoCapture(self.url, cv2.CAP_FFMPEG)
                    if not captura.isOpened():
                        captura.release()
                        captura = None
                        with self._tranca:
                            self._erro = "não abri a imagem da câmera ({})".format(self.url)
                        time.sleep(2.0)
                        continue
                ok, quadro = captura.read()
                if not ok:
                    captura.release()
                    captura = None
                    with self._tranca:
                        self._erro = "a imagem da câmera caiu; reconectando"
                    time.sleep(1.0)
                    continue
                with self._tranca:
                    self._quadro, self._em, self._erro = quadro, self._agora(), None
        finally:
            # Soltar SO aqui, na thread que le: soltar de fora no meio de um
            # read() derruba o OpenCV (visto em 19/12).
            if captura is not None:
                captura.release()
            with self._tranca:
                self._quadro = None


class ImagemDoOBS:
    """A fonte da camera no OBS (SDI, ~0,15 s mais rapida que a rede, mas
    custa ao PC do OBS). `obs:<nome da fonte>` no config."""

    def __init__(self, cliente, fonte, largura=640, agora=time.monotonic):
        self._cliente = cliente
        self.fonte = str(fonte)
        self._largura = int(largura)
        self._agora = agora

    def trocar_cliente(self, cliente):
        self._cliente = cliente

    def foto(self):
        import base64
        cv2, np = rastreio._cv()
        em = self._agora()
        try:
            resposta = self._cliente.pedir("GetSourceScreenshot", {
                "sourceName": self.fonte, "imageFormat": "jpg",
                "imageWidth": self._largura, "imageCompressionQuality": 60})
        except Exception as erro:
            raise ErroCamera("o OBS não deu a imagem ({})".format(erro))
        bruto = str(resposta.get("imageData") or "")
        if "," not in bruto:
            raise ErroCamera("o OBS não deu a imagem da fonte {!r}".format(self.fonte))
        dados = np.frombuffer(base64.b64decode(bruto.split(",", 1)[1]), dtype=np.uint8)
        imagem = cv2.imdecode(dados, cv2.IMREAD_COLOR)
        if imagem is None:
            raise ErroCamera("imagem ilegível")
        return imagem, em


# -- o seguir -------------------------------------------------------------------

def _centro(c):
    return ((c[0] + c[2]) / 2.0, (c[1] + c[3]) / 2.0)


class SeguirPastor:
    """O laco: foto, pessoas, alvo, camera. Dorme quando ninguem usa."""

    OLHANDO_POR = 8.0        # segundos que um pedido da tela mantem a imagem
    PAUSA_JOYSTICK = 6.0     # quem opera mexeu: espera isso antes de voltar
    ESQUECER_EM = 8.0        # perdida ha tanto tempo: pega quem esta no centro
    MEXEU = 0.004            # pan/tilt que conta como "alguem mexeu"

    def __init__(self, camera, imagem, detector, controle, fps=6, atraso=0.35,
                 agora=time.monotonic, aviso=print):
        self.camera = camera
        self.imagem_fonte = imagem
        self._detector = detector          # None: monta no primeiro uso
        self.controle = controle
        self._intervalo = 1.0 / max(1.0, min(12.0, float(fps or 6)))
        self.atraso = float(atraso)
        self._agora = agora
        self._aviso = aviso
        self.alvo = rastreio.Alvo(agora)
        self._tranca = threading.Lock()
        self.seguindo = False
        self._olhado_em = None
        self._pausado_ate = None
        self._perdido_desde = None
        self._comando_em = None
        self._posicoes = deque(maxlen=60)    # (quando, pan, tilt, zoom)
        self._foto_anterior = None           # (pan, tilt, zoom) da foto anterior
        self._pessoas = []
        self._jpeg = None
        self._jpeg_em = None
        self._erro = None
        self._fps = 0.0
        self._parar = threading.Event()
        self._acordar = threading.Event()
        self._thread = None
        self.montar_detector = None          # (callable) -> detector

    # -- controle -------------------------------------------------------------

    def comecar(self):
        if self._thread is None:
            self._thread = threading.Thread(target=self._laco, daemon=True)
            self._thread.start()

    def encerrar(self):
        self._parar.set()
        self._acordar.set()
        if self._thread:
            self._thread.join(timeout=3.0)

    def ligar(self, ligar):
        """Liga/desliga. Ligar escolhe sozinho quem esta mais perto do centro."""
        ligar = bool(ligar)
        with self._tranca:
            self.seguindo = ligar
            self.alvo.soltar()
            self.controle.zerar()
            self._pausado_ate = None
            self._perdido_desde = None
        if not ligar:
            try:
                self.camera.parar()
            except ErroCamera:
                pass
        self._acordar.set()
        self.comecar()

    def olhar(self):
        self._olhado_em = self._agora()
        self._acordar.set()
        self.comecar()

    def escolher(self, x, y):
        with self._tranca:
            ok = self.alvo.escolher(self._pessoas, float(x), float(y))
            if ok:
                self.controle.zerar()
                self._perdido_desde = None
                self._pausado_ate = None
            return ok

    # -- leitura --------------------------------------------------------------

    def situacao(self):
        if not self.seguindo:
            return "desligado"
        if self._erro:
            return "erro"
        if self._pausado_ate is not None and self._agora() < self._pausado_ate:
            return "pausado"
        return self.alvo.situacao()        # ninguem, seguindo ou perdido

    def imagem(self):
        self.olhar()
        with self._tranca:
            idade = None if self._jpeg_em is None else self._agora() - self._jpeg_em
            return self._jpeg, "image/jpeg", idade

    def retrato(self):
        with self._tranca:
            return {"estado": self.situacao(), "seguindo": self.seguindo, "erro": self._erro,
                    "pessoas": len(self._pessoas), "fps": round(self._fps, 1),
                    "alvo": list(self.alvo.caixa) if self.alvo.caixa else None,
                    "posicao": list(self._posicoes[-1][1:]) if self._posicoes else None}

    # -- laco -----------------------------------------------------------------

    def _precisa(self):
        return self.seguindo or (self._olhado_em is not None
                                 and self._agora() - self._olhado_em < self.OLHANDO_POR)

    def _laco(self):
        ultimo = None
        while not self._parar.is_set():
            if not self._precisa():
                self._fps = 0.0
                self._acordar.wait(1.0)
                self._acordar.clear()
                continue
            comeco = self._agora()
            try:
                self.passo()
                self._erro = None
            except Exception as erro:
                if self._erro != str(erro):
                    self._aviso("[camera] {}".format(erro))
                self._erro = str(erro)
                self._parar.wait(1.0)
            fim = self._agora()
            if ultimo is not None and fim > ultimo:
                self._fps = self._fps * 0.8 + 0.2 / (fim - ultimo)
            ultimo = fim
            self._parar.wait(max(0.0, self._intervalo - (fim - comeco)))

    def _posicao_em(self, quando):
        """Onde a camera estava em `quando` (a mais perto guardada)."""
        if not self._posicoes:
            return None
        return min(self._posicoes, key=lambda p: abs(p[0] - quando))[1:]

    def _ler_posicao(self):
        agora = self._agora()
        pan, tilt, zoom = self.camera.posicao()
        anterior = self._posicoes[-1] if self._posicoes else None
        self._posicoes.append((agora, pan, tilt, zoom))
        # Joystick: a camera andou sem a ponte ter mandado nada ha um tempo, e
        # nao foi chegando no ultimo destino que a ponte mandou (um "va ate"
        # longo ainda pode estar terminando).
        alvo = self.controle._alvo
        chegando = alvo is not None and anterior is not None and (
            math.hypot(pan - alvo[0], tilt - alvo[1]) + self.MEXEU / 2
            < math.hypot(anterior[1] - alvo[0], anterior[2] - alvo[1]))
        if (self.seguindo and anterior is not None and not chegando
                and (self._comando_em is None or agora - self._comando_em > 1.5)
                and max(abs(pan - anterior[1]), abs(tilt - anterior[2])) > self.MEXEU):
            with self._tranca:
                self._pausado_ate = agora + self.PAUSA_JOYSTICK
                self.alvo.soltar()
                self.controle.zerar()
        return pan, tilt, zoom

    def _compensar_giro(self, na_foto):
        """Desloca a caixa do alvo pelo giro da camera entre a foto anterior e
        esta (pan maior -> a imagem anda para a direita; tilt maior -> sobe)."""
        anterior, self._foto_anterior = self._foto_anterior, na_foto
        if anterior is None or self.alvo.caixa is None:
            return
        zoom = na_foto[2]
        dx = (na_foto[0] - anterior[0]) * campo(self.controle._campo_pan, zoom)
        dy = (na_foto[1] - anterior[1]) * campo(self.controle._campo_tilt, zoom)
        if abs(dx) < 0.002 and abs(dy) < 0.002:
            return
        x1, y1, x2, y2 = self.alvo.caixa
        self.alvo.caixa = [x1 + dx, y1 + dy, x2 + dx, y2 + dy]
        if self.alvo.pes:
            self.alvo.pes = (self.alvo.pes[0] + dx, self.alvo.pes[1] + dy)

    def _escolher_sozinho(self, pessoas):
        """Ninguem escolhido: a pessoa mais perto do centro da imagem, se ela
        estiver na parte do meio. Gente na borda nao: no teste de verdade a
        primeira foto so achou alguem no canto, e a camera foi atras dele."""
        pessoas = [p for p in pessoas if abs(_centro(p["caixa"])[0] - 0.5) < 0.3]
        if not pessoas:
            return
        mais = min(pessoas, key=lambda p: math.hypot(_centro(p["caixa"])[0] - 0.5,
                                                     _centro(p["caixa"])[1] - 0.5))
        c = _centro(mais["caixa"])
        self.alvo.escolher(pessoas, c[0], c[1])

    def _reencontrar(self, pessoas, agora):
        """Perdida: volta para quem aparece perto de onde ela sumiu; depois
        de ESQUECER_EM, para quem esta no centro."""
        if not pessoas or self.alvo.caixa is None:
            return
        if self._perdido_desde is None:
            self._perdido_desde = agora
        onde = _centro(self.alvo.caixa)
        perto = min(pessoas, key=lambda p: math.hypot(_centro(p["caixa"])[0] - onde[0],
                                                      _centro(p["caixa"])[1] - onde[1]))
        c = _centro(perto["caixa"])
        if math.hypot(c[0] - onde[0], c[1] - onde[1]) < 0.2:
            self.alvo.escolher(pessoas, c[0], c[1])
            self._perdido_desde = None
        elif agora - self._perdido_desde > self.ESQUECER_EM:
            self.alvo.soltar()
            self._escolher_sozinho(pessoas)
            self._perdido_desde = None

    def passo(self):
        cv2, _ = rastreio._cv()
        imagem, chegou_em = self.imagem_fonte.foto()
        posicao = self._ler_posicao()
        pessoas = self._detector_ou_montar().detectar(imagem)
        agora = self._agora()
        na_foto = self._posicao_em(chegou_em - self.atraso) or posicao
        comando = None
        with self._tranca:
            self._pessoas = pessoas
            # A camera girou desde a foto anterior: tudo na imagem andou junto
            # (com zoom medio, um passo pequeno anda 20% da tela). Leva a caixa
            # da pessoa junto ANTES de procurar por ela; sem isso o alvo "sumia"
            # a cada giro (visto no teste de verdade em 19/12).
            self._compensar_giro(na_foto)
            pausado = self._pausado_ate is not None and agora < self._pausado_ate
            if self.seguindo and not pausado:
                if self.alvo.caixa is None:
                    self._escolher_sozinho(pessoas)
                else:
                    self.alvo.atualizar(pessoas)
                    if self.alvo.situacao() == "perdido":
                        self._reencontrar(pessoas, agora)
                if self.alvo.situacao() == "seguindo":
                    self._perdido_desde = None
                    comando = self.controle.decidir(cabeca(self.alvo.caixa), na_foto, posicao)
        if comando is not None:
            self.camera.ir(comando[0], comando[1])
            self._comando_em = self._agora()
        self._desenhar(cv2, imagem, pessoas)

    def _detector_ou_montar(self):
        if self._detector is None:
            if self.montar_detector is None:
                raise ErroCamera("sem detector de pessoas")
            self._detector = self.montar_detector()
        return self._detector

    def _desenhar(self, cv2, imagem, pessoas):
        alto, largo = imagem.shape[:2]
        with self._tranca:
            caixa = list(self.alvo.caixa) if self.alvo.caixa else None
            situacao = self.situacao()
        for p in pessoas:
            x1, y1, x2, y2 = p["caixa"]
            cv2.rectangle(imagem, (int(x1 * largo), int(y1 * alto)), (int(x2 * largo), int(y2 * alto)),
                          (200, 200, 200), 1)
        if caixa:
            cor = (80, 220, 80) if situacao == "seguindo" else (40, 160, 245)
            x1, y1, x2, y2 = caixa
            cv2.rectangle(imagem, (int(x1 * largo), int(y1 * alto)), (int(x2 * largo), int(y2 * alto)), cor, 3)
            hx, hy = cabeca(caixa)
            cv2.circle(imagem, (int(hx * largo), int(hy * alto)), 5, cor, -1)
        mx, my = self.controle.mira
        # Laranja (o OpenCV e BGR: azul, verde, vermelho).
        cv2.drawMarker(imagem, (int(mx * largo), int(my * alto)), (40, 160, 245), cv2.MARKER_CROSS, 18, 2)
        ok, saida = cv2.imencode(".jpg", imagem, [int(cv2.IMWRITE_JPEG_QUALITY), 70])
        with self._tranca:
            self._jpeg = saida.tobytes() if ok else None
            self._jpeg_em = self._agora()


def montar(conf, cliente_obs=None, raiz=".", aviso=print):
    """SeguirPastor do bloco `camera_ptz` do config. O detector so e montado
    no primeiro uso (o OpenCV pode nao estar instalado)."""
    conf = conf or {}
    camera = Onvif(conf.get("host", "192.168.1.189"), conf.get("porta", 8000),
                   conf.get("perfil", "PROFILE_000"))
    fonte = str(conf.get("imagem") or "rtsp")
    if fonte.startswith("obs:"):
        if cliente_obs is None:
            raise ErroCamera("imagem pelo OBS, mas o OBS está desligado no config")
        imagem = ImagemDoOBS(cliente_obs, fonte[4:])
    else:
        imagem = ImagemRTSP(conf.get("rtsp") or "rtsp://{}:554/stream/sub".format(conf.get("host", "192.168.1.189")))
    mira = conf.get("mira") or {}
    controle = Controle(mira=(mira.get("x", 0.5), mira.get("y", 0.3)),
                        zona=conf.get("zona", 0.08), zona_tilt=conf.get("zona_altura", 0.12),
                        suavizar=conf.get("suavizar", 0.5),
                        seguir_altura=conf.get("seguir_altura", True), cerca=conf.get("cerca"))
    seguir = SeguirPastor(camera, imagem, None, controle, fps=conf.get("fps", 6),
                          atraso=conf.get("atraso", 0.4 if not fonte.startswith("obs:") else 0.25),
                          aviso=aviso)
    detector_conf = {"modelo": conf.get("modelo"), "confianca": conf.get("confianca", 0.4)}
    seguir.montar_detector = lambda: rastreio.montar_detector(detector_conf, raiz)
    return seguir
