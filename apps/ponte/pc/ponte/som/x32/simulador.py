"""Simulador da X32 por UDP em 127.0.0.1 (X02). Para testes e modo simulacao.

NAO e a mesa: e o comportamento que SUPOMOS da X32, com estas suposicoes
(todas a confirmar presencialmente):
  * GET = endereco sem argumento; a mesa responde no mesmo endereco com o valor.
    Caminho desconhecido: a mesa fica calada.
  * SET = endereco com argumento; muda o estado. A mesa empurra a mudanca para
    os outros clientes com /xremote valido. Para quem ENVIOU, supomos que NAO
    ecoa (`ecoar_para_remetente=False`); configuravel.
  * /xremote vale 10 s (`validade_xremote`).
  * Troca de cena: supomos que a mesa avisa a cena atual e NEM SEMPRE todos os
    parametros mudados (`trocar_cena` empurra so parte deles).
  * /node devolve texto ("node ,s"), simplificado aqui.
  * fader e quantizado em 1024 passos.

Injecao de falhas (todas com semente fixa): perda, duplicar, reordenar
(atraso aleatorio), malformado (lixo no lugar da resposta), mudo (nao recebe
nem responde: desconexao). Escritas em cena/routing SAO aplicadas aqui (para
provar que a guarda bloqueia antes) e ficam em `escritas_recebidas`.
"""

import heapq
import itertools
import random
import socket
import threading
import time

from ponte.som.x32 import osc
from ponte.som.x32.catalogo import Catalogo, normalizar, quantizar_fader, fader_para_db

NOMES_CANAIS = ["Bumbo", "Caixa", "Chimbal", "Tom 1", "Surdo 1", "Surdo 2", "Over L", "Over R",
                "VS L", "VS R", "Teclado 1", "Guitarra", "Teclado 2", "Synth", "Violão", "Baixo",
                "Pastor", "Voz 1", "Voz 2", "Voz 3", "Voz 4", "Voz 5", "Voz 6", "Coral",
                "Ambiente L", "Click", "Guia", "Ambiente R", "Sobra 1", "Sobra 2", "USB L", "USB R"]
NOMES_AUX = ["PC 1 L", "PC 1 R", "PC 2 L", "PC 2 R", "", "", "Player L", "Player R"]
NOMES_BUS = ["Retorno 1", "Retorno 2", "Retorno 3", "Retorno 4", "Chão L", "Chão R", "", "",
             "Fone 1", "Fone 2", "Fone 3", "Fone 4", "Fone 5", "Room", "Hall", "Delay"]
NOMES_DCA = ["Bateria", "Instr", "Pregação", "Vozes", "", "", "", ""]


def _estado_inicial(cat, rng):
    e = {}
    for p in cat:
        c = p.caminho
        if p.tipo == "s":
            v = ""
        elif p.tipo == "f":
            v = 0.5
        else:
            v = 0
        if c.endswith("/mix/on") or c.endswith("/eq/on") or (c.startswith("dca/") and c.endswith("/on")):
            v = 1
        if c.endswith("/mix/fader") or (c.startswith("dca/") and c.endswith("/fader")):
            v = quantizar_fader(0.75)
        if "/mix/" in c and c.endswith("/level"):
            v = quantizar_fader(0.6 if rng.random() < 0.3 else 0.0)
        if c.endswith("/gate/thr") or c.endswith("/dyn/thr"):
            v = 1.0
        e[c] = v
    for n, nome in enumerate(NOMES_CANAIS, 1):
        e["ch/{:02d}/config/name".format(n)] = nome
        e["ch/{:02d}/config/source".format(n)] = n
        e["ch/{:02d}/config/color".format(n)] = 1 + (n - 1) // 8
        if n > 24:
            e["ch/{:02d}/mix/fader".format(n)] = 0.0
        e["ch/{:02d}/mix/st".format(n)] = 1
    for n, nome in enumerate(NOMES_AUX, 1):
        e["auxin/{:02d}/config/name".format(n)] = nome
    e["auxin/01/mix/on"] = 0
    e["auxin/02/mix/on"] = 0
    e["auxin/03/mix/on"] = 0
    e["auxin/04/mix/on"] = 0
    e["auxin/05/mix/on"] = 0
    e["auxin/06/mix/on"] = 0
    for n in range(1, 9):
        e["auxin/{:02d}/mix/fader".format(n)] = quantizar_fader(0.4)
    for n, nome in enumerate(NOMES_BUS, 1):
        e["bus/{:02d}/config/name".format(n)] = nome
    for n, nome in enumerate(NOMES_DCA, 1):
        e["dca/{}/config/name".format(n)] = nome
    for n in range(1, 7):
        e["mtx/{:02d}/config/name".format(n)] = "Matriz {}".format(n)
    for n in range(0, 5):
        e["-show/showfile/scene/{:03d}/name".format(n)] = "Cena {}".format(n)
    e["-show/prepos/current"] = 0
    for n in range(1, 33):
        e["config/userrout/in/{:02d}".format(n)] = n
    for n in range(1, 49):
        e["config/userrout/out/{:02d}".format(n)] = n if n <= 32 else 0
    return e


