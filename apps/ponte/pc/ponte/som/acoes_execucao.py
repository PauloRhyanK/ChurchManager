"""Executa, simula e desfaz acoes de mesa (acoes.py) pela guarda da X32.

Cada execucao:
  1. confere TODOS os passos antes de mexer em nada (allowlist, modo, flag de
     escrita, faixa): se um passo nao pode, nada e enviado;
  2. pega um lease dos parametros fisicos (guarda o valor de antes);
  3. executa os passos em ordem, cada um pela GuardaDeEscrita (leitura antes e
     depois, passo maximo, prioridade humana). O fader sobe em degraus <= passo
     maximo da regra, dentro do fade pedido;
  4. para no primeiro passo que falhar (status parcial) e mantem o lease, para
     o desfazer voltar o que ja foi feito.

Desfazer: libera o lease restaurando (so o que continua como a Ponte deixou e
ninguem tocou; a guarda decide) e volta o mix digital se ninguem o mexeu depois.
Vale por DESFAZER_S; depois disso o lease e liberado sem restaurar.

Mexida humana (mesa ou painel com humano=True) revoga o lease: os passos
seguintes sao negados pela guarda e a restauracao pula aquele parametro.

RT01: comando.acao.{requested,denied,completed,partial,undone,simulated}, com
autor, correlation_id = id da execucao e os correlation_id de cada comando.
"""

import collections
import threading
import time
import uuid

from ponte.som import acoes as mod_acoes
from ponte.som.x32 import catalogo as mod_catalogo
from ponte.som.x32 import escrita as mod_escrita

DESFAZER_S = 300.0
MAX_EXECUCOES = 40


def _mostrar(caminho, valor):
    """Valor da mesa para pessoas: fader em dB, liga/desliga em palavras."""
    if valor is None:
        return None
    if caminho.endswith("fader"):
        d = mod_catalogo.fader_para_db(valor)
        return "-inf" if d == float("-inf") else round(d, 1)
    return "ligado" if int(valor) else "desligado"


class ErroExecucao(ValueError):
    def __init__(self, texto, codigo=409):
        ValueError.__init__(self, texto)
        self.codigo = codigo


