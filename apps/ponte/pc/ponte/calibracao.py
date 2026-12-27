"""Calibracao assistida das cabecas moveis: a SESSAO (o que mexe na luz) e
as MEDICOES (o que foi observado). Substitui a logica da ferramenta local
`calibrar.html` (referencia do pacote v0.2), que guardava tudo no navegador e
dependia dele para devolver a cena.

SESSAO, regras que valem mais que qualquer tela:
  * so abre fora do culto, sem gravacao/transmissao no ar, com tres
    confirmacoes humanas (salao vazio, emissor unico, fora do culto);
  * guarda o QUADRO DE ANTES no servidor e o devolve em: terminar, cancelar,
    erro de envio, perda de contato (sem batimento da tela) e fim do prazo. A
    devolucao nao depende do navegador;
  * escreve os canais de pan e tilt do endereco pedido e, para a pessoa VER
    o feixe (19/12/2026), ACENDE so a cabeca em uso: obturador no valor
    "aberto" do config (nunca na faixa do estrobo) e a paleta em branco. A
    cabeca anterior volta ao que tinha. Nada de canal desconhecido; o resto do
    palco fica como esta;
  * anda em passos pequenos (passo_max por comando), dentro de uma CERCA
    conservadora; "ir para" vai em rampa, e o botao parar segura onde esta;
  * cada comando tem um id: o mesmo id de novo nao e executado outra vez;
  * para o movimento automatico ao abrir (ninguem briga pela cabeca).

MEDICOES: pares (endereco -> cabecas), volta e sentido de cada eixo, faixa
util, pontos de mira e pontos de validacao. Cada registro diz a origem
("simulado" ou "real"). `aplicar_no_modelo` transforma isso em vinculos e
calibracao geometrica no RASCUNHO do templo, com o estado certo
(simulado/medido/validado). Nada de endereco inventado: so os enderecos do
config (`grupos_de_luz`) que a pessoa associou olhando a luz.
"""

import collections
import copy
import json
import os
import threading
import time

from . import geometria_luz, mapa_luz

CERCA_PADRAO = {"pan": [108, 148], "tilt": [108, 148]}   # +-20 em volta do centro: conservadora de proposito
PASSO_MAX = 10
PRAZO_S = 20 * 60
SEM_BATIMENTO_S = 20
RAMPA_POR_S = 12.0
CONFIRMACOES = ("salao_vazio", "emissor_unico", "fora_do_culto")


class ErroCalibracao(Exception):
    pass


def _so_seguros(bruto):
    """{rel: valor} para acender a cabeca: nunca a faixa do estrobo do ST-710
    (135-239) e so canais 0-31 a partir do endereco."""
    saida = {}
    for rel, v in (bruto or {}).items():
        try:
            rel, v = int(rel), int(v)
        except (TypeError, ValueError):
            continue
        if 0 <= rel < 32 and 0 <= v <= 255 and not 135 <= v <= 239:
            saida[rel] = v
    return saida


def _limitar(v, faixa):
    return max(int(faixa[0]), min(int(faixa[1]), int(round(v))))


