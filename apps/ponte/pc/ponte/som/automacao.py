"""Automacoes do estudio (U01, U02, U03).

Uma regra = gatilho -> condicoes -> acoes ordenadas -> fim/restauracao.
O motor:
  * ouve a linha do tempo (registro.ouvir) e processa numa thread propria,
    com fila limitada: quem emite evento nunca espera regra;
  * ignora eventos que ele mesmo gerou (familias automacao/comando e origem
    automacao): regra nao dispara regra, nao ha laco;
  * idempotente por regra+evento; debounce e cooldown por regra;
  * serializa por recurso: duas regras nunca escrevem o mesmo recurso juntas;
    a mesma regra disparada de novo enquanto roda (video sobreposto) so
    renova o prazo, sem novo snapshot;
  * timeout de cada execucao; fim por evento; kill switch que encerra tudo
    com restauracao condicional;
  * regra so roda no modo permitido (simulacao < ensaio < ao_vivo) e
    ao_vivo exige a regra homologada;
  * todo passo vai para o RT01 (automacao.* com correlation_id da execucao).

Quem faz a acao de verdade sao EXECUTORES injetados (X32, mixer, luz,
alerta). O motor nao conhece OSC nem DMX.
"""

import copy
import json
import os
import queue
import re
import threading
import time
import uuid

NIVEL_MODO = {"simulacao": 0, "replay": 0, "manutencao": 0, "ensaio": 1, "ao_vivo": 2}
TIPOS_ACAO = ("x32_aux_estereo", "preset_digital", "luz_modo", "alerta", "mix_ajuste", "gravacao")
TIPOS_CONDICAO = ("sessao_ativa", "x32_fresca", "permitido", "calibrado", "momento", "modo", "flag", "campo")
FAMILIAS_PROIBIDAS_NO_GATILHO = ("automacao", "comando")
CAMPOS_REGRA = {"id", "versao", "nome", "descricao", "modo", "estado", "template", "homologado", "gatilho", "condicoes",
                "prioridade", "debounce_ms", "cooldown_s", "acoes", "timeout_s", "falha", "fim", "limites", "origem_template",
                "versao_homologada"}


class ErroRegra(ValueError):
    pass


def _caminho(obj, caminho):
    atual = obj
    for parte in str(caminho).split("."):
        if isinstance(atual, dict):
            atual = atual.get(parte)
        else:
            return None
    return atual


def casa(filtro_gatilho, ev):
    """O evento casa com {tipos: [...], filtro: {campo.ponto: valor}}?"""
    tipos = filtro_gatilho.get("tipos") or []
    if ev.get("type") not in tipos:
        return False
    for campo, esperado in (filtro_gatilho.get("filtro") or {}).items():
        if _caminho(ev, campo) != esperado:
            return False
    return True