class Executor:
    """estudio: objeto com guarda, x32, mixer, presets, registro (o Estudio, ou
    uma areia de simulacao). dormir: troca o sleep nos testes."""

    def __init__(self, estudio, dormir=time.sleep, agora=time.monotonic):
        self.e = estudio
        self._dormir = dormir
        self._agora = agora
        self._tranca = threading.RLock()          # dados (curta): execucoes e leases
        self._tranca_exec = threading.Lock()      # uma execucao/desfazer por vez (pode durar o fade)
        self._execucoes = collections.OrderedDict()
        self._idem = collections.OrderedDict()

    # -- RT01 -----------------------------------------------------------------------
    def _emitir(self, tipo, acao, exec_id, autor, origem="operador_ponte", quality="requested", **payload):
        reg = getattr(self.e, "registro", None)
        if reg is None:
            return
        try:
            reg.emitir(tipo, resource="acao/" + acao["id"], actor_id=str(autor)[:80], correlation_id=exec_id,
                       origin=origem, quality=quality, device_id=getattr(self.e, "device_id", None),
                       payload=dict(payload, nome=acao.get("nome"), versao=acao.get("versao")))
        except Exception:
            pass

    # -- conferencia previa ----------------------------------------------------------
    def conferir(self, acao, ator):
        """Lista [(indice, passo, caminho, alvo_bruto, motivo|None)] sem mexer em nada."""
        g = self.e.guarda
        saida = []
        for i, p in enumerate(acao["passos"]):
            c = mod_acoes.caminho_do_passo(p)
            if c is None:
                saida.append((i, p, None, None, self._conferir_digital(p)))
                continue
            alvo = mod_catalogo.db_para_fader(p["db"]) if p["tipo"] == "fader" else (1 if p["tipo"] == "ligar" else 0)
            if g is None:
                saida.append((i, p, c, alvo, "Leitura e escrita da X32 desligadas neste modo."))
                continue
            saida.append((i, p, c, alvo, self._conferir_fisico(g, c, alvo, ator)))
        return saida

    def _conferir_fisico(self, g, c, alvo, ator):
        if mod_escrita.proibido(c):
            return mod_escrita.MOTIVO_PROIBIDO
        regra = g.regra_para(c)
        if regra is None:
            return "{} fora da lista de permissões da Ponte (combinar com o técnico).".format(c)
        modo = g._modo()
        if modo not in regra["modos"]:
            return "{}: não permitido no modo '{}'.".format(c, modo)
        if modo == "ao_vivo" and not regra["homologado"]:
            return "{}: ao vivo só com regra homologada.".format(c)
        if not g._pode_escrever_agora(ator, c, alvo):
            return "Escrita na X32 desligada (Segurança e flags › Escrita na X32)."
        if c.endswith("fader"):
            if regra["max"] is not None and alvo > regra["max"] + 1e-9:
                return "{}: nível acima do máximo combinado ({} dB).".format(
                    c, round(mod_catalogo.fader_para_db(regra["max"]), 1))
            if regra["min"] is not None and alvo < regra["min"] - 1e-9:
                return "{}: nível abaixo do mínimo combinado.".format(c)
        if g.obs.stale:
            return "Sem leitura atual da mesa: comando bloqueado."
        return None

    def _conferir_digital(self, p):
        if p["tipo"] == "preset":
            presets = getattr(self.e, "presets", None)
            try:
                presets.carregar(p["nome"])
            except Exception:
                return "Preset digital \"{}\" não existe.".format(p["nome"])
            return None
        if getattr(self.e, "mixer", None) is None:
            return "Mix digital indisponível."
        return None

    # -- previa ------------------------------------------------------------------------
    def previa(self, acao, ator="previa"):
        """O que vai mudar: valor de agora e alvo de cada passo, e se pode."""
        acao = mod_acoes.validar(acao)
        itens = []
        for i, p, c, alvo, motivo in self.conferir(acao, ator):
            item = {"indice": i, "passo": mod_acoes.descrever_passo(p), "tipo": p["tipo"], "caminho": c,
                    "pode": motivo is None, "motivo": motivo}
            if c is not None:
                atual = None
                if self.e.x32 is not None:
                    atual = self.e.x32.valor(c)[0]
                item.update(agora=_mostrar(c, atual), depois=_mostrar(c, alvo),
                            muda=atual is None or not self._iguais(c, atual, alvo))
            elif p["tipo"] == "transmissao":
                atual = self._master_db()
                item.update(agora=atual, depois=None if atual is None else round(min(6.0, atual + p["delta_db"]), 1),
                            muda=True)
            else:
                item.update(agora=None, depois=p["nome"], muda=True)
            itens.append(item)
        return {"acao": acao, "itens": itens, "pode": all(i["pode"] for i in itens)}

    def _iguais(self, c, a, b):
        try:
            return self.e.guarda.catalogo.iguais(c, a, b) if self.e.guarda else a == b
        except Exception:
            return a == b

    def _master_db(self):
        mx = getattr(self.e, "mixer", None)
        if mx is None:
            return None
        v = mx.estado()["master"].get("fader_db")
        return -90.0 if v is None else round(float(v), 1)

    # -- executar ----------------------------------------------------------------------
    def executar(self, acao, autor, idempotency_key, motivo="", origem="operador_ponte", via=None):
        """-> dict {ok, execucao_id, status, passos:[...], desfazer_ate}."""
        if not idempotency_key:
            raise ErroExecucao("Pedido sem idempotency_key.", 400)
        # a tela (ultimas, previa) continua lendo enquanto o fade anda
        with self._tranca_exec:
            anterior = self._idem.get(idempotency_key)
            if anterior is not None:
                r = dict(anterior, status="duplicado", original=anterior.get("status"))
                r["nota"] = "Pedido repetido: nada foi reenviado."
                return r
            r = self._executar(acao, autor, idempotency_key, motivo, origem, via)
            self._idem[idempotency_key] = r
            while len(self._idem) > 500:
                self._idem.popitem(last=False)
            return r

    def _executar(self, acao, autor, idem, motivo, origem, via):
        exec_id = uuid.uuid4().hex[:12]
        ator = "{} · {} #{}".format(str(autor)[:40], acao["id"], exec_id[:4])
        self._emitir("comando.acao.requested", acao, exec_id, autor, origem,
                     passos=[mod_acoes.descrever_passo(p) for p in acao["passos"]], motivo=str(motivo or "")[:200],
                     via=via, idempotency_key=str(idem)[:80])
        self._limpar_vencidas()
        conferidos = self.conferir(acao, ator)
        negados = [(i, m) for i, _, _, _, m in conferidos if m]
        if negados:
            texto = negados[0][1]
            self._emitir("comando.acao.denied", acao, exec_id, autor, origem,
                         motivos=[{"passo": i + 1, "motivo": m} for i, m in negados], via=via)
            return {"ok": False, "execucao_id": exec_id, "status": "negado", "erro": texto,
                    "passos": [self._item(i, p, c, alvo, "negado" if m else "nao_executado", m)
                               for i, p, c, alvo, m in conferidos]}
        fisicos = sorted({c for _, _, c, _, _ in conferidos if c is not None})
        lease = None
        if fisicos:
            self._assumir(fisicos)
            try:
                lease = self.e.guarda.adquirir_lease(fisicos, ator, ttl_s=DESFAZER_S + 60)
            except mod_escrita.ErroEscrita as erro:
                self._emitir("comando.acao.denied", acao, exec_id, autor, origem, motivos=[{"motivo": str(erro)}],
                             via=via)
                return {"ok": False, "execucao_id": exec_id, "status": "negado", "erro": str(erro),
                        "passos": [self._item(i, p, c, alvo, "nao_executado", None) for i, p, c, alvo, _ in conferidos]}
        mixer = getattr(self.e, "mixer", None)
        mix_antes = mixer.estado() if mixer is not None and any(c is None for _, _, c, _, _ in conferidos) else None
        passos, falhou = [], False
        for i, p, c, alvo, _ in conferidos:
            if falhou:
                passos.append(self._item(i, p, c, alvo, "nao_executado", None))
                continue
            item = self._passo_fisico(i, p, c, alvo, ator, motivo or acao["nome"], idem) if c is not None \
                else self._passo_digital(i, p, autor)
            passos.append(item)
            if item["status"] != "confirmado":
                falhou = True
        feitos = [x for x in passos if x["status"] == "confirmado"]
        if not falhou:
            status = "confirmado"
        elif feitos:
            status = "parcial"
        else:
            status = next((x["status"] for x in passos if x["status"] not in ("confirmado", "nao_executado")), "negado")
        registro = {"id": exec_id, "acao": acao, "autor": autor, "lease": lease, "em": time.time(),
                    "vence": self._agora() + DESFAZER_S, "status": status, "passos": passos, "desfeita": False,
                    "substituida": False, "mix_antes": mix_antes,
                    "mix_rev_depois": mixer.revisao if mixer is not None and mix_antes is not None else None}
        with self._tranca:
            self._execucoes[exec_id] = registro
            while len(self._execucoes) > MAX_EXECUCOES:
                _, velho = self._execucoes.popitem(last=False)
                self._soltar(velho)
        tipo = "comando.acao.completed" if status == "confirmado" else (
            "comando.acao.partial" if status == "parcial" else "comando.acao.denied")
        self._emitir(tipo, acao, exec_id, autor, origem, quality="observed" if status == "confirmado" else "commanded",
                     passos=[{k: x.get(k) for k in ("passo", "status", "confirmado", "motivo", "correlation_id")}
                             for x in passos], via=via)
        desfazivel = bool(feitos) and acao.get("desfazer", True)
        erro = None if status == "confirmado" else next((x["motivo"] for x in passos if x.get("motivo")), None)
        return {"ok": status == "confirmado", "execucao_id": exec_id, "status": status, "erro": erro,
                "passos": passos, "desfazer": desfazivel, "desfazer_s": DESFAZER_S if desfazivel else 0}

    def _item(self, i, p, c, alvo, status, motivo, enviado=None, lido=None, cid=None):
        return {"indice": i, "passo": mod_acoes.descrever_passo(p), "tipo": p["tipo"], "caminho": c,
                "pedido": _mostrar(c, alvo) if c else (p.get("nome") or p.get("delta_db")),
                "enviado": _mostrar(c, enviado) if c else enviado, "confirmado": _mostrar(c, lido) if c else lido,
                "status": status, "motivo": motivo, "correlation_id": cid}

    def _passo_fisico(self, i, p, c, alvo, ator, motivo, idem):
        g, obs = self.e.guarda, self.e.x32
        if p["tipo"] != "fader":
            r = g.comandar(c, alvo, ator, motivo, "{}-{}".format(idem, i))
            st = "confirmado" if r.get("status") in ("confirmado", "duplicado") else r.get("status")
            return self._item(i, p, c, alvo, st, None if st == "confirmado" else r.get("motivo"), enviado=alvo,
                              lido=r.get("valor_lido"), cid=r.get("correlation_id"))
        atual = obs.valor(c)[0]
        atual = float(atual) if isinstance(atual, (int, float)) else alvo
        regra = g.regra_para(c) or {}
        # degraus um pouco menores que o passo maximo: a mesa quantiza o fader
        # (1024 posicoes), e o degrau seguinte parte do valor LIDO
        degrau = float(regra.get("passo_max") or 0.1) * 0.95
        n = max(1, int(-(-abs(alvo - atual) // degrau)))
        espera = float(p.get("fade_s", 1.5)) / n
        r, v, cur = {}, atual, atual
        for k in range(n + 3):
            falta = alvo - cur
            v = alvo if abs(falta) <= degrau else cur + (degrau if falta > 0 else -degrau)
            r = g.comandar(c, v, ator, motivo, "{}-{}-{}".format(idem, i, k))
            if r.get("status") not in ("confirmado", "duplicado"):
                return self._item(i, p, c, alvo, r.get("status") or "negado", r.get("motivo"), enviado=v,
                                  lido=r.get("valor_lido"), cid=r.get("correlation_id"))
            lido = r.get("valor_lido")
            cur = float(lido) if isinstance(lido, (int, float)) else v
            if v == alvo:
                break
            self._dormir(espera)
        return self._item(i, p, c, alvo, "confirmado", None, enviado=v, lido=r.get("valor_lido"),
                          cid=r.get("correlation_id"))

    def _passo_digital(self, i, p, autor):
        mx = self.e.mixer
        try:
            if p["tipo"] == "preset":
                est = self.e.presets.carregar(p["nome"])
                mx.aplicar_estado(est["estado"] if "estado" in est else est, ator=str(autor)[:60],
                                  motivo="ação de mesa")
                return self._item(i, p, None, None, "confirmado", None, enviado=p["nome"], lido=p["nome"])
            antes = self._master_db()
            alvo = round(min(6.0, max(-90.0, (antes if antes is not None else 0.0) + p["delta_db"])), 1)
            mx.ajustar("master", "fader_db", alvo, ator=str(autor)[:60], motivo="ação de mesa")
            return self._item(i, p, None, None, "confirmado", None, enviado=alvo, lido=self._master_db())
        except Exception as erro:
            return self._item(i, p, None, None, "negado", "Mix digital: {}".format(str(erro)[:120]))

    # -- leases e desfazer -------------------------------------------------------------------
    def _soltar(self, ex, restaurar=False):
        g = self.e.guarda
        if ex.get("lease") and g is not None:
            try:
                return g.liberar_lease(ex["lease"], restaurar=restaurar)
            except mod_escrita.ErroEscrita:
                return None
            finally:
                ex["lease"] = None
        return None

    def _assumir(self, caminhos):
        """Uma acao nova nos mesmos parametros substitui a anterior (que perde o desfazer)."""
        alvo = set(caminhos)
        with self._tranca:
            for ex in self._execucoes.values():
                if ex.get("lease") and not ex["desfeita"]:
                    l = self.e.guarda.lease(ex["lease"]) if self.e.guarda is not None else None
                    if l is None or alvo & set(l["caminhos"]):
                        self._soltar(ex)
                        ex["substituida"] = True

    def _limpar_vencidas(self):
        agora = self._agora()
        with self._tranca:
            for ex in self._execucoes.values():
                if ex.get("lease") and agora > ex["vence"]:
                    self._soltar(ex)

    def desfazer(self, exec_id, autor, origem="operador_ponte", via=None):
        with self._tranca_exec:
            return self._desfazer(exec_id, autor, origem, via)

    def _desfazer(self, exec_id, autor, origem, via):
        with self._tranca:
            ex = self._execucoes.get(str(exec_id or ""))
            if ex is None:
                raise ErroExecucao("Execução não encontrada (a Ponte reiniciou ou é antiga).", 404)
            if ex["desfeita"]:
                raise ErroExecucao("Esta ação já foi desfeita.")
            if ex["substituida"]:
                raise ErroExecucao("Outra ação mexeu nos mesmos canais depois: desfazer não vale mais.")
            if not ex["acao"].get("desfazer", True):
                raise ErroExecucao("Esta ação não tem desfazer.")
            if self._agora() > ex["vence"]:
                self._soltar(ex)
                raise ErroExecucao("Passou o prazo do desfazer ({} min).".format(int(DESFAZER_S // 60)))
            ex["desfeita"] = True
            lease, ex["lease"] = ex.get("lease"), None
        itens = []
        r = None
        if lease and self.e.guarda is not None:
            try:
                r = self.e.guarda.liberar_lease(lease, restaurar=True)
            except mod_escrita.ErroEscrita:
                r = None
        for c, item in ((r or {}).get("itens") or {}).items():
            st = item.get("status")
            itens.append({"caminho": c, "status": st, "motivo": item.get("motivo"),
                          "confirmado": _mostrar(c, item.get("valor_lido"))})
        mx = getattr(self.e, "mixer", None)
        if ex["mix_antes"] is not None and mx is not None:
            if mx.revisao == ex["mix_rev_depois"]:
                try:
                    mx.aplicar_estado(ex["mix_antes"], ator=str(autor)[:60], motivo="desfazer ação de mesa")
                    itens.append({"caminho": "digital/mix", "status": "restaurado", "motivo": None})
                except Exception as erro:
                    itens.append({"caminho": "digital/mix", "status": "pulado", "motivo": str(erro)[:120]})
            else:
                itens.append({"caminho": "digital/mix", "status": "pulado",
                              "motivo": "O mix digital mudou depois da ação: não voltou."})
        self._emitir("comando.acao.undone", ex["acao"], ex["id"], autor, origem, quality="observed", itens=itens,
                     via=via)
        return {"ok": True, "execucao_id": ex["id"], "itens": itens,
                "restaurados": sum(1 for i in itens if i["status"] == "restaurado"),
                "pulados": sum(1 for i in itens if i["status"] == "pulado")}

    def ultimas(self):
        """Ultima execucao de cada acao (para a tela mostrar o Desfazer)."""
        agora = self._agora()
        with self._tranca:
            out = {}
            for ex in self._execucoes.values():
                out[ex["acao"]["id"]] = {
                    "execucao_id": ex["id"], "status": ex["status"], "autor": ex["autor"], "em": ex["em"],
                    "desfazer": (not ex["desfeita"] and not ex["substituida"] and agora <= ex["vence"]
                                 and ex["acao"].get("desfazer", True)
                                 and any(p["status"] == "confirmado" for p in ex["passos"])),
                    "desfeita": ex["desfeita"]}
            return out

    def fechar(self):
        with self._tranca:
            for ex in self._execucoes.values():
                self._soltar(ex)
