"""Linha do tempo do estudio (RT01: T01, T02, T03).

Tudo o que a Ponte OBSERVA ou FAZ no som vira um evento com o mesmo
envelope (docs/som/CONTRATOS.md). Regras:

  * emitir() nunca bloqueia: poe numa fila limitada e volta. Quem grava e uma
    thread propria, em lotes, num SQLite WAL. Captura de audio e callback
    nunca esperam disco.
  * fila cheia ou disco com erro nao some em silencio: conta o que perdeu e,
    quando voltar a gravar, registra um `telemetry.gap` com o intervalo.
  * append-only: evento nao e editado. Correcao e outro evento.
  * cada evento tem event_id (uuid) unico: reenviar/ingerir de novo e
    idempotente (INSERT OR IGNORE).
  * ordem estavel por produtor (producer_id, boot_id, seq). Entre maquinas a
    ordem e estimada pelo horario observado com a incerteza do relogio.
  * janela de medicao (audio.metrics.window) vai para tabela propria: volume
    alto, retencao menor.
  * outbox: o que este PC produziu e ainda nao entregou a consolidacao.

Nao e auditoria legal: e a evidencia do que a Ponte viu, com as lacunas.
"""

import csv
import io
import json
import os
import queue
import sqlite3
import threading
import time
import uuid

from ponte.som import SCHEMA_VERSION
from ponte.som.tempo import iso_utc, ler_iso, hora_local

FAMILIAS = ("culto", "musica", "projecao", "x32", "audio", "luz", "obs", "vs", "automacao",
            "ia", "sistema", "telemetry", "comando", "snapshot", "gravacao", "feedback", "mixer",
            "calibracao", "distribuicao", "replay")
ORIGENS = (
    "ponte_confirmada",             # comando da ponte + leitura posterior confere
    "ponte_solicitada",             # a ponte pediu; efeito ainda nao confirmado
    "externa_origem_indeterminada", # a mesa avisou uma mudanca; quem fez, nao se sabe
    "origem_desconhecida",          # nem a mesa disse; so sabemos que mudou
    "inferida_reconciliacao",       # o polling achou diferenca entre duas leituras
    "operador_ponte",               # alguem no painel /som (actor_id diz quem)
    "automacao", "ia", "sistema", "simulacao", "replay",
)
QUALIDADES = ("observed", "reconciled", "commanded", "inferred", "simulated", "measured", "requested",
              "derived")
MODOS = ("simulacao", "ensaio", "ao_vivo", "replay", "manutencao")

_ESQUEMA = """
CREATE TABLE IF NOT EXISTS eventos (
    event_id TEXT PRIMARY KEY,
    schema_version INTEGER NOT NULL,
    session_id TEXT,
    producer_id TEXT NOT NULL,
    boot_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    type TEXT NOT NULL,
    family TEXT NOT NULL,
    observed_at REAL NOT NULL,
    source_at REAL,
    monotonic_ns INTEGER,
    mode TEXT,
    device_id TEXT,
    resource TEXT,
    origin TEXT,
    actor_id TEXT,
    quality TEXT,
    correlation_id TEXT,
    causation_id TEXT,
    ingested_at REAL NOT NULL,
    corpo TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ev_sessao ON eventos(session_id, observed_at);
CREATE INDEX IF NOT EXISTS ev_tempo ON eventos(observed_at);
CREATE INDEX IF NOT EXISTS ev_recurso ON eventos(resource, observed_at);
CREATE INDEX IF NOT EXISTS ev_tipo ON eventos(type, observed_at);
CREATE INDEX IF NOT EXISTS ev_produtor ON eventos(producer_id, boot_id, seq);
CREATE INDEX IF NOT EXISTS ev_correlacao ON eventos(correlation_id);
CREATE TABLE IF NOT EXISTS medicoes (
    event_id TEXT PRIMARY KEY,
    session_id TEXT,
    producer_id TEXT NOT NULL,
    observed_at REAL NOT NULL,
    resource TEXT,
    corpo TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS med_tempo ON medicoes(observed_at);
CREATE INDEX IF NOT EXISTS med_sessao ON medicoes(session_id, observed_at);
CREATE TABLE IF NOT EXISTS outbox (
    event_id TEXT PRIMARY KEY,
    criado REAL NOT NULL,
    enviado REAL
);
CREATE TABLE IF NOT EXISTS sessoes (
    session_id TEXT PRIMARY KEY,
    tipo TEXT NOT NULL,
    nome TEXT,
    inicio REAL NOT NULL,
    fim REAL,
    preservar INTEGER NOT NULL DEFAULT 0,
    corpo TEXT
);
CREATE TABLE IF NOT EXISTS snapshots (
    snapshot_id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    session_id TEXT,
    observed_at REAL NOT NULL,
    revision INTEGER,
    hash TEXT,
    motivo TEXT,
    corpo TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS snap_dev ON snapshots(device_id, observed_at);
CREATE TABLE IF NOT EXISTS meta (chave TEXT PRIMARY KEY, valor TEXT);
"""
MIGRACOES = {1: _ESQUEMA}