def validar_regra(bruta):
    """Copia limpa da regra, ou ErroRegra com o motivo em pt-BR."""
    if not isinstance(bruta, dict):
        raise ErroRegra("regra mal escrita")
    desconhecidos = set(bruta) - CAMPOS_REGRA
    if desconhecidos:
        raise ErroRegra("campos desconhecidos: {}".format(", ".join(sorted(desconhecidos))))
    r = copy.deepcopy(bruta)
    r["id"] = str(r.get("id") or "regra-" + uuid.uuid4().hex[:8])
    if not re.fullmatch(r"[a-z0-9][a-z0-9\-]{1,40}", r["id"]):
        raise ErroRegra("id da regra: só minúsculas, números e hífen")
    r["nome"] = str(r.get("nome") or "").strip()[:80]
    if not r["nome"]:
        raise ErroRegra("dê um nome à regra")
    r["versao"] = int(r.get("versao") or 1)
    r["modo"] = r.get("modo") or "simulacao"
    if r["modo"] not in ("simulacao", "ensaio", "ao_vivo"):
        raise ErroRegra("modo da regra inválido")
    r["estado"] = r.get("estado") or "suspensa"
    if r["estado"] not in ("ativa", "suspensa"):
        raise ErroRegra("estado inválido")
    r["homologado"] = bool(r.get("homologado"))
    g = r.get("gatilho")
    if not isinstance(g, dict) or not g.get("tipos"):
        raise ErroRegra("a regra precisa de um gatilho (tipos de evento)")
    for t in g["tipos"]:
        if str(t).split(".", 1)[0] in FAMILIAS_PROIBIDAS_NO_GATILHO:
            raise ErroRegra("gatilho em evento de automação/comando criaria laço")
    for c in r.get("condicoes") or []:
        if not isinstance(c, dict) or c.get("tipo") not in TIPOS_CONDICAO:
            raise ErroRegra("condição desconhecida: {}".format(c))
    acoes = r.get("acoes") or []
    if not acoes:
        raise ErroRegra("a regra precisa de ao menos uma ação")
    for a in acoes:
        if not isinstance(a, dict) or a.get("tipo") not in TIPOS_ACAO:
            raise ErroRegra("ação desconhecida: {}".format(a))
        if a["tipo"] == "x32_aux_estereo":
            if not a.get("canais") or len(a["canais"]) != 2:
                raise ErroRegra("o Aux estéreo precisa de dois canais (ex.: auxin/01 e auxin/02)")
            nivel = float(a.get("nivel_db", -10))
            if not -60 <= nivel <= 0:
                raise ErroRegra("nível do Aux entre -60 e 0 dB (nunca acima de 0)")
            fade = float(a.get("fade_s", 1.5))
            if not 0.2 <= fade <= 10:
                raise ErroRegra("fade entre 0,2 e 10 s")
    r["prioridade"] = int(r.get("prioridade", 50))
    r["debounce_ms"] = max(0, int(r.get("debounce_ms", 500)))
    r["cooldown_s"] = max(0.0, float(r.get("cooldown_s", 0)))
    r["timeout_s"] = max(0.0, float(r.get("timeout_s", 0)))
    if r["timeout_s"] > 3 * 3600:
        raise ErroRegra("timeout máximo: 3 h")
    r["falha"] = r.get("falha") or "parar"
    if r["falha"] not in ("parar", "continuar"):
        raise ErroRegra("estratégia de falha: parar ou continuar")
    fim = r.get("fim") or {}
    if fim and fim.get("gatilho") and not fim["gatilho"].get("tipos"):
        raise ErroRegra("fim sem tipos de evento")
    r["fim"] = fim
    r["condicoes"] = list(r.get("condicoes") or [])
    return r


