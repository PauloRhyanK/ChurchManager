"""Medidores, espectro, onset, BPM e click (A03, L01).

Barato de proposito: roda a cada bloco (10 ms) para 32 canais. O que pesa
(FFT, percentil, autocorrelacao) roda a cada N blocos e o resultado fica
valendo ate a proxima vez.

  * pico_db e pico de AMOSTRA (sample peak), nao true peak.
  * indices de canal aqui sao 0-based (o operador ve 1-32 no mixer).
"""

import collections
import math

import numpy as np

PISO_DB = -120.0
LIMITE_CLIP = 0.999
BANDAS_HZ = (120.0, 500.0, 2000.0, 5000.0, 10000.0)   # 6 bandas: <120 ... >10k
NOMES_BANDAS = ("<120", "120-500", "500-2k", "2k-5k", "5k-10k", ">10k")


def _db_pot(p):
    return 10.0 * np.log10(np.maximum(p, 1e-12))


class Analisador:
    """Por canal: rms_db, pico_db, clip, ativo, bandas_db, envelope, onset,
    ruido_estimado_db. processar() devolve arrays numpy de tamanho canais
    (bandas_db: (canais, 6))."""

    def __init__(self, taxa=48000, canais=32, fft_tamanho=2048, fft_cada=5, limiar_db=-50.0, histerese_db=6.0,
                 onset_min_db=6.0, onset_refratario_s=0.08, ruido_janela_s=3.0, ruido_percentil=10.0):
        self.taxa = int(taxa)
        self.canais = int(canais)
        c = self.canais
        self.fft_tamanho = int(fft_tamanho)
        self.fft_cada = max(1, int(fft_cada))
        self.limiar_db = np.full(c, float(limiar_db))
        self.histerese_db = np.full(c, float(histerese_db))
        self.onset_min_db = float(onset_min_db)
        self.onset_refratario_s = float(onset_refratario_s)
        self.ruido_percentil = float(ruido_percentil)
        self._ruido_janela_s = float(ruido_janela_s)
        self._buf = np.zeros((self.fft_tamanho, c))
        self._pos = 0
        self._janela = np.hanning(self.fft_tamanho)
        self._soma_w2 = float(np.sum(self._janela ** 2))
        freqs = np.fft.rfftfreq(self.fft_tamanho, 1.0 / self.taxa)
        peso = np.full(freqs.size, 2.0)
        peso[0] = 0.0                          # DC nao e som
        if self.fft_tamanho % 2 == 0:
            peso[-1] = 1.0
        self._peso = peso / (self.fft_tamanho * self._soma_w2)
        self._inicios = np.searchsorted(freqs, (0.0,) + BANDAS_HZ)
        self._inicios[0] = 1
        self.bandas_db = np.full((c, 6), PISO_DB)
        self._ativo = np.zeros(c, bool)
        self._e_ant = np.full(c, PISO_DB)
        self._flux_media = np.zeros(c)
        self._flux_desvio = np.full(c, 1.0)
        self._refrat = np.zeros(c)
        self._hist_rms = None
        self._hist_pos = 0
        self.ruido_estimado_db = np.full(c, PISO_DB)
        self._n = 0

    def definir_limiar(self, c, db, histerese_db=None):
        """Limiar de 'ativo' do canal c (0-based)."""
        if not -100.0 <= float(db) <= 0.0:
            raise ValueError("limiar de atividade fora de -100..0 dBFS: {}".format(db))
        self.limiar_db[int(c)] = float(db)
        if histerese_db is not None:
            self.histerese_db[int(c)] = max(0.0, float(histerese_db))

    def _espectro(self):
        buf = np.roll(self._buf, -self._pos, axis=0)
        pot = np.abs(np.fft.rfft(buf * self._janela[:, None], axis=0)) ** 2 * self._peso[:, None]
        self.bandas_db = _db_pot(np.add.reduceat(pot, self._inicios, axis=0).T)

    def processar(self, dados):
        x = np.asarray(dados, dtype=np.float64)
        ruins = ~np.isfinite(x)
        if ruins.any():
            x = np.where(ruins, 0.0, x)
        n_l = x.shape[0]
        c = self.canais
        dt = n_l / self.taxa
        ms = np.einsum("lc,lc->c", x, x) / max(n_l, 1)
        a = np.abs(x)
        pico = a.max(axis=0) if n_l else np.zeros(c)
        rms_db = _db_pot(ms)
        pico_db = 20.0 * np.log10(np.maximum(pico, 1e-6))
        clip = np.count_nonzero(a >= LIMITE_CLIP, axis=0)

        limiar = np.where(self._ativo, self.limiar_db - self.histerese_db, self.limiar_db)
        self._ativo = rms_db > limiar

        # anel para a FFT
        n = self.fft_tamanho
        if n_l >= n:
            self._buf[:] = x[-n:]
            self._pos = 0
        else:
            fim = self._pos + n_l
            if fim <= n:
                self._buf[self._pos:fim] = x
            else:
                k = n - self._pos
                self._buf[self._pos:] = x[:k]
                self._buf[:n_l - k] = x[k:]
            self._pos = fim % n
        self._n += 1
        if self._n % self.fft_cada == 0:
            self._espectro()

        # piso de ruido por percentil do RMS recente
        if self._hist_rms is None:
            tam = max(10, int(round(self._ruido_janela_s / max(dt, 1e-6))))
            self._hist_rms = np.full((tam, c), np.nan)
        self._hist_rms[self._hist_pos] = rms_db
        self._hist_pos = (self._hist_pos + 1) % self._hist_rms.shape[0]
        if self._n % 10 == 0:
            self.ruido_estimado_db = np.nanpercentile(self._hist_rms, self.ruido_percentil, axis=0)

        # onset por fluxo de energia (dB), limiar adaptativo e refratario
        flux = np.maximum(rms_db - self._e_ant, 0.0)
        self._e_ant = rms_db
        limiar_onset = np.maximum(self.onset_min_db, self._flux_media + 4.0 * self._flux_desvio)
        self._refrat = np.maximum(self._refrat - dt, 0.0)
        onset = ((flux > limiar_onset) & (self._refrat <= 0.0) & (rms_db > self.ruido_estimado_db + 6.0)
                 & (rms_db > -80.0))
        self._refrat = np.where(onset, self.onset_refratario_s, self._refrat)
        alfa = 0.05
        self._flux_media += alfa * (flux - self._flux_media)
        self._flux_desvio += alfa * (np.abs(flux - self._flux_media) - self._flux_desvio)

        return {"rms_db": rms_db, "pico_db": pico_db, "clip": clip, "ativo": self._ativo.copy(),
                "bandas_db": self.bandas_db.copy(), "envelope": np.sqrt(ms), "onset": onset,
                "ruido_estimado_db": self.ruido_estimado_db.copy()}


