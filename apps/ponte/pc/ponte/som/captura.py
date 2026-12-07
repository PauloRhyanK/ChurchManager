"""Captura de audio do estudio (A01): um produtor, varios consumidores isolados.

Regras (docs/som/CONTRATOS.md, secoes 1 e 3):

  * O callback do driver so copia o bloco para um buffer pre-alocado e faz
    put_nowait num anel limitado. Nada de log, evento, rede ou disco ali.
  * Um Distribuidor faz o fan-out: cada consumidor (mixer, analise, gravacao,
    SRT...) tem a SUA fila limitada. Consumidor lento perde os blocos MAIS
    ANTIGOS da propria fila e conta; nao atrasa o produtor nem os outros.
  * Toda perda vira contador e lacuna agregada (telemetry.gap), no maximo uma
    por consumidor a cada 5 s, emitida por uma thread de supervisao.
  * Eventos RT01 (audio.capture.*) tambem saem so da thread de supervisao.
  * Indice absoluto de amostras: o 1o quadro de cada Bloco. E continuo dentro
    de um stream. Quando o dispositivo cai e volta, nasce um stream_id novo,
    o indice SALTA o equivalente ao tempo sem dados (fica monotono e
    aproximadamente alinhado ao relogio) e a lacuna e registrada com o
    intervalo de indices e de horario.
  * Dispositivo ocupado (ex.: Reaper com exclusividade) => estado `ocupado` e
    nova tentativa com backoff. Nunca pedimos modo exclusivo (nada de
    WasapiSettings(exclusive=True)): quem manda na placa e o Reaper.
"""

import collections
import threading
import time
import uuid

import numpy as np

Bloco = collections.namedtuple("Bloco", "indice taxa dados utc mono_ns flags")
# indice: amostra absoluta do 1o quadro (int); dados: np.float32 (quadros, canais);
# utc: estimativa do 1o quadro (s); mono_ns: idem no relogio monotonico;
# flags: {"overflow": bool, "simulado": bool, "stream_id": str, "novo_stream": bool}

ESTADOS = ("parado", "iniciando", "capturando", "sem_dispositivo", "ocupado", "erro", "indisponivel")
MOTIVO_SEM_SD = "Biblioteca de áudio ausente: instale requirements-som.txt (sounddevice) no PC do som."
API_PREFERIDAS = ("Windows WDM-KS", "ASIO", "Windows WASAPI", "MME")


class _Perda:
    """Agrega perdas (intervalo de indices) ate a supervisao registrar."""

    __slots__ = ("indice_inicial", "indice_final", "quadros", "blocos", "utc_ini", "utc_fim")

    def __init__(self, bloco):
        self.indice_inicial = bloco.indice
        self.indice_final = bloco.indice + len(bloco.dados)
        self.quadros = 0
        self.blocos = 0
        self.utc_ini = bloco.utc
        self.utc_fim = bloco.utc
        self.somar(bloco)

    def somar(self, bloco):
        n = len(bloco.dados)
        self.quadros += n
        self.blocos += 1
        self.indice_final = max(self.indice_final, bloco.indice + n)
        if bloco.utc is not None:
            self.utc_fim = bloco.utc + n / float(bloco.taxa)