# -- modelos prontos (editaveis: duplicar cria regra propria) --------------------------
TEMPLATES = [
    {"id": "video-holyrics", "nome": "Vídeo do Holyrics abre o Aux 1/2", "template": True, "modo": "ensaio",
     "estado": "suspensa", "prioridade": 10, "debounce_ms": 500, "cooldown_s": 3, "timeout_s": 900,
     "descricao": "Play CONFIRMADO no player do Holyrics: snapshot do Aux 1/2, fade até o nível calibrado, "
                  "desmuta e confere por leitura. No fim/cancelamento/timeout restaura só o que ainda for da Ponte.",
     "gatilho": {"tipos": ["projecao.media.play"], "filtro": {"payload.confirmado": True}},
     "condicoes": [{"tipo": "sessao_ativa"}, {"tipo": "x32_fresca"},
                   {"tipo": "permitido", "caminhos": ["auxin/01/mix/on", "auxin/02/mix/on", "auxin/01/mix/fader", "auxin/02/mix/fader"]}],
     "acoes": [{"tipo": "x32_aux_estereo", "canais": ["auxin/01", "auxin/02"], "nivel_db": -10.0, "fade_s": 1.5, "desmutar": True}],
     "fim": {"gatilho": {"tipos": ["projecao.media.end", "projecao.media.cancel"]}, "restaurar": True}},
    {"id": "louvor-preset", "nome": "Louvor → preset digital e luz musical", "template": True, "modo": "simulacao",
     "estado": "suspensa", "prioridade": 20, "debounce_ms": 1000, "cooldown_s": 60,
     "gatilho": {"tipos": ["culto.moment.changed"], "filtro": {"new": "Louvor"}},
     "condicoes": [], "acoes": [{"tipo": "preset_digital", "nome": "Louvor"}, {"tipo": "luz_modo", "modo": "reativo"}]},
    {"id": "pregacao-voz", "nome": "Pregação → perfil de voz, luz sem efeitos", "template": True, "modo": "simulacao",
     "estado": "suspensa", "prioridade": 20, "debounce_ms": 1000, "cooldown_s": 60,
     "gatilho": {"tipos": ["culto.moment.changed"], "filtro": {"new": "Pregação"}},
     "condicoes": [], "acoes": [{"tipo": "preset_digital", "nome": "Pregação"}, {"tipo": "luz_modo", "modo": "ambiente"}]},
    {"id": "clip-alerta", "nome": "Clipping → alerta (limitador digital já protege)", "template": True, "modo": "simulacao",
     "estado": "ativa", "prioridade": 5, "debounce_ms": 2000, "cooldown_s": 30,
     "gatilho": {"tipos": ["audio.clip.detected"]}, "condicoes": [],
     "acoes": [{"tipo": "alerta", "nivel": "alerta", "texto": "Clipping na captura: confira o ganho na mesa (a Ponte não mexe em ganho)."}]},
    {"id": "rota-usb", "nome": "Roteamento USB mudou → alerta, sem corrigir", "template": True, "modo": "simulacao",
     "estado": "ativa", "prioridade": 1, "debounce_ms": 0, "cooldown_s": 0,
     "gatilho": {"tipos": ["x32.routing.changed"]}, "condicoes": [],
     "acoes": [{"tipo": "alerta", "nivel": "critico", "texto": "O roteamento da X32 mudou. Confira a tela ROUTING; a Ponte não corrige sozinha."}]},
    {"id": "obs-caiu", "nome": "Envio ao OBS caiu → alerta e fallback manual", "template": True, "modo": "simulacao",
     "estado": "ativa", "prioridade": 5, "debounce_ms": 0, "cooldown_s": 20,
     "gatilho": {"tipos": ["distribuicao.srt.disconnected"]}, "condicoes": [],
     "acoes": [{"tipo": "alerta", "nivel": "critico", "texto": "Envio SRT caiu. A Ponte tenta de novo; se precisar, escolha uma saída confirmada em Distribuição."}]},
    {"id": "fim-do-culto", "nome": "Fim do culto → encerrar gravação autorizada e suspender regras", "template": True,
     "modo": "simulacao", "estado": "suspensa", "prioridade": 30, "debounce_ms": 0, "cooldown_s": 0,
     "gatilho": {"tipos": ["culto.session.ended"]}, "condicoes": [],
     "acoes": [{"tipo": "gravacao", "acao": "parar"}, {"tipo": "alerta", "nivel": "info", "texto": "Culto encerrado: gravação parada e relatório guardado."}]},
]


class Execucao:
    def __init__(self, regra, evento, agora):
        self.id = "exec-" + uuid.uuid4().hex[:10]
        self.regra = regra
        self.evento = evento
        self.inicio = agora
        self.prazo = agora + regra["timeout_s"] if regra.get("timeout_s") else None
        self.estados = []          # [(acao, executor, estado)]
        self.passos = []
        self.recursos = set()
        self.encerrada = False
        self.resultado = None
        self.em = time.time()                 # hora de parede, para a tela
        self.cancelado = threading.Event()    # kill switch/override no meio de uma acao
        self.trava = threading.RLock()        # quem encerra espera a acao em curso

    def resumo(self):
        return {"id": self.id, "regra": self.regra["id"], "inicio": self.inicio, "em": self.em, "passos": list(self.passos),
                "resultado": self.resultado, "encerrada": self.encerrada,
                "evento": self.evento.get("event_id") if self.evento else None}