class Agregador:
    """Junta blocos em janelas (padrao 1 s) para persistir a 1 Hz."""

    def __init__(self, janela_s=1.0, taxa_blocos=100):
        self.blocos_por_janela = max(1, int(round(janela_s * taxa_blocos)))
        self._zerar()

    def _zerar(self):
        self._n = 0
        self._pot = None
        self._pico = None
        self._clip = None
        self._ativo = None
        self._bandas = None

    def adicionar(self, m):
        """Soma um resultado do Analisador. Devolve a janela pronta ou None."""
        pot = 10.0 ** (np.asarray(m["rms_db"], dtype=np.float64) / 10.0)
        bandas = 10.0 ** (np.asarray(m["bandas_db"], dtype=np.float64) / 10.0)
        if self._n == 0:
            self._pot = pot.copy()
            self._pico = np.asarray(m["pico_db"], dtype=np.float64).copy()
            self._clip = np.asarray(m["clip"], dtype=np.int64).copy()
            self._ativo = np.asarray(m["ativo"], dtype=np.int64).copy()
            self._bandas = bandas.copy()
        else:
            self._pot += pot
            self._pico = np.maximum(self._pico, m["pico_db"])
            self._clip += np.asarray(m["clip"], dtype=np.int64)
            self._ativo += np.asarray(m["ativo"], dtype=np.int64)
            self._bandas += bandas
        self._n += 1
        if self._n >= self.blocos_por_janela:
            return self.fechar()
        return None

    def fechar(self):
        """Fecha a janela atual (mesmo incompleta). None se vazia."""
        if self._n == 0:
            return None
        n = self._n
        out = {"blocos": n,
               "rms_db": np.round(_db_pot(self._pot / n), 2).tolist(),
               "pico_db": np.round(self._pico, 2).tolist(),
               "clip": self._clip.tolist(),
               "fracao_ativa": np.round(self._ativo / n, 3).tolist(),
               "bandas_db": np.round(_db_pot(self._bandas / n), 2).tolist()}
        self._zerar()
        return out