class Assinatura:
    """Fila propria de um consumidor. Thread-safe; trava curta."""

    def __init__(self, nome, max_blocos=64):
        if max_blocos < 1:
            raise ValueError("max_blocos precisa ser >= 1")
        self.nome = str(nome)
        self.max_blocos = int(max_blocos)
        self._fila = collections.deque()
        self._cond = threading.Condition(threading.Lock())
        self.perdidos = 0           # blocos descartados (os mais antigos)
        self.quadros_perdidos = 0
        self.lacunas = 0            # lacunas registradas (telemetry.gap)
        self.entregues = 0
        self.cancelada = False
        self._pendente = None       # _Perda ainda nao registrada
        self._ultima_lacuna = None  # monotonic da ultima telemetry.gap

    def _por(self, bloco):
        """Chamado pelo produtor. Nunca bloqueia (so a trava curta)."""
        with self._cond:
            if self.cancelada:
                return
            if len(self._fila) >= self.max_blocos:
                velho = self._fila.popleft()
                self.perdidos += 1
                self.quadros_perdidos += len(velho.dados)
                if self._pendente is None:
                    self._pendente = _Perda(velho)
                else:
                    self._pendente.somar(velho)
            self._fila.append(bloco)
            self._cond.notify()

    def obter(self, timeout=None):
        """Proximo Bloco ou None (timeout ou cancelada)."""
        with self._cond:
            if not self._fila and not self.cancelada:
                self._cond.wait(timeout)
            if self._fila:
                self.entregues += 1
                return self._fila.popleft()
            return None

    def na_fila(self):
        with self._cond:
            return len(self._fila)

    def cancelar(self):
        with self._cond:
            self.cancelada = True
            self._fila.clear()
            self._cond.notify_all()

    def _tirar_pendente(self, agora, intervalo, forcar):
        with self._cond:
            if self._pendente is None:
                return None
            if not forcar and self._ultima_lacuna is not None and agora - self._ultima_lacuna < intervalo:
                return None
            perda, self._pendente = self._pendente, None
            self._ultima_lacuna = agora
            self.lacunas += 1
            return perda

    def status(self):
        with self._cond:
            return {"nome": self.nome, "na_fila": len(self._fila), "max_blocos": self.max_blocos,
                    "perdidos": self.perdidos, "quadros_perdidos": self.quadros_perdidos,
                    "lacunas": self.lacunas, "entregues": self.entregues}


class Distribuidor:
    """Fan-out de Blocos para as assinaturas. publicar() e chamado por UMA
    thread produtora (nunca pelo callback do driver). revisar() e chamado
    pela supervisao e registra as lacunas agregadas."""

    def __init__(self, registro=None, recurso="audio/captura", intervalo_lacuna=5.0):
        self.registro = registro
        self.recurso = recurso
        self.intervalo_lacuna = float(intervalo_lacuna)
        self._assinaturas = []
        self._tranca = threading.Lock()

    def inscrever(self, nome, max_blocos=64):
        ass = Assinatura(nome, max_blocos)
        with self._tranca:
            if any(a.nome == ass.nome and not a.cancelada for a in self._assinaturas):
                raise ValueError("já existe um consumidor chamado {!r}".format(ass.nome))
            self._assinaturas = [a for a in self._assinaturas if not a.cancelada] + [ass]
        return ass

    def assinaturas(self):
        with self._tranca:
            return [a for a in self._assinaturas if not a.cancelada]

    def publicar(self, bloco):
        for ass in self._assinaturas:      # lista trocada inteira; leitura sem trava e segura
            ass._por(bloco)

    def revisar(self, forcar=False, agora=None):
        """Registra (fora de qualquer callback) as perdas agregadas. Devolve
        quantas lacunas registrou."""
        agora = time.monotonic() if agora is None else agora
        feitas = 0
        for ass in list(self._assinaturas):
            perda = ass._tirar_pendente(agora, self.intervalo_lacuna, forcar)
            if perda is None:
                continue
            feitas += 1
            if self.registro is not None:
                self.registro.registrar_gap(
                    "consumidor_lento", recurso="{}/consumidor/{}".format(self.recurso, ass.nome),
                    inicio=perda.utc_ini, fim=perda.utc_fim, consumidor=ass.nome,
                    indice_inicial=perda.indice_inicial, indice_final=perda.indice_final,
                    quadros_perdidos=perda.quadros, blocos_perdidos=perda.blocos)
        return feitas