CAMPOS_ENVELOPE = ("schema_version", "event_id", "session_id", "producer_id", "boot_id", "seq", "type",
                   "observed_at", "source_at", "monotonic_ns", "clock_offset_ms", "clock_uncertainty_ms",
                   "mode", "device_id", "resource", "old", "new", "unit", "origin", "actor_id", "quality",
                   "context", "correlation_id", "causation_id", "payload")
TIPO_MEDICAO = "audio.metrics.window"


class ErroEvento(ValueError):
    pass


def familia_de(tipo):
    familia = str(tipo or "").split(".", 1)[0]
    if familia not in FAMILIAS:
        raise ErroEvento("familia de evento desconhecida: {!r}".format(tipo))
    return familia


def _json(valor):
    return json.dumps(valor, ensure_ascii=False, separators=(",", ":"), default=str)


class Registro:
    """O registro de eventos de UM PC. Thread-safe.

    contexto: funcao sem argumentos que devolve o contexto do culto no
    instante (musica, parte, slide, context_version, valido_ate). Nunca pode
    levantar; se levantar, o evento sai sem contexto e com a falha anotada.
    """

    def __init__(self, caminho, produtor_id, relogio, contexto=None, modo=lambda: "simulacao",
                 max_fila=20000, lote=500, intervalo=0.25, conexao=sqlite3.connect):
        self.caminho = caminho
        self.produtor_id = str(produtor_id)
        self.relogio = relogio
        self._contexto = contexto or (lambda: None)
        self._modo = modo
        self._fila = queue.Queue(maxsize=max_fila)
        self._lote = lote
        self._intervalo = intervalo
        self._conectar = conexao
        self._tranca_seq = threading.Lock()
        self._tranca_leitura = threading.Lock()
        self._sessao = None
        self._perdidos = 0
        self._perda_desde = None
        self._erros_disco = 0
        self._ultimo_erro = None
        self._gravados = 0
        self._ultimo_lote = None
        self._parar = threading.Event()
        self._ouvintes = []                 # funcoes chamadas (fora da trava) a cada evento
        self._thread = None
        pasta = os.path.dirname(caminho)
        if pasta:
            os.makedirs(pasta, exist_ok=True)
        self._db = self._abrir()
        self._seq = self._ultima_seq()
        self._sessao = self._sessao_aberta()

    # -- banco --------------------------------------------------------------------
    def _abrir(self):
        db = self._conectar(self.caminho, check_same_thread=False, timeout=5.0)
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=NORMAL")
        db.execute("PRAGMA foreign_keys=ON")
        versao = db.execute("PRAGMA user_version").fetchone()[0]
        for numero in sorted(MIGRACOES):
            if numero > versao:
                db.executescript(MIGRACOES[numero])
                db.execute("PRAGMA user_version={}".format(int(numero)))
        db.commit()
        return db

    def _ultima_seq(self):
        with self._tranca_leitura:
            linha = self._db.execute("SELECT MAX(seq) FROM eventos WHERE producer_id=?",
                                     (self.produtor_id,)).fetchone()
            linha2 = self._db.execute("SELECT valor FROM meta WHERE chave=?",
                                      ("seq:" + self.produtor_id,)).fetchone()
        return max(int(linha[0] or 0), int((linha2 or [0])[0] or 0))

    def _sessao_aberta(self):
        with self._tranca_leitura:
            linha = self._db.execute("SELECT session_id, tipo, nome, inicio FROM sessoes WHERE fim IS NULL "
                                     "ORDER BY inicio DESC LIMIT 1").fetchone()
        if not linha:
            return None
        return {"session_id": linha[0], "tipo": linha[1], "nome": linha[2], "inicio": linha[3]}

    # -- ciclo de vida -------------------------------------------------------------
    def comecar(self):
        if self._thread is None:
            self._thread = threading.Thread(target=self._laco, name="som-registro", daemon=True)
            self._thread.start()
        return self

    def parar(self, esperar=5.0):
        self._parar.set()
        if self._thread is not None:
            self._thread.join(esperar)
        self._descarregar()

    def ouvir(self, funcao):
        """funcao(envelope) para cada evento emitido (SSE da tela, automacoes).
        Chamada na thread de quem emitiu: tem que ser rapida e nao levantar."""
        self._ouvintes.append(funcao)

    # -- sessoes ------------------------------------------------------------------
    def iniciar_sessao(self, tipo, nome=None, dados=None):
        if tipo not in ("culto", "ensaio", "manutencao", "simulacao", "replay"):
            raise ErroEvento("tipo de sessão inválido")
        if self._sessao is not None:
            self.encerrar_sessao("nova sessão iniciada")
        sessao = {"session_id": "{}-{}".format(tipo, uuid.uuid4()), "tipo": tipo, "nome": nome,
                  "inicio": self.relogio.agora()}
        with self._tranca_leitura:
            self._db.execute("INSERT INTO sessoes(session_id, tipo, nome, inicio, corpo) VALUES (?,?,?,?,?)",
                             (sessao["session_id"], tipo, nome, sessao["inicio"], _json(dados or {})))
            self._db.commit()
        self._sessao = sessao
        self.emitir("culto.session.started" if tipo == "culto" else "sistema.session.started",
                    origin="sistema", quality="observed", payload={"tipo": tipo, "nome": nome})
        return dict(sessao)

    def encerrar_sessao(self, motivo=""):
        sessao = self._sessao
        if sessao is None:
            return None
        self.emitir("culto.session.ended" if sessao["tipo"] == "culto" else "sistema.session.ended",
                    origin="sistema", quality="observed", payload={"motivo": motivo})
        self.descarregar()
        with self._tranca_leitura:
            self._db.execute("UPDATE sessoes SET fim=? WHERE session_id=?", (self.relogio.agora(), sessao["session_id"]))
            self._db.commit()
        self._sessao = None
        return sessao

    def sessao(self):
        return dict(self._sessao) if self._sessao else None

    def preservar_sessao(self, session_id, preservar=True):
        with self._tranca_leitura:
            self._db.execute("UPDATE sessoes SET preservar=? WHERE session_id=?", (1 if preservar else 0, session_id))
            self._db.commit()
        self.emitir("sistema.session.preserved", origin="operador_ponte", quality="commanded",
                    payload={"session_id": session_id, "preservar": bool(preservar)})

    def sessoes(self, limite=50):
        with self._tranca_leitura:
            linhas = self._db.execute("SELECT session_id, tipo, nome, inicio, fim, preservar FROM sessoes "
                                      "ORDER BY inicio DESC LIMIT ?", (int(limite),)).fetchall()
        return [{"session_id": l[0], "tipo": l[1], "nome": l[2], "inicio": iso_utc(l[3]), "fim": iso_utc(l[4]),
                 "inicio_local": hora_local(l[3]), "preservar": bool(l[5])} for l in linhas]

    # -- emitir -------------------------------------------------------------------
    def emitir(self, tipo, **campos):
        """Monta o envelope e enfileira. Devolve o envelope (ou levanta
        ErroEvento se o tipo/origem/qualidade for invalido: erro de programa)."""
        familia = familia_de(tipo)
        origem = campos.get("origin")
        if origem is not None and origem not in ORIGENS:
            raise ErroEvento("origem inválida: {}".format(origem))
        qualidade = campos.get("quality")
        if qualidade is not None and qualidade not in QUALIDADES:
            raise ErroEvento("qualidade inválida: {}".format(qualidade))
        utc, mono, salto = self.relogio.carimbo()
        with self._tranca_seq:
            self._seq += 1
            seq = self._seq
        contexto = campos.pop("context", None)
        if contexto is None:
            try:
                contexto = self._contexto()
            except Exception as erro:          # contexto nunca derruba evento
                contexto = {"erro": str(erro)[:80]}
        sessao = self._sessao
        envelope = {
            "schema_version": SCHEMA_VERSION,
            "event_id": campos.pop("event_id", None) or str(uuid.uuid4()),
            "session_id": campos.pop("session_id", None) or (sessao["session_id"] if sessao else None),
            "producer_id": self.produtor_id,
            "boot_id": self.relogio.boot_id,
            "seq": seq,
            "type": tipo,
            "observed_at": iso_utc(campos.pop("observed_at", None) or utc),
            "source_at": iso_utc(campos.pop("source_at", None)),
            "monotonic_ns": mono,
            "clock_offset_ms": self.relogio.offset_ms,
            "clock_uncertainty_ms": self.relogio.incerteza_ms,
            "mode": campos.pop("mode", None) or self._modo(),
            "device_id": campos.pop("device_id", None),
            "resource": campos.pop("resource", None),
            "old": campos.pop("old", None),
            "new": campos.pop("new", None),
            "unit": campos.pop("unit", None),
            "origin": campos.pop("origin", None),
            "actor_id": campos.pop("actor_id", None),
            "quality": campos.pop("quality", None),
            "context": contexto,
            "correlation_id": campos.pop("correlation_id", None),
            "causation_id": campos.pop("causation_id", None),
            "payload": campos.pop("payload", None) or {},
        }
        if campos:
            raise ErroEvento("campos desconhecidos no evento: {}".format(", ".join(sorted(campos))))
        self._enfileirar(envelope, familia)
        if salto is not None and tipo != "sistema.clock.jump":
            self.emitir("sistema.clock.jump", origin="sistema", quality="observed",
                        payload={"delta_s": round(salto, 3)})
        for ouvinte in list(self._ouvintes):
            try:
                ouvinte(envelope)
            except Exception:
                pass
        return envelope

    def _enfileirar(self, envelope, familia):
        try:
            self._fila.put_nowait((envelope, familia))
        except queue.Full:
            # nao espera: conta e marca de quando comecou a perder
            self._perdidos += 1
            if self._perda_desde is None:
                self._perda_desde = envelope["observed_at"]

    def registrar_gap(self, motivo, recurso=None, inicio=None, fim=None, device_id=None, **payload):
        """Lacuna: periodo em que algo nao foi observado (rede, fila, disco,
        desconexao). inicio/fim em segundos UTC ou ISO."""
        if isinstance(inicio, (int, float)):
            inicio = iso_utc(inicio)
        if isinstance(fim, (int, float)):
            fim = iso_utc(fim)
        payload.update({"motivo": motivo, "inicio": inicio, "fim": fim})
        return self.emitir("telemetry.gap", origin="sistema", quality="observed", resource=recurso,
                           device_id=device_id, payload=payload)

    # -- gravacao (thread propria) ------------------------------------------------
    def _laco(self):
        while not self._parar.is_set():
            self._descarregar()
            self._parar.wait(self._intervalo)

    def descarregar(self):
        """Grava ja o que estiver na fila (testes e encerramento)."""
        self._descarregar()

    def _descarregar(self):
        with self._tranca_leitura:
            while True:
                lote = []
                try:
                    while len(lote) < self._lote:
                        lote.append(self._fila.get_nowait())
                except queue.Empty:
                    pass
                if not lote:
                    break
                self._gravar_lote(lote)
            if self._perdidos and self._erros_disco == 0:
                perdidos, desde = self._perdidos, self._perda_desde
                self._perdidos, self._perda_desde = 0, None
                envelope = self._envelope_interno("telemetry.gap", {
                    "motivo": "fila_cheia", "eventos_perdidos": perdidos, "inicio": desde,
                    "fim": iso_utc(self.relogio.agora())})
                self._gravar_lote([(envelope, "telemetry")])

    def _envelope_interno(self, tipo, payload):
        utc, mono, _ = self.relogio.carimbo()
        with self._tranca_seq:
            self._seq += 1
            seq = self._seq
        return {"schema_version": SCHEMA_VERSION, "event_id": str(uuid.uuid4()),
                "session_id": self._sessao["session_id"] if self._sessao else None,
                "producer_id": self.produtor_id, "boot_id": self.relogio.boot_id, "seq": seq, "type": tipo,
                "observed_at": iso_utc(utc), "source_at": None, "monotonic_ns": mono,
                "clock_offset_ms": self.relogio.offset_ms, "clock_uncertainty_ms": self.relogio.incerteza_ms,
                "mode": self._modo(), "device_id": None, "resource": "registro", "old": None, "new": None,
                "unit": None, "origin": "sistema", "actor_id": None, "quality": "observed", "context": None,
                "correlation_id": None, "causation_id": None, "payload": payload}

    def _gravar_lote(self, lote, ingestao=False):
        agora = self.relogio.agora()
        ev, med, out = [], [], []
        for envelope, familia in lote:
            corpo = _json(envelope)
            observado = ler_iso(envelope["observed_at"])
            if envelope["type"] == TIPO_MEDICAO:
                med.append((envelope["event_id"], envelope["session_id"], envelope["producer_id"], observado,
                            envelope.get("resource"), corpo))
            else:
                ev.append((envelope["event_id"], envelope["schema_version"], envelope["session_id"],
                           envelope["producer_id"], envelope["boot_id"], envelope["seq"], envelope["type"], familia,
                           observado, ler_iso(envelope.get("source_at")), envelope.get("monotonic_ns"),
                           envelope.get("mode"), envelope.get("device_id"), envelope.get("resource"),
                           envelope.get("origin"), envelope.get("actor_id"), envelope.get("quality"),
                           envelope.get("correlation_id"), envelope.get("causation_id"), agora, corpo))
            if not ingestao and envelope["producer_id"] == self.produtor_id:
                out.append((envelope["event_id"], agora))
        try:
            self._db.executemany("INSERT OR IGNORE INTO eventos VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", ev)
            self._db.executemany("INSERT OR IGNORE INTO medicoes VALUES (?,?,?,?,?,?)", med)
            self._db.executemany("INSERT OR IGNORE INTO outbox(event_id, criado) VALUES (?,?)", out)
            self._db.execute("INSERT OR REPLACE INTO meta(chave, valor) VALUES (?,?)",
                             ("seq:" + self.produtor_id, str(self._seq)))
            self._db.commit()
            self._gravados += len(lote)
            self._ultimo_lote = agora
            if self._erros_disco:
                # voltou a gravar: a lacuna do disco vira evento
                erros, desde = self._erros_disco, self._perda_desde
                self._erros_disco = 0
                perdidos, self._perdidos, self._perda_desde = self._perdidos, 0, None
                gap = self._envelope_interno("telemetry.gap", {
                    "motivo": "falha_de_disco", "lotes_com_erro": erros, "eventos_perdidos": perdidos,
                    "inicio": desde, "fim": iso_utc(agora), "erro": self._ultimo_erro})
                self._gravar_lote([(gap, "telemetry")])
            return len(lote)
        except sqlite3.Error as erro:
            try:
                self._db.rollback()
            except sqlite3.Error:
                pass
            self._erros_disco += 1
            self._ultimo_erro = str(erro)[:120]
            self._perdidos += len(lote)
            if self._perda_desde is None and lote:
                self._perda_desde = lote[0][0]["observed_at"]
            return 0

    # -- ingestao de outros PCs ---------------------------------------------------
    def ingerir(self, envelopes):
        """Eventos de outro produtor (consolidacao). Idempotente. Guarda o
        carimbo original; ingested_at diz quando chegou aqui."""
        lote = []
        for e in envelopes or []:
            if not isinstance(e, dict):
                continue
            faltam = [c for c in ("event_id", "producer_id", "boot_id", "seq", "type", "observed_at") if c not in e]
            if faltam:
                raise ErroEvento("evento incompleto: faltam {}".format(", ".join(faltam)))
            lote.append((dict(e), familia_de(e["type"])))
        with self._tranca_leitura:
            return self._gravar_lote(lote, ingestao=True)

    def pendentes(self, limite=500):
        with self._tranca_leitura:
            linhas = self._db.execute(
                "SELECT COALESCE(e.corpo, m.corpo) FROM outbox o LEFT JOIN eventos e ON e.event_id=o.event_id "
                "LEFT JOIN medicoes m ON m.event_id=o.event_id WHERE o.enviado IS NULL ORDER BY o.criado LIMIT ?",
                (int(limite),)).fetchall()
        return [json.loads(l[0]) for l in linhas if l[0]]

    def confirmar_envio(self, ids):
        agora = self.relogio.agora()
        with self._tranca_leitura:
            self._db.executemany("UPDATE outbox SET enviado=? WHERE event_id=?", [(agora, i) for i in ids])
            self._db.commit()

    # -- snapshots ---------------------------------------------------------------
    def salvar_snapshot(self, device_id, estado, revision=None, motivo="", hash_=None):
        import hashlib
        corpo = _json(estado)
        h = hash_ or hashlib.sha256(corpo.encode("utf-8")).hexdigest()[:16]
        sid = str(uuid.uuid4())
        agora = self.relogio.agora()
        with self._tranca_leitura:
            self._db.execute("INSERT INTO snapshots VALUES (?,?,?,?,?,?,?,?)",
                             (sid, device_id, self._sessao["session_id"] if self._sessao else None, agora,
                              revision, h, motivo, corpo))
            self._db.commit()
        self.emitir("snapshot.saved", device_id=device_id, origin="sistema", quality="observed",
                    payload={"snapshot_id": sid, "revision": revision, "hash": h, "motivo": motivo,
                             "parametros": len(estado) if hasattr(estado, "__len__") else None})
        return {"snapshot_id": sid, "hash": h, "observed_at": iso_utc(agora), "revision": revision}

    def snapshots(self, device_id=None, limite=50):
        sql = "SELECT snapshot_id, device_id, session_id, observed_at, revision, hash, motivo FROM snapshots"
        args = []
        if device_id:
            sql += " WHERE device_id=?"
            args.append(device_id)
        sql += " ORDER BY observed_at DESC LIMIT ?"
        args.append(int(limite))
        with self._tranca_leitura:
            linhas = self._db.execute(sql, args).fetchall()
        return [{"snapshot_id": l[0], "device_id": l[1], "session_id": l[2], "observed_at": iso_utc(l[3]),
                 "observado_local": hora_local(l[3]), "revision": l[4], "hash": l[5], "motivo": l[6]} for l in linhas]

    def snapshot(self, snapshot_id):
        with self._tranca_leitura:
            linha = self._db.execute("SELECT corpo, device_id, observed_at, revision, hash FROM snapshots "
                                     "WHERE snapshot_id=?", (snapshot_id,)).fetchone()
        if not linha:
            return None
        return {"snapshot_id": snapshot_id, "device_id": linha[1], "observed_at": iso_utc(linha[2]),
                "revision": linha[3], "hash": linha[4], "estado": json.loads(linha[0])}

    # -- consulta -----------------------------------------------------------------
    def consultar(self, sessao=None, desde=None, ate=None, tipos=None, familias=None, recurso=None,
                  origem=None, produtor=None, correlacao=None, texto=None, limite=1000, medicoes=False,
                  decrescente=False):
        """Filtros combinados com E. desde/ate em segundos UTC ou ISO."""
        tabela = "medicoes" if medicoes else "eventos"
        sql, args = ["SELECT corpo FROM {} WHERE 1=1".format(tabela)], []

        def cond(trecho, *valores):
            sql.append(trecho)
            args.extend(valores)

        if sessao:
            cond(" AND session_id=?", sessao)
        if desde is not None:
            cond(" AND observed_at>=?", desde if isinstance(desde, (int, float)) else ler_iso(desde))
        if ate is not None:
            cond(" AND observed_at<=?", ate if isinstance(ate, (int, float)) else ler_iso(ate))
        if recurso:
            if str(recurso).endswith("*"):
                cond(" AND resource LIKE ?", str(recurso)[:-1].replace("%", "") + "%")
            else:
                cond(" AND resource=?", recurso)
        if produtor:
            cond(" AND producer_id=?", produtor)
        if not medicoes:
            if tipos:
                tipos = list(tipos)
                cond(" AND type IN ({})".format(",".join("?" * len(tipos))), *tipos)
            if familias:
                familias = list(familias)
                cond(" AND family IN ({})".format(",".join("?" * len(familias))), *familias)
            if origem:
                cond(" AND origin=?", origem)
            if correlacao:
                cond(" AND (correlation_id=? OR causation_id=? OR event_id=?)", correlacao, correlacao, correlacao)
        if texto:
            cond(" AND corpo LIKE ?", "%" + str(texto).replace("%", "")[:60] + "%")
        ordem = "DESC" if decrescente else "ASC"
        if medicoes:
            sql.append(" ORDER BY observed_at {} LIMIT ?".format(ordem))
        else:
            sql.append(" ORDER BY observed_at {o}, producer_id, boot_id, seq {o} LIMIT ?".format(o=ordem))
        args.append(max(1, min(int(limite), 50000)))
        self.descarregar()
        with self._tranca_leitura:
            linhas = self._db.execute("".join(sql), args).fetchall()
        return [json.loads(l[0]) for l in linhas]

    def lacunas(self, sessao=None, desde=None, ate=None):
        return self.consultar(sessao=sessao, desde=desde, ate=ate, tipos=["telemetry.gap"], limite=5000)

    # -- exportacao ---------------------------------------------------------------
    def exportar_ndjson(self, saida, **filtros):
        n = 0
        for e in self.consultar(limite=filtros.pop("limite", 50000), **filtros):
            saida.write(_json(e) + "\n")
            n += 1
        return n

    def exportar_csv(self, saida, **filtros):
        colunas = ["observed_at", "observado_local", "type", "resource", "old", "new", "unit", "origin",
                   "quality", "actor_id", "producer_id", "boot_id", "seq", "session_id", "correlation_id",
                   "clock_uncertainty_ms", "contexto", "payload"]
        escritor = csv.writer(saida)
        escritor.writerow(colunas)
        n = 0
        for e in self.consultar(limite=filtros.pop("limite", 50000), **filtros):
            escritor.writerow([e.get("observed_at"), hora_local(ler_iso(e.get("observed_at"))), e.get("type"),
                               e.get("resource"), _json(e.get("old")), _json(e.get("new")), e.get("unit"),
                               e.get("origin"), e.get("quality"), e.get("actor_id"), e.get("producer_id"),
                               e.get("boot_id"), e.get("seq"), e.get("session_id"), e.get("correlation_id"),
                               e.get("clock_uncertainty_ms"), _json(e.get("context")), _json(e.get("payload"))])
            n += 1
        return n

    def exportar_texto(self, formato="ndjson", **filtros):
        buf = io.StringIO()
        n = (self.exportar_csv if formato == "csv" else self.exportar_ndjson)(buf, **filtros)
        return buf.getvalue(), n

    # -- governanca ---------------------------------------------------------------
    def aplicar_retencao(self, dias_eventos=90, dias_medicoes=30):
        """Apaga o velho, menos sessoes marcadas para preservar. Devolve o que
        apagou e registra o proprio ato (trilha administrativa)."""
        agora = self.relogio.agora()
        limite_ev = agora - float(dias_eventos) * 86400
        limite_med = agora - float(dias_medicoes) * 86400
        self.descarregar()
        with self._tranca_leitura:
            preservadas = [l[0] for l in self._db.execute("SELECT session_id FROM sessoes WHERE preservar=1")]
            marca = ",".join("?" * len(preservadas)) or "''"
            cur = self._db.execute(
                "DELETE FROM eventos WHERE observed_at<? AND (session_id IS NULL OR session_id NOT IN ({}))".format(marca),
                [limite_ev] + preservadas)
            apagados_ev = cur.rowcount
            cur = self._db.execute(
                "DELETE FROM medicoes WHERE observed_at<? AND (session_id IS NULL OR session_id NOT IN ({}))".format(marca),
                [limite_med] + preservadas)
            apagados_med = cur.rowcount
            self._db.execute("DELETE FROM outbox WHERE enviado IS NOT NULL AND enviado<?", (limite_ev,))
            self._db.commit()
        self.emitir("sistema.retention.applied", origin="sistema", quality="observed",
                    payload={"eventos_apagados": apagados_ev, "medicoes_apagadas": apagados_med,
                             "dias_eventos": dias_eventos, "dias_medicoes": dias_medicoes,
                             "sessoes_preservadas": len(preservadas)})
        return {"eventos": apagados_ev, "medicoes": apagados_med}

    def apagar_sessao(self, session_id, autor, motivo):
        """Exclusao autorizada (governanca). Nao apaga sessao preservada."""
        if not autor or not motivo:
            raise ErroEvento("exclusão precisa de autor e motivo")
        with self._tranca_leitura:
            linha = self._db.execute("SELECT preservar FROM sessoes WHERE session_id=?", (session_id,)).fetchone()
            if linha is None:
                raise ErroEvento("sessão não encontrada")
            if linha[0]:
                raise ErroEvento("sessão marcada para preservar")
        self.descarregar()
        with self._tranca_leitura:
            ev = self._db.execute("DELETE FROM eventos WHERE session_id=?", (session_id,)).rowcount
            med = self._db.execute("DELETE FROM medicoes WHERE session_id=?", (session_id,)).rowcount
            self._db.execute("DELETE FROM snapshots WHERE session_id=?", (session_id,))
            self._db.execute("DELETE FROM sessoes WHERE session_id=?", (session_id,))
            self._db.commit()
        self.emitir("sistema.session.deleted", origin="operador_ponte", actor_id=str(autor)[:60],
                    quality="observed", payload={"session_id": session_id, "motivo": str(motivo)[:200],
                                                 "eventos": ev, "medicoes": med})
        return {"eventos": ev, "medicoes": med}

    def backup(self, destino):
        """Copia consistente do banco (API de backup do SQLite)."""
        self.descarregar()
        with self._tranca_leitura:
            alvo = sqlite3.connect(destino)
            try:
                self._db.backup(alvo)
            finally:
                alvo.close()
        return destino

    def estatisticas(self):
        try:
            tamanho = os.path.getsize(self.caminho) + (os.path.getsize(self.caminho + "-wal")
                                                       if os.path.exists(self.caminho + "-wal") else 0)
        except OSError:
            tamanho = None
        with self._tranca_leitura:
            n_ev = self._db.execute("SELECT COUNT(*) FROM eventos").fetchone()[0]
            n_med = self._db.execute("SELECT COUNT(*) FROM medicoes").fetchone()[0]
            n_out = self._db.execute("SELECT COUNT(*) FROM outbox WHERE enviado IS NULL").fetchone()[0]
        return {"eventos": n_ev, "medicoes": n_med, "outbox_pendente": n_out, "fila": self._fila.qsize(),
                "fila_max": self._fila.maxsize, "perdidos_agora": self._perdidos, "erros_disco": self._erros_disco,
                "ultimo_erro": self._ultimo_erro, "gravados": self._gravados,
                "ultimo_lote": iso_utc(self._ultimo_lote), "bytes": tamanho, "seq": self._seq,
                "produtor": self.produtor_id, "boot_id": self.relogio.boot_id}
