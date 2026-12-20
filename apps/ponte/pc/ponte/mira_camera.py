"""Mirar pela camera do OBS (/calibrar, 20/12/2026).

Em vez de a pessoa acertar o X com as setas, a Ponte olha a camera do palco
e leva o feixe sozinha ate o ponto da imagem onde o X esta.

COMO ACHA A LUZ. Duas fotos seguidas da mesma camera: uma com a cabeca acesa
e outra com ela escura. O que mudou entre as duas e o feixe dela e nada mais
(as outras luzes, o telao e as pessoas paradas somem na diferenca). O ponto
mais claro da diferenca, com a mancha em volta, e onde o feixe bate.

COMO LEVA ATE O X. Nao precisa saber onde a camera esta nem onde a cabeca
esta: mexe um pouco o pan, ve para onde a mancha andou; mexe um pouco o tilt,
ve de novo. Isso diz "um passo de pan anda tanto na imagem". Dai em diante,
em cada volta, calcula o passo que leva a mancha ao X, anda, olha e corrige a
conta com o que viu (Broyden). Para quando a mancha esta em cima do X ou
quando nao melhora mais.

Nada aqui fala com Flask nem com DMX: recebe tres funcoes (foto, mover,
acender/apagar) e devolve o que aconteceu. A conta de mancha usa numpy/OpenCV
(os mesmos do Seguir, instalados sob demanda); o laco e Python puro.
"""

import base64
import math
import threading
import time

TOLERANCIA = 0.012          # fracao da largura da imagem: "em cima do X"
MIN_CONTRASTE = 22          # diferenca minima (0-255) para dizer que e o feixe
SONDA = 5                   # unidades DMX de cada passo de sonda
MAIOR_PASSO = 36            # unidades DMX por volta, no maximo
VOLTAS = 14
ESPERA_MOVER_S = 0.65       # a cabeca anda e a camera atrasa
ESPERA_LUZ_S = 0.4


class ErroCamera(Exception):
    pass


def _cv():
    try:
        import cv2
        import numpy
    except ImportError:
        raise ErroCamera("falta o OpenCV neste PC (instalando, tente em alguns minutos)")
    return cv2, numpy


def foto_do_obs(cliente, fonte, largura=640):
    """Uma foto cinza (numpy) da fonte do OBS e o jpeg cru dela."""
    cv2, np = _cv()
    r = cliente.pedir("GetSourceScreenshot", {"sourceName": fonte, "imageFormat": "jpg",
                                              "imageWidth": int(largura), "imageCompressionQuality": 70})
    bruto = str((r or {}).get("imageData") or "")
    if "," not in bruto:
        raise ErroCamera("o OBS não devolveu a imagem da câmera {!r}".format(fonte))
    dados = base64.b64decode(bruto.split(",", 1)[1])
    imagem = cv2.imdecode(np.frombuffer(dados, dtype=np.uint8), cv2.IMREAD_COLOR)
    if imagem is None:
        raise ErroCamera("imagem da câmera ilegível")
    return imagem


def cinza(imagem):
    cv2, _ = _cv()
    return imagem if imagem.ndim == 2 else cv2.cvtColor(imagem, cv2.COLOR_BGR2GRAY)


