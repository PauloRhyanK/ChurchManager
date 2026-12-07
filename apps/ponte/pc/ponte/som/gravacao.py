"""Gravacao multicanal com consentimento, replay e retencao (A04, T03).

Gravador
  * So grava com consentimento explicito (autor, proposito, escopo, validade,
    aviso_exibido=True). Sem isso: ErroConsentimento.
  * escrever() nunca bloqueia: fila limitada; cheia => o bloco e descartado,
    contado e vira lacuna com o intervalo de amostras.
  * Thread escritora propria. WAV PCM 24-bit com os canais escolhidos, em
    segmentos de `segmento_s` (32 canais x 48 kHz x 3 bytes x 300 s ~ 1,4 GB,
    longe do limite de 4 GB do WAV). Lacuna fecha o segmento: cada segmento e
    um trecho continuo, e o manifesto diz onde cada um comeca.
  * Master estereo digital em arquivo separado (mesmos limites de segmento).
  * manifesto.json: id, inicio/fim, taxa, formato, mapa de canais, versoes,
    segmentos com sha256, lacunas, consentimento e pausas. Reescrito a cada
    segmento fechado (se o PC cair, o que ja foi fechado esta descrito).
  * Disco abaixo da reserva: para de gravar conteudo, emite gravacao.disk_low
    e registra a lacuna. Nunca derruba nada; volta sozinho se liberar espaco.

Reprodutor / RelogioVirtual
  Le qualquer intervalo por indice absoluto, atravessando segmentos; o que
  nao foi gravado volta como silencio e marcado (valido=False). O replay
  NUNCA envia nada a hardware: o servico liga os blocos do replay a um
  mixer/analisador separados, sem SRT de producao e sem OSC para a mesa.

Retencao
  Lista gravacoes, apaga as nao fixadas (pin) mais velhas que N dias e
  registra quem fixou/apagou e por que.
"""

import concurrent.futures
import datetime
import hashlib
import json
import os
import queue
import re
import shutil
import struct
import threading
import time
import uuid
import wave

import numpy as np

from ponte.som.captura import Bloco
from ponte.som.tempo import iso_utc, ler_iso

ESCALA_24 = 8388607.0
ESCOPOS = ("ensaio", "culto")
ID_VALIDO = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
INTERVALO_EVENTO_LACUNA_S = 5.0


class ErroConsentimento(ValueError):
    pass


class ErroGravacao(RuntimeError):
    pass


class ErroReplay(RuntimeError):
    pass


class ErroRetencao(ValueError):
    pass


# ---------------------------------------------------------------------------------
# PCM 24-bit
# ---------------------------------------------------------------------------------

def float_para_s24(dados):
    a = np.round(np.clip(np.asarray(dados, dtype=np.float64), -1.0, 1.0) * ESCALA_24).astype("<i4")
    return np.ascontiguousarray(a).view(np.uint8).reshape(-1, 4)[:, :3].tobytes()


