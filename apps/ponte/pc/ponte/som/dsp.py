"""Filtros, dinamica e limitador do mix digital da transmissao (M02).

Tudo aqui trabalha em blocos (quadros, canais) e guarda estado entre blocos.
Vale para o mixer digital (namespace digital/): nada aqui conversa com a X32.

  * Biquads RBJ (cookbook de Robert Bristow-Johnson), forma direta II
    transposta. Com scipy: scipy.signal.sosfilt (a cascata de lfilter por
    secoes de 2a ordem) com estado zi. Sem scipy: o bloco inteiro sai exato
    por espaco de estados (resposta ao impulso truncada no tamanho do bloco
    via FFT + resposta do estado inicial). Os dois dao o mesmo numero
    (diferenca de arredondamento) e usam o MESMO estado (z1, z2 por secao).
  * Gate e compressor: detector de pico por sub-bloco (32 amostras), ganho
    suavizado por ataque/release e interpolado amostra a amostra.
  * Limitador do master: sem lookahead. O ganho desce na hora (o sub-bloco
    inteiro ja sai com o ganho novo) e sobe em rampa; um clamp final garante
    o teto e conta quantas vezes precisou agir.
  * Suavizador: rampa linear de fader/pan/mute para nao estalar.
"""

import math
import threading

import numpy as np

try:  # scipy e opcional: acelera os filtros, nao muda o resultado
    from scipy import signal as _sinal
    TEM_SCIPY = True
except Exception:  # pragma: no cover - depende da maquina
    _sinal = None
    TEM_SCIPY = False

_sosfilt_c = None
if TEM_SCIPY:
    # o sosfilt publico gasta mais validando do que filtrando 480 amostras;
    # o nucleo em C (in-place) e usado se existir e conferir com o publico
    try:
        from scipy.signal._sosfilt import _sosfilt as _nucleo
        _t_sos = np.array([[0.2, 0.3, 0.1, 1.0, -0.5, 0.2]])
        _t_x = np.array([[1.0, -0.5, 0.25, 0.0]])
        _t_z = np.zeros((1, 1, 2))
        _ref = _sinal.sosfilt(_t_sos, _t_x[0], zi=_t_z[0])[0]
        _nucleo(_t_sos, _t_x, _t_z)
        if np.allclose(_t_x[0], _ref):
            _sosfilt_c = _nucleo
    except Exception:  # pragma: no cover - outra versao do scipy
        _sosfilt_c = None

PISO_DB = -120.0
_PISO_LIN = 1e-6
SUB_BLOCO = 32

# limites seguros: (minimo, maximo, unidade, nome para pessoas)
LIMITES = {
    "freq": (20.0, 20000.0, "Hz", "Frequência"),
    "ganho_eq": (-15.0, 15.0, "dB", "Ganho do EQ"),
    "q": (0.3, 10.0, "", "Q"),
    "razao": (1.0, 20.0, ":1", "Razão"),
    "limiar": (-80.0, 0.0, "dBFS", "Limiar"),
    "range": (-80.0, 0.0, "dB", "Range do gate"),
    "ataque_ms": (0.1, 200.0, "ms", "Ataque"),
    "release_ms": (5.0, 3000.0, "ms", "Release"),
    "hold_ms": (0.0, 2000.0, "ms", "Hold"),
    "joelho": (0.0, 24.0, "dB", "Joelho"),
    "ganho_comp": (0.0, 24.0, "dB", "Ganho de compensação"),
    "teto": (-6.0, -0.1, "dBFS", "Teto do limitador"),
    "release_lim_ms": (10.0, 2000.0, "ms", "Release do limitador"),
    "fader": (-120.0, 10.0, "dB", "Fader"),
    "pan": (-1.0, 1.0, "", "Pan"),
}
TIPOS_BANDA = ("sino", "prateleira_grave", "prateleira_aguda")
IDENTIDADE = np.array([1.0, 0.0, 0.0, 0.0, 0.0])


class ErroParametro(ValueError):
    """Parametro fora do limite seguro ou de tipo errado. Mensagem em pt-BR."""