class EstimadorBPM:
    """BPM 60-200 por autocorrelacao da novidade do envelope (~8 s).

    Nao trava num BPM: cada estimativa olha so o historico; sem periodicidade
    a confianca cai e o bpm pode vir None."""

    def __init__(self, taxa_envelope=100, historico_s=8.0, bpm_min=60.0, bpm_max=200.0, cada=10, minimo_s=3.0):
        self.taxa = float(taxa_envelope)
        self.tam = int(round(historico_s * self.taxa))
        self._nov = collections.deque(maxlen=self.tam)
        self._ant = 0.0
        self.lag_min = int(math.floor(60.0 * self.taxa / bpm_max))
        self.lag_max = int(math.ceil(60.0 * self.taxa / bpm_min))
        self.cada = max(1, int(cada))
        self.minimo = int(round(minimo_s * self.taxa))
        self._k = 0
        self.ultimo = {"bpm": None, "confianca": 0.0}

    def alimentar(self, envelope_bloco, onset=False):
        env = float(np.sum(envelope_bloco))
        if not math.isfinite(env):
            env = 0.0
        nov = max(0.0, env - self._ant)
        if onset:
            nov = max(nov, env)
        self._ant = env
        self._nov.append(nov)
        self._k += 1
        if self._k % self.cada == 0:
            self.ultimo = self._estimar()
        return dict(self.ultimo)

    def _estimar(self):
        n = len(self._nov)
        if n < max(self.minimo, self.lag_max + 2):
            return {"bpm": None, "confianca": 0.0}
        v = np.asarray(self._nov, dtype=np.float64)
        v = v - v.mean()
        energia = float(np.dot(v, v))
        if energia < 1e-14:
            return {"bpm": None, "confianca": 0.0}
        f = np.fft.rfft(v, n=2 * n)
        r = np.fft.irfft(f * np.conj(f), n=2 * n)[:n] / energia
        lags = r[self.lag_min:self.lag_max + 1]
        i = int(np.argmax(lags))
        lag = self.lag_min + i
        pico = float(r[lag])
        if 0 < lag < n - 1:
            a, b, c = r[lag - 1], r[lag], r[lag + 1]
            den = a - 2 * b + c
            desloc = 0.5 * (a - c) / den if abs(den) > 1e-12 else 0.0
            lag_f = lag + max(-0.5, min(0.5, desloc))
        else:
            lag_f = float(lag)
        conf = max(0.0, min(1.0, (pico - 0.15) / 0.45)) * min(1.0, n / self.tam)
        bpm = 60.0 * self.taxa / lag_f
        return {"bpm": round(bpm, 2) if conf > 0.0 else None, "confianca": round(conf, 3)}


