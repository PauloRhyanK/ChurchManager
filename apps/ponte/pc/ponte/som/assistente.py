"""Assistente de mixagem e aprendizado supervisionado (I01, I02).

Camadas (docs do pacote, secao IA):
  1. DSP deterministico (dsp.py / analise.py): medidas e protecao. Nunca aqui.
  2. POLITICA desta classe: regras explicaveis sobre as medidas de 1 s,
     o perfil calibrado e o contexto do culto. Produz SUGESTOES com
     evidencia, confianca, limites e validade.
  3. APRENDIZADO: correcoes do operador e feedback viram padroes CANDIDATOS;
     so viram perfil depois de avaliacao A/B offline (holdout por culto) e
     revisao de uma pessoa. E estatistica sobre regras, nao modelo treinado.

Limites que nao dependem de config:
  * so alvo DIGITAL (canal:N, grupo:x, master). Nada de X32, ganho, cena,
    roteamento ou luz;
  * observador nunca escreve; copiloto so com aprovacao; autonomo so com a
    autonomia homologada E ligada, dentro de <= 1 dB por passo e <= 3 dB em
    30 s por alvo, e suspende sozinho com dado velho, clipping persistente,
    confianca baixa ou intervencao humana.
"""

import json
import os
import threading
import time
import uuid

MODOS = ("observador", "copiloto", "autonomo")
POLITICA = "regras-v1"
PASSO_MAX_DB = 1.0
JANELA_ACUMULADA_S = 30.0
ACUMULADO_MAX_DB = 3.0
VALIDADE_S = 45.0
CONFIANCA_AUTONOMO = 0.7
SUSPENSAO_OVERRIDE_S = 300.0


class ErroAssistente(ValueError):
    pass


