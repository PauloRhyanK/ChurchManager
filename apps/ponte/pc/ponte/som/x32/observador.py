"""Observador da X32 (X02): acompanha a mesa e registra o que mudou.

Duas threads:
  * recepcao: le o socket UDP (com timeout), decodifica e atualiza o cache.
  * controle: renova /xremote, manda heartbeat, detecta desconexao, faz o
    baseline e o polling reconciliador, respeitando a taxa maxima.

Origem de cada mudanca (nunca se inventa quem mexeu):
  * leitura que confere com um comando nosso pendente (esperar_confirmacao)
    -> ponte_confirmada, com o correlation_id do comando;
  * push recebido (/xremote) sem comando nosso conferindo
    -> externa_origem_indeterminada (quality observed);
  * diferenca achada por leitura (GET de polling/baseline)
    -> inferida_reconciliacao (quality reconciled), payload
       intervalo=[ultima confirmacao, agora]. Nao se reconstroem intermediarios.

Push e resposta de GET chegam iguais da X32. A regra: se havia um GET nosso
pendente naquele caminho, a mensagem conta como leitura. Um push que chegue
exatamente nessa janela (milissegundos) e rotulado como reconciliacao.

Medidores (/meters/...) nunca viram evento de edicao.

`enviar()` e de uso EXCLUSIVO da GuardaDeEscrita: exige a chave entregue uma
unica vez por `_entregar_chave_escrita()`.
"""

import socket
import threading
import time
from collections import deque

from ponte.som.tempo import iso_utc
from ponte.som.x32 import osc
from ponte.som.x32.catalogo import normalizar, fader_para_db

INTERVALOS_POLLING = {1: 2.0, 2: 10.0, 3: 60.0}
XREMOTE = osc.codificar("/xremote")
INFO = osc.codificar("/info")
STATUS = osc.codificar("/status")


class UdpTransporte:
    """Socket UDP com timeout. Para testes, qualquer objeto com sendto,
    recvfrom (levantando socket.timeout) e close serve."""

    def __init__(self, local=("0.0.0.0", 0), timeout=0.1):
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1 << 21)
        except OSError:
            pass
        self._sock.bind(local)
        self._sock.settimeout(timeout)

    def sendto(self, dados, destino):
        return self._sock.sendto(dados, destino)

    def recvfrom(self, n):
        return self._sock.recvfrom(n)

    def close(self):
        try:
            self._sock.close()
        except OSError:
            pass


class _Valor:
    __slots__ = ("valor", "revisao", "confirmado_utc", "confirmado_mono", "alterado_utc")

    def __init__(self, valor, revisao, utc, mono):
        self.valor = valor
        self.revisao = revisao
        self.confirmado_utc = utc
        self.confirmado_mono = mono
        self.alterado_utc = utc


class _Espera:
    __slots__ = ("evento", "valor")

    def __init__(self):
        self.evento = threading.Event()
        self.valor = None


def _db(v):
    try:
        d = fader_para_db(v)
    except (TypeError, ValueError):
        return None
    return None if d == float("-inf") else round(d, 2)