def _formatar_node(p, v):
    if p.tipo == "s":
        return '"{}"'.format(v)
    if p.unidade == "bool":
        return "ON" if v else "OFF"
    if p.categoria == "fader" or (p.categoria == "send" and p.tipo == "f"):
        d = fader_para_db(v)
        return "-oo" if d == float("-inf") else "{:+.1f}".format(d)
    if p.tipo == "f":
        return "{:.4f}".format(v)
    return str(v)


class SimuladorX32:
    def __init__(self, porta=0, host="127.0.0.1", catalogo=None, semente=1234, ecoar_para_remetente=False,
                 validade_xremote=10.0, relogio=time.monotonic):
        if host not in ("127.0.0.1", "localhost", "::1"):
            raise ValueError("o simulador só escuta em 127.0.0.1")
        self.catalogo = catalogo or Catalogo()
        self._host, self._porta_pedida = host, int(porta)
        self._rng = random.Random(semente)
        self._mono = relogio
        self.ecoar_para_remetente = bool(ecoar_para_remetente)
        self.validade_xremote = float(validade_xremote)
        self._tranca = threading.RLock()
        self._estado = _estado_inicial(self.catalogo, random.Random(semente + 1))
        self._assinantes = {}          # endereco -> expira (monotonico)
        self._atrasados = []           # heap (quando, seq, dados, destino)
        self._seq = itertools.count()
        self.perda = 0.0
        self.duplicar = 0.0
        self.reordenar = 0.0
        self.malformado = 0.0
        self.mudo = False
        self.descartar_respostas = set()   # caminhos cujo GET fica sem resposta (o SET e aplicado)
        self.gancho_set = None             # fn(caminho, valor) depois de aplicar um SET recebido
        self.escritas_recebidas = []       # [{caminho, valor, remetente, em}]
        self.recebidos = 0
        self.enviados = 0
        self._sock = None
        self._thread = None
        self._parar = threading.Event()

    # -- ciclo de vida -------------------------------------------------------------
    def comecar(self):
        if self._sock is None:
            self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1 << 21)
            except OSError:
                pass
            self._sock.bind((self._host if self._host != "localhost" else "127.0.0.1", self._porta_pedida))
            self._sock.settimeout(0.01)
            self._thread = threading.Thread(target=self._laco, name="x32-simulador", daemon=True)
            self._thread.start()
        return self

    def parar(self):
        self._parar.set()
        if self._thread is not None:
            self._thread.join(2.0)
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass

    @property
    def endereco(self):
        return self._sock.getsockname()

    @property
    def porta(self):
        return self._sock.getsockname()[1]

    # -- estado --------------------------------------------------------------------
    def estado(self):
        with self._tranca:
            return dict(self._estado)

    def valor(self, caminho):
        with self._tranca:
            return self._estado.get(normalizar(caminho))

    def assinantes(self):
        agora = self._mono()
        with self._tranca:
            return [a for a, exp in self._assinantes.items() if exp > agora]

    def _normalizar_valor(self, caminho, valor):
        p = self.catalogo.obter(caminho)
        if p is None:
            return valor
        try:
            v = self.catalogo.converter(caminho, valor)
        except ValueError:
            return None
        if p.tipo == "f":
            v = max(0.0, min(1.0, v))
            if p.categoria in ("fader", "send"):
                v = quantizar_fader(v)
        return v

    def definir(self, caminho, valor):
        """Muda o estado em silencio (ninguem e avisado)."""
        c = normalizar(caminho)
        v = self._normalizar_valor(c, valor)
        with self._tranca:
            if c in self._estado and v is not None:
                self._estado[c] = v
        return v

    def mexer_na_superficie(self, caminho, valor, notificar=True):
        """Alguem mexeu na mesa: muda e avisa os assinantes de /xremote."""
        v = self.definir(caminho, valor)
        if notificar and v is not None:
            self._empurrar(normalizar(caminho), excluir=None)
        return v

    def trocar_cena(self, n, mudancas=None, fracao_notificada=0.5):
        """Carrega a 'cena' n: muda varios parametros de uma vez. So a cena
        atual e uma fracao das mudancas sao empurradas (notificacao perdida).
        -> {"notificados": [...], "silenciosos": [...]}"""
        if mudancas is None:
            rng = random.Random(1000 + int(n))
            mudancas = {}
            for c in range(1, 9):
                mudancas["ch/{:02d}/mix/fader".format(c)] = quantizar_fader(rng.uniform(0.3, 0.85))
            for c in range(9, 13):
                mudancas["ch/{:02d}/mix/on".format(c)] = 1 - int(self.valor("ch/{:02d}/mix/on".format(c)) or 0)
        itens = list(mudancas.items())
        corte = int(round(len(itens) * float(fracao_notificada)))
        notificados, silenciosos = [], []
        for i, (c, v) in enumerate(itens):
            self.definir(c, v)
            (notificados if i < corte else silenciosos).append(normalizar(c))
        self.definir("-show/prepos/current", int(n))
        self._empurrar("-show/prepos/current", excluir=None)
        for c in notificados:
            self._empurrar(c, excluir=None)
        return {"notificados": notificados, "silenciosos": silenciosos}

    def enviar_medidores(self, banco="/meters/1", valores=None):
        valores = valores if valores is not None else [self._rng.random() for _ in range(32)]
        dados = osc.codificar(banco, osc.codificar_medidores(valores))
        for a in self.assinantes():
            self._enviar(dados, a)

    # -- rede ----------------------------------------------------------------------
    def _laco(self):
        while not self._parar.is_set():
            try:
                dados, origem = self._sock.recvfrom(65536)
            except socket.timeout:
                dados = None
            except OSError:
                break
            if dados is not None:
                try:
                    self._tratar(dados, origem)
                except Exception:  # simulador nunca morre por um pacote
                    pass
            self._despachar_atrasados()

    def _despachar_atrasados(self):
        agora = self._mono()
        prontos = []
        with self._tranca:
            while self._atrasados and self._atrasados[0][0] <= agora:
                prontos.append(heapq.heappop(self._atrasados))
        for _, _, dados, destino in prontos:
            self._sendto(dados, destino)

    def _sendto(self, dados, destino):
        if self.mudo:
            return
        try:
            self._sock.sendto(dados, destino)
            self.enviados += 1
        except OSError:
            pass

    def _enviar(self, dados, destino):
        if self.mudo:
            return
        with self._tranca:
            r = self._rng
            if r.random() < self.perda:
                return
            if r.random() < self.malformado:
                if r.random() < 0.5:
                    dados = b"\xff" + bytes(r.randrange(256) for _ in range(r.randrange(3, 40)))
                else:
                    dados = dados[:max(1, len(dados) - 3)]
            copias = 2 if r.random() < self.duplicar else 1
            planos = []
            for _ in range(copias):
                if r.random() < self.reordenar:
                    heapq.heappush(self._atrasados, (self._mono() + r.uniform(0.01, 0.2), next(self._seq),
                                                     dados, destino))
                else:
                    planos.append(dados)
        for d in planos:
            self._sendto(d, destino)

    def _responder_valor(self, caminho, destino):
        with self._tranca:
            if caminho not in self._estado:
                return
            v = self._estado[caminho]
        p = self.catalogo.obter(caminho)
        self._enviar(osc.codificar("/" + caminho, v, tipos=p.tipo), destino)

    def _empurrar(self, caminho, excluir=None):
        for a in self.assinantes():
            if excluir is not None and a == excluir:
                continue
            self._responder_valor(caminho, a)

    def _tratar(self, dados, origem):
        if self.mudo:
            return
        self.recebidos += 1
        try:
            msgs = osc.decodificar_pacote(dados)
        except osc.ErroOSC:
            return
        for m in msgs:
            self._tratar_msg(m, origem)

    def _tratar_msg(self, m, origem):
        e = m.endereco
        if e == "/xremote":
            with self._tranca:
                self._assinantes[origem] = self._mono() + self.validade_xremote
            return
        if e == "/info":
            self._enviar(osc.codificar("/info", "V2.07", "X32 Simulador", "X32", "4.13"), origem)
            return
        if e == "/status":
            self._enviar(osc.codificar("/status", "active", "127.0.0.1", "X32-SIMULADOR"), origem)
            return
        if e == "/xinfo":
            self._enviar(osc.codificar("/xinfo", "127.0.0.1", "X32-SIMULADOR", "X32", "4.13"), origem)
            return
        if e == "/node":
            if m.args and isinstance(m.args[0], str):
                texto = self._node(m.args[0])
                if texto:
                    self._enviar(osc.codificar("node", texto), origem)
            return
        caminho = normalizar(e)
        if not m.args:
            if caminho in self.descartar_respostas:
                return
            self._responder_valor(caminho, origem)
            return
        valor = m.args[0]
        with self._tranca:
            self.escritas_recebidas.append({"caminho": caminho, "valor": valor, "remetente": origem,
                                            "em": time.time()})
            del self.escritas_recebidas[:-5000]
        v = self.definir(caminho, valor)
        if v is None or caminho not in self.catalogo:
            return
        self._empurrar(caminho, excluir=None if self.ecoar_para_remetente else origem)
        gancho = self.gancho_set
        if gancho is not None:
            gancho(caminho, v)

    def _node(self, prefixo):
        pre = normalizar(prefixo)
        partes = []
        with self._tranca:
            if pre in self._estado:
                p = self.catalogo.obter(pre)
                return "/{} {}\n".format(pre, _formatar_node(p, self._estado[pre]))
            for c, v in self._estado.items():
                if c.startswith(pre + "/") and "/" not in c[len(pre) + 1:]:
                    partes.append(_formatar_node(self.catalogo.obter(c), v))
        if not partes:
            return None
        return "/{} {}\n".format(pre, " ".join(partes))
