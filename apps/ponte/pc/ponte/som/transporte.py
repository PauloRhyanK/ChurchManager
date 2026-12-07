"""Distribuicao do audio (A02): SRT ao OBS via FFmpeg e monitor na LAN.

SaidaSRT
  O PC do som manda o estereo (o master digital) ao OBS do notebook da
  transmissao: PCM s16le -> FFmpeg -> AAC em MPEG-TS -> srt://...?mode=caller.
  No OBS: "Fonte de midia" escutando srt://0.0.0.0:PORTA?mode=listener.

  IMPORTANTE: estado "enviando" quer dizer que o FFmpeg esta vivo e aceitando
  o PCM que escrevemos no stdin dele. NAO prova que o OBS recebeu: o pipe tem
  folga e o SRT pode estar renegociando. Por isso status() traz
  receptor_confirmado = None (ninguem confirmou). A confirmacao de verdade
  vem do OBS (sensor de audio da fonte), fora deste modulo.

  Fila limitada: se o FFmpeg engasga, descartamos os blocos MAIS ANTIGOS e
  contamos. Quando o FFmpeg cai, a fila e esvaziada (nao acumula atraso), o
  envio espera o backoff e reconecta.

  Destino so na rede da igreja: IP privado/loopback ou nome local
  configurado. IP publico e recusado (audio do culto nao sai para a internet
  por aqui).

MonitorLAN
  Fan-out do estereo para ate N ouvintes HTTP (WAV PCM16 "infinito"), para
  quem quer ouvir pelo celular na rede local. Cada cliente tem fila propria
  limitada; cliente lento perde o mais antigo, nao segura os outros.
"""

import collections
import hashlib
import ipaddress
import os
import queue
import shutil
import struct
import subprocess
import threading
import time

import numpy as np

CAMINHO_PADRAO_WINDOWS = r"C:\ferramentas\ffmpeg\ffmpeg.exe"
_CACHE_SHA = {}
_CACHE_TRANCA = threading.Lock()


class ErroDestino(ValueError):
    pass


class ErroMonitor(RuntimeError):
    pass


# ---------------------------------------------------------------------------------
# FFmpeg
# ---------------------------------------------------------------------------------

def _sha256(caminho):
    st = os.stat(caminho)
    chave = (os.path.abspath(caminho), st.st_mtime_ns, st.st_size)
    with _CACHE_TRANCA:
        if chave in _CACHE_SHA:
            return _CACHE_SHA[chave]
    h = hashlib.sha256()
    with open(caminho, "rb") as f:
        for pedaco in iter(lambda: f.read(1 << 20), b""):
            h.update(pedaco)
    with _CACHE_TRANCA:
        _CACHE_SHA[chave] = h.hexdigest()
    return h.hexdigest()


def _executar(args, timeout):
    try:
        r = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout,
                           stdin=subprocess.DEVNULL)
        return r.returncode, r.stdout.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        return None, "sem resposta em {} s".format(timeout)
    except OSError as erro:
        return None, str(erro)


def localizar_ffmpeg(configurado=None, timeout=5.0, checar_srt=True):
    """Procura o FFmpeg: caminho configurado, PATH, C:\\ferramentas\\ffmpeg.
    Devolve {caminho, versao, sha256, origem, srt} ou {caminho: None, motivo}."""
    candidatos = []
    if configurado:
        candidatos.append((str(configurado), "configurado"))
    no_path = shutil.which("ffmpeg")
    if no_path:
        candidatos.append((no_path, "path"))
    candidatos.append((CAMINHO_PADRAO_WINDOWS, "padrao"))
    motivos = []
    for caminho, origem in candidatos:
        if not os.path.isfile(caminho):
            if origem == "configurado":
                motivos.append("caminho configurado não existe: {}".format(caminho))
            continue
        codigo, saida = _executar([caminho, "-hide_banner", "-version"], timeout)
        if codigo != 0:
            motivos.append("{} não respondeu a -version ({})".format(caminho, saida.strip()[:120]))
            continue
        primeira = (saida.strip().splitlines() or [""])[0]
        versao = primeira.split(" version ", 1)[1].split(" ", 1)[0] if " version " in primeira else primeira[:60]
        srt = None
        if checar_srt:
            codigo, protocolos = _executar([caminho, "-hide_banner", "-protocols"], timeout)
            if codigo == 0:
                srt = any(linha.strip() == "srt" for linha in protocolos.splitlines())
        return {"caminho": caminho, "versao": versao, "sha256": _sha256(caminho), "origem": origem, "srt": srt}
    motivos.append("FFmpeg não encontrado (configurado, PATH ou {})".format(CAMINHO_PADRAO_WINDOWS))
    return {"caminho": None, "motivo": "; ".join(motivos)}