def achar_mancha(acesa, escura):
    """(x, y, forca) do feixe, x e y de 0 a 1, ou None se nao ha feixe claro.
    `acesa` e `escura`: fotos cinza do mesmo tamanho."""
    cv2, np = _cv()
    a, e = cinza(acesa), cinza(escura)
    if a.shape != e.shape:
        e = cv2.resize(e, (a.shape[1], a.shape[0]))
    d = a.astype(np.int16) - e.astype(np.int16)
    d = np.clip(d, 0, 255).astype(np.uint8)
    lado = max(3, (min(d.shape) // 60) | 1)
    d = cv2.GaussianBlur(d, (lado, lado), 0)
    _, forca, _, (mx, my) = cv2.minMaxLoc(d)
    if forca < MIN_CONTRASTE:
        return None
    _, rotulos = cv2.connectedComponents((d >= forca * 0.5).astype(np.uint8))
    so = rotulos == rotulos[my, mx]
    pesos = d.astype(np.float64) * so
    total = pesos.sum()
    if total <= 0:
        return None
    ys, xs = np.indices(d.shape)
    alto, largo = d.shape
    return (float((xs * pesos).sum() / total) / largo, float((ys * pesos).sum() / total) / alto, float(forca))


def _resolver2(J, v):
    """J (2x2, colunas = d(imagem)/d(pan), d(imagem)/d(tilt)) . x = v."""
    (a, b), (c, d) = J
    det = a * d - b * c
    if abs(det) < 1e-9:
        return None
    return ((d * v[0] - b * v[1]) / det, (-c * v[0] + a * v[1]) / det)


class Servo:
    """O laco de mirar. Ganchos:
      foto()            -> imagem (numpy) da camera
      mover(dp, dt)     -> anda a cabeca (relativo, em unidades DMX)
      luz(acesa)        -> acende/apaga so esta cabeca
      parar             -> threading.Event (interrompe)
    """

    def __init__(self, foto, mover, luz, dormir=time.sleep, espera_mover=ESPERA_MOVER_S,
                 espera_luz=ESPERA_LUZ_S, achar=achar_mancha, avisar=None):
        self.foto, self.mover, self.luz = foto, mover, luz
        self.dormir, self.espera_mover, self.espera_luz = dormir, espera_mover, espera_luz
        self.achar = achar
        self.avisar = avisar or (lambda **k: None)

    def onde(self):
        """Onde o feixe esta agora (x, y) ou None. Deixa a cabeca acesa."""
        self.luz(False)
        self.dormir(self.espera_luz)
        escura = self.foto()
        self.luz(True)
        self.dormir(self.espera_luz)
        acesa = self.foto()
        m = self.achar(acesa, escura)
        return None if m is None else (m[0], m[1])

    def _andar(self, dp, dt):
        self.mover(int(dp), int(dt))
        self.dormir(self.espera_mover)

    def mirar(self, alvo, parar, tolerancia=TOLERANCIA, voltas=VOLTAS):
        """Leva o feixe ao ponto `alvo` (x, y de 0 a 1) da imagem.
        {ok, motivo, erro, voltas, mancha}."""
        def fim(ok, motivo, p=None, n=0):
            erro = None if p is None else math.hypot(alvo[0] - p[0], alvo[1] - p[1])
            return {"ok": ok, "motivo": motivo, "erro": None if erro is None else round(erro, 4), "voltas": n,
                    "mancha": None if p is None else [round(p[0], 4), round(p[1], 4)]}

        p0 = self.onde()
        if p0 is None:
            return fim(False, "não vejo esta luz na câmera: traga o feixe com o joystick até aparecer")
        self.avisar(mancha=p0)
        if math.hypot(alvo[0] - p0[0], alvo[1] - p0[1]) <= tolerancia:
            return fim(True, "já está no X", p0)
        # Sonda: um passo de pan e um de tilt. Se a cabeca estiver na cerca,
        # o passo para um lado nao anda; tenta o outro.
        colunas = []
        atual = p0
        for eixo in (0, 1):
            col = None
            for sinal in (1, -1):
                if parar.is_set():
                    return fim(False, "parado", atual)
                d = (SONDA * sinal, 0) if eixo == 0 else (0, SONDA * sinal)
                self._andar(*d)
                novo = self.onde()
                if novo is None:
                    self._andar(-d[0], -d[1])       # sumiu da imagem: volta
                    continue
                mov = (novo[0] - atual[0], novo[1] - atual[1])
                if math.hypot(*mov) < 0.004:        # nao andou (cerca)
                    continue
                col = (mov[0] / d[0] if d[0] else mov[0] / d[1], mov[1] / d[0] if d[0] else mov[1] / d[1])
                atual = novo
                self.avisar(mancha=atual)
                break
            if col is None:
                return fim(False, "a luz não anda na câmera (fora da imagem ou no limite)", atual)
            colunas.append(col)
        J = [[colunas[0][0], colunas[1][0]], [colunas[0][1], colunas[1][1]]]
        melhor = (math.hypot(alvo[0] - atual[0], alvo[1] - atual[1]), atual)
        parado = 0
        for n in range(1, voltas + 1):
            if parar.is_set():
                return fim(False, "parado", atual, n)
            e = (alvo[0] - atual[0], alvo[1] - atual[1])
            if math.hypot(*e) <= tolerancia:
                return fim(True, "no X", atual, n)
            passo = _resolver2(J, e)
            if passo is None:
                return fim(False, "a câmera não consegue ver os dois movimentos", atual, n)
            maior = max(abs(passo[0]), abs(passo[1]))
            if maior > MAIOR_PASSO:
                passo = (passo[0] * MAIOR_PASSO / maior, passo[1] * MAIOR_PASSO / maior)
            dp, dt = int(round(passo[0])), int(round(passo[1]))
            if not dp and not dt:
                # menos de uma unidade: e o mais perto que o DMX chega
                return fim(True, "o mais perto que a luz chega", atual, n)
            self._andar(dp, dt)
            novo = self.onde()
            if novo is None:
                self._andar(-dp, -dt)
                return fim(False, "a luz saiu da imagem no caminho", atual, n)
            # Broyden: corrige a conta com o que de fato andou
            mov = (novo[0] - atual[0], novo[1] - atual[1])
            prev = (J[0][0] * dp + J[0][1] * dt, J[1][0] * dp + J[1][1] * dt)
            q = float(dp * dp + dt * dt)
            for i in (0, 1):
                J[i][0] += (mov[i] - prev[i]) * dp / q
                J[i][1] += (mov[i] - prev[i]) * dt / q
            atual = novo
            self.avisar(mancha=atual)
            dist = math.hypot(alvo[0] - atual[0], alvo[1] - atual[1])
            if dist < melhor[0] - 0.002:
                melhor, parado = (dist, atual), 0
            else:
                parado += 1
                if parado >= 3:
                    return fim(dist <= tolerancia * 2, "não chega mais perto", atual, n)
        return fim(math.hypot(alvo[0] - atual[0], alvo[1] - atual[1]) <= tolerancia * 2, "acabaram as tentativas", atual, voltas)


class Mirador:
    """Uma mira por vez, numa thread. O estado vai para a tela no retrato."""

    def __init__(self):
        self._tranca = threading.Lock()
        self._thread = None
        self._parar = threading.Event()
        self.estado = {"estado": "parado"}

    def ocupado(self):
        return self._thread is not None and self._thread.is_alive()

    def parar(self):
        self._parar.set()
        t = self._thread
        if t is not None and t is not threading.current_thread():
            t.join(timeout=5)

    def comecar(self, servo, alvo, unidade, marca=None, depois=None):
        self.parar()
        self._parar = threading.Event()
        parar = self._parar
        with self._tranca:
            self.estado = {"estado": "mirando", "unidade": unidade, "marca": marca, "alvo": list(alvo), "mancha": None}

        def avisar(**k):
            with self._tranca:
                if self.estado.get("estado") == "mirando":
                    self.estado.update({c: list(v) if isinstance(v, tuple) else v for c, v in k.items()})

        servo.avisar = avisar

        def rodar():
            try:
                r = servo.mirar(alvo, parar)
            except Exception as erro:          # sessao fechou, OBS caiu...
                r = {"ok": False, "motivo": str(erro)[:160], "erro": None, "voltas": 0, "mancha": None}
            if depois and r.get("ok") and not parar.is_set():
                try:
                    r.update(depois() or {})
                except Exception as erro:
                    r.update({"ok": False, "motivo": "não deu para marcar: " + str(erro)[:120]})
            with self._tranca:
                self.estado = dict(r, estado="ok" if r.get("ok") else "falhou", unidade=unidade, marca=marca, alvo=list(alvo))
        self._thread = threading.Thread(target=rodar, daemon=True, name="mira-camera")
        self._thread.start()

    def retrato(self):
        with self._tranca:
            return dict(self.estado)


# -- camera simulada (PONTE_SIMULAR) ---------------------------------------------------
def imagem_simulada(posicoes, acesos, largura=640, alto=360):
    """Um palco escuro com um feixe para cada cabeca acesa. A mancha anda com
    pan/tilt por uma conta torta (girada e com escala diferente por eixo),
    para o laco ter de descobrir sozinho como ela anda."""
    _, np = _cv()
    img = np.full((alto, largura, 3), 38, dtype=np.uint8)
    img[int(alto * 0.62):, :] = 58                       # o chao do palco
    yy, xx = np.indices((alto, largura))
    for e in acesos or []:
        p = (posicoes or {}).get(str(e))
        if not p:
            continue
        a, b = p["pan"] - 128, p["tilt"] - 128
        ang = math.radians(25 + int(e) % 7 * 9)
        x = 0.5 + 0.011 * (a * math.cos(ang) - b * math.sin(ang)) + (int(e) % 5) * 0.03
        y = 0.55 + 0.016 * (a * math.sin(ang) + b * math.cos(ang))
        cx, cy = x * largura, y * alto
        g = np.exp(-(((xx - cx) ** 2) + ((yy - cy) ** 2)) / (2 * (largura * 0.025) ** 2)) * 170
        img = np.clip(img.astype(np.float64) + g[..., None], 0, 255).astype(np.uint8)
    ruido = np.random.default_rng().integers(0, 6, size=img.shape, dtype=np.uint8)
    return np.clip(img.astype(np.int16) + ruido, 0, 255).astype(np.uint8)


def jpeg(imagem, qualidade=70):
    cv2, _ = _cv()
    ok, dados = cv2.imencode(".jpg", imagem, [int(cv2.IMWRITE_JPEG_QUALITY), int(qualidade)])
    if not ok:
        raise ErroCamera("não deu para gerar a imagem")
    return dados.tobytes()
