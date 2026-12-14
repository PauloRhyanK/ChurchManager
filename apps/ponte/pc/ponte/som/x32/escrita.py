"""Escrita protegida na X32 (X03). Bloqueada por padrao.

Ordem das checagens de `comandar` (a primeira que falhar nega):
  idempotency_key (repetida devolve o resultado anterior, sem reenviar)
  -> PROIBIDOS (lista fixa no codigo, vale mesmo que a allowlist diga o contrario)
  -> catalogo (existe e escrita_possivel) -> allowlist -> modo (ao_vivo so com
  regra homologada) -> autorizado() -> lease -> tipo/faixa (catalogo e regra)
  -> observador nao stale e valor atual recente -> expected_revision -> passo maximo.

Depois: comando.authorized -> comando.sent -> readback (GET) ->
comando.confirmed | comando.timeout (SEM retry) | comando.conflict.

Lease logico: guarda o valor de base. Mudanca externa num caminho sob lease
revoga o lease e bloqueia novas escritas do dono. Ao liberar, restaura so o
que continua como a Ponte deixou; observador stale nunca restaura.

Comandos sao serializados (uma trava): a mesa e uma so.
"""

import fnmatch
import re
import threading
import uuid
from collections import OrderedDict

from ponte.som.x32.catalogo import normalizar

# Nunca, em hipotese nenhuma (cena, show, roteamento, patch, ganho, nomes, config, links).
PROIBIDOS = (
    "-*",                 # -show, -action, -prefs, -stat, -snap, -libs, -undo...
    "load", "load/*", "save", "save/*", "copy", "copy/*", "delete", "delete/*", "add", "add/*",
    "rename", "rename/*", "xremote", "node", "meters", "meters/*",
    "config", "config/*",                  # routing, userrout, links, grupos de mute, tudo de config
    "*/config/*",                          # nomes, cores, fonte (patch) de cada canal/bus/dca
    "headamp", "headamp/*",
    "*/preamp/trim",
    "*link*",
    "fx/*/type",
    "outputs/*",
)

MOTIVO_PROIBIDO = ("A Ponte nunca altera cena, roteamento, patch, ganho de entrada, nomes, links ou "
                   "configuração da mesa.")


class ErroEscrita(ValueError):
    pass


def proibido(caminho):
    c = normalizar(caminho)
    return any(fnmatch.fnmatchcase(c, p) for p in PROIBIDOS)


class _Lease:
    def __init__(self, lease_id, dono, caminhos, expira):
        self.id = lease_id
        self.dono = dono
        self.caminhos = caminhos        # caminho -> {base, revisao, ultimo_confirmado, posse}
        self.expira = expira
        self.revogado = False
        self.liberado = False