def validar(tipo, valor, nome=None):
    """Numero dentro de LIMITES[tipo] -> float. Senao ErroParametro legivel."""
    minimo, maximo, unidade, rotulo = LIMITES[tipo]
    rotulo = nome or rotulo
    if isinstance(valor, bool) or not isinstance(valor, (int, float, np.integer, np.floating)):
        raise ErroParametro("{}: valor inválido ({!r}); use um número de {:g} a {:g}{}.".format(
            rotulo, valor, minimo, maximo, (" " + unidade) if unidade else ""))
    v = float(valor)
    if not math.isfinite(v) or v < minimo or v > maximo:
        raise ErroParametro("{} fora do limite seguro: {:g}{} (permitido de {:g} a {:g}{}).".format(
            rotulo, v, (" " + unidade) if unidade else "", minimo, maximo, (" " + unidade) if unidade else ""))
    return v


def validar_bool(valor, nome):
    if isinstance(valor, (bool, np.bool_)):
        return bool(valor)
    if isinstance(valor, (int, np.integer)) and valor in (0, 1):
        return bool(valor)
    raise ErroParametro("{}: use ligado ou desligado (true/false), não {!r}.".format(nome, valor))


def _validar_vetor(tipo, valor, canais):
    v = np.broadcast_to(np.asarray(valor, dtype=np.float64), (canais,)).copy()
    minimo, maximo, unidade, rotulo = LIMITES[tipo]
    ruins = ~np.isfinite(v) | (v < minimo) | (v > maximo)
    if ruins.any():
        validar(tipo, float(v[np.argmax(ruins)]))
    return v


def db_para_lin(db):
    """dB -> linear; None ou -inf -> 0."""
    if db is None:
        return 0.0
    db = float(db)
    if db == float("-inf"):
        return 0.0
    return 10.0 ** (db / 20.0)


def lin_para_db(v):
    """Amplitude linear (escalar ou vetor) -> dB com piso PISO_DB."""
    return 20.0 * np.log10(np.maximum(np.abs(v), _PISO_LIN))


def sanear(x):
    """NaN/inf viram 0. Devolve (x, quantos_trocados). Nao copia se nao precisar."""
    ruins = ~np.isfinite(x)
    n = int(np.count_nonzero(ruins))
    if n:
        x = np.where(ruins, 0.0, x)
    return x, n


def ganhos_pan(pan):
    """Lei de pan -3 dB (potencia constante). pan -1 (E) .. 0 .. +1 (D)."""
    teta = (np.asarray(pan, dtype=np.float64) + 1.0) * (math.pi / 4.0)
    return np.cos(teta), np.sin(teta)


# ---------------------------------------------------------------- biquads RBJ

def _w0(freq, taxa):
    freq = validar("freq", freq)
    if freq >= 0.49 * taxa:
        raise ErroParametro("Frequência {:g} Hz acima do limite para a taxa de {} Hz.".format(freq, taxa))
    w0 = 2.0 * math.pi * freq / taxa
    return math.cos(w0), math.sin(w0)


def _normalizar(b0, b1, b2, a0, a1, a2):
    return np.array([b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0])


def coef_passa_altas(freq, taxa, q=0.7071067811865476):
    """Passa-altas de 2a ordem (12 dB/oitava)."""
    cw, sw = _w0(freq, taxa)
    alfa = sw / (2.0 * q)
    return _normalizar((1 + cw) / 2, -(1 + cw), (1 + cw) / 2, 1 + alfa, -2 * cw, 1 - alfa)


def coef_sino(freq, ganho_db, q, taxa):
    """Peaking (sino)."""
    cw, sw = _w0(freq, taxa)
    q = validar("q", q)
    a = 10.0 ** (validar("ganho_eq", ganho_db) / 40.0)
    alfa = sw / (2.0 * q)
    return _normalizar(1 + alfa * a, -2 * cw, 1 - alfa * a, 1 + alfa / a, -2 * cw, 1 - alfa / a)