class Assistente:
    def __init__(self, registro, ajustar, valor_atual, referencia, autonomia_homologada=lambda: False,
                 agora=time.time):
        """ajustar(alvo, parametro, valor, ator, motivo) aplica no mix digital;
        valor_atual(alvo, parametro) le; referencia(n) -> (categoria, ref_db, nome)."""
        self.registro = registro
        self._ajustar = ajustar
        self._valor = valor_atual
        self._referencia = referencia
        self._autonomia_ok = autonomia_homologada
        self._agora = agora
        self._tranca = threading.RLock()
        self.modo = "observador"
        self.sugestoes = {}
        self._baixo = {}             # canal -> segundos seguidos abaixo da referencia
        self._clip = {}              # canal -> janelas com clip recentes
        self._aplicacoes = []        # (instante, alvo, delta)
        self._ia_tocou = {}          # alvo -> instante da ultima aplicacao da IA
        self._suspenso_ate = {}      # alvo -> instante
        self.suspensao_global = None
        self.metricas = {"aceitas": 0, "rejeitadas": 0, "desfeitas": 0, "overrides": 0, "expiradas": 0,
                         "aplicadas_autonomo": 0, "feedback_bom": 0, "feedback_ruim": 0}

    # -- modo -------------------------------------------------------------------------
    def definir_modo(self, modo, ator="operador"):
        if modo not in MODOS:
            raise ErroAssistente("modo desconhecido")
        if modo == "autonomo" and not self._autonomia_ok():
            raise ErroAssistente("Autonomia só depois do gate G6 e de autorização separada.")
        with self._tranca:
            antes, self.modo = self.modo, modo
            self.suspensao_global = None
        self._emitir("ia.mode.changed", "ia", old=antes, new=modo, ator=ator)
        return modo

    # -- politica -----------------------------------------------------------------------
    def avaliar(self, janela, contexto=None, stale=False):
        """janela = {"canais": {n: {rms_db, pico_db, ativo, clip}}, "master": {pico_db, rms_db}}
        (medidas POS-fader do mix digital, 1 s). Devolve sugestoes novas."""
        agora = self._agora()
        novas = []
        contexto = contexto or {}
        self._expirar(agora)
        if stale:
            self._suspender_global("dados de áudio desatualizados")
            return novas
        canais = janela.get("canais") or {}
        clipando = 0
        for n_txt, m in canais.items():
            n = int(n_txt)
            if m.get("clip"):
                self._clip[n] = self._clip.get(n, 0) + 1
                clipando += 1
            else:
                self._clip[n] = max(0, self._clip.get(n, 0) - 1)
            try:
                cat, ref, nome = self._referencia(n)
            except Exception:
                continue
            if cat not in ("voz", "pregacao") or not m.get("ativo") or m.get("rms_db") is None:
                self._baixo[n] = 0
                continue
            deficit = ref - m["rms_db"]
            if deficit > 3.0:
                self._baixo[n] = self._baixo.get(n, 0) + 1
            else:
                self._baixo[n] = 0
            if self._baixo[n] >= 15:
                alvo = "canal:{}".format(n)
                de = self._valor(alvo, "fader_db")
                if de is None:
                    continue
                passo = min(PASSO_MAX_DB, round(deficit / 3.0, 1))
                conf = max(0.3, min(0.9, 0.5 + 0.05 * min(self._baixo[n], 30) / 3 - (0.2 if clipando else 0)))
                s = self._sugerir(alvo, nome, "fader_db", de, de + passo, conf, [
                    "{} {:.1f} dB abaixo da referência do perfil há {} s".format(nome, deficit, self._baixo[n]),
                    "canal ativo, sem clipping" if not m.get("clip") else "canal com clipping",
                    "master com pico {:.1f} dBFS".format((janela.get("master") or {}).get("pico_db", -99))], contexto, agora)
                if s:
                    novas.append(s)
                    self._baixo[n] = 0
            if self._clip.get(n, 0) >= 3:
                alvo = "canal:{}".format(n)
                de = self._valor(alvo, "fader_db")
                if de is not None:
                    s = self._sugerir(alvo, nome, "fader_db", de, de - PASSO_MAX_DB, 0.6, [
                        "clipping em {} janelas seguidas na captura de {}".format(self._clip[n], nome),
                        "o fader digital não corrige ganho de entrada: avise quem está na mesa"], contexto, agora)
                    if s:
                        novas.append(s)
        master = janela.get("master") or {}
        if master.get("pico_db") is not None and master["pico_db"] > -1.0:
            de = self._valor("master", "fader_db")
            if de is not None:
                s = self._sugerir("master", "Master", "fader_db", de, de - PASSO_MAX_DB, 0.65, [
                    "pico do master em {:.1f} dBFS (limitador trabalhando)".format(master["pico_db"])], contexto, agora)
                if s:
                    novas.append(s)
        if clipando >= 3:
            self._suspender_global("clipping persistente em {} canais".format(clipando))
        if self.modo == "autonomo":
            for s in novas:
                self._talvez_autonomo(s)
        return novas

    def _sugerir(self, alvo, nome, parametro, de, para, confianca, evidencia, contexto, agora):
        with self._tranca:
            for s in self.sugestoes.values():
                if s["alvo"] == alvo and s["estado"] == "pendente":
                    return None
            sid = "s-" + uuid.uuid4().hex[:8]
            s = {"id": sid, "alvo": alvo, "nome": nome, "namespace": "digital", "parametro": parametro,
                 "de": round(de, 2), "para": round(para, 2), "proposta": "{} {:+.1f} dB".format(parametro, para - de),
                 "limites": "≤ {} dB por passo · ≤ {} dB em {} s".format(PASSO_MAX_DB, ACUMULADO_MAX_DB, int(JANELA_ACUMULADA_S)),
                 "evidencia": evidencia, "contexto": {k: contexto.get(k) for k in ("momento", "musica", "parte", "slide")},
                 "confianca": round(confianca, 2), "politica": POLITICA, "criada": agora, "validade_ate": agora + VALIDADE_S,
                 "estado": "pendente", "resultado": None, "feedback": None}
            self.sugestoes[sid] = s
            if len(self.sugestoes) > 200:
                for k in sorted(self.sugestoes, key=lambda k: self.sugestoes[k]["criada"])[:50]:
                    self.sugestoes.pop(k, None)
        self._emitir("ia.suggestion.created", "digital/" + alvo.replace(":", "/") + "/" + parametro, old=s["de"], new=s["para"],
                     payload={"id": sid, "confianca": s["confianca"], "evidencia": evidencia, "politica": POLITICA})
        return dict(s)

    def _expirar(self, agora):
        with self._tranca:
            for s in self.sugestoes.values():
                if s["estado"] == "pendente" and agora > s["validade_ate"]:
                    s["estado"] = "expirada"
                    self.metricas["expiradas"] += 1

    def _suspender_global(self, motivo):
        with self._tranca:
            if self.suspensao_global == motivo:
                return
            self.suspensao_global = motivo
        self._emitir("ia.autonomy.suspended", "ia", payload={"motivo": motivo})

    # -- aplicar ---------------------------------------------------------------------------
    def _limites_ok(self, alvo, delta, agora):
        if abs(delta) > PASSO_MAX_DB + 1e-9:
            return "passo maior que {} dB".format(PASSO_MAX_DB)
        recentes = [d for t, a, d in self._aplicacoes if a == alvo and agora - t < JANELA_ACUMULADA_S]
        if abs(sum(recentes) + delta) > ACUMULADO_MAX_DB + 1e-9:
            return "mais de {} dB em {} s nesse alvo".format(ACUMULADO_MAX_DB, int(JANELA_ACUMULADA_S))
        if self._suspenso_ate.get(alvo, 0) > agora:
            return "alvo suspenso por intervenção humana"
        return None

    def aprovar(self, sid, ator="operador", stale=False):
        agora = self._agora()
        with self._tranca:
            s = self.sugestoes.get(sid)
            if s is None:
                raise ErroAssistente("sugestão não encontrada")
            if self.modo == "observador":
                raise ErroAssistente("No modo observador nada é aplicado. Passe para copiloto para aprovar.")
            if s["estado"] != "pendente":
                raise ErroAssistente("sugestão já está {}".format(s["estado"]))
            if agora > s["validade_ate"]:
                s["estado"] = "expirada"
                raise ErroAssistente("sugestão vencida")
            if stale:
                raise ErroAssistente("dados desatualizados: nada é aplicado")
            atual = self._valor(s["alvo"], s["parametro"])
            if atual is None or abs(atual - s["de"]) > 0.05:
                s["estado"] = "obsoleta"
                raise ErroAssistente("o valor mudou desde a sugestão; nada foi aplicado")
            problema = self._limites_ok(s["alvo"], s["para"] - s["de"], agora)
            if problema:
                raise ErroAssistente("fora dos limites: " + problema)
        self._aplicar(s, ator, "copiloto")
        with self._tranca:
            self.metricas["aceitas"] += 1
        self._emitir("ia.suggestion.approved", "ia", actor=ator, payload={"id": sid})
        return dict(s)

    def _aplicar(self, s, ator, como):
        self._ajustar(s["alvo"], s["parametro"], s["para"], "ia", "sugestão {} ({})".format(s["id"], como))
        agora = self._agora()
        with self._tranca:
            s["estado"] = "aplicada"
            s["aplicada_em"] = agora
            self._aplicacoes.append((agora, s["alvo"], s["para"] - s["de"]))
            self._aplicacoes = [x for x in self._aplicacoes if agora - x[0] < 600]
            self._ia_tocou[s["alvo"]] = agora
        self._emitir("ia.action.applied", "digital/" + s["alvo"].replace(":", "/") + "/" + s["parametro"],
                     old=s["de"], new=s["para"], payload={"id": s["id"], "como": como, "aprovado_por": ator})

    def _talvez_autonomo(self, s):
        agora = self._agora()
        motivo = None
        if not self._autonomia_ok():
            motivo = "autonomia não homologada"
        elif self.suspensao_global:
            motivo = self.suspensao_global
        elif s["confianca"] < CONFIANCA_AUTONOMO:
            motivo = "confiança baixa"
        else:
            motivo = self._limites_ok(s["alvo"], s["para"] - s["de"], agora)
        if motivo:
            self._emitir("ia.autonomy.skipped", "ia", payload={"id": s["id"], "motivo": motivo})
            return
        self._aplicar(self.sugestoes[s["id"]], "ia", "autonomo")
        with self._tranca:
            self.metricas["aplicadas_autonomo"] += 1

    def rejeitar(self, sid, ator="operador", motivo=""):
        with self._tranca:
            s = self.sugestoes.get(sid)
            if s is None or s["estado"] != "pendente":
                raise ErroAssistente("sugestão não está pendente")
            s["estado"] = "rejeitada"
            self.metricas["rejeitadas"] += 1
        self._emitir("ia.suggestion.rejected", "ia", actor=ator, payload={"id": sid, "motivo": str(motivo)[:200]})
        return dict(s)

    def desfazer(self, sid, ator="operador"):
        with self._tranca:
            s = self.sugestoes.get(sid)
            if s is None or s["estado"] != "aplicada":
                raise ErroAssistente("nada para desfazer")
            atual = self._valor(s["alvo"], s["parametro"])
        if atual is None or abs(atual - s["para"]) > 0.05:
            self._emitir("ia.undo.skipped", "ia", actor=ator, payload={"id": sid, "motivo": "valor mudou depois (mantido)"})
            raise ErroAssistente("o valor mudou depois da sugestão: mantido como está")
        self._ajustar(s["alvo"], s["parametro"], s["de"], ator, "desfazer sugestão " + sid)
        with self._tranca:
            s["estado"] = "desfeita"
            self.metricas["desfeitas"] += 1
        self._emitir("ia.action.undone", "ia", actor=ator, payload={"id": sid})
        return dict(s)

    def feedback(self, sid, nota, ator="operador", comentario=""):
        if nota not in ("bom", "ruim", "neutro"):
            raise ErroAssistente("nota: bom, ruim ou neutro")
        with self._tranca:
            s = self.sugestoes.get(sid)
            if s is not None:
                s["feedback"] = nota
            if nota == "bom":
                self.metricas["feedback_bom"] += 1
            elif nota == "ruim":
                self.metricas["feedback_ruim"] += 1
        self._emitir("feedback.recorded", "ia", actor=ator, payload={"id": sid, "nota": nota, "comentario": str(comentario)[:300]})

    def ajuste_humano(self, alvo, parametro):
        """O operador mexeu: se a IA tinha mexido ha pouco, e override."""
        agora = self._agora()
        with self._tranca:
            if agora - self._ia_tocou.get(alvo, -1e9) < 60:
                self.metricas["overrides"] += 1
                self._suspenso_ate[alvo] = agora + SUSPENSAO_OVERRIDE_S
                ok = True
            else:
                ok = False
        if ok:
            self._emitir("ia.override.detected", "digital/" + alvo.replace(":", "/"), payload={"suspenso_s": SUSPENSAO_OVERRIDE_S})

    def retrato(self):
        with self._tranca:
            ativas = sorted((s for s in self.sugestoes.values() if s["estado"] in ("pendente", "aplicada")),
                            key=lambda s: -s["criada"])[:10]
            return {"modo": self.modo, "politica": POLITICA, "autonomo_disponivel": bool(self._autonomia_ok()),
                    "motivo_autonomo": "Autonomia só depois do gate G6 e de autorização separada." if not self._autonomia_ok() else "",
                    "suspensao": self.suspensao_global, "sugestoes": [dict(s, validade_s=max(0, int(s["validade_ate"] - self._agora()))) for s in ativas],
                    "metricas": dict(self.metricas), "limites": {"passo_db": PASSO_MAX_DB, "acumulado_db": ACUMULADO_MAX_DB, "janela_s": JANELA_ACUMULADA_S}}

    def _emitir(self, tipo, recurso, old=None, new=None, payload=None, actor=None, ator=None):
        if self.registro is None:
            return
        try:
            quem = actor or ator
            self.registro.emitir(tipo, resource=recurso, old=old, new=new, origin="operador_ponte" if quem and quem != "ia" else "ia",
                                 actor_id=quem if quem and quem != "ia" else None, quality="derived",
                                 payload=dict(payload or {}, politica=POLITICA))
        except Exception:
            pass