def validar_destino(destino, nomes_locais=()):
    """Aceita IP privado/loopback/link-local ou nome local configurado.
    Levanta ErroDestino com texto legivel."""
    destino = str(destino or "").strip()
    if not destino:
        raise ErroDestino("Informe o IP do notebook da transmissão (ex.: 192.168.0.50).")
    try:
        ip = ipaddress.ip_address(destino)
    except ValueError:
        if destino.lower() == "localhost" or destino.lower() in {n.lower() for n in nomes_locais}:
            return destino
        raise ErroDestino("Destino {!r} não é um IP nem um nome local configurado.".format(destino))
    if ip.is_loopback or ip.is_private or ip.is_link_local:
        if ip.is_multicast or ip.is_unspecified:
            raise ErroDestino("Destino {} não é um endereço de máquina.".format(destino))
        return destino
    raise ErroDestino("Destino {} é um IP público. O áudio do culto só vai para a rede da igreja "
                      "(ex.: 192.168.x.x).".format(destino))


def para_s16le(estereo):
    """float32 (n, 2) ou (n,) -> bytes PCM16 intercalado little-endian."""
    x = np.asarray(estereo, dtype=np.float32)
    if x.ndim == 1:
        x = np.repeat(x[:, None], 2, axis=1)
    elif x.shape[1] == 1:
        x = np.repeat(x, 2, axis=1)
    elif x.shape[1] > 2:
        x = x[:, :2]
    return (np.clip(x, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()


def _escrever_tudo(arquivo, dados):
    vista = memoryview(dados)
    while vista:
        n = arquivo.write(vista)
        if n is None:
            n = 0
        vista = vista[n:]


# ---------------------------------------------------------------------------------
# SRT
# ---------------------------------------------------------------------------------

class SaidaSRT:
    ESTADOS = ("parado", "conectando", "enviando", "caiu", "sem_ffmpeg")

    def __init__(self, destino, porta, kbps=256, latencia_ms=200, ffmpeg=None, registro=None, taxa=48000,
                 max_blocos=200, backoff=(1, 3, 10), nomes_locais=(), timeout_parar=2.0):
        self.destino = validar_destino(destino, nomes_locais)
        porta = int(porta)
        if not 1 <= porta <= 65535:
            raise ErroDestino("Porta {} inválida (1 a 65535).".format(porta))
        self.porta = porta
        self.kbps = int(kbps)
        self.latencia_ms = int(latencia_ms)
        self.taxa = int(taxa)
        self.registro = registro
        self.backoff = tuple(backoff) or (1,)
        self.timeout_parar = float(timeout_parar)
        self._ffmpeg_cfg = ffmpeg
        self.ffmpeg = None
        self._fila = queue.Queue(maxsize=int(max_blocos))
        self._estado = "parado"
        self._parar = threading.Event()
        self._thread = None
        self._proc = None
        self._tranca = threading.Lock()
        self._stderr = collections.deque(maxlen=20)
        self.tentativas = 0
        self.reconexoes = 0
        self.descartados = 0          # fila cheia (o mais antigo sai)
        self.esvaziados = 0           # jogados fora quando o FFmpeg caiu
        self.ignorados = 0            # chegaram com o envio fora do ar
        self.bytes = 0
        self.ultimo_erro = None
        self._conectado_desde = None
        self._caiu_alguma_vez = False

    # -- comando ------------------------------------------------------------------------
    def url(self):
        # latency do SRT no FFmpeg e em microssegundos; connect_timeout em ms
        return "srt://{}:{}?mode=caller&latency={}&connect_timeout=3000".format(
            self.destino, self.porta, self.latencia_ms * 1000)

    def comando(self, saida=None):
        caminho = (self.ffmpeg or {}).get("caminho") or "ffmpeg"
        return [caminho, "-hide_banner", "-nostdin", "-loglevel", "warning",
                "-f", "s16le", "-ar", str(self.taxa), "-ac", "2", "-i", "-",
                "-c:a", "aac", "-b:a", "{}k".format(self.kbps),
                "-f", "mpegts", saida or self.url()]

    # -- API ------------------------------------------------------------------------------
    @property
    def estado(self):
        return self._estado

    def comecar(self):
        if self._thread is not None:
            return self
        self._parar.clear()
        self._thread = threading.Thread(target=self._laco, name="som-srt", daemon=True)
        self._thread.start()
        self._emitir("distribuicao.srt.started", {"destino": self.url().split("?")[0], "kbps": self.kbps,
                                                   "latencia_ms": self.latencia_ms})
        return self

    def enviar(self, estereo):
        """Nunca bloqueia. Converte para PCM16 aqui (fora do callback)."""
        if self._estado not in ("conectando", "enviando"):
            if self._thread is not None:
                self.ignorados += 1
            return False
        dados = para_s16le(estereo)
        while True:
            try:
                self._fila.put_nowait(dados)
                return True
            except queue.Full:
                try:
                    self._fila.get_nowait()
                    self.descartados += 1
                except queue.Empty:
                    pass

    def parar(self):
        if self._thread is None:
            return
        self._parar.set()
        self._encerrar_proc()
        self._thread.join(self.timeout_parar * 3)
        self._thread = None
        self._estado = "parado"
        self._emitir("distribuicao.srt.stopped", {"bytes": self.bytes, "reconexoes": self.reconexoes,
                                                   "descartados": self.descartados})

    def status(self):
        uptime = None
        if self._conectado_desde is not None and self._estado == "enviando":
            uptime = round(time.monotonic() - self._conectado_desde, 1)
        return {"estado": self._estado, "destino": self.url().split("?")[0], "porta": self.porta,
                "kbps": self.kbps, "latencia_ms": self.latencia_ms, "tentativas": self.tentativas,
                "reconexoes": self.reconexoes, "descartados": self.descartados, "esvaziados": self.esvaziados,
                "ignorados": self.ignorados, "na_fila": self._fila.qsize(), "bytes": self.bytes,
                "ultimo_erro": self.ultimo_erro, "uptime_s": uptime,
                "ffmpeg": dict(self.ffmpeg) if self.ffmpeg else None,
                "stderr": list(self._stderr)[-5:],
                # "enviando" = FFmpeg aceitando PCM; ninguem confirmou o OBS
                "receptor_confirmado": None}

    # -- internos ---------------------------------------------------------------------------
    def _emitir(self, tipo, payload):
        if self.registro is None:
            return
        try:
            self.registro.emitir(tipo, resource="distribuicao/srt", origin="sistema", quality="observed",
                                 payload=payload)
        except Exception:
            pass

    def _esvaziar(self):
        n = 0
        while True:
            try:
                self._fila.get_nowait()
                n += 1
            except queue.Empty:
                break
        self.esvaziados += n
        return n

    def _ler_stderr(self, proc):
        try:
            for linha in iter(proc.stderr.readline, b""):
                texto = linha.decode("utf-8", "replace").strip()
                if texto:
                    self._stderr.append(texto[:300])
        except Exception:
            pass

    def _encerrar_proc(self):
        with self._tranca:
            proc = self._proc
        if proc is None:
            return
        try:
            proc.stdin.close()
        except Exception:
            pass
        try:
            proc.wait(self.timeout_parar)
        except subprocess.TimeoutExpired:
            proc.terminate()
            try:
                proc.wait(self.timeout_parar)
            except subprocess.TimeoutExpired:
                proc.kill()
                try:
                    proc.wait(self.timeout_parar)
                except subprocess.TimeoutExpired:
                    pass

    def _laco(self):
        falhas = 0
        while not self._parar.is_set():
            if self.ffmpeg is None:
                achado = localizar_ffmpeg(self._ffmpeg_cfg)
                if achado.get("caminho") is None:
                    self._estado = "sem_ffmpeg"
                    self.ultimo_erro = achado.get("motivo")
                    self._parar.wait(self.backoff[-1])
                    continue
                self.ffmpeg = achado
            self._esvaziar()
            self._estado = "conectando"
            self.tentativas += 1
            self._stderr.clear()
            try:
                # bufsize=0: stdin sem buffer do Python; parar() pode fechar/matar
                # sem disputar a trava de um write bloqueado em outra thread
                proc = subprocess.Popen(self.comando(), stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                        stderr=subprocess.PIPE, bufsize=0)
            except OSError as erro:
                self.ultimo_erro = "Não consegui rodar o FFmpeg: {}".format(erro)
                self.ffmpeg = None
                self._estado = "caiu"
                self._parar.wait(self.backoff[min(falhas, len(self.backoff) - 1)])
                falhas += 1
                continue
            with self._tranca:
                self._proc = proc
            leitor = threading.Thread(target=self._ler_stderr, args=(proc,), name="som-srt-stderr", daemon=True)
            leitor.start()
            inicio = time.monotonic()
            erro = None
            while not self._parar.is_set():
                if proc.poll() is not None:
                    erro = "FFmpeg saiu com código {}".format(proc.returncode)
                    break
                try:
                    dados = self._fila.get(timeout=0.25)
                except queue.Empty:
                    continue
                try:
                    _escrever_tudo(proc.stdin, dados)
                except (BrokenPipeError, OSError, ValueError) as e:
                    erro = "escrita no FFmpeg falhou: {}".format(e)
                    break
                self.bytes += len(dados)
                if self._estado != "enviando":
                    self._estado = "enviando"
                    self._conectado_desde = time.monotonic()
                    if self._caiu_alguma_vez:
                        self.reconexoes += 1
                        self._emitir("distribuicao.srt.reconnected", {"tentativas": self.tentativas,
                                                                       "reconexoes": self.reconexoes})
            self._encerrar_proc()
            leitor.join(1.0)
            with self._tranca:
                self._proc = None
            if self._parar.is_set():
                break
            durou = time.monotonic() - inicio
            ultimas = list(self._stderr)[-3:]
            self.ultimo_erro = "{}{}".format(erro or "FFmpeg parou", (": " + " | ".join(ultimas)) if ultimas else "")
            self._estado = "caiu"
            self._caiu_alguma_vez = True
            self._conectado_desde = None
            esvaziados = self._esvaziar()
            falhas = 0 if durou > 30 else falhas
            espera = self.backoff[min(falhas, len(self.backoff) - 1)]
            self._emitir("distribuicao.srt.disconnected", {"erro": self.ultimo_erro, "durou_s": round(durou, 2),
                                                            "esvaziados": esvaziados, "proxima_tentativa_s": espera})
            falhas += 1
            self._parar.wait(espera)
        self._estado = "parado"


# ---------------------------------------------------------------------------------
# Monitor na LAN
# ---------------------------------------------------------------------------------

def cabecalho_wav(taxa=48000, canais=2, bits=16):
    """Cabecalho WAV PCM com tamanhos 'infinitos' (0xFFFFFFFF) para stream."""
    bloco = canais * bits // 8
    return (b"RIFF" + struct.pack("<I", 0xFFFFFFFF) + b"WAVE"
            + b"fmt " + struct.pack("<IHHIIHH", 16, 1, canais, taxa, taxa * bloco, bloco, bits)
            + b"data" + struct.pack("<I", 0xFFFFFFFF))


class ClienteMonitor:
    """Iteravel de bytes para flask.Response(cliente, mimetype='audio/wav').
    close() (chamado pelo werkzeug quando o ouvinte sai) libera a vaga."""

    def __init__(self, monitor, nome, max_blocos, espera_s):
        self.monitor = monitor
        self.nome = nome
        self.desde = time.time()
        self._fila = collections.deque()
        self._max = int(max_blocos)
        self._cond = threading.Condition(threading.Lock())
        self._espera = float(espera_s)
        self._cabecalho = False
        self.fechado = False
        self.enviados = 0
        self.descartados = 0
        self._janela = collections.deque(maxlen=64)   # (monotonic, bytes) para banda real

    def _por(self, dados):
        with self._cond:
            if self.fechado:
                return
            if len(self._fila) >= self._max:
                self._fila.popleft()
                self.descartados += 1
            self._fila.append(dados)
            self._cond.notify()

    def __iter__(self):
        return self

    def __next__(self):
        if not self._cabecalho:
            self._cabecalho = True
            cab = cabecalho_wav(self.monitor.taxa)
            self.enviados += len(cab)
            return cab
        with self._cond:
            while not self._fila and not self.fechado:
                if not self._cond.wait(self._espera):
                    break
            if self.fechado:
                raise StopIteration
            if not self._fila:
                # sem audio chegando: manda silencio curto para manter a conexao viva
                dados = b"\x00" * (4 * self.monitor.taxa // 100)
            else:
                dados = b"".join(self._fila)
                self._fila.clear()
        self.enviados += len(dados)
        self._janela.append((time.monotonic(), len(dados)))
        return dados

    def kbps(self):
        janela = list(self._janela)
        if len(janela) < 2:
            return 0.0
        dt = janela[-1][0] - janela[0][0]
        if dt <= 0:
            return 0.0
        return round(sum(b for _, b in janela[1:]) * 8 / dt / 1000.0, 1)

    def close(self):
        with self._cond:
            self.fechado = True
            self._fila.clear()
            self._cond.notify_all()
        self.monitor._sair(self)


class MonitorLAN:
    def __init__(self, max_clientes=3, taxa=48000, max_blocos=50, espera_s=1.0):
        self.max_clientes = int(max_clientes)
        self.taxa = int(taxa)
        self.max_blocos = int(max_blocos)
        self.espera_s = float(espera_s)
        self._clientes = []
        self._tranca = threading.Lock()
        self.recusados = 0

    def novo_cliente(self, nome):
        with self._tranca:
            if len(self._clientes) >= self.max_clientes:
                self.recusados += 1
                raise ErroMonitor("Limite de {} ouvintes do monitor atingido. Feche outro celular e tente de novo."
                                  .format(self.max_clientes))
            cliente = ClienteMonitor(self, str(nome or "ouvinte")[:40], self.max_blocos, self.espera_s)
            self._clientes = self._clientes + [cliente]
        return cliente

    def _sair(self, cliente):
        with self._tranca:
            self._clientes = [c for c in self._clientes if c is not cliente]

    def alimentar(self, estereo):
        clientes = self._clientes
        if not clientes:
            return 0
        dados = para_s16le(estereo)
        for c in clientes:
            c._por(dados)
        return len(clientes)

    def status(self):
        clientes = list(self._clientes)
        nominal = self.taxa * 2 * 16 / 1000.0
        return {"max_clientes": self.max_clientes, "recusados": self.recusados,
                "clientes": [{"nome": c.nome, "desde": c.desde, "enviados_bytes": c.enviados,
                              "descartados": c.descartados, "kbps": c.kbps()} for c in clientes],
                "banda_kbps": round(nominal * len(clientes), 1), "banda_por_cliente_kbps": nominal}