def coef_prateleira_grave(freq, ganho_db, q, taxa):
    cw, sw = _w0(freq, taxa)
    q = validar("q", q)
    a = 10.0 ** (validar("ganho_eq", ganho_db) / 40.0)
    alfa = sw / (2.0 * q)
    ra = 2.0 * math.sqrt(a) * alfa
    return _normalizar(a * ((a + 1) - (a - 1) * cw + ra), 2 * a * ((a - 1) - (a + 1) * cw),
                       a * ((a + 1) - (a - 1) * cw - ra), (a + 1) + (a - 1) * cw + ra,
                       -2 * ((a - 1) + (a + 1) * cw), (a + 1) + (a - 1) * cw - ra)


def coef_prateleira_aguda(freq, ganho_db, q, taxa):
    cw, sw = _w0(freq, taxa)
    q = validar("q", q)
    a = 10.0 ** (validar("ganho_eq", ganho_db) / 40.0)
    alfa = sw / (2.0 * q)
    ra = 2.0 * math.sqrt(a) * alfa
    return _normalizar(a * ((a + 1) + (a - 1) * cw + ra), -2 * a * ((a - 1) + (a + 1) * cw),
                       a * ((a + 1) + (a - 1) * cw - ra), (a + 1) - (a - 1) * cw + ra,
                       2 * ((a - 1) - (a + 1) * cw), (a + 1) - (a - 1) * cw - ra)


def resposta_db(coefs, freq, taxa):
    """Ganho em dB da cascata (array (S,5) ou (5,)) na frequencia freq."""
    c = np.atleast_2d(np.asarray(coefs, dtype=np.float64))
    z = np.exp(-1j * 2.0 * math.pi * float(freq) / taxa)
    h = np.prod((c[:, 0] + c[:, 1] * z + c[:, 2] * z * z) / (1.0 + c[:, 3] * z + c[:, 4] * z * z))
    return float(20.0 * np.log10(max(abs(h), 1e-12)))


def coef_banda(tipo, freq, ganho_db, q, taxa):
    if tipo == "sino":
        return coef_sino(freq, ganho_db, q, taxa)
    if tipo == "prateleira_grave":
        return coef_prateleira_grave(freq, ganho_db, q, taxa)
    if tipo == "prateleira_aguda":
        return coef_prateleira_aguda(freq, ganho_db, q, taxa)
    raise ErroParametro("Tipo de banda desconhecido: {!r} (use {}).".format(tipo, ", ".join(TIPOS_BANDA)))


class EQCanal:
    """HPF (liga/desliga + frequencia) e 4 bandas parametricas de um canal."""

    ESTAGIOS = 5

    def __init__(self):
        self.hpf_on = False
        self.hpf_freq = 80.0
        self.bandas = [
            {"tipo": "prateleira_grave", "freq": 100.0, "ganho": 0.0, "q": 0.707, "bypass": False},
            {"tipo": "sino", "freq": 400.0, "ganho": 0.0, "q": 1.0, "bypass": False},
            {"tipo": "sino", "freq": 2500.0, "ganho": 0.0, "q": 1.0, "bypass": False},
            {"tipo": "prateleira_aguda", "freq": 8000.0, "ganho": 0.0, "q": 0.707, "bypass": False},
        ]

    def definir_hpf(self, on=None, freq=None):
        if freq is not None:
            self.hpf_freq = validar("freq", freq, "Frequência do HPF")
        if on is not None:
            self.hpf_on = validar_bool(on, "HPF")

    def definir_banda(self, i, tipo=None, freq=None, ganho=None, q=None, bypass=None):
        if i not in (1, 2, 3, 4):
            raise ErroParametro("Banda do EQ inexistente: {!r} (use 1 a 4).".format(i))
        b = dict(self.bandas[i - 1])
        if tipo is not None:
            if tipo not in TIPOS_BANDA:
                raise ErroParametro("Tipo de banda desconhecido: {!r} (use {}).".format(tipo, ", ".join(TIPOS_BANDA)))
            b["tipo"] = tipo
        if freq is not None:
            b["freq"] = validar("freq", freq)
        if ganho is not None:
            b["ganho"] = validar("ganho_eq", ganho)
        if q is not None:
            b["q"] = validar("q", q)
        if bypass is not None:
            b["bypass"] = validar_bool(bypass, "Bypass da banda")
        self.bandas[i - 1] = b

    def coeficientes(self, taxa):
        return coeficientes_eq(self.hpf_on, self.hpf_freq, self.bandas, taxa)