class Aprendizado:
    """Correcoes do operador -> padroes candidatos -> avaliacao A/B -> perfil."""

    MIN_CORRECOES = 3
    MIN_SESSOES = 2

    def __init__(self, caminho, registro=None, agora=time.time):
        self.caminho = caminho
        self.registro = registro
        self._agora = agora
        self._tranca = threading.Lock()
        self.dados = {"correcoes": [], "candidatos": {}, "perfis": []}
        try:
            with open(caminho, "r", encoding="utf-8") as arq:
                lido = json.load(arq) or {}
            self.dados.update({k: lido.get(k, v) for k, v in self.dados.items()})
        except (OSError, ValueError):
            pass

    def _gravar(self):
        pasta = os.path.dirname(self.caminho)
        if pasta:
            os.makedirs(pasta, exist_ok=True)
        temp = self.caminho + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump(self.dados, arq, ensure_ascii=False)
        os.replace(temp, self.caminho)

    def registrar_correcao(self, alvo, parametro, antes, depois, contexto, sessao, ator="operador"):
        """Ajuste humano no mix digital. Autor fica como veio do painel; nunca
        se atribui a um tecnico sem evidencia."""
        if antes is None or depois is None or parametro != "fader_db":
            return None
        c = {"alvo": alvo, "parametro": parametro, "delta": round(depois - antes, 2), "em": self._agora(),
             "momento": (contexto or {}).get("momento"), "parte": (contexto or {}).get("parte"),
             "musica": (contexto or {}).get("musica"), "sessao": sessao, "ator": str(ator)[:60]}
        with self._tranca:
            self.dados["correcoes"].append(c)
            self.dados["correcoes"] = self.dados["correcoes"][-20000:]
            self._gravar()
        return c

    @staticmethod
    def _chave(c):
        parte = str(c.get("parte") or "").lower()
        trecho = "refrão" if "refr" in parte else "verso" if "verso" in parte else (c.get("momento") or "geral")
        return "{}|{}|{}".format(c["alvo"], trecho, "+" if c["delta"] > 0 else "-")

    def candidatos(self):
        grupos = {}
        with self._tranca:
            for c in self.dados["correcoes"]:
                grupos.setdefault(self._chave(c), []).append(c)
            for chave, lista in grupos.items():
                sessoes = {c.get("sessao") for c in lista}
                if len(lista) < self.MIN_CORRECOES or len(sessoes) < self.MIN_SESSOES:
                    continue
                alvo, trecho, sinal = chave.split("|")
                media = sum(c["delta"] for c in lista) / len(lista)
                cid = "p-" + str(abs(hash(chave)) % 100000)
                cand = self.dados["candidatos"].get(cid) or {"id": cid, "estado": "candidato", "ab": None}
                cand.update({"chave": chave, "alvo": alvo, "trecho": trecho, "delta_medio": round(media, 2),
                             "correcoes": len(lista), "cultos": len(sessoes),
                             "confianca": round(min(0.95, 0.3 + 0.05 * len(lista) + 0.1 * len(sessoes)), 2),
                             "descricao": "Em '{}', {} recebe {:+.1f} dB ({} correções em {} sessões)".format(
                                 trecho, alvo, media, len(lista), len(sessoes))})
                self.dados["candidatos"][cid] = cand
            self._gravar()
            return sorted(self.dados["candidatos"].values(), key=lambda c: -c["correcoes"])

    def avaliar(self, cid, sessoes_medidas):
        """A/B offline e deterministico. sessoes_medidas: {sessao: [{alvo, trecho, nivel_db, referencia_db}]}.
        Holdout = sessoes SEM correcao usada no candidato (evita vazamento).
        Metrica: erro medio absoluto ate a referencia; menor e melhor."""
        with self._tranca:
            cand = self.dados["candidatos"].get(cid)
            if cand is None:
                raise ErroAssistente("candidato não encontrado")
            usadas = {c.get("sessao") for c in self.dados["correcoes"] if self._chave(c) == cand["chave"]}
        holdout = sorted(s for s in sessoes_medidas if s not in usadas)
        if not holdout:
            raise ErroAssistente("sem sessão separada para teste (holdout): grave outro culto/ensaio")
        base, novo, n = 0.0, 0.0, 0
        for s in holdout:
            for m in sessoes_medidas[s]:
                if m["alvo"] != cand["alvo"] or m.get("trecho") != cand["trecho"]:
                    continue
                base += abs(m["nivel_db"] - m["referencia_db"])
                novo += abs(m["nivel_db"] + cand["delta_medio"] - m["referencia_db"])
                n += 1
        if n == 0:
            raise ErroAssistente("o holdout não tem trechos desse contexto")
        ab = {"holdout": holdout, "n": n, "erro_baseline_db": round(base / n, 3), "erro_candidato_db": round(novo / n, 3),
              "melhorou": novo < base, "metodo": "erro absoluto médio até a referência (replay offline)"}
        with self._tranca:
            cand["ab"] = ab
            cand["estado"] = "avaliado"
            self._gravar()
        if self.registro is not None:
            self.registro.emitir("ia.learning.evaluated", resource="ia/aprendizado/" + cid, quality="derived",
                                 origin="sistema", payload=ab)
        return ab

    def promover(self, cid, revisor, perfil="Perfil"):
        if not str(revisor or "").strip():
            raise ErroAssistente("promoção precisa de revisor")
        with self._tranca:
            cand = self.dados["candidatos"].get(cid)
            if cand is None:
                raise ErroAssistente("candidato não encontrado")
            if not cand.get("ab"):
                raise ErroAssistente("avalie no replay A/B antes de promover")
            if not cand["ab"]["melhorou"]:
                raise ErroAssistente("o candidato não melhorou no holdout")
            versao = 1 + max([p["versao"] for p in self.dados["perfis"] if p["nome"] == perfil] or [0])
            p = {"nome": perfil, "versao": versao, "promovido": self._agora(), "por": str(revisor)[:60],
                 "regra": {"alvo": cand["alvo"], "trecho": cand["trecho"], "delta_db": cand["delta_medio"]},
                 "evidencia": cand["ab"]}
            self.dados["perfis"].append(p)
            cand["estado"] = "promovido"
            self._gravar()
        if self.registro is not None:
            self.registro.emitir("ia.profile.promoted", resource="ia/perfis/" + perfil, new=versao, origin="operador_ponte",
                                 actor_id=str(revisor)[:60], quality="commanded", payload=p)
        return p

    def retrato(self):
        with self._tranca:
            return {"candidatos": sorted(self.dados["candidatos"].values(), key=lambda c: -c["correcoes"])[:20],
                    "perfis": list(reversed(self.dados["perfis"][-20:])), "correcoes": len(self.dados["correcoes"])}