def s24_para_float(bruto, canais):
    b = np.frombuffer(bruto, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
    v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
    v = np.where(v & 0x800000, v - 0x1000000, v)
    return (v.astype(np.float32) / np.float32(ESCALA_24)).reshape(-1, canais)


def _sha256_arquivo(caminho):
    h = hashlib.sha256()
    with open(caminho, "rb") as f:
        for pedaco in iter(lambda: f.read(1 << 20), b""):
            h.update(pedaco)
    return h.hexdigest()


def _gravar_json(caminho, dados):
    tmp = caminho + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(dados, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, caminho)


def validar_consentimento(consentimento, agora=None):
    """Devolve copia normalizada ou levanta ErroConsentimento (texto legivel)."""
    if not isinstance(consentimento, dict):
        raise ErroConsentimento("Gravação exige consentimento registrado (autor, propósito, escopo e validade).")
    faltando = [c for c in ("autor", "proposito", "escopo", "validade") if not str(consentimento.get(c) or "").strip()]
    if faltando:
        raise ErroConsentimento("Consentimento incompleto: falta {}.".format(", ".join(faltando)))
    if consentimento.get("escopo") not in ESCOPOS:
        raise ErroConsentimento("Escopo do consentimento deve ser 'ensaio' ou 'culto'.")
    if consentimento.get("aviso_exibido") is not True:
        raise ErroConsentimento("O aviso de gravação precisa ter sido exibido antes de gravar.")
    try:
        validade = ler_iso(consentimento["validade"])
    except (ValueError, TypeError):
        raise ErroConsentimento("Validade do consentimento não é uma data ISO.")
    agora = time.time() if agora is None else agora
    if validade <= agora:
        raise ErroConsentimento("Consentimento vencido em {}.".format(consentimento["validade"]))
    return {"autor": str(consentimento["autor"])[:120], "proposito": str(consentimento["proposito"])[:300],
            "escopo": consentimento["escopo"], "validade": iso_utc(validade), "aviso_exibido": True,
            "registrado_em": iso_utc(agora)}


# ---------------------------------------------------------------------------------
# Gravador
# ---------------------------------------------------------------------------------

class _Segmento:
    def __init__(self, pasta, numero, indice_inicial, canais, master, taxa):
        self.numero = numero
        self.indice_inicial = indice_inicial
        self.quadros = 0
        self.arquivo = "canais_{:04d}.wav".format(numero)
        self.arquivo_master = "master_{:04d}.wav".format(numero) if master else None
        self._wav = self._abrir(os.path.join(pasta, self.arquivo), canais, taxa)
        self._wav_master = self._abrir(os.path.join(pasta, self.arquivo_master), 2, taxa) if master else None

    @staticmethod
    def _abrir(caminho, canais, taxa):
        w = wave.open(caminho, "wb")
        w.setnchannels(canais)
        w.setsampwidth(3)
        w.setframerate(taxa)
        return w

    def escrever(self, dados, master):
        self._wav.writeframesraw(float_para_s24(dados))
        if self._wav_master is not None:
            self._wav_master.writeframesraw(float_para_s24(master))
        self.quadros += len(dados)

    def fechar(self):
        for w in (self._wav, self._wav_master):
            if w is not None:
                w.close()


class Gravador:
    def __init__(self, pasta, registro, taxa=48000, mapa_canais=None, segmento_s=300, reserva_disco_mb=2048,
                 max_blocos=1000, espaco_livre=None, intervalo_disco_s=1.0, relogio=None):
        self.pasta = pasta
        self.registro = registro
        self.taxa = int(taxa)
        self.mapa_canais = mapa_canais or {}
        self.segmento_quadros = max(1, int(round(float(segmento_s) * self.taxa)))
        self.reserva_bytes = int(reserva_disco_mb) * 1024 * 1024
        self.max_blocos = int(max_blocos)
        self.intervalo_disco_s = float(intervalo_disco_s)
        self.relogio = relogio
        self._espaco_livre = espaco_livre or (lambda caminho: shutil.disk_usage(caminho).free)
        self._tranca = threading.Lock()
        self._estado = "parado"
        self._reset()

    def _reset(self):
        self.id = None
        self._dir = None
        self._fila = None
        self._thread = None
        self._hash = None
        self._futuros = []
        self._manifesto = None
        self._canais = None
        self._idx_canais = None
        self._master = False
        self._marcas = []                 # [(motivo, ini, fim)] vindas de escrever()
        self._pausado = False
        self._pausa = None                # pausa aberta {indice_inicial, inicio, ...}
        self._ultimo_fim_recebido = None
        self._esperado = None
        self._segmento = None
        self._numero = 0
        self._disco_baixo = False
        self._disco_ini = None
        self._ultimo_disco = 0.0
        self._ultimo_evento_lacuna = None
        self._lacunas_sem_evento = 0
        self.descartados = 0
        self.quadros_gravados = 0
        self.master_ausente = 0
        self.ultimo_erro = None

    def _agora(self):
        return self.relogio.agora() if self.relogio is not None else time.time()

    # -- eventos ---------------------------------------------------------------------
    def _emitir(self, tipo, payload):
        if self.registro is None:
            return
        try:
            self.registro.emitir(tipo, resource="gravacao/{}".format(self.id), origin="sistema",
                                 quality="observed", payload=payload)
        except Exception:
            pass

    # -- estimativa -----------------------------------------------------------------------
    @staticmethod
    def estimar(canais, horas, taxa=48000, bytes_por_amostra=3):
        """32 canais x 48000 x 3 bytes x 3600 s = 16,59 GB por hora (GB decimal)."""
        total = int(canais) * int(taxa) * int(bytes_por_amostra) * float(horas) * 3600.0
        return {"bytes": int(total), "gb": round(total / 1e9, 2)}

    # -- API --------------------------------------------------------------------------------
    @property
    def estado(self):
        return self._estado

    def iniciar(self, consentimento, canais=None, incluir_master=True, nome=None):
        if self._estado != "parado":
            raise ErroGravacao("Já existe uma gravação em andamento.")
        cons = validar_consentimento(consentimento, self._agora())
        if canais is not None:
            canais = [int(c) for c in canais]
            if not canais or any(c < 1 or c > 128 for c in canais) or len(set(canais)) != len(canais):
                raise ErroGravacao("Lista de canais inválida (números de 1 em diante, sem repetir).")
        os.makedirs(self.pasta, exist_ok=True)
        livre = self._livre()
        if livre is not None and livre < self.reserva_bytes:
            self._emitir("gravacao.disk_low", {"livre_mb": livre // (1024 * 1024),
                                               "reserva_mb": self.reserva_bytes // (1024 * 1024), "ao_iniciar": True})
            raise ErroGravacao("Disco com pouco espaço ({} MB livres; reserva {} MB). Gravação não iniciada."
                               .format(livre // (1024 * 1024), self.reserva_bytes // (1024 * 1024)))
        self._reset()
        agora = self._agora()
        self.id = "{}-{}".format(datetime.datetime.fromtimestamp(agora).strftime("%Y%m%d-%H%M%S"),
                                 uuid.uuid4().hex[:6])
        self._dir = os.path.join(self.pasta, self.id)
        os.makedirs(self._dir)
        with open(os.path.join(self._dir, "gravando.lock"), "w") as f:
            f.write(iso_utc(agora))
        self._canais = canais
        self._master = bool(incluir_master)
        mapa = self.mapa_canais if isinstance(self.mapa_canais, dict) else {}
        self._manifesto = {
            "versao_manifesto": 1, "id": self.id, "nome": nome, "inicio": iso_utc(agora), "fim": None,
            "taxa": self.taxa, "formato": {"recipiente": "wav", "amostra": "pcm_s24le", "bits": 24},
            "canais": canais, "mapa_canais": None,
            "versao_mapa": mapa.get("versao"), "versao_roteamento": mapa.get("roteamento"),
            "incluir_master": self._master, "segmento_s": self.segmento_quadros / float(self.taxa),
            "indice_inicial": None, "indice_final": None, "segmentos": [], "lacunas": [], "pausas": [],
            "consentimento": cons, "descartados_fila": 0, "master_ausente_blocos": 0, "stream_ids": [],
        }
        self._fila = queue.Queue(maxsize=self.max_blocos)
        self._hash = concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix="som-gravacao-hash")
        self._estado = "gravando"
        self._salvar_manifesto()
        self._thread = threading.Thread(target=self._laco, name="som-gravacao", daemon=True)
        self._thread.start()
        self._emitir("gravacao.started", {"id": self.id, "nome": nome, "canais": canais, "incluir_master": self._master,
                                          "escopo": cons["escopo"], "autor": cons["autor"],
                                          "proposito": cons["proposito"], "validade": cons["validade"]})
        return {"id": self.id, "pasta": self._dir}

    def escrever(self, bloco, master=None):
        """Nunca bloqueia. Devolve True se o bloco entrou na fila."""
        if self._estado not in ("gravando", "pausado"):
            return False
        ini, fim = int(bloco.indice), int(bloco.indice) + len(bloco.dados)
        with self._tranca:
            if self._pausado:
                if self._pausa is not None and self._pausa["indice_inicial"] is None:
                    self._pausa["indice_inicial"] = ini
                self._ultimo_fim_recebido = fim
                return False
            if self._pausa is not None:            # primeiro bloco depois de retomar
                self._fechar_pausa(ini)
            self._ultimo_fim_recebido = fim
        try:
            self._fila.put_nowait((bloco, master))
            return True
        except queue.Full:
            with self._tranca:
                self.descartados += 1
                self._marcar("fila_cheia", ini, fim)
            return False

    def pausar(self, autor=None, motivo=None):
        with self._tranca:
            if self._estado != "gravando":
                return False
            self._pausado = True
            self._estado = "pausado"
            self._pausa = {"indice_inicial": self._ultimo_fim_recebido, "inicio": iso_utc(self._agora()),
                           "autor": autor, "motivo": motivo}
        self._emitir("gravacao.paused", {"id": self.id, "indice": self._pausa["indice_inicial"], "autor": autor,
                                         "motivo": motivo})
        return True

    def retomar(self, autor=None):
        with self._tranca:
            if self._estado != "pausado":
                return False
            self._pausado = False
            self._estado = "gravando"
            if self._pausa is not None:
                self._pausa["fim"] = iso_utc(self._agora())
                self._pausa["retomado_por"] = autor
        self._emitir("gravacao.resumed", {"id": self.id, "autor": autor})
        return True

    def parar(self, esperar=30.0):
        if self._estado == "parado":
            return None
        with self._tranca:
            if self._pausa is not None:
                self._pausa.setdefault("fim", iso_utc(self._agora()))
                self._fechar_pausa(self._ultimo_fim_recebido)
            self._pausado = False
            self._estado = "parando"
        self._fila.put(None)                    # sentinela: a fila pode estar cheia, aqui pode esperar
        self._thread.join(esperar)
        for fut in self._futuros:
            try:
                fut.result(esperar)
            except Exception as erro:
                self.ultimo_erro = "hash: {}".format(erro)
        self._hash.shutdown(wait=True)
        with self._tranca:
            m = self._manifesto
            m["fim"] = iso_utc(self._agora())
            m["descartados_fila"] = self.descartados
            m["master_ausente_blocos"] = self.master_ausente
            if self.ultimo_erro:
                m["erro"] = self.ultimo_erro
        self._salvar_manifesto()
        try:
            os.remove(os.path.join(self._dir, "gravando.lock"))
        except OSError:
            pass
        self._emitir_lacunas_pendentes(forcar=True)
        self._emitir("gravacao.stopped", {"id": self.id, "quadros": self.quadros_gravados,
                                          "segmentos": len(m["segmentos"]), "lacunas": len(m["lacunas"]),
                                          "descartados": self.descartados})
        self._estado = "parado"
        resultado = json.loads(json.dumps(m))
        resultado["caminho_manifesto"] = os.path.join(self._dir, "manifesto.json")
        return resultado

    def status(self):
        m = self._manifesto or {}
        return {"estado": self._estado, "id": self.id, "quadros_gravados": self.quadros_gravados,
                "duracao_s": round(self.quadros_gravados / float(self.taxa), 2),
                "segmentos": len(m.get("segmentos", [])), "lacunas": len(m.get("lacunas", [])),
                "descartados": self.descartados, "na_fila": self._fila.qsize() if self._fila else 0,
                "disco_baixo": self._disco_baixo, "ultimo_erro": self.ultimo_erro}

    # -- marcas (sob self._tranca) -------------------------------------------------------
    def _marcar(self, motivo, ini, fim):
        if self._marcas and self._marcas[-1][0] == motivo and self._marcas[-1][2] == ini:
            self._marcas[-1] = (motivo, self._marcas[-1][1], fim)
        else:
            self._marcas.append((motivo, ini, fim))

    def _fechar_pausa(self, fim_indice):
        p, self._pausa = self._pausa, None
        ini = p["indice_inicial"]
        if ini is None or fim_indice is None:
            ini = fim_indice = fim_indice if fim_indice is not None else ini
        p["indice_final"] = fim_indice
        p.setdefault("fim", iso_utc(self._agora()))
        self._manifesto["pausas"].append({"indice_inicial": ini, "indice_final": fim_indice,
                                          "quadros": (fim_indice or 0) - (ini or 0), "inicio": p["inicio"],
                                          "fim": p["fim"], "autor": p.get("autor"), "motivo": p.get("motivo")})
        if ini is not None and fim_indice is not None and fim_indice > ini:
            self._marcar("pausa", ini, fim_indice)

    # -- disco ------------------------------------------------------------------------------
    def _livre(self):
        try:
            return int(self._espaco_livre(self.pasta))
        except Exception:
            return None

    def _checar_disco(self, indice):
        agora = time.monotonic()
        if agora - self._ultimo_disco < self.intervalo_disco_s:
            return
        self._ultimo_disco = agora
        livre = self._livre()
        if livre is None:
            return
        if not self._disco_baixo and livre < self.reserva_bytes:
            self._disco_baixo = True
            self._disco_ini = indice
            self._fechar_segmento()
            self._emitir("gravacao.disk_low", {"id": self.id, "livre_mb": livre // (1024 * 1024),
                                               "reserva_mb": self.reserva_bytes // (1024 * 1024),
                                               "indice": indice})
        elif self._disco_baixo and livre >= self.reserva_bytes * 1.1:
            self._disco_baixo = False
            if self._disco_ini is not None and indice > self._disco_ini:
                self._lacuna("disco_baixo", self._disco_ini, indice)
            self._disco_ini = None

    # -- thread escritora -------------------------------------------------------------------
    def _laco(self):
        while True:
            item = self._fila.get()
            if item is None:
                break
            try:
                self._escrever_bloco(*item)
            except Exception as erro:          # nunca derruba: registra e segue descartando
                self.ultimo_erro = str(erro)[:200]
                self._fechar_segmento()
                if self._esperado is not None:
                    self._lacuna("erro_escrita", int(item[0].indice), int(item[0].indice) + len(item[0].dados))
        if self._disco_baixo and self._disco_ini is not None and self._esperado is not None \
                and self._esperado > self._disco_ini:
            self._lacuna("disco_baixo", self._disco_ini, self._esperado)
        self._fechar_segmento()
        with self._tranca:
            marcas, self._marcas = self._marcas, []
        # o que foi descartado depois do ultimo bloco gravado tambem e lacuna
        for motivo, ini, fim in marcas:
            if self._esperado is None or ini >= self._esperado:
                self._lacuna(motivo, ini, fim)

    def _escrever_bloco(self, bloco, master):
        dados = np.asarray(bloco.dados, dtype=np.float32)
        ini, n = int(bloco.indice), len(dados)
        if self._esperado is None:
            if self._canais is None:
                self._canais = list(range(1, dados.shape[1] + 1))
            if max(self._canais) > dados.shape[1]:
                raise ErroGravacao("canal {} não existe (captura tem {})".format(max(self._canais), dados.shape[1]))
            self._idx_canais = np.array([c - 1 for c in self._canais])
            with self._tranca:
                self._manifesto["canais"] = list(self._canais)
                self._manifesto["mapa_canais"] = self._mapa_faixas()
                self._manifesto["formato"]["canais"] = len(self._canais)
                self._manifesto["indice_inicial"] = ini
            self._esperado = ini
            # descartes anteriores ao 1o bloco gravado nao sao lacuna da gravacao
            with self._tranca:
                self._marcas = [m for m in self._marcas if m[2] > ini]
        stream = (bloco.flags or {}).get("stream_id")
        if stream and stream not in self._manifesto["stream_ids"]:
            self._manifesto["stream_ids"].append(stream)
        if ini < self._esperado:                     # sobreposicao: ignora a parte repetida
            corte = self._esperado - ini
            if corte >= n:
                return
            dados = dados[corte:]
            master = None if master is None else np.asarray(master)[corte:]
            ini, n = self._esperado, len(dados)
        if ini > self._esperado:
            self._fechar_segmento()
            if self._disco_baixo:                    # a lacuna de disco ja cobre este trecho
                with self._tranca:
                    self._marcas = [m for m in self._marcas if m[2] > ini]
            else:
                self._lacunas_entre(self._esperado, ini)
        self._checar_disco(ini)
        self._esperado = ini + n
        with self._tranca:
            self._manifesto["indice_final"] = self._esperado
        if self._disco_baixo:
            return
        sel = dados[:, self._idx_canais]
        if self._master:
            if master is None:
                self.master_ausente += 1
                master = np.zeros((n, 2), dtype=np.float32)
            master = np.asarray(master, dtype=np.float32).reshape(n, -1)[:, :2]
        pos = 0
        while pos < n:
            if self._segmento is None:
                self._abrir_segmento(ini + pos)
            cabe = min(n - pos, self.segmento_quadros - self._segmento.quadros)
            self._segmento.escrever(sel[pos:pos + cabe], None if not self._master else master[pos:pos + cabe])
            self.quadros_gravados += cabe
            pos += cabe
            if self._segmento.quadros >= self.segmento_quadros:
                self._fechar_segmento()

    def _mapa_faixas(self):
        mapa = self.mapa_canais if isinstance(self.mapa_canais, dict) else {}
        canais_mapa = mapa.get("canais", mapa)
        faixas = []
        for faixa, canal in enumerate(self._canais, start=1):
            info = canais_mapa.get(canal) or canais_mapa.get(str(canal)) or {}
            if not isinstance(info, dict):
                info = {"nome": str(info)}
            faixas.append({"faixa": faixa, "canal": canal, "nome": info.get("nome", "Canal {}".format(canal)),
                           "categoria": info.get("categoria")})
        return faixas

    def _abrir_segmento(self, indice):
        self._numero += 1
        self._segmento = _Segmento(self._dir, self._numero, indice, len(self._canais), self._master, self.taxa)

    def _fechar_segmento(self):
        seg, self._segmento = self._segmento, None
        if seg is None:
            return
        seg.fechar()
        entrada = {"numero": seg.numero, "arquivo": seg.arquivo, "indice_inicial": seg.indice_inicial,
                   "quadros": seg.quadros, "sha256": None, "arquivo_master": seg.arquivo_master,
                   "sha256_master": None}
        with self._tranca:
            self._manifesto["segmentos"].append(entrada)
        self._salvar_manifesto()
        self._futuros.append(self._hash.submit(self._calcular_hash, entrada))

    def _calcular_hash(self, entrada):
        sha = _sha256_arquivo(os.path.join(self._dir, entrada["arquivo"]))
        sha_m = _sha256_arquivo(os.path.join(self._dir, entrada["arquivo_master"])) if entrada["arquivo_master"] else None
        with self._tranca:
            entrada["sha256"] = sha
            entrada["sha256_master"] = sha_m
        self._emitir("gravacao.segment.closed", {"id": self.id, "arquivo": entrada["arquivo"],
                                                 "indice_inicial": entrada["indice_inicial"],
                                                 "quadros": entrada["quadros"], "sha256": sha})

    # -- lacunas ------------------------------------------------------------------------------
    def _lacunas_entre(self, a, b):
        """Divide [a, b) pelas marcas conhecidas (pausa, fila_cheia); o resto
        e descontinuidade da captura (USB caiu, anel cheio...)."""
        with self._tranca:
            marcas = sorted(m for m in self._marcas if m[2] > a and m[1] < b)
            self._marcas = [m for m in self._marcas if m[2] > b]
        cursor = a
        for motivo, ini, fim in marcas:
            ini, fim = max(ini, cursor), min(fim, b)
            if fim <= ini:
                continue
            if ini > cursor:
                self._lacuna("descontinuidade_captura", cursor, ini)
            self._lacuna(motivo, ini, fim)
            cursor = fim
        if cursor < b:
            self._lacuna("descontinuidade_captura", cursor, b)

    def _lacuna(self, motivo, ini, fim):
        entrada = {"indice_inicial": int(ini), "quadros_perdidos": int(fim - ini), "motivo": motivo,
                   "intencional": motivo == "pausa", "utc": iso_utc(self._agora())}
        with self._tranca:
            self._manifesto["lacunas"].append(entrada)
        self._lacunas_sem_evento += 1
        self._emitir_lacunas_pendentes(ultima=entrada)

    def _emitir_lacunas_pendentes(self, forcar=False, ultima=None):
        agora = time.monotonic()
        if not self._lacunas_sem_evento:
            return
        if not forcar and self._ultimo_evento_lacuna is not None \
                and agora - self._ultimo_evento_lacuna < INTERVALO_EVENTO_LACUNA_S:
            return
        if ultima is None:
            with self._tranca:
                ultima = self._manifesto["lacunas"][-1] if self._manifesto["lacunas"] else {}
        self._ultimo_evento_lacuna = agora
        n, self._lacunas_sem_evento = self._lacunas_sem_evento, 0
        self._emitir("gravacao.gap", dict(ultima, id=self.id, lacunas_agregadas=n))

    def _salvar_manifesto(self):
        with self._tranca:
            copia = json.loads(json.dumps(self._manifesto))
        try:
            _gravar_json(os.path.join(self._dir, "manifesto.json"), copia)
        except OSError as erro:
            self.ultimo_erro = "manifesto: {}".format(erro)


# ---------------------------------------------------------------------------------
# Replay
# ---------------------------------------------------------------------------------

def _ler_cabecalho_wav(caminho):
    """(offset_dados, canais, bytes_por_amostra, quadros)."""
    with open(caminho, "rb") as f:
        riff = f.read(12)
        if len(riff) < 12 or riff[:4] != b"RIFF" or riff[8:12] != b"WAVE":
            raise ErroReplay("{} não é WAV".format(caminho))
        canais = largura = None
        while True:
            cab = f.read(8)
            if len(cab) < 8:
                raise ErroReplay("{} sem bloco de dados".format(caminho))
            nome, tamanho = cab[:4], struct.unpack("<I", cab[4:])[0]
            if nome == b"fmt ":
                fmt = f.read(tamanho)
                canais = struct.unpack("<H", fmt[2:4])[0]
                largura = struct.unpack("<H", fmt[14:16])[0] // 8
                if tamanho % 2:
                    f.read(1)
            elif nome == b"data":
                offset = f.tell()
                quadros = tamanho // (canais * largura) if canais else 0
                return offset, canais, largura, quadros
            else:
                f.seek(tamanho + (tamanho % 2), 1)


class Reprodutor:
    """Le uma gravacao pelo indice absoluto de amostra. Nao toca nada."""

    def __init__(self, caminho_manifesto, validar_hashes=False):
        self.caminho = caminho_manifesto
        self.pasta = os.path.dirname(os.path.abspath(caminho_manifesto))
        with open(caminho_manifesto, encoding="utf-8") as f:
            self.manifesto = json.load(f)
        m = self.manifesto
        self.taxa = int(m["taxa"])
        self.canais = list(m.get("canais") or [])
        self.segmentos = sorted(m.get("segmentos", []), key=lambda s: s["indice_inicial"])
        self.indice_inicial = m.get("indice_inicial")
        self.indice_final = m.get("indice_final")
        if self.indice_inicial is None and self.segmentos:
            self.indice_inicial = self.segmentos[0]["indice_inicial"]
        if self.indice_final is None and self.segmentos:
            self.indice_final = max(s["indice_inicial"] + s["quadros"] for s in self.segmentos)
        self.duracao_amostras = (self.indice_final or 0) - (self.indice_inicial or 0)
        self.inicio_utc = ler_iso(m.get("inicio")) if m.get("inicio") else None
        self._cabecalhos = {}
        if validar_hashes:
            problemas = self.validar()
            if problemas:
                raise ErroReplay("Gravação com arquivos alterados ou faltando: " + "; ".join(problemas))

    def validar(self):
        problemas = []
        for s in self.segmentos:
            for chave_arq, chave_sha in (("arquivo", "sha256"), ("arquivo_master", "sha256_master")):
                nome = s.get(chave_arq)
                if not nome:
                    continue
                caminho = os.path.join(self.pasta, nome)
                if not os.path.isfile(caminho):
                    problemas.append("{} faltando".format(nome))
                elif s.get(chave_sha) and _sha256_arquivo(caminho) != s[chave_sha]:
                    problemas.append("{} com hash diferente".format(nome))
                elif not s.get(chave_sha):
                    problemas.append("{} sem hash no manifesto".format(nome))
        return problemas

    def _cab(self, nome):
        if nome not in self._cabecalhos:
            self._cabecalhos[nome] = _ler_cabecalho_wav(os.path.join(self.pasta, nome))
        return self._cabecalhos[nome]

    def ler(self, indice, quadros, master=False):
        """(dados float32 (quadros, canais), valido bool (quadros,)). O que nao
        foi gravado (lacuna, pausa, fora da gravacao) vem zerado e valido=False."""
        indice, quadros = int(indice), int(quadros)
        k = 2 if master else len(self.canais)
        dados = np.zeros((quadros, k), dtype=np.float32)
        valido = np.zeros(quadros, dtype=bool)
        fim = indice + quadros
        for s in self.segmentos:
            s_ini, s_fim = s["indice_inicial"], s["indice_inicial"] + s["quadros"]
            a, b = max(indice, s_ini), min(fim, s_fim)
            if b <= a:
                continue
            nome = s.get("arquivo_master") if master else s["arquivo"]
            if not nome:
                continue
            offset, canais, largura, _ = self._cab(nome)
            if largura != 3:
                raise ErroReplay("{}: só leio PCM 24-bit".format(nome))
            with open(os.path.join(self.pasta, nome), "rb") as f:
                f.seek(offset + (a - s_ini) * canais * largura)
                bruto = f.read((b - a) * canais * largura)
            trecho = s24_para_float(bruto, canais)
            dados[a - indice:a - indice + len(trecho)] = trecho
            valido[a - indice:a - indice + len(trecho)] = True
        return dados, valido


class RelogioVirtual:
    """Relogio do replay: play/pause/seek/velocidade. blocos() entrega Blocos
    como a captura (flags replay=True). A velocidade so muda o ritmo de
    entrega (tempo_real=True); as amostras nao sao reamostradas."""

    def __init__(self, reprodutor, velocidade=1.0, tempo_real=True):
        self.rep = reprodutor
        self.tempo_real = bool(tempo_real)
        self._cond = threading.Condition(threading.Lock())
        self._pos = reprodutor.indice_inicial or 0
        self._tocando = False
        self._encerrado = False
        self.velocidade = 1.0
        self.definir_velocidade(velocidade)

    @property
    def posicao(self):
        return self._pos

    @property
    def tocando(self):
        return self._tocando

    def play(self):
        with self._cond:
            self._tocando = True
            self._cond.notify_all()

    def pause(self):
        with self._cond:
            self._tocando = False

    def seek(self, indice):
        ini = self.rep.indice_inicial or 0
        fim = self.rep.indice_final or ini
        with self._cond:
            self._pos = int(min(max(int(indice), ini), fim))
            self._cond.notify_all()
        return self._pos

    def definir_velocidade(self, v):
        v = float(v)
        if not 0.25 <= v <= 4.0:
            raise ValueError("velocidade entre 0,25 e 4")
        self.velocidade = v

    def encerrar(self):
        with self._cond:
            self._encerrado = True
            self._tocando = False
            self._cond.notify_all()

    def blocos(self, bloco=480):
        fim = self.rep.indice_final or 0
        espera = threading.Event()
        while True:
            with self._cond:
                while not self._tocando and not self._encerrado:
                    self._cond.wait(0.1)
                if self._encerrado:
                    return
                pos = self._pos
                if pos >= fim:
                    self._tocando = False
                    return
                n = min(bloco, fim - pos)
                self._pos = pos + n
            dados, valido = self.rep.ler(pos, n)
            desloc = (pos - (self.rep.indice_inicial or 0)) / float(self.rep.taxa)
            utc = None if self.rep.inicio_utc is None else self.rep.inicio_utc + desloc
            yield Bloco(pos, self.rep.taxa, dados, utc, time.monotonic_ns(),
                        {"replay": True, "simulado": False, "overflow": False, "lacuna": not bool(valido.all()),
                         "stream_id": "replay-{}".format(self.rep.manifesto.get("id"))})
            if self.tempo_real:
                espera.wait(n / float(self.rep.taxa) / self.velocidade)


# ---------------------------------------------------------------------------------
# Retencao
# ---------------------------------------------------------------------------------

class Retencao:
    def __init__(self, pasta, registro=None, relogio=None):
        self.pasta = pasta
        self.registro = registro
        self.relogio = relogio

    def _agora(self):
        return self.relogio.agora() if self.relogio is not None else time.time()

    def _emitir(self, tipo, gid, payload):
        if self.registro is None:
            return
        try:
            self.registro.emitir(tipo, resource="gravacao/{}".format(gid), origin="sistema", quality="observed",
                                 payload=payload)
        except Exception:
            pass

    def _dir(self, gid):
        if not ID_VALIDO.match(str(gid or "")):
            raise ErroRetencao("Identificador de gravação inválido.")
        caminho = os.path.join(self.pasta, gid)
        if not os.path.isfile(os.path.join(caminho, "manifesto.json")):
            raise ErroRetencao("Gravação {} não encontrada.".format(gid))
        return caminho

    @staticmethod
    def _tamanho(caminho):
        total = 0
        for raiz, _, arquivos in os.walk(caminho):
            for a in arquivos:
                try:
                    total += os.path.getsize(os.path.join(raiz, a))
                except OSError:
                    pass
        return total

    def _pin(self, caminho):
        try:
            with open(os.path.join(caminho, "pin.json"), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def listar(self, agora=None):
        agora = self._agora() if agora is None else agora
        saida = []
        if not os.path.isdir(self.pasta):
            return saida
        for gid in sorted(os.listdir(self.pasta)):
            caminho = os.path.join(self.pasta, gid)
            man = os.path.join(caminho, "manifesto.json")
            if not ID_VALIDO.match(gid) or not os.path.isfile(man):
                continue
            try:
                with open(man, encoding="utf-8") as f:
                    m = json.load(f)
                inicio = ler_iso(m.get("inicio")) or os.path.getmtime(man)
            except (OSError, ValueError):
                m, inicio = {}, os.path.getmtime(man)
            tamanho = self._tamanho(caminho)
            lock = os.path.join(caminho, "gravando.lock")
            em_andamento = os.path.isfile(lock) and agora - os.path.getmtime(lock) < 86400
            saida.append({"id": gid, "nome": m.get("nome"), "inicio": iso_utc(inicio),
                          "idade_dias": round((agora - inicio) / 86400.0, 2), "tamanho_bytes": tamanho,
                          "tamanho_gb": round(tamanho / 1e9, 3), "pin": self._pin(caminho),
                          "escopo": (m.get("consentimento") or {}).get("escopo"), "em_andamento": em_andamento})
        return saida

    def aplicar(self, dias=14, agora=None):
        """Apaga as nao fixadas mais velhas que `dias`. Devolve os ids apagados."""
        apagadas = []
        for g in self.listar(agora):
            if g["pin"] or g["em_andamento"] or g["idade_dias"] <= dias:
                continue
            shutil.rmtree(os.path.join(self.pasta, g["id"]), ignore_errors=True)
            apagadas.append(g["id"])
            self._emitir("gravacao.retention.deleted", g["id"], {"id": g["id"], "idade_dias": g["idade_dias"],
                                                                 "tamanho_bytes": g["tamanho_bytes"], "dias": dias})
        return apagadas

    def pinar(self, gid, autor, motivo):
        if not str(autor or "").strip() or not str(motivo or "").strip():
            raise ErroRetencao("Para fixar uma gravação informe autor e motivo.")
        caminho = self._dir(gid)
        pin = {"autor": str(autor)[:120], "motivo": str(motivo)[:300], "em": iso_utc(self._agora())}
        _gravar_json(os.path.join(caminho, "pin.json"), pin)
        self._emitir("gravacao.pinned", gid, dict(pin, id=gid))
        return pin

    def despinar(self, gid, autor, motivo):
        if not str(autor or "").strip() or not str(motivo or "").strip():
            raise ErroRetencao("Para soltar uma gravação informe autor e motivo.")
        caminho = self._dir(gid)
        try:
            os.remove(os.path.join(caminho, "pin.json"))
        except OSError:
            pass
        self._emitir("gravacao.unpinned", gid, {"id": gid, "autor": autor, "motivo": motivo})

    def apagar(self, gid, autor, motivo):
        if not str(autor or "").strip() or not str(motivo or "").strip():
            raise ErroRetencao("Para apagar uma gravação informe autor e motivo.")
        caminho = self._dir(gid)
        if self._pin(caminho):
            raise ErroRetencao("Gravação fixada: solte o pin antes de apagar.")
        tamanho = self._tamanho(caminho)
        shutil.rmtree(caminho)
        self._emitir("gravacao.deleted", gid, {"id": gid, "autor": autor, "motivo": motivo, "tamanho_bytes": tamanho})
        return True