def coeficientes_eq(hpf_on, hpf_freq, bandas, taxa):
    """(5,5): HPF + 4 bandas. Desligado/bypass/ganho 0 -> identidade exata."""
    c = np.tile(IDENTIDADE, (EQCanal.ESTAGIOS, 1))
    if hpf_on:
        c[0] = coef_passa_altas(hpf_freq, taxa)
    for i, b in enumerate(bandas[:4]):
        if not b["bypass"] and abs(float(b["ganho"])) > 1e-9:
            c[i + 1] = coef_banda(b["tipo"], b["freq"], b["ganho"], b["q"], taxa)
    return c


def _simular_cascata(sos, x, z):
    """Laco amostra a amostra (DF2T), vetorizado em (canais, virtuais).

    sos (C,S,5); x (L,C,V); z (C,V,S,2) e alterado. Devolve (y, trajetoria do
    estado da entrada virtual 0 (L,C,S,2)). So usado para montar o plano."""
    n_l, n_c, n_v = x.shape
    n_s = sos.shape[1]
    b0, b1, b2, a1, a2 = (sos[:, None, :, k] for k in range(5))
    y = np.empty_like(x)
    traj = np.empty((n_l, n_c, n_s, 2))
    for n in range(n_l):
        v = x[n]
        for s in range(n_s):
            saida = b0[:, :, s] * v + z[:, :, s, 0]
            z[:, :, s, 0] = b1[:, :, s] * v - a1[:, :, s] * saida + z[:, :, s, 1]
            z[:, :, s, 1] = b2[:, :, s] * v - a2[:, :, s] * saida
            v = saida
        y[n] = v
        traj[n] = z[:, 0]
    return y, traj


