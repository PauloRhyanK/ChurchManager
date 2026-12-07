"""Contexto do culto para a linha do tempo (RT01 §3) e mídia do Holyrics (U02).

A Ponte ja sabe o momento do culto, a apresentacao e o slide do Holyrics, a
cena e o estado do OBS e a musica do relogio. Este modulo le esse retrato
(funcao `leitor`, fornecida pelo app.py) a cada segundo, emite um evento so
quando algo MUDA e mantem o contexto vigente com versao. Todo evento do
estudio leva esse contexto (eventos.Registro(contexto=ctx.atual)).

Regras:
  * texto de letra so se `guardar_texto` estiver autorizado; senao hash;
  * "solicitado" e "exibido" sao coisas diferentes: o slide vem do que o
    Holyrics RESPONDE (observado), nao do que a Ponte pediu;
  * leitura falhou => contexto marcado como velho (stale) e uma lacuna, nunca
    um valor inventado.
"""

import hashlib
import threading
import time


def _hash(texto):
    return hashlib.sha256(str(texto or "").encode("utf-8")).hexdigest()[:16]


class Contexto:
    def __init__(self, registro, leitor, guardar_texto=False, agora=time.time, validade_s=5.0):
        self.registro = registro
        self._leitor = leitor
        self._guardar_texto = guardar_texto
        self._agora = agora
        self._validade = validade_s
        self._tranca = threading.Lock()
        self._anterior = {}
        self._ctx = {"context_version": 0, "momento": None, "musica": None, "parte": None, "slide": None,
                     "apresentacao": None, "stale": True}
        self._ultima_leitura = None
        self._falhando_desde = None
        self._parar = threading.Event()

    def atual(self):
        """Para o envelope: copia curta, com validade."""
        with self._tranca:
            ctx = dict(self._ctx)
        if self._ultima_leitura is None or self._agora() - self._ultima_leitura > self._validade:
            ctx["stale"] = True
        return {k: ctx.get(k) for k in ("momento", "musica", "parte", "slide", "apresentacao", "context_version", "stale")}

    def retrato(self):
        with self._tranca:
            return dict(self._ctx)

    def comecar(self, intervalo=1.0):
        def laco():
            while not self._parar.is_set():
                self.passo()
                self._parar.wait(intervalo)
        threading.Thread(target=laco, name="som-contexto", daemon=True).start()
        return self

    def parar(self):
        self._parar.set()

    def passo(self):
        try:
            novo = self._leitor() or {}
        except Exception as erro:
            if self._falhando_desde is None:
                self._falhando_desde = self._agora()
                self.registro.emitir("sistema.context.unavailable", resource="contexto", origin="sistema",
                                     quality="observed", payload={"erro": str(erro)[:120]})
            with self._tranca:
                self._ctx["stale"] = True
            return
        agora = self._agora()
        if self._falhando_desde is not None:
            self.registro.registrar_gap("contexto do culto indisponível", recurso="contexto",
                                        inicio=self._falhando_desde, fim=agora)
            self._falhando_desde = None
        self._ultima_leitura = agora
        ant = self._anterior
        eventos = []

        def mudou(chave):
            return novo.get(chave) != ant.get(chave)

        hol = novo.get("holyrics") or {}
        hol_ant = ant.get("holyrics") or {}
        if mudou("momento") and novo.get("momento") is not None:
            eventos.append(("culto.moment.changed", "culto/momento", ant.get("momento"), novo.get("momento"), {}))
        if mudou("estado_culto") and novo.get("estado_culto") is not None:
            eventos.append(("culto.state.changed", "culto/estado", ant.get("estado_culto"), novo.get("estado_culto"), {}))
        apresentacao = hol.get("nome") if not hol.get("vazio") else None
        if apresentacao != (hol_ant.get("nome") if not hol_ant.get("vazio") else None) and (hol or hol_ant):
            eventos.append(("projecao.presentation.changed", "holyrics/apresentacao", hol_ant.get("nome"), apresentacao,
                            {"tipo": hol.get("tipo"), "confirmado": True}))
        slide = "{}/{}".format(hol.get("slide"), hol.get("total")) if hol.get("slide") is not None else None
        slide_ant = "{}/{}".format(hol_ant.get("slide"), hol_ant.get("total")) if hol_ant.get("slide") is not None else None
        if slide != slide_ant and slide is not None:
            texto = hol.get("texto")
            carga = {"apresentacao": apresentacao, "confirmado": True, "fonte": "Holyrics GetCurrentPresentation"}
            if texto:
                carga["texto_hash"] = _hash(texto)
                if self._guardar_texto:
                    carga["texto"] = str(texto)[:500]
            eventos.append(("projecao.slide.changed", "holyrics/slide", slide_ant, slide, carga))
        if mudou("musica") and novo.get("musica"):
            eventos.append(("musica.changed", "musica", ant.get("musica"), novo.get("musica"), {"bpm": novo.get("bpm")}))
        if mudou("parte") and novo.get("parte"):
            eventos.append(("musica.section.changed", "musica/parte", ant.get("parte"), novo.get("parte"),
                            {"musica": novo.get("musica")}))
        obs, obs_ant = novo.get("obs") or {}, ant.get("obs") or {}
        if obs.get("no_ar") != obs_ant.get("no_ar") and obs.get("no_ar"):
            eventos.append(("obs.scene.changed", "obs/cena", obs_ant.get("no_ar"), obs.get("no_ar"), {}))
        for chave, nome in (("transmitindo", "stream"), ("gravando", "record")):
            if bool(obs.get(chave)) != bool(obs_ant.get(chave)) and (obs or obs_ant):
                eventos.append(("obs.{}.{}".format(nome, "started" if obs.get(chave) else "stopped"), "obs/" + nome,
                                bool(obs_ant.get(chave)), bool(obs.get(chave)), {}))
        vs, vs_ant = novo.get("vs") or {}, ant.get("vs") or {}
        if vs.get("estado") != vs_ant.get("estado") and vs.get("estado"):
            eventos.append(("vs.transport.changed", "vs/transporte", vs_ant.get("estado"), vs.get("estado"),
                            {"musica": vs.get("musica"), "posicao_s": vs.get("posicao_s")}))
        with self._tranca:
            if eventos:
                self._ctx["context_version"] += 1
            self._ctx.update({"momento": novo.get("momento"), "musica": novo.get("musica"), "parte": novo.get("parte"),
                              "slide": slide, "apresentacao": apresentacao, "stale": False, "bpm": novo.get("bpm")})
        self._anterior = novo
        for tipo, recurso, old, new, carga in eventos:
            self.registro.emitir(tipo, resource=recurso, old=old, new=new, origin="sistema", quality="observed",
                                 payload=carga)
        return eventos