class ObservadorX32:
    def __init__(self, host, porta, registro, catalogo, relogio, transporte=None, intervalo_xremote=7.0,
                 heartbeat_s=2.0, stale_s=6.0, taxa_polling=50, intervalos_polling=None, espera_resposta_s=1.0,
                 intervalo_invalidos=5.0, intervalo_reconciliacao_cena=5.0, device_id="x32-local",
                 max_em_voo=64, atraso_reconciliacao_cena=0.5, mono=time.monotonic):
        self.host = host
        self.porta = int(porta)
        self.registro = registro
        self.catalogo = catalogo
        self.relogio = relogio
        self.device_id = device_id
        self.intervalo_xremote = float(intervalo_xremote)
        self.heartbeat_s = float(heartbeat_s)
        self.stale_s = float(stale_s)
        self.taxa_polling = float(taxa_polling)
        self.intervalos = dict(INTERVALOS_POLLING)
        self.intervalos.update(intervalos_polling or {})
        self.espera_resposta_s = float(espera_resposta_s)
        self.intervalo_invalidos = float(intervalo_invalidos)
        self.intervalo_reconciliacao_cena = float(intervalo_reconciliacao_cena)
        self.max_em_voo = max(1, int(max_em_voo))   # GETs sem resposta ao mesmo tempo (nao afogar a mesa)
        # depois da troca de cena, espera os pushes chegarem antes de reler (senao um push que chega
        # com o GET pendente seria rotulado como reconciliacao)
        self.atraso_reconciliacao_cena = float(atraso_reconciliacao_cena)
        self._mono = mono
        if transporte is None:
            local = ("127.0.0.1", 0) if host in ("127.0.0.1", "localhost") else ("0.0.0.0", 0)
            transporte = UdpTransporte(local)
        self._t = transporte
        try:
            self._ip = socket.gethostbyname(host)
        except OSError:
            self._ip = host
        self._destino = (self._ip, self.porta)
        self._tranca = threading.RLock()
        self._parar = threading.Event()
        self._threads = []
        self._ouvintes = []
        self._chave_escrita = object()
        self._chave_entregue = False
        self._get = {p.caminho: osc.codificar(p.endereco) for p in catalogo}
        self._prio = catalogo.por_prioridade()
        self._todos = [c for p in sorted(self._prio) for c in self._prio[p]]
        # estado
        self._cache = {}
        self._revisao = 0
        self._pendentes_get = {}
        self._esperas = {}
        self._expectativas = {}
        self._filas = {1: deque(), 2: deque(), 3: deque()}
        self._na_fila = set()
        self._recon = set()                 # releitura pedida por reconciliar() ainda sem resposta
        self._padrao = [1, 1, 1, 1, 1, 1, 2, 2, 2, 3]   # parte da taxa de cada prioridade quando todas tem fila
        self._padrao_i = 0
        self._ciclo_inicio = {}
        self._ciclo_s = {}
        self._baseline = None
        self._baseline_ok = False
        self._baselines = 0
        self._baselines_gravados = 0
        self._proximo_poll = {p: 0.0 for p in self.intervalos}
        self._reconciliar_pendente = False
        self._proxima_recon = 0.0
        self._tokens = 0.0
        self._ultimo_token = None
        self._conectado = False
        self._ja_conectou = False
        self._ultima_resposta_mono = None
        self._ultima_resposta_utc = None
        self._queda_utc = None
        self._ultimo_probe = float("-inf")
        self._ultimo_xremote = float("-inf")
        self._ultimo_heartbeat = float("-inf")
        self._ultima_expiracao = 0.0
        self._info = {}
        self._ultimo_node = None
        self.ultimos_medidores = {}
        # contadores
        self._c = {"pacotes": 0, "invalidos": 0, "desconhecidos": 0, "de_outros_hosts": 0, "medidores": 0,
                   "enviados": 0, "erros_envio": 0, "gets_sem_resposta": 0, "eventos_perdidos": 0,
                   "mudancas": 0}
        self._inval = {"malformados": 0, "desconhecidos": 0, "de_outros_hosts": 0, "exemplos": []}
        self._ultimo_aviso_inval = float("-inf")
        self._taxa_janela = (0.0, 0)
        self._taxa_medida = 0.0

    # -- ciclo de vida -------------------------------------------------------------
    def comecar(self):
        if not self._threads:
            for alvo, nome in ((self._laco_recepcao, "x32-recepcao"), (self._laco_controle, "x32-controle")):
                t = threading.Thread(target=alvo, name=nome, daemon=True)
                t.start()
                self._threads.append(t)
        return self

    def parar(self, esperar=2.0):
        self._parar.set()
        for t in self._threads:
            t.join(esperar)
        self._t.close()
        with self._tranca:
            queda = self._queda_utc
            self._queda_utc = None
        if queda is not None:
            self._executar([("gap", {"motivo": "x32_sem_resposta_ate_parar", "recurso": "x32", "inicio": queda,
                                     "fim": self.relogio.agora(), "device_id": self.device_id})])

    def ouvir(self, funcao):
        """funcao(mudanca) a cada parametro que mudou: dict caminho, antes,
        depois, origem, correlation_id, via. Chamada na thread de recepcao,
        fora da trava: tem que ser rapida."""
        self._ouvintes.append(funcao)

    # -- threads -------------------------------------------------------------------
    def _laco_recepcao(self):
        while not self._parar.is_set():
            try:
                dados, origem = self._t.recvfrom(65536)
            except socket.timeout:
                continue
            except OSError:
                if self._parar.is_set():
                    break
                time.sleep(0.05)
                continue
            try:
                self._receber(dados, origem)
            except Exception as erro:  # recepcao nunca morre por um pacote
                with self._tranca:
                    self._inval["malformados"] += 1
                    self._guardar_exemplo("erro interno: {}".format(erro))

    def _laco_controle(self):
        while not self._parar.is_set():
            try:
                self._tique()
            except Exception as erro:
                with self._tranca:
                    self._guardar_exemplo("erro no controle: {}".format(erro))
            self._parar.wait(0.01)

    # -- envio ---------------------------------------------------------------------
    def _enviar_bruto(self, dados):
        try:
            self._t.sendto(dados, self._destino)
        except OSError:
            with self._tranca:
                self._c["erros_envio"] += 1
            return False
        agora = self._mono()
        with self._tranca:
            self._c["enviados"] += 1
            inicio, n = self._taxa_janela
            if agora - inicio >= 1.0:
                self._taxa_medida = n / max(agora - inicio, 1e-6) if inicio else float(n)
                self._taxa_janela = (agora, 1)
            else:
                self._taxa_janela = (inicio, n + 1)
        return True

    def _executar(self, acoes):
        for a in acoes:
            tipo = a[0]
            try:
                if tipo == "enviar":
                    self._enviar_bruto(a[1])
                elif self.registro is None:
                    pass
                elif tipo == "emitir":
                    self.registro.emitir(a[1], **a[2])
                elif tipo == "gap":
                    self.registro.registrar_gap(**a[1])
                elif tipo == "snapshot":
                    try:
                        self.registro.salvar_snapshot(self.device_id, a[1], revision=a[2], motivo=a[3])
                    finally:
                        with self._tranca:
                            self._baselines_gravados += 1
                if tipo == "notificar":
                    for fn in list(self._ouvintes):
                        try:
                            fn(a[1])
                        except Exception:
                            pass
            except Exception:
                with self._tranca:
                    self._c["eventos_perdidos"] += 1

    def _ev(self, tipo, **campos):
        campos.setdefault("device_id", self.device_id)
        return ("emitir", tipo, campos)

    # -- recepcao ------------------------------------------------------------------
    def _guardar_exemplo(self, texto):
        ex = self._inval["exemplos"]
        if len(ex) < 5:
            ex.append(str(texto)[:80])

    def _receber(self, dados, origem):
        with self._tranca:
            self._c["pacotes"] += 1
        if origem[0] != self._ip or origem[1] != self.porta:
            with self._tranca:
                self._c["de_outros_hosts"] += 1
                self._inval["de_outros_hosts"] += 1
            return
        try:
            msgs = osc.decodificar_pacote(dados)
        except osc.ErroOSC as erro:
            with self._tranca:
                self._c["invalidos"] += 1
                self._inval["malformados"] += 1
                self._guardar_exemplo(erro)
            return
        acoes = []
        with self._tranca:
            self._ultima_resposta_mono = self._mono()
            self._ultima_resposta_utc = self.relogio.agora()
            if not self._conectado:
                acoes += self._marcar_conexao_l()
            for m in msgs:
                acoes += self._tratar_l(m)
        self._executar(acoes)

    def _tratar_l(self, m):
        e = m.endereco
        if e.startswith("/meters"):
            self._c["medidores"] += 1
            if m.args and isinstance(m.args[0], (bytes, bytearray)):
                try:
                    self.ultimos_medidores[e] = osc.decodificar_medidores(m.args[0])
                except osc.ErroOSC as erro:
                    self._c["invalidos"] += 1
                    self._inval["malformados"] += 1
                    self._guardar_exemplo(erro)
            return []
        if e in ("/info", "/status", "/xinfo"):
            self._info[e] = list(m.args)
            return []
        if e == "node":
            self._ultimo_node = list(m.args)
            return []
        if e == "/xremote":
            return []
        c = normalizar(e) if e.startswith("/") else None
        p = self.catalogo.obter(c) if c else None
        if p is None or not m.args:
            self._c["desconhecidos"] += 1
            self._inval["desconhecidos"] += 1
            self._guardar_exemplo("desconhecido: " + e[:60])
            return []
        try:
            v = self.catalogo.converter(c, m.args[0])
        except ValueError:
            self._c["invalidos"] += 1
            self._inval["malformados"] += 1
            self._guardar_exemplo("tipo errado em " + c)
            return []
        via_get = self._pendentes_get.pop(c, None) is not None
        return self._aplicar_l(p, v, via_get)

    def _aplicar_l(self, p, v, via_get):
        c = p.caminho
        agora_utc, agora_m = self.relogio.agora(), self._mono()
        acoes = []
        if self._baseline is not None:
            self._baseline["faltando"].discard(c)
        self._recon.discard(c)
        exp = self._expectativas.get(c)
        if exp is not None and exp["expira"] < agora_m:
            del self._expectativas[c]
            exp = None
        confere = exp is not None and self.catalogo.iguais(c, exp["valor"], v)
        ant = self._cache.get(c)
        if ant is None:
            self._cache[c] = _Valor(v, 1, agora_utc, agora_m)
            self._revisao += 1
            mudou, antigo, confirmado_antes, rev = False, None, None, 1
        else:
            mudou = not self.catalogo.iguais(c, ant.valor, v)
            antigo, confirmado_antes = ant.valor, ant.confirmado_utc
            if mudou:
                ant.valor = v
                ant.revisao += 1
                ant.alterado_utc = agora_utc
                self._revisao += 1
            ant.confirmado_utc, ant.confirmado_mono = agora_utc, agora_m
            rev = ant.revisao
        if confere:
            origem, qualidade, cid = "ponte_confirmada", "observed", exp["correlation_id"]
            del self._expectativas[c]
        elif via_get:
            origem, qualidade, cid = "inferida_reconciliacao", "reconciled", None
        else:
            origem, qualidade, cid = "externa_origem_indeterminada", "observed", None
        if exp is not None and not confere:
            exp["divergente"] = v
        for w in self._esperas.pop(c, []):
            w.valor = v
            w.evento.set()
        if not mudou:
            return acoes
        self._c["mudancas"] += 1
        payload = {"revisao": rev, "via": "leitura" if via_get else "push"}
        if origem == "inferida_reconciliacao":
            payload["intervalo"] = [iso_utc(confirmado_antes), iso_utc(agora_utc)]
        if p.tipo == "f" and p.categoria in ("fader", "send"):
            payload["db_antes"], payload["db_depois"] = _db(antigo), _db(v)
        comum = {"origin": origem, "quality": qualidade, "correlation_id": cid}
        acoes.append(self._ev("x32.parameter.changed", resource=p.recurso, old=antigo, new=v, unit=p.unidade,
                              payload=payload, **comum))
        if c == "-show/prepos/current":
            acoes.append(self._ev("x32.scene.changed", resource=p.recurso, old=antigo, new=v, unit=p.unidade,
                                  payload={"nota": "Cena trocada: a Ponte vai reler a mesa inteira."}, **comum))
            self._reconciliar_pendente = True
            self._proxima_recon = max(self._proxima_recon, agora_m + self.atraso_reconciliacao_cena)
        elif c.startswith("config/routing/") or c.startswith("config/userrout/"):
            acoes.append(self._ev("x32.routing.changed", resource=p.recurso, old=antigo, new=v, unit=p.unidade,
                                  payload={"alerta": "O roteamento da mesa mudou. A Ponte não altera "
                                                     "roteamento: confira na mesa se foi intencional."}, **comum))
        acoes.append(("notificar", {"caminho": c, "antes": antigo, "depois": v, "origem": origem,
                                    "correlation_id": cid, "via": payload["via"], "revisao": rev}))
        return acoes

    # -- conexao -------------------------------------------------------------------
    def _marcar_conexao_l(self):
        self._conectado = True
        reconexao = self._ja_conectou
        agora_utc = self.relogio.agora()
        acoes = [self._ev("x32.connection.up", resource="x32", origin="sistema", quality="observed",
                          payload={"reconexao": reconexao, "host": self.host, "porta": self.porta})]
        if self._queda_utc is not None:
            acoes.append(("gap", {"motivo": "x32_sem_resposta", "recurso": "x32", "inicio": self._queda_utc,
                                  "fim": agora_utc, "device_id": self.device_id}))
            self._queda_utc = None
        acoes.append(("enviar", XREMOTE))
        agora = self._mono()
        self._ultimo_xremote = agora
        self._ultimo_heartbeat = agora
        self._iniciar_baseline_l("reconexao" if reconexao else "baseline")
        self._ja_conectou = True
        return acoes

    def _marcar_queda_l(self):
        self._conectado = False
        self._baseline_ok = False
        self._baseline = None
        self._queda_utc = self._ultima_resposta_utc
        for f in self._filas.values():
            f.clear()
        self._na_fila.clear()
        self._pendentes_get.clear()
        sem = self._mono() - (self._ultima_resposta_mono or self._mono())
        self._ultimo_probe = float("-inf")
        return [self._ev("x32.connection.down", resource="x32", origin="sistema", quality="observed",
                         payload={"ultima_resposta": iso_utc(self._ultima_resposta_utc),
                                  "sem_resposta_s": round(sem, 2)})]

    # -- baseline e polling --------------------------------------------------------
    def _enfileirar_l(self, caminhos):
        for c in caminhos:
            if c not in self._na_fila:
                p = self.catalogo.obter(c)
                self._filas[p.prioridade if p.prioridade in self._filas else 3].append(c)
                self._na_fila.add(c)

    def _iniciar_baseline_l(self, motivo):
        self._baseline = {"motivo": motivo, "faltando": set(self._todos), "tentativa": 1,
                          "inicio": self._mono(), "ocioso_desde": None}
        self._enfileirar_l(self._todos)

    def _verificar_baseline_l(self, agora):
        b = self._baseline
        if b is None:
            return []
        if any(self._filas.values()):
            b["ocioso_desde"] = None
            return []
        if b["ocioso_desde"] is None:
            b["ocioso_desde"] = agora
        if b["faltando"] and agora - b["ocioso_desde"] < self.espera_resposta_s:
            return []
        if b["faltando"] and b["tentativa"] < 3:
            b["tentativa"] += 1
            b["ocioso_desde"] = None
            self._enfileirar_l(sorted(b["faltando"]))
            return []
        self._baseline = None
        self._baseline_ok = True
        self._baselines += 1
        for p, intervalo in self.intervalos.items():
            self._proximo_poll[p] = agora + intervalo
        estado = {c: v.valor for c, v in self._cache.items()}
        motivo = b["motivo"]
        return [self._ev("x32.baseline.completed", resource="x32", origin="sistema", quality="observed",
                         payload={"motivo": motivo, "parametros": len(estado), "faltando": len(b["faltando"]),
                                  "faltando_exemplos": sorted(b["faltando"])[:5], "tentativas": b["tentativa"],
                                  "duracao_s": round(agora - b["inicio"], 2), "revisao": self._revisao}),
                ("snapshot", estado, self._revisao, motivo)]

    def _agendar_polling_l(self, agora):
        if self._baseline is not None:
            return
        if self._reconciliar_pendente and agora >= self._proxima_recon:
            self._reconciliar_pendente = False
            self._proxima_recon = agora + self.intervalo_reconciliacao_cena
            self._enfileirar_l(self._todos)
        for p, intervalo in self.intervalos.items():
            if agora >= self._proximo_poll.get(p, 0.0) and not self._filas.get(p):
                self._enfileirar_l(self._prio.get(p, []))
                self._proximo_poll[p] = agora + intervalo
                self._ciclo_inicio[p] = agora

    def _drenar_l(self, agora):
        if self._ultimo_token is None:
            self._ultimo_token = agora
        rajada = max(1.0, self.taxa_polling * 0.05)
        self._tokens = min(rajada, self._tokens + (agora - self._ultimo_token) * self.taxa_polling)
        self._ultimo_token = agora
        saida = []
        n = len(self._padrao)
        while self._tokens >= 1.0 and len(self._pendentes_get) < self.max_em_voo:
            # rodizio ponderado: a prioridade alta nao mata de fome as outras
            fila = prio = None
            for k in range(n):
                p = self._padrao[(self._padrao_i + k) % n]
                if self._filas.get(p):
                    fila, prio = self._filas[p], p
                    self._padrao_i = (self._padrao_i + k + 1) % n
                    break
            if fila is None:
                break
            c = fila.popleft()
            if not fila and prio in self._ciclo_inicio:
                self._ciclo_s[prio] = round(agora - self._ciclo_inicio.pop(prio), 2)
            self._na_fila.discard(c)
            self._pendentes_get[c] = agora
            saida.append(("enviar", self._get[c]))
            self._tokens -= 1.0
        return saida

    def _expirar_l(self, agora):
        if agora - self._ultima_expiracao < 0.25:
            return
        self._ultima_expiracao = agora
        limite = agora - max(2.0 * self.espera_resposta_s, 0.5)
        velhos = [c for c, t in self._pendentes_get.items() if t < limite]
        for c in velhos:
            del self._pendentes_get[c]
            self._recon.discard(c)
        self._c["gets_sem_resposta"] += len(velhos)
        for c in [c for c, e in self._expectativas.items() if e["expira"] < agora]:
            del self._expectativas[c]

    def _aviso_invalidos_l(self, agora):
        i = self._inval
        if not (i["malformados"] or i["desconhecidos"] or i["de_outros_hosts"]):
            return []
        if agora - self._ultimo_aviso_inval < self.intervalo_invalidos:
            return []
        self._ultimo_aviso_inval = agora
        payload = dict(i)
        payload["janela_s"] = self.intervalo_invalidos
        self._inval = {"malformados": 0, "desconhecidos": 0, "de_outros_hosts": 0, "exemplos": []}
        return [self._ev("telemetry.packet.invalid", resource="x32", origin="sistema", quality="observed",
                         payload=payload)]

    def _tique(self):
        agora = self._mono()
        acoes = []
        with self._tranca:
            if not self._conectado:
                if agora - self._ultimo_probe >= self.heartbeat_s:
                    self._ultimo_probe = agora
                    acoes += [("enviar", XREMOTE), ("enviar", INFO)]
            elif agora - self._ultima_resposta_mono > self.stale_s:
                acoes += self._marcar_queda_l()
            else:
                if agora - self._ultimo_xremote >= self.intervalo_xremote:
                    self._ultimo_xremote = agora
                    acoes.append(("enviar", XREMOTE))
                if agora - self._ultimo_heartbeat >= self.heartbeat_s:
                    self._ultimo_heartbeat = agora
                    acoes.append(("enviar", STATUS))
                self._agendar_polling_l(agora)
                acoes += self._verificar_baseline_l(agora)
                acoes += self._drenar_l(agora)
            self._expirar_l(agora)
            acoes += self._aviso_invalidos_l(agora)
        self._executar(acoes)

    def reconciliar(self, prioridade=None):
        """Pede uma releitura (toda a mesa ou so uma prioridade)."""
        with self._tranca:
            caminhos = self._todos if prioridade is None else self._prio.get(prioridade, [])
            self._recon.update(caminhos)
            self._enfileirar_l(caminhos)

    def aguardar_reconciliacao(self, timeout=10.0):
        """Espera a releitura pedida por reconciliar() ser respondida (ou
        dada como sem resposta). -> bool."""
        fim = time.monotonic() + timeout
        while time.monotonic() < fim:
            with self._tranca:
                if not self._recon:
                    return True
            time.sleep(0.01)
        return False

    # -- consulta ------------------------------------------------------------------
    @property
    def conectado(self):
        return self._conectado

    @property
    def stale(self):
        with self._tranca:
            if not self._conectado or not self._baseline_ok or self._ultima_resposta_mono is None:
                return True
            return self._mono() - self._ultima_resposta_mono > self.stale_s

    @property
    def revisao(self):
        return self._revisao

    def estado(self, prefixo=None):
        pre = normalizar(prefixo) if prefixo else None
        with self._tranca:
            return {c: v.valor for c, v in self._cache.items()
                    if pre is None or c == pre or c.startswith(pre + "/")}

    def valor(self, caminho):
        """-> (valor, revisao, idade_s desde a ultima confirmacao) ou (None, 0, None)."""
        c = normalizar(caminho)
        with self._tranca:
            v = self._cache.get(c)
            if v is None:
                return None, 0, None
            return v.valor, v.revisao, self._mono() - v.confirmado_mono

    def ultima_confirmacao(self, caminho):
        with self._tranca:
            v = self._cache.get(normalizar(caminho))
            return None if v is None else v.confirmado_utc

    def snapshot_atual(self):
        with self._tranca:
            return {"device_id": self.device_id, "estado": {c: v.valor for c, v in self._cache.items()},
                    "revisao": self._revisao, "em": iso_utc(self.relogio.agora()), "stale": self.stale}

    def diff(self, estado_a, estado_b):
        """Aceita dicts caminho->valor ou snapshots ({"estado": ...})."""
        a = estado_a.get("estado", estado_a) if isinstance(estado_a, dict) else {}
        b = estado_b.get("estado", estado_b) if isinstance(estado_b, dict) else {}
        saida = []
        for c in sorted(set(a) | set(b)):
            va, vb = a.get(c), b.get(c)
            if not self.catalogo.iguais(c, va, vb):
                saida.append({"caminho": c, "antes": va, "depois": vb})
        return saida

    def status(self):
        agora = self._mono()
        with self._tranca:
            idade = None if self._ultima_resposta_mono is None else agora - self._ultima_resposta_mono
            b = self._baseline
            return {"conectado": self._conectado, "stale": self.stale,
                    "idade_ms": None if idade is None else int(idade * 1000),
                    "ultimo_heartbeat": iso_utc(self._ultima_resposta_utc), "host": self.host, "porta": self.porta,
                    "pacotes": self._c["pacotes"], "invalidos": self._c["invalidos"],
                    "desconhecidos": self._c["desconhecidos"], "de_outros_hosts": self._c["de_outros_hosts"],
                    "medidores": self._c["medidores"], "enviados": self._c["enviados"],
                    "erros_envio": self._c["erros_envio"], "gets_sem_resposta": self._c["gets_sem_resposta"],
                    "eventos_perdidos": self._c["eventos_perdidos"], "mudancas": self._c["mudancas"],
                    "revisao": self._revisao, "parametros": len(self._cache),
                    "baseline": None if b is None else {"motivo": b["motivo"], "faltando": len(b["faltando"]),
                                                        "tentativa": b["tentativa"]},
                    "baselines_concluidos": self._baselines,
                    "fila": {p: len(f) for p, f in self._filas.items()},
                    "ciclo_s": dict(self._ciclo_s), "intervalos_s": dict(self.intervalos),
                    "cobertura": self.catalogo.resumo_cobertura(),
                    "taxa": {"maxima": self.taxa_polling, "medida": round(self._taxa_medida, 1)},
                    "info": dict(self._info)}

    def aguardar_baseline(self, timeout=10.0, minimo=1):
        fim = time.monotonic() + timeout
        while time.monotonic() < fim:
            if self._baselines >= minimo and (self.registro is None or self._baselines_gravados >= minimo):
                return True
            time.sleep(0.01)
        return False

    def aguardar_fila_vazia(self, timeout=10.0):
        fim = time.monotonic() + timeout
        while time.monotonic() < fim:
            with self._tranca:
                if not any(self._filas.values()) and not self._pendentes_get:
                    return True
            time.sleep(0.01)
        return False

    def consultar(self, caminho, timeout=0.5):
        """GET sincrono (readback). -> valor lido ou None se nao respondeu."""
        c = normalizar(caminho)
        if c not in self._get:
            raise ValueError("parâmetro desconhecido: {}".format(c))
        w = _Espera()
        with self._tranca:
            self._esperas.setdefault(c, []).append(w)
            self._pendentes_get[c] = self._mono()
        self._enviar_bruto(self._get[c])
        if w.evento.wait(timeout):
            return w.valor
        with self._tranca:
            lista = self._esperas.get(c)
            if lista and w in lista:
                lista.remove(w)
                if not lista:
                    del self._esperas[c]
        return w.valor if w.evento.is_set() else None

    # -- escrita (so a guarda) ------------------------------------------------------
    def _entregar_chave_escrita(self):
        with self._tranca:
            if self._chave_entregue:
                raise PermissionError("a chave de escrita da X32 já foi entregue a uma guarda")
            self._chave_entregue = True
            return self._chave_escrita

    def esperar_confirmacao(self, caminho, valor, correlation_id, ttl_s=5.0):
        with self._tranca:
            self._expectativas[normalizar(caminho)] = {"valor": valor, "correlation_id": correlation_id,
                                                       "expira": self._mono() + ttl_s, "divergente": None}

    def cancelar_confirmacao(self, caminho, correlation_id=None):
        c = normalizar(caminho)
        with self._tranca:
            e = self._expectativas.get(c)
            if e is not None and (correlation_id is None or e["correlation_id"] == correlation_id):
                del self._expectativas[c]

    def enviar(self, caminho, valor, chave=None):
        """USO EXCLUSIVO da GuardaDeEscrita."""
        if chave is not self._chave_escrita or not self._chave_entregue:
            raise PermissionError("escrita na X32 só pela GuardaDeEscrita")
        p = self.catalogo.obter(caminho)
        if p is None:
            raise ValueError("parâmetro desconhecido")
        return self._enviar_bruto(osc.codificar(p.endereco, valor, tipos=p.tipo))