def _montar_plano(sos, n_l):
    """Plano exato de um bloco de n_l amostras para a cascata sos (C,S,5):
    y = conv(h[:n_l], x) + Z @ s ; s' = Phi @ s + Gam @ x."""
    n_c, n_s = sos.shape[:2]
    n_e = 2 * n_s
    x = np.zeros((n_l, n_c, 1 + n_e))
    x[0, :, 0] = 1.0
    z = np.zeros((n_c, 1 + n_e, n_s, 2))
    for j in range(n_e):
        z[:, 1 + j, j // 2, j % 2] = 1.0
    y, traj = _simular_cascata(sos, x, z)
    nfft = 1 << int(math.ceil(math.log2(max(2, 2 * n_l - 1))))
    return {
        "nfft": nfft,
        "H": np.fft.rfft(y[:, :, 0], n=nfft, axis=0),                       # (F,C)
        "Z": np.ascontiguousarray(y[:, :, 1:].transpose(1, 0, 2)),           # (C,L,E)
        "Phi": z[:, 1:].reshape(n_c, n_e, n_e).transpose(0, 2, 1).copy(),    # (C,E,E)
        "Gam": traj.reshape(n_l, n_c, n_e)[::-1].transpose(1, 2, 0).copy(),  # (C,E,L)
    }


def _juntar_plano(velho, novo, canais):
    p = {k: (v.copy() if isinstance(v, np.ndarray) else v) for k, v in velho.items()}
    idx = np.asarray(sorted(canais))
    p["H"][:, idx] = novo["H"]
    p["Z"][idx] = novo["Z"]
    p["Phi"][idx] = novo["Phi"]
    p["Gam"][idx] = novo["Gam"]
    return p


class BancoBiquad:
    """N canais x S secoes biquad em cascata, estado persistente entre blocos.

    definir() pode ser chamado de outra thread: monta tudo fora e troca uma
    referencia (o processar nunca espera)."""

    def __init__(self, canais, estagios=EQCanal.ESTAGIOS, bloco=480, usar_scipy=None):
        self.canais = int(canais)
        self.estagios = int(estagios)
        self.usar_scipy = TEM_SCIPY if usar_scipy is None else (bool(usar_scipy) and TEM_SCIPY)
        self._z = np.zeros((self.canais, self.estagios, 2))
        sos = np.tile(IDENTIDADE, (self.canais, self.estagios, 1))
        self._tranca = threading.Lock()  # so entre quem chama definir()
        self._coef = self._preparar(sos, {} if self.usar_scipy else {bloco: None}, None, None)

    def _preparar(self, sos, planos_velhos, velho, canais):
        sos = np.array(sos, dtype=np.float64)
        sos6 = np.ascontiguousarray(
            np.concatenate([sos[:, :, :3], np.ones(sos.shape[:2] + (1,)), sos[:, :, 3:]], axis=2))
        ident = np.all(sos == IDENTIDADE, axis=(1, 2))
        planos = {}
        if not self.usar_scipy:
            for n_l in planos_velhos:
                if velho is not None and canais is not None and planos_velhos[n_l] is not None:
                    idx = sorted(canais)
                    planos[n_l] = _juntar_plano(planos_velhos[n_l], _montar_plano(sos[idx], n_l), idx)
                else:
                    planos[n_l] = _montar_plano(sos, n_l)
        return {"sos": sos, "sos6": sos6, "ident": ident, "planos": planos}

    @property
    def sos(self):
        return self._coef["sos"]

    def definir(self, sos, canais=None):
        """sos (C,S,5) [b0,b1,b2,a1,a2]. canais: so estes mudaram (acelera o
        caminho sem scipy)."""
        sos = np.asarray(sos, dtype=np.float64)
        if sos.shape != (self.canais, self.estagios, 5):
            raise ErroParametro("Coeficientes com formato errado: {}.".format(sos.shape))
        with self._tranca:
            velho = self._coef
            self._coef = self._preparar(sos, velho["planos"], velho, canais)

    def zerar(self):
        self._z = np.zeros_like(self._z)

    def processar(self, x):
        """x (L,C) float64 -> y (L,C) float64."""
        coef = self._coef
        if self.usar_scipy:
            return self._processar_scipy(x, coef)
        return self._processar_numpy(x, coef)

    def _processar_scipy(self, x, coef):
        z = self._z
        ident = coef["ident"]
        sos6 = coef["sos6"]
        if _sosfilt_c is not None:
            xt = np.array(x.T, dtype=np.float64, order="C")     # (C,L), filtrado no lugar
            for c in range(self.canais):
                if ident[c] and not z[c].any():
                    continue
                _sosfilt_c(sos6[c], xt[c:c + 1], z[c:c + 1])
            return xt.T
        y = np.array(x, dtype=np.float64, copy=True)
        for c in range(self.canais):
            if ident[c] and not z[c].any():
                continue
            y[:, c], z[c] = _sinal.sosfilt(sos6[c], x[:, c], zi=z[c])
        return y

    def _processar_numpy(self, x, coef):
        n_l = x.shape[0]
        plano = coef["planos"].get(n_l)
        if plano is None:  # tamanho de bloco novo: monta uma vez e guarda
            plano = _montar_plano(coef["sos"], n_l)
            coef["planos"][n_l] = plano
        s = self._z.reshape(self.canais, -1, 1)                       # (C,E,1)
        nfft = plano["nfft"]
        y = np.fft.irfft(np.fft.rfft(x, n=nfft, axis=0) * plano["H"], n=nfft, axis=0)[:n_l]
        y += np.matmul(plano["Z"], s)[:, :, 0].T
        xt = np.ascontiguousarray(x.T)[:, :, None]                     # (C,L,1)
        s_novo = np.matmul(plano["Phi"], s) + np.matmul(plano["Gam"], xt)
        self._z = s_novo.reshape(self.canais, self.estagios, 2)
        return y


# ---------------------------------------------------------------- dinamica

def _niveis_pico(x, sub):
    n_l, n_c = x.shape
    n_k = -(-n_l // sub)
    a = np.abs(x)
    if n_k * sub != n_l:
        a = np.concatenate([a, np.zeros((n_k * sub - n_l, n_c))])
    return a.reshape(n_k, sub, n_c).max(axis=1), n_k


def _interpolar(g_ant, g, sub, n_l):
    """g_ant (C,), g (K,C) -> (L,C): rampa linear dentro de cada sub-bloco."""
    inicio = np.vstack([g_ant[None, :], g[:-1]])
    frac = np.arange(1, sub + 1, dtype=np.float64) / sub
    gg = inicio[:, None, :] + (g - inicio)[:, None, :] * frac[None, :, None]
    return gg.reshape(-1, g.shape[1])[:n_l]


def _coef_tempo(ms, taxa, sub):
    return np.exp(-sub / (taxa * np.maximum(ms, 1e-3) / 1000.0))


class Gate:
    """Gate por canal (vetorizado). range = atenuacao com o gate fechado."""

    HISTERESE_DB = 3.0

    def __init__(self, canais, taxa=48000, sub=SUB_BLOCO):
        self.canais = int(canais)
        self.taxa = int(taxa)
        self.sub = int(sub)
        c = self.canais
        self._p = {"limiar": np.full(c, -50.0), "range": np.full(c, -40.0), "ataque_ms": np.full(c, 0.5),
                   "release_ms": np.full(c, 150.0), "hold_ms": np.full(c, 50.0), "ligado": np.zeros(c, bool)}
        self._abertura = np.ones(c)
        self._hold = np.zeros(c)
        self._g_ant = np.ones(c)
        self.ganho_db = np.zeros(c)

    def configurar(self, limiar_db=None, range_db=None, ataque_ms=None, release_ms=None, hold_ms=None,
                   ligado=None):
        """Cada argumento: escalar (todos os canais) ou vetor (C,)."""
        p = dict(self._p)
        c = self.canais
        if limiar_db is not None:
            p["limiar"] = _validar_vetor("limiar", limiar_db, c)
        if range_db is not None:
            p["range"] = _validar_vetor("range", range_db, c)
        if ataque_ms is not None:
            p["ataque_ms"] = _validar_vetor("ataque_ms", ataque_ms, c)
        if release_ms is not None:
            p["release_ms"] = _validar_vetor("release_ms", release_ms, c)
        if hold_ms is not None:
            p["hold_ms"] = _validar_vetor("hold_ms", hold_ms, c)
        if ligado is not None:
            p["ligado"] = np.broadcast_to(np.asarray(ligado, dtype=bool), (c,)).copy()
        self._p = p

    def processar(self, x):
        p = self._p
        lig = p["ligado"]
        if not lig.any():
            self._abertura[:] = 1.0
            self._g_ant[:] = 1.0
            self.ganho_db = np.zeros(self.canais)
            return x
        sub = self.sub
        niveis, n_k = _niveis_pico(x, sub)
        niveis_db = lin_para_db(niveis)
        dt = sub / self.taxa
        ca = _coef_tempo(p["ataque_ms"], self.taxa, sub)
        cr = _coef_tempo(p["release_ms"], self.taxa, sub)
        hold_s = p["hold_ms"] / 1000.0
        lim_alto = p["limiar"]
        lim_baixo = p["limiar"] - self.HISTERESE_DB
        a = self._abertura
        h = self._hold
        ab = np.empty((n_k, self.canais))
        for k in range(n_k):
            acima = niveis_db[k] > np.where(a > 0.5, lim_baixo, lim_alto)
            h = np.where(acima, hold_s, h - dt)
            a = np.where(acima | (h > 0.0), 1.0 + (a - 1.0) * ca, a * cr)
            ab[k] = a
        h = np.maximum(h, 0.0)
        g = 10.0 ** (p["range"] * (1.0 - ab) / 20.0)
        g[:, ~lig] = 1.0
        a = np.where(lig, a, 1.0)
        self._abertura, self._hold = a, h
        gg = _interpolar(self._g_ant, g, sub, x.shape[0])
        self._g_ant = gg[-1].copy()
        self.ganho_db = lin_para_db(self._g_ant)
        return x * gg


class Compressor:
    """Compressor por canal (vetorizado), joelho suave, ganho de compensacao."""

    def __init__(self, canais, taxa=48000, sub=SUB_BLOCO):
        self.canais = int(canais)
        self.taxa = int(taxa)
        self.sub = int(sub)
        c = self.canais
        self._p = {"limiar": np.full(c, -20.0), "razao": np.full(c, 3.0), "ataque_ms": np.full(c, 10.0),
                   "release_ms": np.full(c, 150.0), "joelho": np.full(c, 6.0), "ganho": np.zeros(c),
                   "ligado": np.zeros(c, bool)}
        self._gr = np.zeros(c)       # reducao suavizada (dB, <= 0)
        self._g_ant = np.ones(c)
        self.reducao_db = np.zeros(c)

    def configurar(self, limiar_db=None, razao=None, ataque_ms=None, release_ms=None, joelho_db=None,
                   ganho_db=None, ligado=None):
        p = dict(self._p)
        c = self.canais
        if limiar_db is not None:
            p["limiar"] = _validar_vetor("limiar", limiar_db, c)
        if razao is not None:
            p["razao"] = _validar_vetor("razao", razao, c)
        if ataque_ms is not None:
            p["ataque_ms"] = _validar_vetor("ataque_ms", ataque_ms, c)
        if release_ms is not None:
            p["release_ms"] = _validar_vetor("release_ms", release_ms, c)
        if joelho_db is not None:
            p["joelho"] = _validar_vetor("joelho", joelho_db, c)
        if ganho_db is not None:
            p["ganho"] = _validar_vetor("ganho_comp", ganho_db, c)
        if ligado is not None:
            p["ligado"] = np.broadcast_to(np.asarray(ligado, dtype=bool), (c,)).copy()
        self._p = p

    @staticmethod
    def curva(nivel_db, limiar, razao, joelho):
        """Reducao estatica (dB, <= 0) para o nivel de entrada."""
        acima = nivel_db - limiar
        inclinacao = 1.0 / razao - 1.0
        joelho = np.maximum(joelho, 1e-9)
        dura = inclinacao * acima
        suave = inclinacao * (acima + joelho / 2.0) ** 2 / (2.0 * joelho)
        return np.where(2.0 * acima < -joelho, 0.0, np.where(2.0 * np.abs(acima) <= joelho, suave, dura))

    def processar(self, x):
        p = self._p
        lig = p["ligado"]
        if not lig.any():
            self._gr[:] = 0.0
            self._g_ant[:] = 1.0
            self.reducao_db = np.zeros(self.canais)
            return x
        sub = self.sub
        niveis, n_k = _niveis_pico(x, sub)
        alvo = self.curva(lin_para_db(niveis), p["limiar"], p["razao"], p["joelho"])
        ca = _coef_tempo(p["ataque_ms"], self.taxa, sub)
        cr = _coef_tempo(p["release_ms"], self.taxa, sub)
        gr = self._gr
        hist = np.empty((n_k, self.canais))
        for k in range(n_k):
            coef = np.where(alvo[k] < gr, ca, cr)
            gr = alvo[k] + (gr - alvo[k]) * coef
            hist[k] = gr
        hist[:, ~lig] = 0.0
        g = 10.0 ** ((hist + np.where(lig, p["ganho"], 0.0)) / 20.0)
        self._gr = np.where(lig, gr, 0.0)
        gg = _interpolar(self._g_ant, g, sub, x.shape[0])
        self._g_ant = gg[-1].copy()
        self.reducao_db = -self._gr
        return x * gg


class Limitador:
    """Limitador estereo ligado (mesmo ganho nos dois lados), sem lookahead.

    Nao tem como desligar. Garantia: nenhuma amostra sai acima do teto."""

    def __init__(self, taxa=48000, teto_db=-1.0, release_ms=150.0, sub=SUB_BLOCO):
        self.taxa = int(taxa)
        self.sub = int(sub)
        self._cfg = None
        self.configurar(teto_db, release_ms)
        self._g = 1.0
        self.reducao_db = 0.0
        self.acima_bloco = 0      # amostras que passariam do teto sem o limitador
        self.clamps_bloco = 0     # amostras que so o clamp final segurou
        self.clamps = 0           # total desde o comeco

    @property
    def teto_db(self):
        return self._cfg[0]

    @property
    def release_ms(self):
        return self._cfg[1]

    def configurar(self, teto_db=None, release_ms=None):
        teto = validar("teto", teto_db) if teto_db is not None else self._cfg[0]
        rel = validar("release_lim_ms", release_ms) if release_ms is not None else self._cfg[1]
        self._cfg = (teto, rel, 10.0 ** (teto / 20.0), float(_coef_tempo(rel, self.taxa, self.sub)))

    def processar(self, x):
        _, _, teto, coef = self._cfg
        n_l = x.shape[0]
        sub = self.sub
        pico = np.abs(x).max(axis=1)
        self.acima_bloco = int(np.count_nonzero(pico > teto))
        n_k = -(-n_l // sub)
        if n_k * sub != n_l:
            pico = np.concatenate([pico, np.zeros(n_k * sub - n_l)])
        pk = pico.reshape(n_k, sub).max(axis=1)
        precisa = np.minimum(1.0, teto / np.maximum(pk, 1e-12))
        ganhos = np.empty(n_l + (n_k * sub - n_l))
        g = self._g
        menor = 1.0
        for k in range(n_k):
            seg = ganhos[k * sub:(k + 1) * sub]
            if precisa[k] < g:
                g_novo = precisa[k]
                seg[:] = g_novo               # desce na hora, o sub-bloco todo
            else:
                g_novo = min(precisa[k], 1.0 - (1.0 - g) * coef)
                seg[:] = g + (g_novo - g) * (np.arange(1, sub + 1) / sub)
            g = g_novo
            menor = min(menor, g)
        ganhos = ganhos[:n_l]
        self._g = float(ganhos[-1]) if n_l else g
        y = x * ganhos[:, None]
        # clamp de seguranca (arredondamento): conta se agiu
        fora = np.abs(y) > teto
        self.clamps_bloco = int(np.count_nonzero(fora))
        if self.clamps_bloco:
            self.clamps += self.clamps_bloco
            y = np.clip(y, -teto, teto)
        self.reducao_db = float(-20.0 * math.log10(max(menor, 1e-12)))
        return y


class Suavizador:
    """Rampa linear de n parametros (ganhos lineares). Uma mudanca de alvo
    leva `rampa` amostras, qualquer que seja o tamanho do bloco."""

    def __init__(self, n, rampa_amostras=480, inicial=0.0):
        self.rampa = max(1, int(rampa_amostras))
        self.atual = np.broadcast_to(np.asarray(inicial, dtype=np.float64), (int(n),)).copy()
        self.alvo = self.atual.copy()
        self._passo = np.zeros(int(n))

    def definir_alvo(self, alvo):
        alvo = np.asarray(alvo, dtype=np.float64)
        if np.array_equal(alvo, self.alvo):
            return
        self.alvo = alvo.copy()
        self._passo = np.abs(self.alvo - self.atual) / self.rampa

    def parado(self):
        return np.array_equal(self.atual, self.alvo)

    def rampa_bloco(self, n_l):
        """None se nao esta mexendo (use .atual); senao (L,n)."""
        if self.parado():
            return None
        d = self.alvo - self.atual
        mov = np.minimum(np.arange(1, n_l + 1, dtype=np.float64)[:, None] * self._passo[None, :], np.abs(d))
        vals = self.atual + np.sign(d) * mov
        chegou = np.abs(d) <= self._passo * n_l
        vals[-1] = np.where(chegou, self.alvo, vals[-1])
        self.atual = vals[-1].copy()
        return vals