class MidiaHolyrics:
    """Observa o player de midia do Holyrics (GetMediaPlayerInfo) e emite
    projecao.media.play/pause/end/cancel com confirmado=True. Se a acao nao
    existir na versao do Holyrics, fica `indisponivel` e nao emite nada:
    a regra do video nunca dispara por suposicao.

    ASSUMIDO (confirmar no gate G3): campos `playing`, `name`, `time_ms`,
    `duration_ms` (com variacoes de nome tratadas abaixo)."""

    def __init__(self, cliente, registro, agora=time.time):
        self.cliente = cliente
        self.registro = registro
        self._agora = agora
        self.estado = "parado"
        self._ultimo = None
        self.erro = None
        self._parar = threading.Event()

    @staticmethod
    def _ler(dados):
        d = dados or {}
        tocando = d.get("playing", d.get("is_playing"))
        nome = d.get("name") or d.get("file") or d.get("title")
        tempo = d.get("time_ms", d.get("time"))
        dur = d.get("duration_ms", d.get("duration"))
        return {"tocando": bool(tocando), "nome": nome, "tempo_ms": tempo, "duracao_ms": dur}

    def passo(self):
        try:
            resp = self.cliente.pedir("GetMediaPlayerInfo")
            info = self._ler((resp or {}).get("data") if isinstance(resp, dict) and "data" in resp else resp)
            self.erro = None
            self.estado = "observando"
        except Exception as erro:
            self.erro = str(erro)[:120]
            if self.estado != "indisponivel":
                self._sem_resposta_desde = self._agora()
                self.registro.emitir("projecao.media.unavailable", resource="holyrics/midia", origin="sistema",
                                     quality="observed", payload={"erro": self.erro})
            self.estado = "indisponivel"
            return None
        if getattr(self, "_sem_resposta_desde", None) is not None:
            # voltou: o intervalo sem leitura vira lacuna (um fim de video pode ter passado)
            self.registro.registrar_gap("player do Holyrics sem resposta", recurso="holyrics/midia",
                                        inicio=self._sem_resposta_desde, fim=self._agora())
            self._sem_resposta_desde = None
            self._ultimo = None
        ant = self._ultimo
        self._ultimo = info
        if ant is None:
            return None
        carga = {"arquivo": info["nome"], "confirmado": True, "fonte": "Holyrics GetMediaPlayerInfo",
                 "tempo_ms": info["tempo_ms"], "duracao_ms": info["duracao_ms"]}
        tipo = None
        if info["tocando"] and not ant["tocando"]:
            tipo = "projecao.media.play"
        elif ant["tocando"] and not info["tocando"]:
            def _no_fim(x):
                return bool(x.get("duracao_ms") and x.get("tempo_ms") is not None
                            and x["duracao_ms"] - x["tempo_ms"] < 1500)
            perto_do_fim = _no_fim(info) or _no_fim(ant)
            tipo = "projecao.media.end" if perto_do_fim or not info["nome"] else "projecao.media.pause"
            if tipo == "projecao.media.pause" and info["nome"] != ant["nome"]:
                tipo = "projecao.media.cancel"
        elif info["tocando"] and ant["tocando"] and info["nome"] != ant["nome"]:
            self.registro.emitir("projecao.media.cancel", resource="holyrics/midia", origin="sistema", quality="observed",
                                 payload=dict(carga, arquivo=ant["nome"]))
            tipo = "projecao.media.play"
        elif info["tocando"] and ant.get("tempo_ms") is not None and info.get("tempo_ms") is not None \
                and abs(info["tempo_ms"] - ant["tempo_ms"]) > 5000:
            tipo = "projecao.media.seek"
        if tipo:
            self.registro.emitir(tipo, resource="holyrics/midia", origin="sistema", quality="observed", payload=carga)
        return tipo

    def comecar(self, intervalo=0.5):
        def laco():
            while not self._parar.is_set():
                self.passo()
                self._parar.wait(intervalo)
        threading.Thread(target=laco, name="som-midia-holyrics", daemon=True).start()
        return self

    def parar(self):
        self._parar.set()


class PlayerSimulado:
    """O player do Holyrics de mentira (simulacao e testes)."""

    def __init__(self):
        self.info = {"playing": False, "name": None, "time_ms": 0, "duration_ms": 0}

    def pedir(self, acao, dados=None):
        if acao != "GetMediaPlayerInfo":
            raise RuntimeError("ação não simulada")
        return {"status": "ok", "data": dict(self.info)}

    def tocar(self, nome, duracao_ms=30000):
        self.info = {"playing": True, "name": nome, "time_ms": 0, "duration_ms": duracao_ms}

    def avancar(self, ms):
        self.info["time_ms"] = min(self.info["duration_ms"], self.info["time_ms"] + ms)

    def pausar(self):
        self.info["playing"] = False

    def terminar(self):
        self.info["time_ms"] = self.info["duration_ms"]
        self.info["playing"] = False