class Motor:
    """contexto: objeto com metodos opcionais sessao_ativa(), x32_fresca(),
    permitido(caminho), calibrado(canal), momento(), flag(nome). Ausente = falso."""

    def __init__(self, registro, executores, contexto, caminho=None, modo=lambda: "simulacao",
                 habilitado=lambda: True, relogio=time.monotonic, max_fila=1000, sincrono=False):
        self.registro = registro
        self.executores = dict(executores)
        self.contexto = contexto
        self.caminho = caminho
        self._modo = modo
        self._habilitado = habilitado
        self._relogio = relogio
        self._tranca = threading.RLock()
        self._fila = queue.Queue(maxsize=max_fila)
        self._descartados = 0
        self._regras = {}
        self._vistos = {}            # (regra, event_id) -> instante
        self._ultimo_disparo = {}    # regra -> instante
        self._fim_ultimo = {}
        self._rodando = {}           # regra -> Execucao
        self._ocupados = {}          # recurso -> exec id
        self._historico = []
        self.kill = False
        self._parar = threading.Event()
        self._sincrono = sincrono
        self._carregar()

    # -- persistencia ---------------------------------------------------------------
    def _carregar(self):
        for t in TEMPLATES:
            self._regras[t["id"]] = validar_regra(t)
        if self.caminho:
            try:
                with open(self.caminho, "r", encoding="utf-8") as arq:
                    salvo = json.load(arq) or {}
                for r in salvo.get("regras") or []:
                    try:
                        regra = validar_regra(r)
                        self._regras[regra["id"]] = regra
                    except ErroRegra as erro:
                        print("[som] regra ignorada: {}".format(erro))
                self.kill = bool(salvo.get("kill"))
            except (OSError, ValueError):
                pass

    def _gravar(self):
        if not self.caminho:
            return
        pasta = os.path.dirname(self.caminho)
        if pasta:
            os.makedirs(pasta, exist_ok=True)
        temp = self.caminho + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump({"kill": self.kill, "regras": list(self._regras.values())}, arq, ensure_ascii=False, indent=1)
        os.replace(temp, self.caminho)

    # -- gestao ----------------------------------------------------------------------
    def regras(self):
        with self._tranca:
            saida = []
            for r in sorted(self._regras.values(), key=lambda x: x["prioridade"]):
                ultima = next((h for h in reversed(self._historico) if h["regra"] == r["id"]), None)
                saida.append(dict(r, rodando=r["id"] in self._rodando,
                                  ultima=ultima["em"] if ultima else None,
                                  resultado=ultima["resultado"] if ultima else None))
            return saida

    def execucoes(self, limite=20):
        with self._tranca:
            return [h for h in reversed(self._historico[-limite:])]

    def salvar_regra(self, bruta, ator="operador"):
        regra = validar_regra(bruta)
        with self._tranca:
            antiga = self._regras.get(regra["id"])
            if antiga is not None and antiga.get("template"):
                raise ErroRegra("modelos não são sobrescritos: duplique e edite a cópia")
            regra["homologado"] = False      # homologar e so pela rota local, com tecnico e evidencia
            if antiga is not None:
                regra["versao"] = antiga["versao"] + 1
                regra["homologado"] = False      # mudou a regra: homologacao vale para a versao antiga
            regra["template"] = bool(antiga and antiga.get("template"))
            self._regras[regra["id"]] = regra
            self._gravar()
        self._emitir("automacao.rule.saved", regra["id"], ator=ator, payload={"versao": regra["versao"]})
        return regra

    def duplicar(self, regra_id, ator="operador"):
        with self._tranca:
            base = self._regras.get(regra_id)
            if base is None:
                raise ErroRegra("regra não encontrada")
            nova = copy.deepcopy(base)
        nova.update({"id": (regra_id + "-copia-" + uuid.uuid4().hex[:4])[:40], "nome": base["nome"] + " (cópia)",
                     "template": False, "estado": "suspensa", "versao": 1, "origem_template": regra_id,
                     "homologado": False})
        regra = validar_regra(nova)
        with self._tranca:
            self._regras[regra["id"]] = regra
            self._gravar()
        self._emitir("automacao.rule.saved", regra["id"], ator=ator, payload={"duplicada_de": regra_id})
        return regra

    def homologar(self, regra_id, valor, ator, evidencia):
        with self._tranca:
            if regra_id not in self._regras:
                raise ErroRegra("regra não encontrada")
            self._regras[regra_id]["homologado"] = bool(valor)
            self._gravar()
        self._emitir("automacao.rule.homologated", regra_id, ator=ator, payload=dict(evidencia, homologado=bool(valor)))

    def ativar(self, regra_id, ator="operador"):
        with self._tranca:
            if regra_id not in self._regras:
                raise ErroRegra("regra não encontrada")
            self._regras[regra_id]["estado"] = "ativa"
            self.kill = False
            self._gravar()
        self._emitir("automacao.enabled", regra_id, ator=ator)

    def suspender(self, regra_id, ator="operador", motivo="operador"):
        """'*' = kill switch: suspende tudo e encerra o que roda, com
        restauracao condicional."""
        alvo = []
        with self._tranca:
            if regra_id == "*":
                self.kill = True
                for r in self._regras.values():
                    r["estado"] = "suspensa"
                alvo = list(self._rodando.values())
            else:
                if regra_id not in self._regras:
                    raise ErroRegra("regra não encontrada")
                self._regras[regra_id]["estado"] = "suspensa"
                if regra_id in self._rodando:
                    alvo = [self._rodando[regra_id]]
            self._gravar()
        self._emitir("automacao.suspended", regra_id, ator=ator, payload={"motivo": motivo})
        for ex in alvo:
            self._finalizar(ex, "suspensa")

    # -- entrada de eventos ------------------------------------------------------------
    def receber(self, ev):
        """Para registro.ouvir: nunca bloqueia nem levanta."""
        tipo = str(ev.get("type") or "")
        familia = tipo.split(".", 1)[0]
        if familia in FAMILIAS_PROIBIDAS_NO_GATILHO or ev.get("origin") == "automacao":
            return
        if self._sincrono:
            self.processar(ev)
            return
        try:
            self._fila.put_nowait(ev)
        except queue.Full:
            self._descartados += 1

    def comecar(self):
        threading.Thread(target=self._laco, name="som-automacao", daemon=True).start()
        return self

    def parar(self):
        self._parar.set()

    def _laco(self):
        while not self._parar.is_set():
            try:
                ev = self._fila.get(timeout=0.25)
            except queue.Empty:
                ev = None
            try:
                if ev is not None:
                    self.processar(ev)
                self.vigiar_prazos()
            except Exception as erro:  # o motor nao pode morrer
                self._emitir("automacao.error", None, payload={"erro": str(erro)[:200]})

    # -- nucleo -------------------------------------------------------------------------
    def processar(self, ev):
        agora = self._relogio()
        # 1) fins de execucoes em curso
        with self._tranca:
            rodando = list(self._rodando.values())
        for ex in rodando:
            fim = ex.regra.get("fim") or {}
            if fim.get("gatilho") and casa(fim["gatilho"], ev):
                self._finalizar(ex, "fim", causa=ev)
        if self.kill or not self._habilitado():
            return
        # 2) gatilhos
        with self._tranca:
            candidatas = [r for r in sorted(self._regras.values(), key=lambda x: x["prioridade"])
                          if r["estado"] == "ativa" and casa(r["gatilho"], ev)]
        for regra in candidatas:
            self._tentar(regra, ev, agora)

    def _tentar(self, regra, ev, agora):
        rid = regra["id"]
        chave = (rid, ev.get("event_id"))
        with self._tranca:
            if chave in self._vistos:
                return
            self._vistos[chave] = agora
            if len(self._vistos) > 5000:
                for k in sorted(self._vistos, key=self._vistos.get)[:1000]:
                    self._vistos.pop(k, None)
            rodando = self._rodando.get(rid)
            if rodando is not None:
                # video sobreposto / mesmo gatilho de novo: renova o prazo, sem novo snapshot
                if rodando.prazo is not None:
                    rodando.prazo = agora + regra["timeout_s"]
                rodando.passos.append("gatilho repetido: prazo renovado")
                self._emitir("automacao.rule.retriggered", rid, causa=ev, correlacao=rodando.id)
                return
            ultimo = self._ultimo_disparo.get(rid)
            if ultimo is not None and (agora - ultimo) * 1000 < regra["debounce_ms"]:
                self._emitir("automacao.rule.debounced", rid, causa=ev)
                return
            fim_ultimo = self._fim_ultimo.get(rid)
            if fim_ultimo is not None and agora - fim_ultimo < regra["cooldown_s"]:
                self._emitir("automacao.rule.cooldown", rid, causa=ev)
                return
            self._ultimo_disparo[rid] = agora
        modo = self._modo()
        if NIVEL_MODO.get(modo, 0) < NIVEL_MODO.get(regra["modo"], 0):
            self._emitir("automacao.rule.skipped", rid, causa=ev, payload={"motivo": "modo atual {} abaixo do da regra {}".format(modo, regra["modo"])})
            return
        if modo == "ao_vivo" and not regra.get("homologado"):
            self._emitir("automacao.rule.skipped", rid, causa=ev, payload={"motivo": "regra não homologada para ao vivo"})
            return
        falha = self._condicoes(regra)
        if falha:
            self._emitir("automacao.condition.failed", rid, causa=ev, payload={"condicao": falha})
            return
        self._executar(regra, ev, agora)

    def _condicoes(self, regra):
        ctx = self.contexto
        for c in regra["condicoes"]:
            tipo = c["tipo"]
            try:
                if tipo == "sessao_ativa" and not _chamar(ctx, "sessao_ativa"):
                    return "sem sessão ativa"
                if tipo == "x32_fresca" and not _chamar(ctx, "x32_fresca"):
                    return "leitura da X32 desatualizada"
                if tipo == "permitido":
                    for cam in c.get("caminhos") or []:
                        if not _chamar(ctx, "permitido", cam):
                            return "sem permissão para {}".format(cam)
                if tipo == "calibrado":
                    for n in c.get("canais") or []:
                        if not _chamar(ctx, "calibrado", n):
                            return "canal {} sem calibração".format(n)
                if tipo == "momento" and _chamar(ctx, "momento") != c.get("valor"):
                    return "momento diferente de {}".format(c.get("valor"))
                if tipo == "modo" and self._modo() not in (c.get("valores") or []):
                    return "modo fora de {}".format(c.get("valores"))
                if tipo == "flag" and not _chamar(ctx, "flag", c.get("nome")):
                    return "função {} desligada".format(c.get("nome"))
            except Exception as erro:
                return "condição {} falhou: {}".format(tipo, erro)
        return None

    def _executar(self, regra, ev, agora):
        ex = Execucao(regra, ev, agora)
        recursos = set()
        for acao in regra["acoes"]:
            exe = self.executores.get(acao["tipo"])
            if exe is None:
                self._emitir("automacao.rule.failed", regra["id"], causa=ev, correlacao=ex.id,
                             payload={"motivo": "executor {} indisponível".format(acao["tipo"])})
                return
            recursos |= set(_chamar(exe, "recursos", acao) or [])
        with self._tranca:
            ocupados = [r for r in recursos if r in self._ocupados]
            if ocupados:
                self._emitir("automacao.rule.conflict", regra["id"], causa=ev, correlacao=ex.id,
                             payload={"recursos": sorted(ocupados), "motivo": "recurso em uso por outra regra"})
                return
            for r in recursos:
                self._ocupados[r] = ex.id
            ex.recursos = recursos
            self._rodando[regra["id"]] = ex
        self._emitir("automacao.rule.triggered", regra["id"], causa=ev, correlacao=ex.id,
                     payload={"versao": regra["versao"], "modo": self._modo()})
        ok_geral = True
        with ex.trava:
            for acao in regra["acoes"]:
                if ex.cancelado.is_set():
                    ok_geral = False
                    break
                exe = self.executores[acao["tipo"]]
                item = [acao, exe, None]
                ex.estados.append(item)

                def parcial(estado, item=item):
                    item[2] = estado          # o lease ja existe: quem encerrar sabe o que liberar
                ctx = {"execucao": ex.id, "regra": regra, "evento": ev, "timeout_s": regra.get("timeout_s"),
                       "cancelado": ex.cancelado, "parcial": parcial}
                try:
                    ok, estado, passos = exe.iniciar(acao, ctx)
                except Exception as erro:
                    ok, estado, passos = False, None, ["erro: {}".format(str(erro)[:120])]
                if estado is not None:
                    item[2] = estado
                ex.passos.extend(passos or [])
                self._emitir("automacao.action.result", regra["id"], correlacao=ex.id,
                             payload={"acao": acao["tipo"], "ok": ok, "passos": passos})
                if not ok:
                    ok_geral = False
                    if regra["falha"] == "parar":
                        break
            precisa_fim = bool((regra.get("fim") or {}).get("gatilho")) or bool(regra.get("timeout_s"))
            if not ok_geral:
                self._finalizar(ex, "falha")
            elif not precisa_fim:
                self._finalizar(ex, "concluida", restaurar=False)

    def vigiar_prazos(self):
        agora = self._relogio()
        with self._tranca:
            vencidas = [ex for ex in self._rodando.values() if ex.prazo is not None and agora >= ex.prazo]
        for ex in vencidas:
            self._finalizar(ex, "timeout")
        # leases revogados por intervencao humana: o executor avisa
        with self._tranca:
            rodando = list(self._rodando.values())
        for ex in rodando:
            for acao, exe, estado in ex.estados:
                if estado is not None and _chamar(exe, "revogado", estado):
                    ex.passos.append("alteração humana: automação parou de escrever")
                    self._emitir("automacao.rule.overridden", ex.regra["id"], correlacao=ex.id,
                                 payload={"acao": acao["tipo"]})
                    self._finalizar(ex, "override")
                    break

    def _finalizar(self, ex, motivo, causa=None, restaurar=None):
        with self._tranca:
            if ex.encerrada:
                return
            ex.encerrada = True
            self._rodando.pop(ex.regra["id"], None)
            for r in ex.recursos:
                if self._ocupados.get(r) == ex.id:
                    self._ocupados.pop(r, None)
            self._fim_ultimo[ex.regra["id"]] = self._relogio()
        # se uma acao ainda esta rodando (fade), manda parar e espera ela soltar
        ex.cancelado.set()
        if not ex.trava.acquire(timeout=20.0):
            ex.passos.append("ação em curso não terminou a tempo; encerrando assim mesmo")
            pegou = False
        else:
            pegou = True
        try:
            self._encerrar_acoes(ex, motivo, causa, restaurar)
        finally:
            if pegou:
                ex.trava.release()

    def _encerrar_acoes(self, ex, motivo, causa, restaurar):
        if restaurar is None:
            restaurar = bool((ex.regra.get("fim") or {}).get("restaurar", True))
        for acao, exe, estado in reversed(ex.estados):
            if estado is None:
                continue
            try:
                passos = exe.finalizar(acao, estado, motivo, restaurar) or []
            except Exception as erro:
                passos = ["falha ao encerrar: {}".format(str(erro)[:120])]
            ex.passos.extend(passos)
        ex.resultado = motivo
        self._emitir("automacao.rule.ended", ex.regra["id"], causa=causa, correlacao=ex.id,
                     payload={"motivo": motivo, "passos": ex.passos})
        with self._tranca:
            self._historico.append(ex.resumo())
            self._historico = self._historico[-200:]

    # -- simulacao -------------------------------------------------------------------------
    def simular(self, regra_id, eventos, executores, contexto, modo="ensaio", relogio=None):
        """Roda a regra num motor de areia: executores e contexto de mentira,
        eventos sinteticos (lista de (segundos, evento)). Nada real e tocado.
        Devolve as execucoes com os passos."""
        with self._tranca:
            regra = copy.deepcopy(self._regras.get(regra_id))
        if regra is None:
            raise ErroRegra("regra não encontrada")
        regra["estado"] = "ativa"
        tempo = {"t": 0.0}
        areia = Motor(_RegistroDeAreia(self.registro), executores, contexto, modo=lambda: modo,
                      relogio=relogio or (lambda: tempo["t"]), sincrono=True)
        areia._regras = {regra["id"]: regra}
        for instante, ev in eventos:
            tempo["t"] = float(instante)
            if ev is None:
                areia.vigiar_prazos()
                continue
            ev = dict(ev, event_id=ev.get("event_id") or str(uuid.uuid4()))
            areia.receber(ev)
            areia.vigiar_prazos()
        for ex in list(areia._rodando.values()):
            areia._finalizar(ex, "fim da simulação")
        self._emitir("automacao.simulated", regra_id, payload={"execucoes": len(areia._historico)}, origem="simulacao")
        return areia.execucoes()

    def _emitir(self, tipo, regra_id, causa=None, correlacao=None, payload=None, ator=None, origem="automacao"):
        if self.registro is None:
            return
        try:
            self.registro.emitir(tipo, resource="automacao/{}".format(regra_id) if regra_id else "automacao",
                                 origin=origem if ator is None else "operador_ponte", actor_id=ator,
                                 quality="simulated" if origem == "simulacao" else "derived",
                                 correlation_id=correlacao, causation_id=(causa or {}).get("event_id"),
                                 payload=payload or {})
        except Exception:
            pass