class CapturaBase:
    """Estado, contadores, supervisao e eventos comuns. Subclasses produzem
    blocos chamando _entregar() de UMA thread propria (nunca do callback)."""

    api = None
    origem_eventos = ("sistema", "observed")

    def __init__(self, taxa=48000, canais=32, bloco=480, registro=None, relogio=None,
                 intervalo_saude=5.0, intervalo_lacuna=5.0, intervalo_supervisao=0.25):
        self.taxa = int(taxa)
        self.canais = int(canais)
        self.bloco = int(bloco)
        self.registro = registro
        self.relogio = relogio
        self.intervalo_saude = float(intervalo_saude)
        self.intervalo_supervisao = float(intervalo_supervisao)
        self.distribuidor = Distribuidor(registro, "audio/captura", intervalo_lacuna)
        self.dispositivo = None
        self.stream_id = None
        self._tranca = threading.Lock()
        self._estado = "parado"
        self._erro = None
        self._parar = threading.Event()
        self._supervisor = None
        self._pendentes = collections.deque(maxlen=256)   # eventos a emitir pela supervisao
        self._eventos_descartados = 0
        self._ultima_saude = None
        # contadores
        self.blocos = 0
        self.quadros = 0
        self.overflows = 0
        self.descontinuidades = 0
        self.reconexoes = 0
        self._indice = 0            # proximo indice esperado
        self._ultimo_mono = None    # time.monotonic() do ultimo bloco entregue
        self._ultimo_fim_utc = None
        self._inicio = None

    # -- relogio -------------------------------------------------------------------
    def _agora_utc(self):
        return self.relogio.agora() if self.relogio is not None else time.time()

    # -- API publica ---------------------------------------------------------------
    def inscrever(self, nome, max_blocos=64):
        return self.distribuidor.inscrever(nome, max_blocos)

    @property
    def estado(self):
        return self._estado

    def comecar(self):
        if self._supervisor is not None:
            return self
        self._parar.clear()
        self._inicio = time.monotonic()
        self._supervisor = threading.Thread(target=self._supervisionar, name="som-captura-supervisao", daemon=True)
        self._supervisor.start()
        self._iniciar()
        return self

    def parar(self, esperar=3.0):
        if self._supervisor is None:
            return
        self._parar.set()
        self._encerrar(esperar)
        self._supervisor.join(esperar)
        self._supervisor = None
        estado_antes = self._estado
        self._mudar_estado("parado")
        self._emitir_pendentes()
        self.distribuidor.revisar(forcar=True)      # perda que ainda nao virou lacuna
        if estado_antes != "indisponivel":
            self._emitir("audio.capture.stopped", {"blocos": self.blocos, "quadros": self.quadros,
                                                   "stream_id": self.stream_id})

    def status(self):
        idade = None
        if self._ultimo_mono is not None:
            idade = round((time.monotonic() - self._ultimo_mono) * 1000.0, 1)
        return {"estado": self._estado, "dispositivo": self.dispositivo, "api": self.api,
                "taxa": self.taxa, "canais": self.canais, "bloco": self.bloco,
                "stream_id": self.stream_id, "blocos": self.blocos, "quadros": self.quadros,
                "overflows": self.overflows, "descontinuidades": self.descontinuidades,
                "reconexoes": self.reconexoes, "ultimo_bloco_idade_ms": idade, "erro": self._erro,
                "indice_atual": self._indice, "eventos_descartados": self._eventos_descartados,
                "consumidores": [a.status() for a in self.distribuidor.assinaturas()]}

    # -- para subclasses -------------------------------------------------------------
    def _iniciar(self):
        raise NotImplementedError

    def _encerrar(self, esperar):
        pass

    def _mudar_estado(self, novo, erro=None):
        assert novo in ESTADOS, novo
        with self._tranca:
            antigo = self._estado
            self._estado = novo
            if novo in ("capturando", "parado"):
                self._erro = None
            elif erro is not None:
                self._erro = erro
        if antigo != novo and novo in ("sem_dispositivo", "ocupado", "erro", "indisponivel"):
            self._pendente("audio.capture.error", {"estado": novo, "erro": erro, "anterior": antigo})

    def _novo_stream(self, dispositivo=None, motivo="inicio"):
        """Abre um stream logico. Se havia outro, registra a lacuna do tempo
        sem dados e faz o indice saltar o equivalente."""
        antigo = self.stream_id
        self.stream_id = str(uuid.uuid4())
        if dispositivo is not None:
            self.dispositivo = dispositivo
        lacuna = None
        if antigo is not None and self._ultimo_fim_utc is not None:
            agora = self._agora_utc()
            quadros = max(0, int(round((agora - self._ultimo_fim_utc) * self.taxa)))
            lacuna = {"indice_inicial": self._indice, "quadros_perdidos": quadros,
                      "inicio": self._ultimo_fim_utc, "fim": agora}
            self._indice += quadros
            self.reconexoes += 1
        self._mudar_estado("capturando")
        self._pendente("audio.capture.started", {"stream_id": self.stream_id, "dispositivo": self.dispositivo,
                                                 "api": self.api, "taxa": self.taxa, "canais": self.canais,
                                                 "bloco": self.bloco, "indice_inicial": self._indice,
                                                 "motivo": motivo, "stream_anterior": antigo})
        if lacuna is not None:
            self._pendente("telemetry.gap", dict(lacuna, motivo=motivo, stream_anterior=antigo,
                                                 stream_novo=self.stream_id))
        return lacuna

    def _entregar(self, dados, indice=None, utc=None, mono_ns=None, overflow=False, simulado=False,
                  novo_stream=False):
        """Monta o Bloco, atualiza contadores e distribui. Chamado pela thread
        produtora (simulador ou leitora do anel), nunca pelo callback."""
        n = len(dados)
        if indice is None:
            indice = self._indice
        elif indice != self._indice:
            self.descontinuidades += 1
            if indice > self._indice:
                self._pendente("telemetry.gap", {"motivo": "anel_cheio", "indice_inicial": self._indice,
                                                 "quadros_perdidos": indice - self._indice,
                                                 "stream": self.stream_id})
        if utc is None:
            utc = self._agora_utc()
        if mono_ns is None:
            mono_ns = time.monotonic_ns()
        bloco = Bloco(int(indice), self.taxa, dados, utc, mono_ns,
                      {"overflow": bool(overflow), "simulado": bool(simulado), "stream_id": self.stream_id,
                       "novo_stream": bool(novo_stream)})
        self._indice = int(indice) + n
        self.blocos += 1
        self.quadros += n
        self._ultimo_mono = time.monotonic()
        self._ultimo_fim_utc = utc + n / float(self.taxa)
        self.distribuidor.publicar(bloco)
        return bloco

    # -- eventos (so pela supervisao) --------------------------------------------------
    def _pendente(self, tipo, payload):
        if len(self._pendentes) == self._pendentes.maxlen:
            self._eventos_descartados += 1
        self._pendentes.append((tipo, payload))

    def _emitir(self, tipo, payload):
        if self.registro is None:
            return
        origem, qualidade = self.origem_eventos
        try:
            if tipo == "telemetry.gap":
                dados = dict(payload)
                motivo = dados.pop("motivo", "captura")
                inicio, fim = dados.pop("inicio", None), dados.pop("fim", None)
                self.registro.registrar_gap(motivo, recurso="audio/captura", inicio=inicio, fim=fim,
                                            device_id=self.dispositivo, **dados)
            else:
                self.registro.emitir(tipo, resource="audio/captura", device_id=self.dispositivo,
                                     origin=origem, quality=qualidade, payload=payload)
        except Exception:
            self._eventos_descartados += 1

    def _emitir_pendentes(self):
        while self._pendentes:
            try:
                tipo, payload = self._pendentes.popleft()
            except IndexError:
                break
            self._emitir(tipo, payload)

    def _supervisionar(self):
        while not self._parar.is_set():
            self._emitir_pendentes()
            self.distribuidor.revisar()
            agora = time.monotonic()
            if self._estado == "capturando" and (self._ultima_saude is None
                                                 or agora - self._ultima_saude >= self.intervalo_saude):
                self._ultima_saude = agora
                st = self.status()
                st.pop("consumidores", None)
                st["perdidos_consumidores"] = {a.nome: a.perdidos for a in self.distribuidor.assinaturas()}
                self._emitir("audio.capture.health", st)
            self._parar.wait(self.intervalo_supervisao)
        self._emitir_pendentes()