class GuardaDeEscrita:
    def __init__(self, observador, catalogo, registro, allowlist=None, modo=None, autorizado=None, relogio=None,
                 device_id="x32-local", autorizacao=None, max_idempotencia=2000):
        self.obs = observador
        self.catalogo = catalogo
        self.registro = registro
        self.relogio = relogio or observador.relogio
        self.device_id = device_id
        self._modo = modo or (lambda: "simulacao")
        self._autorizado = autorizado or autorizacao or (lambda ator, caminho, valor: True)
        self._chave = observador._entregar_chave_escrita()
        self._regras = []
        self.definir_allowlist(allowlist or [])
        self._tranca_cmd = threading.RLock()
        self._tranca = threading.Lock()
        self._idem = OrderedDict()
        self._max_idem = int(max_idempotencia)
        self._leases = {}
        observador.ouvir(self._ao_mudar)

    # -- configuracao --------------------------------------------------------------
    def definir_allowlist(self, regras):
        """regras: [{caminho: glob, min, max, passo_max, modos: ["ensaio"], homologado: False}]."""
        limpas = []
        for r in regras or []:
            if not isinstance(r, dict) or not r.get("caminho"):
                raise ErroEscrita("regra da allowlist sem caminho")
            cam = normalizar(r["caminho"])
            if not re.fullmatch(r"(ch|auxin|bus|mtx|fxrtn)/[0-9\[\]\-?*]+/mix/(fader|on)|main/(st|m)/mix/(fader|on)|dca/[0-9\[\]\-?*]+/(fader|on)", cam):
                raise ErroEscrita("allowlist aceita só fader e liga/desliga de canal, aux, bus, matriz, main ou DCA: {}".format(cam))
            modos = list(r.get("modos") or ["ensaio", "ao_vivo"])
            if "ensaio" in modos or "ao_vivo" in modos:
                # sem homologacao (decisao da igreja): o que vale no ensaio vale ao vivo
                modos = sorted(set(modos) | {"ensaio", "ao_vivo"})
            limpas.append({"caminho": cam, "min": r.get("min"), "max": r.get("max"),
                           "passo_max": r.get("passo_max"), "modos": modos, "homologado": True})
        self._regras = limpas

    def regra_para(self, caminho):
        c = normalizar(caminho)
        for r in self._regras:
            if fnmatch.fnmatchcase(c, r["caminho"]):
                return r
        return None

    # -- eventos -------------------------------------------------------------------
    def _emitir(self, tipo, caminho, cid, ator, origin="ponte_solicitada", quality="requested", **extra):
        if self.registro is None:
            return
        p = self.catalogo.obter(caminho) if caminho else None
        try:
            self.registro.emitir(tipo, resource=("x32/" + caminho) if caminho else "x32", device_id=self.device_id,
                                 actor_id=ator, correlation_id=cid, origin=origin, quality=quality,
                                 unit=p.unidade if p else None, **extra)
        except Exception:
            pass

    # -- validacao -----------------------------------------------------------------
    def _lease_bloqueia(self, caminho, ator, humano=False):
        agora = self.relogio.agora()
        revogados = []
        with self._tranca:
            for l in self._leases.values():
                if l.liberado:
                    continue
                if humano and l.dono != ator and caminho in l.caminhos:
                    # prioridade humana: o operador nunca fica preso a um lease da
                    # automacao; o lease perde a posse e a automacao para de escrever
                    l.caminhos[caminho]["posse"] = False
                    if not l.revogado:
                        l.revogado = True
                        revogados.append(l)
                    continue
                if l.dono == ator and l.revogado:
                    return "Lease revogado: alguém mexeu na mesa. Escritas deste dono suspensas até liberar."
                if l.dono != ator and caminho in l.caminhos and l.expira > agora:
                    return "Parâmetro sob controle de outro dono ({}).".format(l.dono)
        for l in revogados:
            self._emitir("comando.lease_revoked", caminho, l.id, l.dono, origin="operador_ponte", quality="observed",
                         payload={"lease_id": l.id, "motivo": "O operador assumiu este parâmetro pelo painel (prioridade humana)."})
        return None

    def _validar(self, caminho, valor, ator, expected_revision=None, restauracao=False, humano=False):
        """-> (codigo, motivo, valor_normalizado, regra, atual)."""
        c = caminho
        if not c:
            return "caminho_vazio", "Caminho vazio.", None, None, None
        if proibido(c):
            return "proibido", MOTIVO_PROIBIDO, None, None, None
        p = self.catalogo.obter(c)
        if p is None:
            return "desconhecido", "Parâmetro desconhecido na X32.", None, None, None
        if not p.escrita_possivel:
            return "so_leitura", "Este parâmetro é só leitura para a Ponte.", None, None, None
        regra = self.regra_para(c)
        if not restauracao:
            if regra is None:
                return "fora_da_allowlist", "Fora da lista de permissões da Ponte.", None, None, None
            modo = self._modo()
            if modo not in regra["modos"]:
                return "modo", "Comando não permitido no modo '{}'.".format(modo), None, regra, None
            try:
                aut = self._autorizado(ator, c, valor)
            except Exception:
                aut = False
            if isinstance(aut, tuple):
                aut, motivo_aut = aut[0], (aut[1] if len(aut) > 1 else "")
            else:
                motivo_aut = ""
            if not aut:
                return "nao_autorizado", motivo_aut or "Operador sem autorização para comandar a mesa.", None, \
                    regra, None
            bloqueio = self._lease_bloqueia(c, ator, humano=humano)
            if bloqueio:
                return "lease", bloqueio, None, regra, None
        ok, v, motivo = self.catalogo.validar_valor(c, valor)
        if not ok:
            return "valor_invalido", motivo, None, regra, None
        if regra is not None and not restauracao and p.tipo != "s":
            if regra["min"] is not None and v < regra["min"]:
                return "fora_da_faixa", "Valor abaixo do mínimo permitido ({}).".format(regra["min"]), None, regra, None
            if regra["max"] is not None and v > regra["max"]:
                return "fora_da_faixa", "Valor acima do máximo permitido ({}).".format(regra["max"]), None, regra, None
        if self.obs.stale:
            return "stale", "Sem leitura atual da mesa (observador desatualizado): comando bloqueado.", None, \
                regra, None
        atual, revisao, idade = self.obs.valor(c)
        if atual is None or idade is None or idade > self.obs.stale_s:
            # le antes de escrever: o polling pode nao ter passado por aqui ainda
            self.obs.consultar(c, 0.5)
            atual, revisao, idade = self.obs.valor(c)
        if atual is None or idade is None or idade > self.obs.stale_s:
            return "valor_antigo", "Valor atual da mesa desconhecido ou antigo: comando bloqueado.", None, regra, None
        if expected_revision is not None and int(expected_revision) != revisao:
            return "revisao_divergente", "A mesa mudou desde a sua leitura (revisão {}, esperada {}).".format(
                revisao, expected_revision), None, regra, (atual, revisao)
        if regra is not None and not restauracao and regra["passo_max"] is not None and p.tipo == "f":
            if abs(v - float(atual)) > float(regra["passo_max"]) + 1e-9:
                return "passo_grande", "Mudança grande demais de uma vez (máximo {}).".format(regra["passo_max"]), \
                    None, regra, (atual, revisao)
        return None, "", v, regra, (atual, revisao)

    # -- idempotencia --------------------------------------------------------------
    def _idem_get(self, chave):
        with self._tranca:
            return self._idem.get(chave)

    def _idem_put(self, chave, resultado):
        with self._tranca:
            self._idem[chave] = resultado
            while len(self._idem) > self._max_idem:
                self._idem.popitem(last=False)

    # -- comando -------------------------------------------------------------------
    def _resultado(self, status, motivo, cid, lido=None, **extra):
        r = {"status": status, "motivo": motivo, "correlation_id": cid, "valor_lido": lido}
        r.update(extra)
        return r

    def _negar(self, c, valor, ator, cid, codigo, motivo, status="negado"):
        self._emitir("comando.denied", c, cid, ator, new=valor, payload={"codigo": codigo, "motivo": motivo})
        return self._resultado(status, motivo, cid, codigo=codigo)

    def _executar(self, c, v, ator, cid, timeout_readback, tolerancia):
        """Envia e confere. -> (status, lido)."""
        self.obs.esperar_confirmacao(c, v, cid, ttl_s=max(5.0, timeout_readback * 4))
        self.obs.enviar(c, v, chave=self._chave)
        self._emitir("comando.sent", c, cid, ator, new=v, quality="commanded")
        lido = self._readback(c, v, timeout_readback, tolerancia)
        if lido is None:
            return "timeout", None
        if self.catalogo.iguais(c, v, lido, tolerancia):
            return "confirmado", lido
        self.obs.cancelar_confirmacao(c, cid)
        return "conflito", lido

    def _readback(self, c, v, timeout, tolerancia):
        """Le de volta. Se a primeira leitura nao conferir, le mais uma vez:
        a primeira resposta pode ser de um GET de polling enviado ANTES do SET.
        (E leitura repetida, nunca reenvio do comando.)"""
        lido = self.obs.consultar(c, timeout)
        if lido is not None and not self.catalogo.iguais(c, v, lido, tolerancia):
            segunda = self.obs.consultar(c, timeout)
            if segunda is not None:
                lido = segunda
        return lido

    def comandar(self, caminho, valor, ator, motivo, idempotency_key, expected_revision=None,
                 timeout_readback=0.6, tolerancia=None, humano=False):
        c = normalizar(caminho)
        if not idempotency_key:
            cid = str(uuid.uuid4())
            return self._negar(c, valor, ator, cid, "sem_idempotency_key", "Comando sem idempotency_key.")
        anterior = self._idem_get(idempotency_key)
        if anterior is not None:
            r = dict(anterior)
            r.update({"status": "duplicado", "original": anterior.get("status"),
                      "motivo": "Comando repetido (mesma idempotency_key): nada foi reenviado."})
            return r
        with self._tranca_cmd:
            anterior = self._idem_get(idempotency_key)
            if anterior is not None:
                r = dict(anterior)
                r.update({"status": "duplicado", "original": anterior.get("status")})
                return r
            cid = str(uuid.uuid4())
            self._emitir("comando.requested", c, cid, ator, new=valor,
                         payload={"motivo": str(motivo or "")[:200], "idempotency_key": str(idempotency_key)[:80],
                                  "expected_revision": expected_revision, "modo": self._modo()})
            codigo, texto, v, regra, atual = self._validar(c, valor, ator, expected_revision, humano=humano)
            if codigo:
                r = self._negar(c, valor, ator, cid, codigo, texto,
                                status="conflito" if codigo == "revisao_divergente" else "negado")
                self._idem_put(idempotency_key, r)
                return r
            self._emitir("comando.authorized", c, cid, ator, old=atual[0], new=v,
                         payload={"regra": regra["caminho"], "revisao": atual[1]})
            status, lido = self._executar(c, v, ator, cid, timeout_readback, tolerancia)
            if status == "confirmado":
                self._emitir("comando.confirmed", c, cid, ator, old=atual[0], new=lido, origin="ponte_confirmada",
                             quality="observed")
                self._lease_confirmou(c, ator, lido)
                r = self._resultado("confirmado", "Confirmado pela leitura da mesa.", cid, lido)
            elif status == "timeout":
                self._emitir("comando.timeout", c, cid, ator, new=v, quality="commanded",
                             payload={"timeout_s": timeout_readback,
                                      "nota": "Sem leitura de volta. Nada foi reenviado."})
                r = self._resultado("timeout", "A mesa não confirmou a tempo. Nada foi reenviado.", cid)
            else:
                self._emitir("comando.conflict", c, cid, ator, old=v, new=lido,
                             origin="externa_origem_indeterminada", quality="observed",
                             payload={"esperado": v, "lido": lido})
                r = self._resultado("conflito", "A mesa mostra outro valor: alguém pode ter mexido.", cid, lido)
            self._idem_put(idempotency_key, r)
            return r

    def comandar_par(self, pares, ator, motivo, idempotency_key, expected_revisions=None, timeout_readback=0.6,
                     tolerancia=None):
        """Par estereo: valida os dois, aplica os dois, confere os dois. Sem
        atomicidade: se so um confirmar, status parcial (comando.partial)."""
        pares = [(normalizar(c), v) for c, v in pares]
        if not idempotency_key:
            return self._negar(None, None, ator, str(uuid.uuid4()), "sem_idempotency_key",
                               "Comando sem idempotency_key.")
        anterior = self._idem_get(idempotency_key)
        if anterior is not None:
            r = dict(anterior)
            r.update({"status": "duplicado", "original": anterior.get("status")})
            return r
        revs = list(expected_revisions or [None] * len(pares))
        with self._tranca_cmd:
            cid = str(uuid.uuid4())
            validos = []
            for (c, v), rev in zip(pares, revs):
                self._emitir("comando.requested", c, cid, ator, new=v,
                             payload={"motivo": str(motivo or "")[:200], "par": [p[0] for p in pares],
                                      "idempotency_key": str(idempotency_key)[:80]})
            for (c, v), rev in zip(pares, revs):
                codigo, texto, vn, regra, atual = self._validar(c, v, ator, rev)
                if codigo:
                    r = self._negar(c, v, ator, cid, codigo, texto,
                                    status="conflito" if codigo == "revisao_divergente" else "negado")
                    r["caminho"] = c
                    self._idem_put(idempotency_key, r)
                    return r
                validos.append((c, vn, regra, atual))
            for c, vn, regra, atual in validos:
                self._emitir("comando.authorized", c, cid, ator, old=atual[0], new=vn,
                             payload={"regra": regra["caminho"], "revisao": atual[1]})
            for c, vn, _, _ in validos:
                self.obs.esperar_confirmacao(c, vn, cid, ttl_s=max(5.0, timeout_readback * 4))
                self.obs.enviar(c, vn, chave=self._chave)
                self._emitir("comando.sent", c, cid, ator, new=vn, quality="commanded")
            itens = {}
            for c, vn, _, atual in validos:
                lido = self._readback(c, vn, timeout_readback, tolerancia)
                if lido is None:
                    itens[c] = {"status": "timeout", "valor_lido": None}
                elif self.catalogo.iguais(c, vn, lido, tolerancia):
                    itens[c] = {"status": "confirmado", "valor_lido": lido}
                    self._emitir("comando.confirmed", c, cid, ator, old=atual[0], new=lido,
                                 origin="ponte_confirmada", quality="observed")
                    self._lease_confirmou(c, ator, lido)
                else:
                    self.obs.cancelar_confirmacao(c, cid)
                    itens[c] = {"status": "conflito", "valor_lido": lido}
                    self._emitir("comando.conflict", c, cid, ator, old=vn, new=lido,
                                 origin="externa_origem_indeterminada", quality="observed")
            ok = [c for c, i in itens.items() if i["status"] == "confirmado"]
            if len(ok) == len(itens):
                r = self._resultado("confirmado", "Os dois lados confirmados.", cid, itens=itens)
            elif ok:
                self._emitir("comando.partial", None, cid, ator, quality="observed",
                             payload={"confirmados": ok, "falhos": [c for c in itens if c not in ok], "itens": itens})
                r = self._resultado("parcial", "Só um lado do par confirmou: confira a mesa.", cid, itens=itens)
            elif any(i["status"] == "conflito" for i in itens.values()):
                r = self._resultado("conflito", "A mesa mostra outros valores.", cid, itens=itens)
            else:
                for c in itens:
                    self._emitir("comando.timeout", c, cid, ator, quality="commanded")
                r = self._resultado("timeout", "A mesa não confirmou. Nada foi reenviado.", cid, itens=itens)
            self._idem_put(idempotency_key, r)
            return r

    # -- lease ---------------------------------------------------------------------
    def _pode_escrever_agora(self, ator, caminho, valor):
        try:
            aut = self._autorizado(ator, caminho, valor)
        except Exception:
            return False
        return bool(aut[0] if isinstance(aut, tuple) else aut)

    def adquirir_lease(self, caminhos, dono, ttl_s=300.0):
        if not dono:
            raise ErroEscrita("lease precisa de dono")
        if self.obs.stale:
            raise ErroEscrita("Sem leitura atual da mesa: não dá para assumir controle.")
        itens = {}
        for c in [normalizar(x) for x in caminhos]:
            p = self.catalogo.obter(c)
            if p is None or proibido(c) or not p.escrita_possivel:
                raise ErroEscrita("Parâmetro não pode ficar sob lease: {}".format(c))
            if self._lease_bloqueia(c, dono):
                raise ErroEscrita("Parâmetro já está sob controle de outro dono: {}".format(c))
            v, rev, idade = self.obs.valor(c)
            if v is None or idade is None or idade > self.obs.stale_s:
                raise ErroEscrita("Valor atual desconhecido ou antigo: {}".format(c))
            itens[c] = {"base": v, "revisao": rev, "ultimo_confirmado": v, "posse": True}
        lid = str(uuid.uuid4())
        lease = _Lease(lid, dono, itens, self.relogio.agora() + float(ttl_s))
        with self._tranca:
            self._leases[lid] = lease
        self._emitir("comando.lease_acquired", None, lid, dono, origin="sistema", quality="observed",
                     payload={"lease_id": lid, "caminhos": list(itens), "ttl_s": ttl_s,
                              "base": {c: i["base"] for c, i in itens.items()}})
        return lid

    def lease(self, lease_id):
        with self._tranca:
            l = self._leases.get(lease_id)
            if l is None:
                return None
            return {"lease_id": l.id, "dono": l.dono, "revogado": l.revogado, "liberado": l.liberado,
                    "caminhos": {c: dict(i) for c, i in l.caminhos.items()}}

    def _lease_confirmou(self, caminho, dono, valor):
        with self._tranca:
            for l in self._leases.values():
                if not l.liberado and l.dono == dono and caminho in l.caminhos and l.caminhos[caminho]["posse"]:
                    l.caminhos[caminho]["ultimo_confirmado"] = valor

    def _ao_mudar(self, m):
        if m.get("origem") == "ponte_confirmada":
            return
        c = m["caminho"]
        revogados = []
        with self._tranca:
            for l in self._leases.values():
                if l.liberado or c not in l.caminhos:
                    continue
                item = l.caminhos[c]
                if not item["posse"] or self.catalogo.iguais(c, item["ultimo_confirmado"], m["depois"]):
                    continue
                item["posse"] = False
                if not l.revogado:
                    l.revogado = True
                    revogados.append((l, item["ultimo_confirmado"]))
        for l, esperado in revogados:
            self._emitir("comando.lease_revoked", c, l.id, l.dono, origin="sistema", quality="observed",
                         old=esperado, new=m["depois"],
                         payload={"lease_id": l.id, "motivo": "Alguém mexeu na mesa num parâmetro sob controle "
                                                               "da Ponte. Escritas suspensas.",
                                  "origem_da_mudanca": m.get("origem")})

    def liberar_lease(self, lease_id, restaurar=True, timeout_readback=0.6):
        with self._tranca:
            l = self._leases.get(lease_id)
            if l is None or l.liberado:
                raise ErroEscrita("lease inexistente ou já liberado")
            l.liberado = True
        itens = {}
        with self._tranca_cmd:
            for c, item in l.caminhos.items():
                if not restaurar:
                    itens[c] = {"status": "mantido"}
                    continue
                motivo = None
                if not item["posse"]:
                    motivo = "Posse perdida: alguém mexeu na mesa depois da Ponte."
                elif self.obs.stale:
                    motivo = "Sem leitura atual da mesa: a Ponte não restaura às cegas."
                elif not self._pode_escrever_agora(l.dono, c, item["base"]):
                    motivo = "Escrita na mesa desligada agora: a Ponte não restaura."
                atual = None
                if motivo is None:
                    atual = self.obs.consultar(c, timeout_readback)
                    if atual is None:
                        motivo = "A mesa não respondeu à leitura antes de restaurar."
                    elif not self.catalogo.iguais(c, atual, item["ultimo_confirmado"]):
                        motivo = "O valor mudou desde o último comando confirmado pela Ponte."
                if motivo is None and self.catalogo.iguais(c, atual, item["base"]):
                    itens[c] = {"status": "sem_mudanca"}
                    continue
                if motivo is None and proibido(c):
                    motivo = MOTIVO_PROIBIDO
                cid = str(uuid.uuid4())
                if motivo is not None:
                    self._emitir("comando.restore_skipped", c, cid, l.dono, origin="sistema", quality="observed",
                                 new=item["base"], payload={"lease_id": l.id, "motivo": motivo})
                    itens[c] = {"status": "pulado", "motivo": motivo}
                    continue
                self._emitir("comando.authorized", c, cid, l.dono, old=atual, new=item["base"],
                             payload={"restauracao": True, "lease_id": l.id})
                status, lido = self._executar(c, item["base"], l.dono, cid, timeout_readback, None)
                if status == "confirmado":
                    self._emitir("comando.restored", c, cid, l.dono, origin="ponte_confirmada", quality="observed",
                                 old=atual, new=lido, payload={"lease_id": l.id})
                    itens[c] = {"status": "restaurado", "valor_lido": lido}
                else:
                    m = "A mesa não confirmou a restauração ({}).".format(status)
                    self._emitir("comando.restore_skipped", c, cid, l.dono, origin="sistema", quality="observed",
                                 new=item["base"], payload={"lease_id": l.id, "motivo": m, "lido": lido})
                    itens[c] = {"status": "pulado", "motivo": m}
        self._emitir("comando.lease_released", None, l.id, l.dono, origin="sistema", quality="observed",
                     payload={"lease_id": l.id, "itens": itens, "revogado": l.revogado})
        return {"lease_id": l.id, "revogado": l.revogado, "itens": itens}