class DetectorClick:
    """Click do baterista/VS num canal: pulsos curtos, agudos e regulares.

    alimentar(dados_mono, indice=None) -> {presente, bpm, confianca,
    ultimo_pulso_amostra, ultimo_pulso_s, fase}. fase = fracao do tempo
    ja andada ate o proximo pulso (0..1)."""

    def __init__(self, taxa=48000, sub=48, razao=20.0, piso_db=-60.0, refratario_s=0.12, historico_s=6.0,
                 min_pulsos=4):
        self.taxa = int(taxa)
        self.sub = int(sub)
        self.razao = float(razao)
        self.piso = 10.0 ** (piso_db / 10.0)
        self.refratario = int(refratario_s * self.taxa)
        self.historico = int(historico_s * self.taxa)
        self.min_pulsos = int(min_pulsos)
        self._fundo = self.piso
        self._resto = np.zeros(0)
        self._ult_amostra = 0.0
        self._pos = 0               # indice absoluto do inicio de _resto
        self._pulsos = collections.deque(maxlen=64)
        self._ult_pulso = None

    def alimentar(self, dados, indice=None):
        x = np.asarray(dados, dtype=np.float64).reshape(-1)
        x = np.where(np.isfinite(x), x, 0.0)
        if indice is not None and len(self._resto) == 0:
            self._pos = int(indice)
        d = np.diff(np.concatenate(([self._ult_amostra], x)))
        if x.size:
            self._ult_amostra = x[-1]
        d = np.concatenate((self._resto, d))
        n_k = d.size // self.sub
        usado = n_k * self.sub
        if n_k:
            blocos = d[:usado].reshape(n_k, self.sub)
            energia = np.mean(blocos ** 2, axis=1)
            pico_idx = np.argmax(np.abs(blocos), axis=1)
            for k in range(n_k):
                pos = self._pos + k * self.sub + int(pico_idx[k])
                e = energia[k]
                longe = self._ult_pulso is None or pos - self._ult_pulso > self.refratario
                if e > max(self.piso, self._fundo * self.razao) and longe:
                    self._pulsos.append(pos)
                    self._ult_pulso = pos
                elif self._ult_pulso is None or pos - self._ult_pulso > self.taxa * 0.03:
                    self._fundo += 0.05 * (e - self._fundo)
                    self._fundo = max(self._fundo, 1e-12)
        self._resto = d[usado:].copy()
        self._pos += usado
        agora = self._pos + self._resto.size
        while self._pulsos and agora - self._pulsos[0] > self.historico:
            self._pulsos.popleft()
        return self._resultado(agora)

    def _resultado(self, agora):
        vazio = {"presente": False, "bpm": None, "confianca": 0.0, "ultimo_pulso_amostra": self._ult_pulso,
                 "ultimo_pulso_s": None if self._ult_pulso is None else self._ult_pulso / self.taxa, "fase": None}
        if len(self._pulsos) < self.min_pulsos:
            return vazio
        p = np.asarray(self._pulsos, dtype=np.float64)
        iv = np.diff(p)
        med = float(np.median(iv))
        if med <= 0:
            return vazio
        desvio = float(np.median(np.abs(iv - med))) / med
        bons = iv[np.abs(iv - med) <= 0.05 * med]
        periodo = float(bons.mean()) if bons.size else med
        conf = max(0.0, min(1.0, 1.0 - desvio * 10.0)) * min(1.0, bons.size / (self.min_pulsos - 1))
        bpm = 60.0 * self.taxa / periodo
        recente = (agora - p[-1]) < 2.5 * periodo
        presente = bool(recente and conf >= 0.5 and 30.0 <= bpm <= 300.0)
        out = dict(vazio)
        out.update({"presente": presente, "bpm": round(bpm, 2) if presente else None,
                    "confianca": round(conf if recente else 0.0, 3),
                    "fase": round(((agora - p[-1]) / periodo) % 1.0, 3) if presente else None})
        return out