# ---------------------------------------------------------------------------------
# Simulador musical
# ---------------------------------------------------------------------------------

SECOES_MUSICA = {"abertura": 0.5, "verso": 0.65, "refrao": 1.0, "ponte": 0.8, "final": 0.7}
SECOES_FALA = ("palavra", "oracao", "avisos", "silencio", "intervalo")
CENARIO_PADRAO = {"bpm": 72.0, "energia": 0.6, "secao": "verso", "click_presente": True}
_ACORDES = (220.0, 174.61, 261.63, 196.0)      # A, F, C, G (raiz por compasso)


class CapturaSimulada(CapturaBase):
    """Gera 32 canais sinteticos e deterministicos (mesma semente e mesmas
    mudancas => mesmo audio). tempo_real=False gera o mais rapido possivel.

    Canais (1-based): 1 bumbo, 2 caixa, 7/8 overs, 9/10 VS estereo, 11-16
    instrumentos, 17 pregador, 18-22 vozes, 26 click, 27 MD, 31/32 main L/R.
    Os demais: ruido de fundo a -80 dBFS."""

    api = "simulacao"
    origem_eventos = ("simulacao", "simulated")

    def __init__(self, taxa=48000, canais=32, bloco=480, cenario=None, tempo_real=True, semente=0,
                 registro=None, relogio=None, duracao_s=None, **kwargs):
        super().__init__(taxa, canais, bloco, registro=registro, relogio=relogio, **kwargs)
        self.tempo_real = bool(tempo_real)
        self.semente = semente
        self.duracao_quadros = None if duracao_s is None else int(round(duracao_s * self.taxa))
        self.dispositivo = "Simulador X-USB ({} canais)".format(self.canais)
        self._cenario = dict(CENARIO_PADRAO, **(cenario or {}))
        self._silenciados = set()
        self._clips = {}               # canal (1-based) -> blocos restantes
        self._falhas = collections.deque()
        self._rng = np.random.default_rng(semente)
        self._thread = None
        self.terminou = threading.Event()

    # -- controle em tempo real ----------------------------------------------------
    def ajustar(self, **mudancas):
        """bpm, energia (0..1), secao, click_presente."""
        validos = {"bpm", "energia", "secao", "click_presente"}
        desconhecidos = set(mudancas) - validos
        if desconhecidos:
            raise ValueError("parâmetros desconhecidos: {}".format(", ".join(sorted(desconhecidos))))
        novo = dict(self._cenario)
        novo.update(mudancas)
        novo["bpm"] = float(min(240.0, max(30.0, novo["bpm"])))
        novo["energia"] = float(min(1.0, max(0.0, novo["energia"])))
        self._cenario = novo            # troca atomica do dict inteiro
        return dict(novo)

    def cenario(self):
        return dict(self._cenario)

    def silenciar(self, canais, silenciar=True):
        atual = set(self._silenciados)
        for c in canais:
            (atual.add if silenciar else atual.discard)(int(c))
        self._silenciados = atual

    def injetar_clip(self, canal, blocos=50):
        clips = dict(self._clips)
        clips[int(canal)] = int(blocos)
        self._clips = clips

    def falhar_usb(self, segundos):
        self._falhas.append(("sem_dispositivo", float(segundos)))

    def simular_ocupado(self, segundos):
        self._falhas.append(("ocupado", float(segundos)))

    # -- ciclo ------------------------------------------------------------------------
    def _iniciar(self):
        self._mudar_estado("iniciando")
        self.terminou.clear()
        self._thread = threading.Thread(target=self._laco, name="som-captura-simulada", daemon=True)
        self._thread.start()

    def _encerrar(self, esperar):
        if self._thread is not None:
            self._thread.join(esperar)
            self._thread = None

    def _laco(self):
        self._novo_stream(motivo="inicio")
        utc0, mono0, idx0 = self._agora_utc(), time.monotonic_ns(), self._indice
        proximo = time.monotonic()
        novo = True
        while not self._parar.is_set():
            if self._falhas:
                estado, segundos = self._falhas.popleft()
                self._mudar_estado(estado, "Simulação: X-USB desconectada." if estado == "sem_dispositivo"
                                   else "Simulação: X-USB em uso por outro programa.")
                self._parar.wait(segundos)
                if self._parar.is_set():
                    break
                if not self.tempo_real:
                    # no modo rapido o "tempo sem dados" e o nominal
                    self._ultimo_fim_utc = self._agora_utc() - segundos
                self._novo_stream(motivo="reconexao_usb" if estado == "sem_dispositivo" else "dispositivo_liberado")
                utc0, mono0, idx0 = self._agora_utc(), time.monotonic_ns(), self._indice
                proximo = time.monotonic()
                novo = True
                continue
            n = self.bloco
            if self.duracao_quadros is not None:
                falta = self.duracao_quadros - self.quadros
                if falta <= 0:
                    break
                n = min(n, falta)
            dados = self._gerar(self._indice, n)
            desloc = (self._indice - idx0) / float(self.taxa)
            self._entregar(dados, utc=utc0 + desloc, mono_ns=mono0 + int(desloc * 1e9), simulado=True,
                           novo_stream=novo)
            novo = False
            if self.tempo_real:
                proximo += n / float(self.taxa)
                dorme = proximo - time.monotonic()
                if dorme > 0:
                    self._parar.wait(dorme)
                elif dorme < -0.5:
                    proximo = time.monotonic()       # atrasou muito (PC travou): nao tenta compensar
        self.terminou.set()

    # -- sintese --------------------------------------------------------------------------
    def _ruido_grave(self, ruido, k=12):
        return np.convolve(ruido, np.ones(k) / k, mode="same")

    def _gerar(self, indice, n):
        """Bloco (n, canais) float32. Consome SEMPRE a mesma quantidade do
        gerador aleatorio: o resultado so depende do indice, da semente e
        dos parametros."""
        cen = self._cenario
        rng = self._rng
        fundo = rng.standard_normal((n, self.canais)) * 1e-4          # -80 dBFS RMS
        r1, r2, r3, r4 = rng.standard_normal((4, n))
        t = (indice + np.arange(n, dtype=np.float64)) / self.taxa
        batida = 60.0 / cen["bpm"]
        pos = t / batida
        num = np.floor(pos).astype(np.int64)
        desde = (pos - num) * batida                     # segundos desde a ultima batida
        secao = cen["secao"]
        musica = SECOES_MUSICA.get(secao, 0.0)
        en = cen["energia"] * musica
        raiz = np.array(_ACORDES)[(num // 4) % 4]
        x = fundo
        tau = 2.0 * np.pi

        def por(canal, sinal):
            if canal <= self.canais:
                x[:, canal - 1] += sinal

        bumbo = 0.7 * en * np.exp(-desde * 18.0) * np.sin(tau * (45.0 + 60.0 * np.exp(-desde * 30.0)) * desde)
        caixa_on = ((num % 4) == 1) | ((num % 4) == 3)
        caixa = 0.4 * en * caixa_on * np.exp(-desde * 22.0) * r1
        por(1, bumbo)
        por(2, caixa)
        pratos = 0.04 * en * r2
        por(7, 0.3 * bumbo + 0.5 * caixa + pratos)
        por(8, 0.3 * bumbo + 0.5 * caixa + pratos * 0.9)
        vs = sum(np.sin(tau * raiz * m * t) for m in (1.0, 1.26, 1.5)) * 0.1 * en
        vs_r = sum(np.sin(tau * raiz * m * t + 0.3) for m in (1.0, 1.26, 1.5)) * 0.1 * en
        por(9, vs)
        por(10, vs_r)
        instrumentos = 0.0
        for i, mult in enumerate((0.375, 0.5, 1.0, 1.5, 2.0, 3.0)):
            trem = 0.8 + 0.2 * np.sin(tau * (0.5 + 0.1 * i) * t)
            s = 0.15 * en * trem * np.sin(tau * raiz * mult * t)
            por(11 + i, s)
            instrumentos = instrumentos + s
        fala = secao in ("palavra", "oracao", "avisos")
        silabas = np.maximum(0.0, np.sin(tau * 4.2 * t)) ** 2 * (np.sin(tau * 0.15 * t) > -0.3)
        pregador = (0.3 if fala else 0.01) * silabas * self._ruido_grave(r3)
        por(17, pregador)
        vozes = 0.0
        for i in range(5):
            vib = 1.0 + 0.004 * np.sin(tau * 5.0 * t + i)
            s = 0.12 * en * np.sin(tau * raiz * 2.0 * (1.0, 1.26, 1.5, 2.0, 1.0)[i] * vib * t)
            por(18 + i, s)
            vozes = vozes + s
        if cen["click_presente"] and musica > 0:
            por(26, 0.5 * (desde < 0.015) * np.sin(tau * 1500.0 * t))
        md = 0.2 * ((t % 23.0) < 3.0) * silabas * self._ruido_grave(r4)
        por(27, md)
        soma = 0.25 * (bumbo + caixa + instrumentos + vozes + pregador + vs) + 0.1 * pratos
        por(31, np.tanh(soma))
        por(32, np.tanh(soma + 0.25 * (vs_r - vs)))
        for c in self._silenciados:
            if 1 <= c <= self.canais:
                x[:, c - 1] = 0.0
        if self._clips:
            clips = dict(self._clips)
            for c, resta in list(clips.items()):
                if 1 <= c <= self.canais:
                    x[:, c - 1] = np.where(np.sin(tau * 200.0 * t) >= 0, 1.0, -1.0)
                if resta <= 1:
                    clips.pop(c)
                else:
                    clips[c] = resta - 1
            self._clips = clips
        return x.astype(np.float32)


# ---------------------------------------------------------------------------------
# Dispositivo real (sounddevice / PortAudio)
# ---------------------------------------------------------------------------------

def _carregar_sd(modulo_sd=None):
    """(modulo, motivo). Import preguicoso: sem sounddevice a Ponte sobe igual."""
    if modulo_sd is not None:
        return modulo_sd, None
    try:
        import sounddevice  # noqa: WPS433 (import preguicoso de proposito)
        return sounddevice, None
    except Exception as erro:          # ImportError ou OSError (PortAudio ausente)
        return None, "{} ({})".format(MOTIVO_SEM_SD, str(erro)[:120])


def _nome_api(sd, dispositivo):
    try:
        return sd.query_hostapis(dispositivo["hostapi"])["name"]
    except Exception:
        return "?"


def listar_dispositivos(modulo_sd=None):
    """{"dispositivos": [...], "motivo": None|str}. Nunca levanta."""
    sd, motivo = _carregar_sd(modulo_sd)
    if sd is None:
        return {"dispositivos": [], "motivo": motivo}
    try:
        lista = []
        for i, d in enumerate(sd.query_devices()):
            lista.append({"indice": i, "nome": d["name"], "api": _nome_api(sd, d),
                          "entradas": int(d["max_input_channels"]),
                          "saidas": int(d.get("max_output_channels", 0)),
                          "taxa_padrao": d.get("default_samplerate")})
        return {"dispositivos": lista, "motivo": None}
    except Exception as erro:
        return {"dispositivos": [], "motivo": "Falha ao listar dispositivos: {}".format(str(erro)[:160])}


def classificar_erro_abertura(erro):
    """'ocupado' | 'sem_dispositivo' | 'erro' a partir da mensagem do PortAudio.
    -9985 paDeviceUnavailable; -9996 paInvalidDevice; -9999 erro do host
    (no WDM-KS costuma ser placa presa por outro programa: tratamos como
    ocupado, a confirmar no PC real)."""
    m = str(erro).lower()
    if any(k in m for k in ("-9985", "unavailable", "busy", "in use", "exclusive", "-9999",
                            "unanticipated host error")):
        return "ocupado"
    if any(k in m for k in ("-9996", "invalid device", "no such device", "device not found", "-9998")):
        return "sem_dispositivo"
    return "erro"


class CapturaDispositivo(CapturaBase):
    """Captura da X-USB (ou outro dispositivo) via sounddevice.

    Nunca pede exclusividade. Se o Reaper (ou outro) estiver segurando a
    placa, fica `ocupado` e tenta de novo com backoff."""

    def __init__(self, nome_contem="X-USB", canais=32, taxa=48000, bloco=480, preferir_api=API_PREFERIDAS,
                 registro=None, relogio=None, modulo_sd=None, backoff=(2, 5, 10, 30), tamanho_anel=128,
                 silencio_max_s=2.0, **kwargs):
        super().__init__(taxa, canais, bloco, registro=registro, relogio=relogio, **kwargs)
        self.nome_contem = str(nome_contem or "")
        self.preferir_api = tuple(preferir_api)
        self.backoff = tuple(backoff) or (2,)
        self.tamanho_anel = int(tamanho_anel)
        self.silencio_max_s = float(silencio_max_s)
        self._modulo_sd = modulo_sd
        self._sd = None
        self.tentativas = 0
        self.anel_cheio = 0
        self.erros_callback = 0
        self._thread = None
        self._stream = None
        self._anel = None
        self._pool = None
        self._seq_pool = 0
        self._indice_cb = 0

    def status(self):
        st = super().status()
        st.update({"tentativas": self.tentativas, "anel_cheio": self.anel_cheio,
                   "erros_callback": self.erros_callback, "procura": self.nome_contem})
        return st

    def escolher_dispositivo(self):
        """Dispositivo com >= canais de entrada cujo nome contem nome_contem,
        na ordem de preferir_api (APIs fora da lista ficam por ultimo)."""
        if self._sd is None:
            return None
        candidatos = []
        for i, d in enumerate(self._sd.query_devices()):
            if self.nome_contem.lower() not in str(d["name"]).lower():
                continue
            if int(d["max_input_channels"]) < self.canais:
                continue
            api = _nome_api(self._sd, d)
            ordem = self.preferir_api.index(api) if api in self.preferir_api else len(self.preferir_api)
            candidatos.append((ordem, i, {"indice": i, "nome": d["name"], "api": api,
                                          "entradas": int(d["max_input_channels"])}))
        if not candidatos:
            return None
        candidatos.sort(key=lambda c: (c[0], c[1]))
        return candidatos[0][2]

    def _iniciar(self):
        sd, motivo = _carregar_sd(self._modulo_sd)
        if sd is None:
            self._mudar_estado("indisponivel", motivo)
            return
        self._sd = sd
        self._mudar_estado("iniciando")
        self._thread = threading.Thread(target=self._laco, name="som-captura-dispositivo", daemon=True)
        self._thread.start()

    def _encerrar(self, esperar):
        if self._thread is not None:
            self._thread.join(esperar)
            self._thread = None
        self._fechar_stream()

    def _fechar_stream(self):
        stream, self._stream = self._stream, None
        if stream is None:
            return
        for metodo in ("abort", "close"):
            try:
                getattr(stream, metodo)()
            except Exception:
                pass

    def _esperar_backoff(self, falhas):
        self._parar.wait(self.backoff[min(falhas, len(self.backoff) - 1)])

    # -- callback do driver: SO copia e enfileira ---------------------------------------
    def _callback(self, indata, frames, time_info, status):
        try:
            overflow = bool(getattr(status, "input_overflow", False))
            if overflow:
                self.overflows += 1
            agora = time.time()
            if frames == self.bloco:
                k = self._seq_pool % len(self._pool)
                self._seq_pool += 1
                self._pool[k][:] = indata
                ref = k
            else:
                ref = np.array(indata, dtype=np.float32, copy=True)   # raro: bloco de tamanho diferente
            item = (ref, frames, self._indice_cb, agora - frames / float(self.taxa), time.monotonic_ns(), overflow)
            self._indice_cb += frames
            try:
                self._anel.put_nowait(item)
            except Exception:
                self.anel_cheio += 1
        except Exception:
            self.erros_callback += 1

    # -- thread de abertura + leitura do anel --------------------------------------------
    def _laco(self):
        import queue as _queue
        falhas = 0
        while not self._parar.is_set():
            escolha = self.escolher_dispositivo()
            if escolha is None:
                self._mudar_estado("sem_dispositivo", "Não achei {!r} com {} entradas. O cabo USB da mesa está ligado?"
                                   .format(self.nome_contem, self.canais))
                self._esperar_backoff(falhas)
                falhas += 1
                continue
            self.api = escolha["api"]
            self.tentativas += 1
            self._anel = _queue.Queue(maxsize=self.tamanho_anel)
            self._pool = np.zeros((self.tamanho_anel * 2, self.bloco, self.canais), dtype=np.float32)
            self._seq_pool = 0
            try:
                self._stream = self._sd.InputStream(device=escolha["indice"], channels=self.canais,
                                                    samplerate=self.taxa, blocksize=self.bloco,
                                                    dtype="float32", callback=self._callback)
                self._novo_stream(dispositivo=escolha["nome"],
                                  motivo="inicio" if self.stream_id is None else "reconexao")
                self._indice_cb = self._indice
                self._stream.start()
            except Exception as erro:
                self._fechar_stream()
                tipo = classificar_erro_abertura(erro)
                texto = {"ocupado": "A placa {} está em uso por outro programa (Reaper?). Tentando de novo sem forçar.",
                         "sem_dispositivo": "A placa {} sumiu ao abrir. O cabo USB está ligado?",
                         "erro": "Falha ao abrir {}."}[tipo].format(escolha["nome"])
                self._mudar_estado(tipo, "{} Detalhe: {}".format(texto, str(erro)[:160]))
                self._esperar_backoff(falhas)
                falhas += 1
                continue
            falhas = 0
            novo = True
            ultimo = time.monotonic()
            while not self._parar.is_set():
                try:
                    ref, frames, indice, utc, mono, overflow = self._anel.get(timeout=0.1)
                except _queue.Empty:
                    ativo = bool(getattr(self._stream, "active", True))
                    if not ativo or time.monotonic() - ultimo > self.silencio_max_s:
                        break
                    continue
                ultimo = time.monotonic()
                dados = self._pool[ref].copy() if isinstance(ref, int) else ref
                self._entregar(dados, indice=indice, utc=utc, mono_ns=mono, overflow=overflow, novo_stream=novo)
                novo = False
            self._fechar_stream()
            if not self._parar.is_set():
                self._mudar_estado("sem_dispositivo", "A captura de {} parou (cabo USB ou driver). Reabrindo."
                                   .format(escolha["nome"]))
                self._esperar_backoff(0)