class Sessao:
    """Uma sessao por vez. `deps` (injetadas pelo app, trocadas nos testes):
      aplicar(canais), quadro_atual() -> {canal: valor} | None,
      parar_movimento(), bloqueio() -> texto | None, origem() -> "simulado"|"real",
      enderecos() -> [{"endereco", "pan", "tilt"}] (offsets relativos),
      anotar(titulo, ok, detalhe)."""

    def __init__(self, deps, agora=time.time, dormir=time.sleep):
        self._d = deps
        self._agora = agora
        self._dormir = dormir
        self._tranca = threading.RLock()
        self._ativa = False
        self._dados = {}
        self._vistos = collections.deque(maxlen=400)
        self._tarefa = None          # (thread, evento de parar) de rampa/balanco
        self._vigia = None
        self.ultimo_motivo = None

    # -- abrir e fechar ---------------------------------------------------------------
    def iniciar(self, confirmacoes, cerca=None):
        with self._tranca:
            if self._ativa:
                raise ErroCalibracao("já há uma calibração aberta")
            motivo = self._d["bloqueio"]()
            if motivo:
                raise ErroCalibracao(motivo)
            faltam = [c for c in CONFIRMACOES if not (confirmacoes or {}).get(c)]
            if faltam:
                raise ErroCalibracao("confirme antes: " + ", ".join(c.replace("_", " ") for c in faltam))
            antes = self._d["quadro_atual"]()
            if antes is None:
                raise ErroCalibracao("não sei o que está aceso: acenda uma cena com o teto ligado antes")
            enderecos = self._d["enderecos"]()
            if not enderecos:
                raise ErroCalibracao("o config não tem cabeças móveis (grupos_de_luz com pan e tilt)")
            cerca = self._cerca(cerca)
            self._d["parar_movimento"]()
            posicoes = {}
            for e in enderecos:
                b = int(e["endereco"])
                posicoes[str(b)] = {"pan": int(antes.get(b + int(e["pan"]), 128)), "tilt": int(antes.get(b + int(e["tilt"]), 128))}
            agora = self._agora()
            self._dados = {"id": "{:x}".format(int(agora * 1000)), "inicio": agora, "batimento": agora,
                           "antes": {int(c): int(v) for c, v in antes.items()}, "posicoes": posicoes,
                           "enderecos": {str(int(e["endereco"])): {"pan": int(e["pan"]), "tilt": int(e["tilt"]),
                                                                   "acender": _so_seguros(e.get("acender"))} for e in enderecos},
                           "acesos": [],
                           "cerca": cerca, "origem": self._d["origem"](), "ocupado": None}
            self._ativa = True
            self._vistos.clear()
            self._ligar_vigia()
        self._d["anotar"]("Calibração aberta", True, "origem: " + self._dados["origem"])
        return self.retrato()

    def _cerca(self, pedida):
        cerca = copy.deepcopy(CERCA_PADRAO)
        for eixo in ("pan", "tilt"):
            faixa = (pedida or {}).get(eixo)
            if isinstance(faixa, (list, tuple)) and len(faixa) == 2:
                lo, hi = sorted(int(x) for x in faixa)
                cerca[eixo] = [max(0, lo), min(255, hi)]
                if cerca[eixo][1] - cerca[eixo][0] < 4:
                    raise ErroCalibracao("cerca estreita demais")
        return cerca

    def terminar(self, motivo="terminada"):
        """Para tudo e DEVOLVE o quadro de antes. Pode ser chamado mais de
        uma vez (so a primeira devolve)."""
        self._parar_tarefa()
        with self._tranca:
            if not self._ativa:
                return False
            antes = dict(self._dados.get("antes") or {})
            # o que foi aceso e nao estava no quadro de antes (canal em 0) apaga
            for e in self._dados.get("acesos") or []:
                base = int(e)
                for rel in self._dados["enderecos"][e]["acender"]:
                    antes.setdefault(base + rel, 0)
            # pan/tilt mexidos que nao estavam no quadro (canal em 0) voltam a 0
            for e in self._dados.get("mexidos") or []:
                rel = self._dados["enderecos"][e]
                for eixo in ("pan", "tilt"):
                    antes.setdefault(int(e) + rel[eixo], 0)
            self._ativa = False
            self.ultimo_motivo = motivo
        ok, detalhe = True, motivo
        try:
            self._d["aplicar"](antes)
        except Exception as erro:
            ok, detalhe = False, "{}; a cena de antes NÃO voltou: {}".format(motivo, str(erro)[:80])
        self._d["anotar"]("Calibração fechada, cena de antes devolvida" if ok else "Calibração fechada", ok, detalhe)
        return ok

    def ativa(self):
        return self._ativa

    def batimento(self):
        with self._tranca:
            if self._ativa:
                self._dados["batimento"] = self._agora()
        return self.retrato()

    def vigiar(self):
        """Fecha (e devolve a cena) se a tela sumiu ou o prazo acabou."""
        with self._tranca:
            if not self._ativa:
                return None
            agora = self._agora()
            if agora - self._dados["batimento"] > SEM_BATIMENTO_S:
                motivo = "a tela parou de responder"
            elif agora - self._dados["inicio"] > PRAZO_S:
                motivo = "o prazo de {} min acabou".format(PRAZO_S // 60)
            elif self._d["bloqueio"]():
                motivo = self._d["bloqueio"]()
            else:
                return None
        self.terminar(motivo)
        return motivo

    def _ligar_vigia(self):
        if self._vigia is not None and self._vigia.is_alive():
            return

        def laco():
            while True:
                self._dormir(2.0)
                try:
                    self.vigiar()
                except Exception:
                    pass
        self._vigia = threading.Thread(target=laco, daemon=True)
        self._vigia.start()

    # -- comandos --------------------------------------------------------------------
    def _ja_visto(self, id_comando):
        if not id_comando:
            return False
        if id_comando in self._vistos:
            return True
        self._vistos.append(id_comando)
        return False

    def _escrever(self, endereco, pan, tilt):
        """Escreve SO pan e tilt do endereco. Erro de envio fecha a sessao."""
        rel = self._dados["enderecos"][endereco]
        base = int(endereco)
        try:
            self._d["aplicar"]({base + rel["pan"]: int(pan), base + rel["tilt"]: int(tilt)})
        except Exception as erro:
            self.terminar("erro ao mandar para a luz: " + str(erro)[:80])
            raise ErroCalibracao("a luz não aceitou o comando; a cena de antes foi devolvida")
        self._dados["posicoes"][endereco] = {"pan": int(pan), "tilt": int(tilt)}
        if endereco not in self._dados.setdefault("mexidos", []):
            self._dados["mexidos"].append(endereco)

    def _acender(self, enderecos):
        """Acende SO estas cabecas (ja conferidas); as acesas antes voltam ao
        que tinham. Chamado com a tranca."""
        canais, acesos = {}, self._dados["acesos"]
        for e in list(acesos):
            if e not in enderecos:
                for rel in self._dados["enderecos"][e]["acender"]:
                    canais[int(e) + rel] = int(self._dados["antes"].get(int(e) + rel, 0))
                acesos.remove(e)
        for e in enderecos:
            if e not in acesos:
                for rel, v in self._dados["enderecos"][e]["acender"].items():
                    canais[int(e) + rel] = v
                acesos.append(e)
        if not canais:
            return
        try:
            self._d["aplicar"](canais)
        except Exception as erro:
            self.terminar("erro ao mandar para a luz: " + str(erro)[:80])
            raise ErroCalibracao("a luz não aceitou o comando; a cena de antes foi devolvida")

    def escurecer(self, enderecos):
        """Apaga SO estas cabecas (os canais de acender em 0), sem mexer em
        pan/tilt. Serve para a camera ver a diferenca entre acesa e escura
        (ponte/mira_camera.py); acender() as liga de novo."""
        with self._tranca:
            enderecos = [self._conferir(e) for e in enderecos or []]
            canais = {}
            for e in enderecos:
                for rel in self._dados["enderecos"][e]["acender"]:
                    canais[int(e) + rel] = 0
                if e in self._dados["acesos"]:
                    self._dados["acesos"].remove(e)
            self._dados["batimento"] = self._agora()
            if not canais:
                return
            try:
                self._d["aplicar"](canais)
            except Exception as erro:
                self.terminar("erro ao mandar para a luz: " + str(erro)[:80])
                raise ErroCalibracao("a luz não aceitou o comando; a cena de antes foi devolvida")

    def acesos(self):
        with self._tranca:
            return list(self._dados.get("acesos") or []) if self._ativa else []

    def acender(self, enderecos):
        with self._tranca:
            self._acender([self._conferir(e) for e in enderecos or []])
            self._dados["batimento"] = self._agora()
        return self.retrato()

    def _conferir(self, endereco):
        if not self._ativa:
            raise ErroCalibracao("a calibração não está aberta")
        endereco = str(int(endereco))
        if endereco not in self._dados["enderecos"]:
            raise ErroCalibracao("endereço que não é de cabeça móvel")
        return endereco

    def mover(self, endereco, dpan=0, dtilt=0, id_comando=None):
        """Passo relativo, pequeno. Fora da cerca so se pode voltar PARA ela."""
        self._parar_tarefa()
        with self._tranca:
            endereco = self._conferir(endereco)
            if self._ja_visto(id_comando):
                return self.retrato()
            dpan, dtilt = int(dpan), int(dtilt)
            if abs(dpan) > PASSO_MAX or abs(dtilt) > PASSO_MAX:
                raise ErroCalibracao("passo grande demais (máximo {})".format(PASSO_MAX))
            self._acender([endereco])
            atual = self._dados["posicoes"][endereco]
            novo = {}
            for eixo, d in (("pan", dpan), ("tilt", dtilt)):
                lo, hi = self._dados["cerca"][eixo]
                cur = atual[eixo]
                if cur < lo:      # fora da cerca: so anda de volta para ela
                    v = min(hi, cur + d) if d > 0 else cur
                elif cur > hi:
                    v = max(lo, cur + d) if d < 0 else cur
                else:
                    v = _limitar(cur + d, (lo, hi))
                novo[eixo] = v
            self._escrever(endereco, novo["pan"], novo["tilt"])
            self._dados["batimento"] = self._agora()
        return self.retrato()

    def mover_juntos(self, enderecos, dpan=0, dtilt=0, id_comando=None):
        """O par anda junto (calibracao simples, /calibrar): a posicao sai do
        PRIMEIRO endereco e todos recebem a mesma. Mesmas regras de mover():
        passo pequeno, dentro da cerca, comando repetido nao anda de novo."""
        self._parar_tarefa()
        with self._tranca:
            enderecos = [self._conferir(e) for e in enderecos or []]
            if not enderecos:
                raise ErroCalibracao("nenhuma cabeça escolhida")
            if self._ja_visto(id_comando):
                return self.retrato()
            dpan, dtilt = int(dpan), int(dtilt)
            if abs(dpan) > PASSO_MAX or abs(dtilt) > PASSO_MAX:
                raise ErroCalibracao("passo grande demais (máximo {})".format(PASSO_MAX))
            self._acender(enderecos)
            atual = self._dados["posicoes"][enderecos[0]]
            novo = {}
            for eixo, d in (("pan", dpan), ("tilt", dtilt)):
                lo, hi = self._dados["cerca"][eixo]
                cur = atual[eixo]
                if cur < lo:
                    v = min(hi, cur + d) if d > 0 else cur
                elif cur > hi:
                    v = max(lo, cur + d) if d < 0 else cur
                else:
                    v = _limitar(cur + d, (lo, hi))
                novo[eixo] = v
            for e in enderecos:
                self._escrever(e, novo["pan"], novo["tilt"])
            self._dados["batimento"] = self._agora()
        return self.retrato()

    def ir_para(self, endereco, pan, tilt, id_comando=None):
        """Vai em RAMPA ate o ponto (dentro da cerca), numa thread que o
        botao parar interrompe."""
        with self._tranca:
            endereco = self._conferir(endereco)
            if self._ja_visto(id_comando):
                return self.retrato()
            alvo = {"pan": _limitar(pan, self._dados["cerca"]["pan"]), "tilt": _limitar(tilt, self._dados["cerca"]["tilt"])}

        def passos(parar):
            while not parar.is_set():
                with self._tranca:
                    if not self._ativa:
                        return
                    atual = self._dados["posicoes"][endereco]
                    if atual == alvo:
                        return
                    passo = max(1, int(RAMPA_POR_S / 10))
                    prox = {e: atual[e] + max(-passo, min(passo, alvo[e] - atual[e])) for e in ("pan", "tilt")}
                    self._escrever(endereco, prox["pan"], prox["tilt"])
                if parar.wait(0.1):
                    return
        self._rodar(passos, "ir para " + str(alvo))
        return self.retrato()

    def ir_juntos(self, alvos, id_comando=None):
        """Varias cabecas em RAMPA ao mesmo tempo ({endereco: (pan, tilt)}),
        todas acesas, dentro da cerca. Serve para conferir se o desenho bate:
        todas no mesmo X."""
        with self._tranca:
            destino = {}
            for e, (pan, tilt) in (alvos or {}).items():
                destino[self._conferir(e)] = {"pan": _limitar(pan, self._dados["cerca"]["pan"]),
                                              "tilt": _limitar(tilt, self._dados["cerca"]["tilt"])}
            if not destino:
                raise ErroCalibracao("nenhuma cabeça calibrada para conferir")
            if self._ja_visto(id_comando):
                return self.retrato()
            self._acender(list(destino))
            self._dados["batimento"] = self._agora()

        def passos(parar):
            while not parar.is_set():
                with self._tranca:
                    if not self._ativa:
                        return
                    faltam = False
                    passo = max(1, int(RAMPA_POR_S / 10))
                    for e, alvo in destino.items():
                        atual = self._dados["posicoes"][e]
                        if atual == alvo:
                            continue
                        faltam = True
                        prox = {k: atual[k] + max(-passo, min(passo, alvo[k] - atual[k])) for k in ("pan", "tilt")}
                        self._escrever(e, prox["pan"], prox["tilt"])
                    if not faltam:
                        return
                if parar.wait(0.1):
                    return
        self._rodar(passos, "conferir")
        return self.retrato()

    def balancar(self, endereco, id_comando=None):
        """So este endereco sobe e desce um pouco, tres vezes, e volta. Serve
        para a pessoa ver QUAIS cabecas sao dele."""
        with self._tranca:
            endereco = self._conferir(endereco)
            if self._ja_visto(id_comando):
                return self.retrato()
            centro = dict(self._dados["posicoes"][endereco])
            lo, hi = self._dados["cerca"]["tilt"]
            amp = 6

        def passos(parar):
            try:
                for _ in range(3):
                    for d in (amp, -amp):
                        with self._tranca:
                            if not self._ativa:
                                return
                            self._escrever(endereco, centro["pan"], _limitar(centro["tilt"] + d, (lo, hi)))
                        if parar.wait(0.45):
                            return
            finally:
                with self._tranca:
                    if self._ativa:
                        try:
                            self._escrever(endereco, centro["pan"], centro["tilt"])
                        except ErroCalibracao:
                            pass
        self._rodar(passos, "balançar " + endereco)
        return self.retrato()

    def parar(self):
        """Segura onde esta (interrompe rampa ou balanco)."""
        self._parar_tarefa()
        return self.retrato()

    def _rodar(self, funcao, nome):
        self._parar_tarefa()
        parar = threading.Event()

        def corpo():
            try:
                funcao(parar)
            except ErroCalibracao:
                pass
            finally:
                with self._tranca:
                    if self._dados.get("ocupado") == nome:
                        self._dados["ocupado"] = None
        t = threading.Thread(target=corpo, daemon=True)
        with self._tranca:
            self._dados["ocupado"] = nome
            self._tarefa = (t, parar)
        t.start()

    def _parar_tarefa(self):
        with self._tranca:
            tarefa, self._tarefa = self._tarefa, None
        if tarefa is not None:
            tarefa[1].set()
            if tarefa[0] is not threading.current_thread():
                tarefa[0].join(timeout=2.0)

    def esperar(self, timeout=10.0):
        """Para testes: espera a rampa/balanco acabar."""
        tarefa = self._tarefa
        if tarefa is not None:
            tarefa[0].join(timeout=timeout)

    def retrato(self):
        with self._tranca:
            if not self._ativa:
                return {"ativa": False, "ultimo_motivo": self.ultimo_motivo}
            agora = self._agora()
            d = self._dados
            return {"ativa": True, "id": d["id"], "origem": d["origem"], "posicoes": copy.deepcopy(d["posicoes"]),
                    "cerca": copy.deepcopy(d["cerca"]), "passo_max": PASSO_MAX, "ocupado": d.get("ocupado"),
                    "resta_s": int(max(0, PRAZO_S - (agora - d["inicio"]))),
                    "sem_batimento_s": SEM_BATIMENTO_S}


# -- medicoes ---------------------------------------------------------------------------

def vazio():
    return {"formato": 1, "pares": {}, "voltas": {}, "faixas": {}, "pontos": {}, "validacoes": {}, "marcas": []}


class Medicoes:
    """O arquivo das medicoes (calibracao.json, ao lado do modelo do templo).
    Pode ser retomado outro dia; exporta e importa em JSON.

    Alicerce, passo B: com `documento` (a alca "templo_calibracao" da porta da
    Base) no modo base, as medicoes vao pela Base e o arquivo vira espelho."""

    def __init__(self, caminho, agora=time.time, documento=None):
        self._caminho = caminho
        self._agora = agora
        self._documento = documento
        self._tranca = threading.Lock()

    def _na_base(self):
        return self._documento is not None and self._documento.modo() == "base"

    def _ler_bruto(self):
        if self._na_base():
            return self._documento.ler(None)
        with open(self._caminho, "r", encoding="utf-8") as arq:
            return json.load(arq)

    def ler(self):
        with self._tranca:
            try:
                dados = mapa_luz.ler_medidas(self._caminho, self._ler_bruto())
            except (OSError, ValueError):
                return vazio()
        base = vazio()
        if isinstance(dados, dict):
            for k in base:
                if isinstance(dados.get(k), type(base[k])):
                    base[k] = dados[k]
        return base

    def _gravar(self, dados):
        if self._na_base():
            try:
                self._documento.gravar(mapa_luz.carimbar(dados))
            except (ValueError, TypeError, OSError) as erro:
                # ErroDaBase e um ValueError; ErroCalibracao nao, e passa
                # inteira pelo `registrar` ate a tela.
                raise ErroCalibracao("nada foi gravado: {}".format(erro))
            return
        pasta = os.path.dirname(self._caminho)
        if pasta:
            os.makedirs(pasta, exist_ok=True)
        temp = self._caminho + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump(mapa_luz.carimbar(dados), arq, ensure_ascii=False, indent=1)
        os.replace(temp, self._caminho)

    def mudar(self, funcao):
        dados = self.ler()
        funcao(dados)
        with self._tranca:
            self._gravar(dados)
        return dados

    def registrar(self, tipo, corpo, origem):
        """tipo: par, volta, faixa, ponto, validacao, marca, apagar_ponto,
        apagar_validacao, apagar_marca, zerar."""
        corpo = corpo or {}
        em = int(self._agora())

        def f(d):
            if tipo == "zerar":
                d.clear()
                d.update(vazio())
            elif tipo == "par":
                end = str(int(corpo["endereco"]))
                cabecas = [str(c) for c in corpo.get("cabecas") or []]
                for outro, reg in d["pares"].items():
                    if outro != end and set(cabecas) & set(reg.get("cabecas") or []):
                        raise ErroCalibracao("essa cabeça já está em outro endereço ({})".format(outro))
                if not cabecas:
                    d["pares"].pop(end, None)
                else:
                    d["pares"][end] = {"cabecas": cabecas, "mesmo_lado": bool(corpo.get("mesmo_lado", True)), "origem": origem, "em": em}
            elif tipo == "volta":
                end, eixo = str(int(corpo["endereco"])), corpo["eixo"]
                if eixo not in ("pan", "tilt"):
                    raise ErroCalibracao("eixo desconhecido")
                reg = {"origem": origem, "em": em}
                if corpo.get("unidades") is not None:
                    reg["unidades"] = int(corpo["unidades"])
                if corpo.get("sem_volta_ate") is not None:
                    reg["sem_volta_ate"] = int(corpo["sem_volta_ate"])
                if corpo.get("sentido") in (1, -1):
                    reg["sentido"] = int(corpo["sentido"])
                d["voltas"].setdefault(end, {})[eixo] = reg
            elif tipo == "faixa":
                end, eixo = str(int(corpo["endereco"])), corpo["eixo"]
                lo, hi = sorted(int(x) for x in corpo["faixa"])
                d["faixas"].setdefault(end, {})[eixo] = {"faixa": [lo, hi], "origem": origem, "em": em}
            elif tipo in ("ponto", "validacao"):
                lista = d["pontos" if tipo == "ponto" else "validacoes"].setdefault(str(corpo["cabeca"]), [])
                ponto = {"x": float(corpo["x"]), "y": float(corpo["y"]), "pan": int(corpo["pan"]), "tilt": int(corpo["tilt"]),
                         "endereco": int(corpo["endereco"]), "marca": str(corpo.get("marca") or ""), "origem": origem, "em": em}
                lista[:] = [p for p in lista if not (ponto["marca"] and p.get("marca") == ponto["marca"])]
                lista.append(ponto)
            elif tipo in ("apagar_ponto", "apagar_validacao"):
                lista = d["pontos" if tipo == "apagar_ponto" else "validacoes"].get(str(corpo["cabeca"])) or []
                i = int(corpo["indice"])
                if 0 <= i < len(lista):
                    lista.pop(i)
            elif tipo == "marca":
                marca = {"id": str(corpo["id"])[:30], "nome": str(corpo.get("nome") or corpo["id"])[:40],
                         "x": round(float(corpo["x"]), 2), "y": round(float(corpo["y"]), 2), "medida": bool(corpo.get("medida"))}
                d["marcas"] = [m for m in d["marcas"] if m["id"] != marca["id"]] + [marca]
            elif tipo == "apagar_marca":
                d["marcas"] = [m for m in d["marcas"] if m["id"] != str(corpo["id"])]
            else:
                raise ErroCalibracao("medição desconhecida")
        try:
            return self.mudar(f)
        except (KeyError, TypeError, ValueError) as erro:
            raise ErroCalibracao("medição incompleta: " + str(erro)[:60])

    def importar(self, dados):
        if not isinstance(dados, dict):
            raise ErroCalibracao("arquivo inválido")
        if mapa_luz.ativo() and dados.get("mapa_dmx") != mapa_luz.VERSAO:
            raise ErroCalibracao("medidas feitas nos endereços antigos: meça de novo")
        base = vazio()
        for k in base:
            if isinstance(dados.get(k), type(base[k])):
                base[k] = dados[k]
        with self._tranca:
            self._gravar(base)
        return base


def avisos_dos_pontos(pontos, unidades_por_volta=None):
    """'Provavelmente voltas diferentes': dois pans de uma cabeca mais de meia
    volta distantes (ou mais de 90 sem a volta medida)."""
    saida = []
    for eixo in ("pan", "tilt"):
        valores = [p[eixo] for p in pontos or []]
        if len(valores) < 2:
            continue
        upv = (unidades_por_volta or {}).get(eixo)
        limite = upv / 2.0 if upv else 90
        if max(valores) - min(valores) > limite:
            saida.append("{}: valores muito distantes ({}–{}); provavelmente voltas diferentes".format(eixo, min(valores), max(valores)))
    return saida


def aplicar_no_modelo(modelo, medicoes, enderecos_cfg, tolerancia_m=0.5):
    """Medicoes -> rascunho do templo. Devolve (modelo novo, relatorio).

    * vinculo dmx-<endereco> so para endereco do config que alguem ASSOCIOU a
      cabecas; as cabecas do par ficam com o mesmo vinculo;
    * volta/sentido/faixa medidos vao para a cabeca (unidades_por_volta,
      sentido, limites); faixa so restringe, nunca alarga;
    * calibracao geometrica de cada cabeca com 2+ pontos; estado:
      simulado (algum dado simulado), medido, ou validado (2+ pontos de
      validacao reais dentro da tolerancia);
    * marcas viram elementos `marca-*` no chao."""
    m = copy.deepcopy(modelo)
    rel = []
    por_id = {e["id"]: e for e in m.get("equipamentos") or []}
    cfg = {str(int(e["endereco"])): e for e in enderecos_cfg or []}
    vinculos = {v["id"]: v for v in m.get("vinculos") or []}
    for end, par in (medicoes.get("pares") or {}).items():
        if end not in cfg:
            rel.append("endereço {} não está no config: ignorado".format(end))
            continue
        cabecas = [c for c in par.get("cabecas") or [] if c in por_id]
        if not cabecas:
            continue
        vid = "dmx-" + end
        if vid not in vinculos:
            v = {"id": vid, "adaptador": "dmx", "universo": int(cfg[end].get("universo") or 1), "endereco": int(end),
                 "nome": "Teto " + " + ".join(por_id[c].get("nome", c).replace("Teto ", "") for c in cabecas)}
            m.setdefault("vinculos", []).append(v)
            vinculos[vid] = v
        for c in cabecas:
            por_id[c]["vinculo"] = vid
            por_id[c]["mesmo_lado_do_par"] = bool(par.get("mesmo_lado", True))
        rel.append("endereço {} → {}".format(end, ", ".join(por_id[c].get("nome", c) for c in cabecas)))
    for e in por_id.values():
        v = vinculos.get(e.get("vinculo")) or {}
        end = str(v.get("endereco")) if v.get("endereco") else None
        if not end:
            continue
        voltas = (medicoes.get("voltas") or {}).get(end) or {}
        upv = {k: r["unidades"] for k, r in voltas.items() if r.get("unidades")}
        sentido = {k: r["sentido"] for k, r in voltas.items() if r.get("sentido") in (1, -1)}
        if upv:
            e["unidades_por_volta"] = upv
        if sentido:
            e["sentido"] = sentido
        faixas = (medicoes.get("faixas") or {}).get(end) or {}
        if faixas:
            lim = copy.deepcopy(e.get("limites") or {})
            for eixo, r in faixas.items():
                lo, hi = r["faixa"]
                antes = lim.get(eixo) or [0, 255]
                lim[eixo] = [max(lo, antes[0]), min(hi, antes[1])]
            e["limites"] = lim
        pontos = [p for p in (medicoes.get("pontos") or {}).get(e["id"]) or [] if str(p.get("endereco")) == end]
        if len(pontos) < 2:
            if pontos:
                rel.append("{}: só 1 ponto; precisa de 2 ou mais".format(e.get("nome")))
            continue
        try:
            cal = geometria_luz.ajustar(e, pontos, upv or None, sentido or None)
        except geometria_luz.ErroGeometria as erro:
            rel.append("{}: {}".format(e.get("nome"), erro))
            continue
        simulado = any(p.get("origem") != "real" for p in pontos)
        cal["estado"] = "simulado" if simulado else "medido"
        valid = [p for p in (medicoes.get("validacoes") or {}).get(e["id"]) or [] if str(p.get("endereco")) == end]
        if valid:
            conf = geometria_luz.validar_pontos(e, cal, valid, tolerancia_m)
            cal["validacao"] = conf
            if conf["ok"] and not simulado and all(p.get("origem") == "real" for p in valid):
                cal["estado"] = "validado"
        avis = avisos_dos_pontos(pontos, upv)
        if avis:
            cal["avisos"] = avis
        if e.get("posicao_estimada"):
            cal.setdefault("avisos", []).append("posição da cabeça estimada: meça para a mira ficar certa")
        e["calibracao"] = cal
        e.pop("calibracao_pendente", None)
        rel.append("{}: {} ({} pontos, erro {})".format(e.get("nome"), cal["estado"], len(pontos), cal["erro_max"]))
    elementos = [el for el in m.get("elementos") or [] if not str(el.get("id", "")).startswith("marca-")]
    for mk in medicoes.get("marcas") or []:
        elementos.append({"id": ("marca-" + mk["id"])[:40], "tipo": "outro", "nome": "Marca: " + mk["nome"], "x": mk["x"] - 0.15,
                          "y": mk["y"] - 0.15, "z": 0, "largura": 0.3, "profundidade": 0.3, "altura": 0, "marca": True,
                          "medida": bool(mk.get("medida"))})
    m["elementos"] = elementos
    return m, rel