class _RegistroDeAreia:
    """Registro de simulacao: guarda os eventos numa lista, nada no banco real."""

    def __init__(self, real=None):
        self.eventos = []

    def emitir(self, tipo, **campos):
        e = dict(campos, type=tipo, origin="simulacao" if campos.get("origin") else None)
        self.eventos.append(e)
        return e


def _chamar(obj, nome, *args):
    f = getattr(obj, nome, None)
    if f is None:
        return None
    return f(*args)


# -- executores simples (os de hardware ficam no servico) ----------------------------------
class ExecutorAlerta:
    def __init__(self, alertar):
        self._alertar = alertar

    def recursos(self, acao):
        return []

    def iniciar(self, acao, ctx):
        self._alertar(acao.get("nivel", "info"), acao.get("texto", ""))
        return True, None, ["alerta: {}".format(acao.get("texto", ""))[:120]]

    def finalizar(self, acao, estado, motivo, restaurar):
        return []


class ExecutorFuncao:
    """Executor de uma funcao (preset digital, modo da luz, gravacao). A
    funcao devolve (ok, texto)."""

    def __init__(self, funcao, recurso):
        self._f = funcao
        self._recurso = recurso

    def recursos(self, acao):
        return [self._recurso]

    def iniciar(self, acao, ctx):
        ok, texto = self._f(acao)
        return ok, None, [texto]

    def finalizar(self, acao, estado, motivo, restaurar):
        return []
