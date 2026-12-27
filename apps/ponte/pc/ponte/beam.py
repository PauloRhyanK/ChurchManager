"""O beam HB 230 7R (moving head emprestado para o teatro), canais 209 a 228
(modo 20CH, catalogo v3 de 16/12/2026).

DUAS METADES, como o resto da luz:

  Controle    roda no PC principal. Guarda o que a pessoa quer (posicao, cor,
              gobo, movimento), as posicoes e os efeitos salvos e a area
              liberada, e diz isso no /api/luz/quadro na chave "beam".
  MotorBeam   roda em quem ALCANCA a luz (o PC do som). Calcula os 20 canais a
              cada quadro: anda sem tranco, fecha antes de trocar de lugar e
              nunca sai da area liberada.

O QUE NAO EXISTE AQUI, DE PROPOSITO: estrobo, reset, macro e ligar/desligar a
lampada. Nao e que sejam recusados: nao ha como pedir. E os canais 209-228
que chegam por qualquer outro caminho (cena, mesa por canal, rede) sao
DESCARTADOS em proteger(), chamado pelos tres drivers de luz. Entre 26 e 100
no canal 224 a lampada apaga e nao religa quente.

Tabela de canais: manual do aparelho (modo Extend, 20CH; os 16 primeiros sao iguais ao Simple). Conferidos no
aparelho em 16/12/2026: obturador 105 abre, os dois dimmers juntos, pan e tilt.
Cor, gobo, prisma, frost e os canais finos vem do manual.
"""

import collections
import copy
import json
import math
import os
import re
import threading
import time
import uuid

from . import doc_na_memoria, linha_tempo

BASE = 209
CANAIS = 20            # os 4 ultimos sao velocidades: 0 = rapido, quem dosa e este motor
CORES = 14
GOBOS = 17
COR, OBTURADOR, DIMMER, GOBO, PRISMA, PRISMA_GIRO, _NULO, FROST, DIMMER2, PAN, PAN_FINO, TILT, TILT_FINO = range(13)
ABERTO = 105            # 104-107 = aberto. Fora disso ha estrobo: so 0 e 105 saem daqui
# FOCO (19/12/2026): o feixe saia desfocado. O manual nao foi conferido e o
# foco e um destes dois canais: o 7o (215, hoje sem uso) ou o 9o (217, que
# recebia o mesmo valor do dimmer). A pessoa escolhe olhando o aparelho; o
# escolhido recebe so o valor do foco. Nenhum dos dois e reset, lampada,
# macro ou estrobo.
FOCO_CANDIDATOS = (_NULO, DIMMER2)


def ler_foco(bruto):
    """{"indice": 6|8, "valor": 0-255} ou None (sem ajuste de foco)."""
    if not isinstance(bruto, dict):
        return None
    try:
        indice, valor = int(bruto.get("indice")), int(bruto.get("valor"))
    except (TypeError, ValueError):
        return None
    if indice not in FOCO_CANDIDATOS:
        return None
    return {"indice": indice, "valor": max(0, min(255, valor))}

MOVIMENTOS = ("parado", "circulo", "pendulo", "entre", "trajeto")
GOBO_MODOS = ("fixo", "tremendo", "roda")
PRISMAS = ("sem", "parado", "girando")
FORCA_DE_MIRA = 30      # % da mira ao marcar area e zonas (19/12/2026: em 10% parecia apagado)
FORCA_DE_MIRA_MAX = 60  # a tela escolhe 10, 30 ou 60; nunca passa disto
PRAZO_DA_MIRA = 8.0     # s sem noticia da tela: a mira fecha sozinha

VEL_ABERTO = 45.0       # unidades DMX por segundo com o feixe aberto
VEL_FECHADO = 85.0      # quanto a cabeca anda no escuro (o curso todo em ~3 s)
ASSENTAR = 0.35         # s de folga depois de chegar, antes de abrir
FECHAR = 0.12           # s para o obturador fechar antes de a cabeca andar
SALTO = 5.0             # unidades: acima disso a troca e no escuro
GRAUS_PAN = 540.0 / 255.0
GRAUS_TILT = 270.0 / 255.0
GRAUS_MAX = 45.0        # raio do movimento com tamanho 100%

# ZONAS ESCURAS (19/12/2026). No lugar da caixa fixa: o feixe anda os 540
# graus de pan, e o tilt so de um lado da vertical (assim cada direcao tem um
# valor so e nada escapa pela outra volta). Aberto, ele NUNCA fica numa zona
# escura: entrando nela, o obturador fecha e a cabeca segue no escuro;
# saindo, reabre. A cabeca fisica atrasa um pouco em relacao ao que se manda,
# entao vale o caminho dos ultimos ATRASO segundos e um pouco a frente.
VOLTA_PAN = 255.0 * 360.0 / 540.0      # 170 unidades = uma volta
MARGEM = 4.0                            # unidades de folga em volta de cada zona
ATRASO = 0.5
ANTECIPA = 0.3
ZONAS = {"vertical": ("cima",), "plateia": ("esquerda", "direita", "cabecas"),
         "telao": ("canto1", "canto2"), "camera": ("canto1", "canto2")}
OPCIONAIS = ("telao", "camera")

# config `beam: {canais_livres: true}` devolve os canais 209-228 a mesa, para
# o dia em que o beam for embora e outro aparelho ocupar esses enderecos.
_livres = {"valor": False}


def configurar(conf):
    _livres["valor"] = bool((conf or {}).get("canais_livres"))


def usar_endereco(base, canais):
    """Muda o endereco e o numero de canais do beam (o cadastro de aparelhos).
    usar_endereco(209, 20) e o padrao. Fora de 1..512 levanta ValueError."""
    global BASE, CANAIS
    if not all(isinstance(x, int) and not isinstance(x, bool) for x in (base, canais)) \
            or canais <= TILT_FINO or base < 1 or base + canais - 1 > 512:
        raise ValueError("endereço do beam inválido: {} com {} canais".format(base, canais))
    BASE, CANAIS = base, canais


def e_do_beam(canal):
    return not _livres["valor"] and BASE <= canal < BASE + CANAIS


def proteger(canais):
    """Zera os canais do beam num {canal: valor}: so o MotorBeam escreve neles."""
    return {c: (0 if e_do_beam(c) else v) for c, v in canais.items()}


class ErroBeam(Exception):
    pass


def _num(v, menor, maior, padrao):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return padrao
    return max(menor, min(maior, n)) if math.isfinite(n) else padrao


def _ponto(p):
    if not isinstance(p, dict) or _num(p.get("pan"), 0, 255, None) is None or _num(p.get("tilt"), 0, 255, None) is None:
        return None
    return {"pan": round(_num(p["pan"], 0, 255, 0), 3), "tilt": round(_num(p["tilt"], 0, 255, 0), 3)}


def ler_area(a):
    """{pan: [menor, maior], tilt: [menor, maior]} ou None."""
    try:
        pan, tilt = sorted(float(x) for x in a["pan"]), sorted(float(x) for x in a["tilt"])
    except (TypeError, ValueError, KeyError):
        return None
    if len(pan) != 2 or len(tilt) != 2 or not all(math.isfinite(x) and 0 <= x <= 255 for x in pan + tilt):
        return None
    if pan[1] - pan[0] < 2 or tilt[1] - tilt[0] < 2:
        return None
    return {"pan": pan, "tilt": tilt}


def na_area(p, area):
    return {"pan": max(area["pan"][0], min(area["pan"][1], p["pan"])),
            "tilt": max(area["tilt"][0], min(area["tilt"][1], p["tilt"]))}


def dentro(p, area, folga=0.01):
    return all(area[k][0] - folga <= p[k] <= area[k][1] + folga for k in ("pan", "tilt"))


def _ponto_zona(p):
    q = _ponto(p)
    return None if q is None else {"pan": round(q["pan"], 1), "tilt": round(q["tilt"], 1)}


def _arco(a, b, contendo=None):
    """[inicio, largura] do arco de pan entre a e b (modulo uma volta): o que
    contem `contendo`, ou o mais curto."""
    w = (b - a) % VOLTA_PAN
    if contendo is not None:
        dentro = (contendo - a) % VOLTA_PAN <= w
        inicio, largura = (a, w) if dentro else (b, VOLTA_PAN - w)
    else:
        inicio, largura = (a, w) if w <= VOLTA_PAN / 2 else (b, VOLTA_PAN - w)
    return [round((inicio - MARGEM) % VOLTA_PAN, 2), round(largura + 2 * MARGEM, 2)]


def montar_zonas(marcas):
    """As marcas da tela -> {vertical, lado, caixas}. ErroBeam se faltar algo."""
    m = marcas if isinstance(marcas, dict) else {}
    pega = lambda z, k: _ponto_zona((m.get(z) or {}).get(k))
    cima = pega("vertical", "cima")
    if cima is None:
        raise ErroBeam("marque antes o feixe reto para cima")
    pl = {k: pega("plateia", k) for k in ZONAS["plateia"]}
    if None in pl.values():
        raise ErroBeam("marque as três bordas da plateia")
    tv = cima["tilt"]
    lado = 1 if pl["cabecas"]["tilt"] > tv else -1
    if abs(pl["cabecas"]["tilt"] - tv) < 3:
        raise ErroBeam("as cabeças ficaram retas para cima: marque de novo")

    def do_lado(p):
        # O mesmo ponto pelo outro lado da vertical: meia volta de pan.
        if (p["tilt"] - tv) * lado < 0:
            return {"pan": p["pan"] + VOLTA_PAN / 2, "tilt": 2 * tv - p["tilt"]}
        return p
    pl = {k: do_lado(v) for k, v in pl.items()}
    fim = 255.0 if lado > 0 else 0.0
    caixas = [{"nome": "plateia", "pan": _arco(pl["esquerda"]["pan"], pl["direita"]["pan"], pl["cabecas"]["pan"]),
               "tilt": sorted([round(pl["cabecas"]["tilt"] - lado * MARGEM, 2), fim])}]
    for nome in OPCIONAIS:
        cantos = [pega(nome, k) for k in ZONAS[nome]]
        if None in cantos:
            continue
        c1, c2 = (do_lado(c) for c in cantos)
        caixas.append({"nome": nome, "pan": _arco(c1["pan"], c2["pan"]),
                       "tilt": [round(max(0.0, min(c1["tilt"], c2["tilt"]) - MARGEM), 2), round(min(255.0, max(c1["tilt"], c2["tilt"]) + MARGEM), 2)]})
    return {"vertical": round(tv, 2), "lado": lado, "caixas": caixas}


def ler_zonas(z):
    """As zonas que chegam pelo fio, conferidas de novo. None = sem zonas."""
    try:
        tv, lado = float(z["vertical"]), int(z["lado"])
        caixas = [{"nome": str(c["nome"]), "pan": [float(c["pan"][0]), float(c["pan"][1])],
                   "tilt": sorted([float(c["tilt"][0]), float(c["tilt"][1])])} for c in z["caixas"]][:6]
    except (TypeError, ValueError, KeyError, IndexError):
        return None
    numeros = [tv] + [x for c in caixas for x in c["pan"] + c["tilt"]]
    if lado not in (-1, 1) or not 0 <= tv <= 255 or not all(math.isfinite(x) for x in numeros):
        return None
    if not any(c["nome"] == "plateia" for c in caixas):
        return None
    return {"vertical": tv, "lado": lado, "caixas": caixas}


def na_zona(p, zonas):
    """O nome da zona escura onde o feixe estaria em p, ou None."""
    for c in zonas["caixas"]:
        if (p["pan"] - c["pan"][0]) % VOLTA_PAN <= c["pan"][1] and c["tilt"][0] <= p["tilt"] <= c["tilt"][1]:
            return c["nome"]
    return None


def no_lado(p, zonas):
    """O tilt fica do lado de la da vertical (o das marcas)."""
    tv = zonas["vertical"]
    tilt = max(tv, p["tilt"]) if zonas["lado"] > 0 else min(tv, p["tilt"])
    return {"pan": p["pan"], "tilt": tilt}


def ler_trajeto(t):
    """{fim, pontos: [{pan, tilt, tempo, pausa}]} limpo, ou None."""
    if not isinstance(t, dict) or not isinstance(t.get("pontos"), list):
        return None
    pts = [p for p in t["pontos"] if _ponto(p)][:linha_tempo.PONTOS_MAX]
    if len(pts) < 2:
        return None
    tp = linha_tempo.tempos(pts)
    return {"fim": t.get("fim") if t.get("fim") in linha_tempo.FINS else "repetir",
            "pontos": [dict(_ponto(p), tempo=round(a, 1), pausa=round(b, 1)) for p, (a, b) in zip(pts, tp)]}


PADRAO = {"pan": 128.0, "tilt": 128.0, "forca": 80, "cor": 0, "cor_gira": False, "gobo": 0, "gobo_modo": "fixo",
          "prisma": "sem", "frost": False, "mov": "parado", "tamanho": 40, "velocidade": 30, "de": None, "ate": None,
          "trajeto": None}


def normalizar(bruto, partir=None):
    """Um estado so com o que se entende, dentro das faixas. Vale para a tela,
    para o efeito salvo e para o que chega pela rede."""
    e = dict(PADRAO, **(partir or {}))
    b = bruto if isinstance(bruto, dict) else {}
    for k, menor, maior in (("pan", 0, 255), ("tilt", 0, 255), ("forca", 0, 100), ("tamanho", 0, 100), ("velocidade", 0, 100)):
        if k in b:
            e[k] = round(_num(b[k], menor, maior, e[k]), 3)
    for k, maior in (("cor", CORES), ("gobo", GOBOS)):
        if k in b:
            e[k] = int(_num(b[k], 0, maior, e[k]))
    for k in ("cor_gira", "frost"):
        if k in b:
            e[k] = b[k] is True
    for k, opcoes in (("gobo_modo", GOBO_MODOS), ("prisma", PRISMAS), ("mov", MOVIMENTOS)):
        if b.get(k) in opcoes:
            e[k] = b[k]
    for k in ("de", "ate"):
        if k in b:
            e[k] = _ponto(b[k])
    if "trajeto" in b:
        e["trajeto"] = ler_trajeto(b["trajeto"])
    if e["mov"] == "trajeto" and e["trajeto"] is None:
        e["mov"] = "parado"
    return {k: e[k] for k in PADRAO}


def canais_do_efeito(e):
    """Os canais que nao dependem do tempo: cor, gobo, prisma e frost."""
    s = [0] * CANAIS
    s[COR] = 165 if e["cor_gira"] else 10 * e["cor"] + 2
    if e["gobo_modo"] == "roda":
        s[GOBO] = 100
    elif e["gobo"] == 0:
        s[GOBO] = 2
    elif e["gobo_modo"] == "tremendo":
        s[GOBO] = 171 + 5 * (e["gobo"] - 1) + 2
    else:
        s[GOBO] = 5 * e["gobo"] + 2
    if e["prisma"] != "sem":
        s[PRISMA] = 200
        s[PRISMA_GIRO] = 150 if e["prisma"] == "girando" else 0
    if e["frost"]:
        s[FROST] = 200
    return s


class MotorBeam:
    """Os 20 canais, quadro a quadro. Sem thread propria: quem chama e o
    driver de luz ao enviar, igual ao motor de movimento."""

    def __init__(self, relogio=time.monotonic):
        self._t = relogio
        self._tranca = threading.Lock()
        self._d = None              # o pedido atual (ver Controle.para_o_fio)
        self._pos = None            # onde a cabeca esta; None = nao se sabe
        self._abre_em = None        # instante em que pode abrir (troca no escuro)
        self._anda_em = None        # instante em que a cabeca pode sair
        self._troca = None
        self._fase = 0.0
        self._amp = 0.0             # o movimento cresce de 0 a 1: sem tranco
        self._antes = None
        self._saida = [0] * CANAIS
        self._mira_ate = 0.0
        self._fim = None            # desligando: fecha e so depois zera
        self._decorrido = 0.0       # tempo dentro do movimento por pontos
        self._rastro = collections.deque()   # (instante, posicao) dos ultimos ATRASO s

    def definir(self, pedido):
        """O pedido do Controle, ou None (beam desligado). Pode repetir."""
        with self._tranca:
            agora = self._t()
            if not isinstance(pedido, dict) or not isinstance(pedido.get("estado"), dict):
                if self._d is not None:
                    self._d, self._fim = None, agora + 1.0
                return
            d = {"estado": normalizar(pedido["estado"]), "aberto": pedido.get("aberto") is True,
                 "area": ler_area(pedido.get("area")), "mirar": pedido.get("mirar") is True,
                 "troca": pedido.get("troca"), "zonas": ler_zonas(pedido.get("zonas")),
                 "foco": ler_foco(pedido.get("foco"))}
            if d["mirar"]:
                self._mira_ate = agora + PRAZO_DA_MIRA
                d["estado"]["mov"] = "parado"
                d["estado"]["forca"] = min(d["estado"]["forca"], FORCA_DE_MIRA_MAX)
            if self._d is None:
                self._pos = None if self._fim is None else self._pos
                self._fim = None
                if self._pos is None:
                    self._escuro(agora)
            elif (d["estado"]["mov"] != self._d["estado"]["mov"] or d["estado"]["trajeto"] != self._d["estado"]["trajeto"]
                  or (d["estado"]["mov"] == "trajeto" and d["troca"] != self._d["troca"])):
                self._fase = self._amp = self._decorrido = 0.0
            self._d = d

    def ativo(self):
        with self._tranca:
            return self._d is not None or self._fim is not None

    def _escuro(self, agora):
        """Comeca uma troca com o feixe fechado."""
        self._anda_em = agora + FECHAR
        self._abre_em = None

    def _alvo(self, e, dt):
        centro = {"pan": e["pan"], "tilt": e["tilt"]}
        if e["mov"] == "parado":
            return centro
        if e["mov"] == "trajeto":
            self._decorrido += dt
            pts = e["trajeto"]["pontos"]
            de, ate, k = linha_tempo.onde(linha_tempo.tempos(pts), e["trajeto"]["fim"], self._decorrido, do_inicio=False)
            de = ate if de < 0 else de
            return {c: linha_tempo.misturar(pts[de][c], pts[ate][c], k) for c in ("pan", "tilt")}
        self._amp = min(1.0, self._amp + dt / 2.0)
        periodo = 16.0 - 12.5 * e["velocidade"] / 100.0
        self._fase = (self._fase + dt / periodo) % 1.0
        w = 2 * math.pi * self._fase
        if e["mov"] == "entre" and e["de"] and e["ate"]:
            k = (1 - math.cos(w)) / 2
            return {c: e["de"][c] + (e["ate"][c] - e["de"][c]) * k for c in ("pan", "tilt")}
        graus = GRAUS_MAX * e["tamanho"] / 100.0 * self._amp
        if e["mov"] == "circulo":
            return {"pan": centro["pan"] + graus / GRAUS_PAN * math.cos(w), "tilt": centro["tilt"] + graus / GRAUS_TILT * math.sin(w)}
        if e["mov"] == "pendulo":
            return {"pan": centro["pan"] + graus / GRAUS_PAN * math.sin(w), "tilt": centro["tilt"]}
        return centro

    def _andar(self, alvo, passo):
        dp, dt = alvo["pan"] - self._pos["pan"], alvo["tilt"] - self._pos["tilt"]
        dist = math.hypot(dp, dt)
        if dist <= passo or dist == 0:
            self._pos = dict(alvo)
            return 0.0
        self._pos = {"pan": self._pos["pan"] + dp * passo / dist, "tilt": self._pos["tilt"] + dt * passo / dist}
        return dist - passo

    def canais(self):
        """Os 20 valores deste instante."""
        with self._tranca:
            agora = self._t()
            dt = 0.0 if self._antes is None else max(0.0, min(0.2, agora - self._antes))
            self._antes = agora
            if self._d is None:
                if self._fim is not None and agora >= self._fim:
                    self._fim, self._pos, self._saida = None, None, [0] * CANAIS
                for c in (OBTURADOR, DIMMER, DIMMER2):
                    self._saida[c] = 0
                return list(self._saida)
            d, e = self._d, self._d["estado"]
            mirando = d["mirar"] and agora < self._mira_ate
            livre = d["zonas"] is not None and not d["mirar"]      # zonas escuras no lugar da caixa
            pode_abrir = d["aberto"] and (mirando or ((d["area"] is not None or livre) and not d["mirar"]))
            no_escuro = self._anda_em is not None or self._abre_em is not None

            # o lugar para onde ir, sempre dentro da area (menos ao marca-la)
            congelado = no_escuro and e["mov"] != "parado"
            alvo = self._alvo(e, 0.0 if congelado else dt)
            if livre:
                alvo = no_lado(alvo, d["zonas"])
            elif d["area"] is not None and not d["mirar"]:
                alvo = na_area(alvo, d["area"])

            # trocar de lugar (cena, efeito, posicao salva) e no escuro
            longe = self._pos is None or math.hypot(alvo["pan"] - self._pos["pan"], alvo["tilt"] - self._pos["tilt"]) > SALTO
            fora = (self._pos is not None and d["area"] is not None and not d["mirar"] and not livre
                    and not dentro(self._pos, d["area"]))
            if d["troca"] != self._troca:
                self._troca = d["troca"]
                if longe:
                    self._escuro(agora)
            elif fora and not no_escuro:
                self._escuro(agora)

            if self._anda_em is not None:
                if agora >= self._anda_em:
                    # A cabeca nao conta onde esta: o tempo do caminho e calculado.
                    dist = 255.0 if self._pos is None else math.hypot(alvo["pan"] - self._pos["pan"], alvo["tilt"] - self._pos["tilt"])
                    self._pos = dict(alvo)
                    self._anda_em, self._abre_em = None, agora + dist / VEL_FECHADO + ASSENTAR
            elif self._abre_em is not None:
                self._pos = dict(alvo)
                if agora >= self._abre_em:
                    self._abre_em = None
            elif pode_abrir:
                self._andar(alvo, VEL_ABERTO * dt)
            elif longe:
                self._escuro(agora)      # fechado e mudou de lugar: ao abrir, ja chegou
            else:
                self._pos = dict(alvo)
            aberto = pode_abrir and self._anda_em is None and self._abre_em is None
            if self._anda_em is not None or self._abre_em is not None:
                self._rastro.clear()            # andou no escuro: o caminho de antes nao vale
            elif self._pos is not None:
                self._rastro.append((agora, dict(self._pos)))
            while self._rastro and agora - self._rastro[0][0] > ATRASO:
                self._rastro.popleft()
            if aberto and livre and self._perto_de_zona(alvo, d["zonas"]):
                aberto = False

            s = canais_do_efeito(e)
            if aberto:
                # Os dois dimmers levam o mesmo valor: ainda nao se sabe qual e
                # o mestre, e assim a forca nunca passa do pedido.
                s[OBTURADOR] = ABERTO
                s[DIMMER] = s[DIMMER2] = int(round(255 * e["forca"] / 100.0))
            if d.get("foco"):
                # o canal escolhido como foco leva so o foco (aberto ou fechado)
                s[d["foco"]["indice"]] = d["foco"]["valor"]
            pos = self._pos if self._pos is not None else {"pan": self._saida[PAN], "tilt": self._saida[TILT]}
            for eixo, grosso, fino in (("pan", PAN, PAN_FINO), ("tilt", TILT, TILT_FINO)):
                v = max(0, min(65535, int(round(pos[eixo] * 256))))
                s[grosso], s[fino] = v >> 8, v & 255
            self._saida = s
            return list(s)

    def _perto_de_zona(self, alvo, zonas):
        """A cabeca esta, esteve ha pouco ou vai estar ja numa zona escura?"""
        if self._pos is None:
            return True
        pontos = [p for _, p in self._rastro] + [self._pos]
        dp, dt = alvo["pan"] - self._pos["pan"], alvo["tilt"] - self._pos["tilt"]
        dist = math.hypot(dp, dt)
        if dist > 0:
            passo = min(dist, VEL_ABERTO * ANTECIPA)
            for f in (0.5, 1.0):
                pontos.append({"pan": self._pos["pan"] + dp / dist * passo * f, "tilt": self._pos["tilt"] + dt / dist * passo * f})
        return any(na_zona(p, zonas) for p in pontos)

    def retrato(self):
        with self._tranca:
            return {"pos": dict(self._pos) if self._pos else None, "aberto": self._saida[OBTURADOR] == ABERTO,
                    "trocando": self._anda_em is not None or self._abre_em is not None}


class Saida:
    """O `modulador` dos drivers de luz: o motor de movimento de sempre e,
    por ultimo, o beam. Quem usa so o movimento continua vendo o movimento."""

    def __init__(self, movimento, beam):
        self._movimento, self._beam = movimento, beam

    def ativo(self):
        return self._beam.ativo() or (self._movimento is not None and self._movimento.ativo())

    def aplicar(self, quadro, t):
        if self._movimento is not None and self._movimento.ativo():
            quadro = self._movimento.aplicar(quadro, t)
        if self._beam.ativo():
            base, n = BASE, CANAIS
            # Exatamente n bytes: o quadro nunca muda de tamanho, nem se o
            # beam mudou de modo com o motor ja andando.
            valores = list(self._beam.canais())[:n]
            quadro[base - 1:base - 1 + n] = bytes(valores + [0] * (n - len(valores)))
        return quadro

    def canais_de_cabeca(self):
        return self._movimento.canais_de_cabeca() if self._movimento is not None else []


_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
CONFERENCIA = ("abrir", "girar", "fino", "cores", "gobos", "prisma", "frost")
FORMAS = 17             # desenhos que a tela oferece para dar nome a um gobo


def _forca_da_mira(forca):
    try:
        return max(5, min(FORCA_DE_MIRA_MAX, int(forca)))
    except (TypeError, ValueError):
        return FORCA_DE_MIRA


class Controle:
    """O que a pessoa quer do beam, e o que ela salvou. So no principal."""

    def __init__(self, caminho, motor=None, relogio=time.monotonic, documento=None):
        """`documento`: a alca do documento "beam" na porta da Base (Alicerce,
        passo B). Com ela, le e grava pela porta e recarrega quando a Base
        muda o beam por outro caminho; sem ela, o arquivo `caminho`."""
        self._caminho, self._motor, self._t = caminho, motor, relogio
        self._documento = documento
        self._tranca = threading.RLock()
        self._mira_ate = 0.0
        self._mexido = -100.0
        self._sinal = 0
        # Comeca diferente a cada partida: depois de religar a Ponte, a
        # primeira posicao conta como troca no PC do som.
        self._troca = int(time.time()) % 1000000
        self.aberto = False
        self.efeito = None
        self.d = {}
        self.zonas = None
        self._visto = None
        self._carregar(self._ler())
        self._avisar()
        if documento is not None:
            doc_na_memoria.inscrever(documento, self)

    def _ler(self):
        """O que esta salvo: pela alca ou pelo arquivo. None sem nada."""
        if self._documento is not None:
            return self._documento.ler()
        try:
            with open(self._caminho, encoding="utf-8") as arq:
                return json.load(arq)
        except (OSError, ValueError):
            return None

    def _carregar(self, lido, manter_estado=False):
        """Monta o que foi salvo como na partida. `manter_estado`: a mudanca
        veio de fora (desfazer, gravacao recusada): o feixe no ar fica onde esta."""
        d = {"ligado": False, "area": None, "lados": None, "posicoes": [], "efeitos": [],
             "cores": {}, "gobos": {}, "conferencia": {}, "estado": dict(PADRAO), "marcas_zonas": {}, "foco": {}}
        if isinstance(lido, dict):
            d.update({k: v for k, v in lido.items() if k in d and isinstance(v, type(d[k])) or k in ("area", "lados")})
        if manter_estado and self.d.get("estado"):
            d["estado"] = self.d["estado"]
        self.d = d
        self._visto = doc_na_memoria.assinatura(lido)
        self._ler_lados(self.d["lados"])
        try:
            self.zonas = montar_zonas(self.d["marcas_zonas"])
        except ErroBeam:
            self.zonas = None
        self.d["estado"] = normalizar(self.d["estado"])
        self.d["efeitos"] = [dict(x, estado=normalizar(x.get("estado"))) for x in self.d["efeitos"]
                             if isinstance(x, dict) and x.get("id") and x.get("nome")]
        self.d["posicoes"] = [x for x in self.d["posicoes"] if isinstance(x, dict) and x.get("id") and x.get("nome") and _ponto(x)]

    def _de_fora(self):
        """A Base mudou o beam por outro caminho (desfazer, copia, edicao a
        mao)."""
        with self._tranca:
            lido = self._documento.ler()
            if doc_na_memoria.assinatura(lido) == self._visto:
                return      # a propria gravacao voltando pela Base
            self._valer(lido)

    def _valer(self, lido):
        """Vale o que foi salvo, como na partida, menos o feixe no ar, que
        fica onde esta. O motor fica sabendo."""
        self._carregar(lido, manter_estado=True)
        if not self.d["ligado"]:
            self.aberto, self._mira_ate, self.efeito = False, 0.0, None
        self._avisar()

    def _ler_lados(self, lados):
        """Os lados como a PESSOA os marcou, olhando para o palco. Dai saem a
        area (menor e maior) e para que lado cada eixo cresce na tela."""
        try:
            lados = {k: float(lados[k]) for k in ("esquerda", "direita", "alto", "baixo")}
            area = ler_area({"pan": [lados["esquerda"], lados["direita"]], "tilt": [lados["alto"], lados["baixo"]]})
        except (TypeError, ValueError, KeyError):
            area = None
        self.d["lados"], self.d["area"] = (lados, area) if area else (None, None)
        return area

    # -- saida ----------------------------------------------------------------
    def mirando(self):
        return self._t() < self._mira_ate

    def para_o_fio(self):
        """O que vai no /api/luz/quadro. None = desligado."""
        with self._tranca:
            if not self.d["ligado"]:
                return None
            mirar = self._mira_ate > 0
            pronto = self.d["area"] is not None or self.zonas is not None
            fio = {"estado": copy.deepcopy(self.d["estado"]), "area": copy.deepcopy(self.d["area"]), "troca": self._troca,
                   "mirar": mirar, "aberto": self.aberto and (self.mirando() if mirar else pronto),
                   "agil": self._t() - self._mexido < 10.0}
            if self.zonas is not None:
                fio["zonas"] = copy.deepcopy(self.zonas)
            foco = ler_foco(self.d.get("foco"))
            if foco:
                fio["foco"] = foco
            return fio

    def pronto(self):
        """Ha area ou zonas escuras: o feixe pode abrir."""
        return self.d["area"] is not None or self.zonas is not None

    def _avisar(self):
        if self._motor is not None:
            self._motor.definir(self.para_o_fio())

    def _gravar(self):
        if self._documento is not None:
            dados = copy.deepcopy(self.d)
            # Antes de gravar: o aviso da propria gravacao chega durante ela.
            self._visto = doc_na_memoria.assinatura(dados)
            doc_na_memoria.gravar(self._documento, dados, lambda: self._valer(self._documento.ler()))
            return
        tmp = self._caminho + ".tmp"
        with open(tmp, "w", encoding="utf-8") as arq:
            json.dump(self.d, arq, ensure_ascii=False)
        os.replace(tmp, self._caminho)

    def _exigir(self, area=True):
        if not self.d["ligado"]:
            raise ErroBeam("o beam está desligado: ligue em Beam › Configurar")
        if area and not self.pronto():
            raise ErroBeam("marque antes as zonas escuras, com o salão vazio")

    def _por(self, mudancas, escuro):
        self.d["estado"] = normalizar(mudancas, self.d["estado"])
        if self.zonas is not None and not self.mirando():
            self.d["estado"].update(no_lado(self.d["estado"], self.zonas))
        elif self.d["area"] is not None and not self.mirando():
            self.d["estado"].update(na_area(self.d["estado"], self.d["area"]))
        self._mexido = self._t()
        if escuro:
            self._troca += 1

    # -- pedidos da tela ------------------------------------------------------
    def ligar(self, ligar):
        with self._tranca:
            if ligar and _livres["valor"]:
                raise ErroBeam("os canais {} a {} estão com outro aparelho (beam.canais_livres no config)".format(
                    BASE, BASE + CANAIS - 1))
            self.d["ligado"] = bool(ligar)
            self.aberto, self._mira_ate, self.efeito = False, 0.0, None
            self._gravar()
            self._avisar()

    def mudar(self, mudancas, aberto=None, escuro=False):
        with self._tranca:
            self._exigir(area=aberto is True)
            if self._mira_ate > 0:
                self.sair_da_mira()
            if mudancas:
                self._por(mudancas, escuro)
                self.efeito = None
            if aberto is not None:
                self.aberto = bool(aberto)
            self._avisar()

    def fechar(self):
        with self._tranca:
            self.aberto, self._mira_ate, self.efeito = False, 0.0, None
            self._avisar()

    def parar_movimento(self):
        with self._tranca:
            if self.d["estado"]["mov"] != "parado":
                self._por({"mov": "parado"}, False)
                self._avisar()

    def _achar(self, lista, ident):
        x = next((x for x in self.d[lista] if x["id"] == str(ident)), None)
        if x is None:
            raise ErroBeam("isso não existe mais")
        return x

    def efeito_de(self, ident):
        return next((x for x in self.d["efeitos"] if x["id"] == str(ident)), None)

    def _nome(self, lista, nome, ident=None):
        nome = " ".join(str(nome or "").split())[:30]
        if not nome:
            raise ErroBeam("escreva um nome")
        if any(x["nome"].lower() == nome.lower() and x["id"] != ident for x in self.d[lista]):
            raise ErroBeam("já existe \"{}\"".format(nome))
        return nome

    def salvar(self, lista, nome, ident=None, atualizar=True):
        """Salva o que esta agora como posicao ou efeito (novo, ou por cima do
        `ident`). atualizar=False so troca o nome."""
        with self._tranca:
            self._exigir()
            nome = self._nome(lista, nome, ident)
            if ident:
                x = self._achar(lista, ident)
                x["nome"] = nome
            else:
                if len(self.d[lista]) >= 40:
                    raise ErroBeam("chegou ao limite de 40: apague algum antes")
                x = {"id": uuid.uuid4().hex[:8], "nome": nome}
                self.d[lista].append(x)
                atualizar = True
            if atualizar:
                e = self.d["estado"]
                x.update({"pan": e["pan"], "tilt": e["tilt"]} if lista == "posicoes" else {"estado": dict(e)})
                if lista == "efeitos":
                    self.efeito = x["id"]
            self._gravar()
            return x

    def criar_efeito(self, nome, campos, ident=None, posicao=None):
        """Efeito montado na Mesa de luz, sem mexer no que esta no ar: cor,
        gobo, movimento e forca, partindo de uma posicao salva (ou do efeito
        que esta sendo editado). Devolve o efeito."""
        with self._tranca:
            self._exigir()
            nome = self._nome("efeitos", nome, ident)
            x = self._achar("efeitos", ident) if ident else None
            if x is None and len(self.d["efeitos"]) >= 40:
                raise ErroBeam("chegou ao limite de 40: apague algum antes")
            base = dict(x["estado"]) if x else dict(PADRAO, pan=self.d["estado"]["pan"], tilt=self.d["estado"]["tilt"])
            if posicao:
                p = self._achar("posicoes", posicao)
                base.update(pan=p["pan"], tilt=p["tilt"])
            campos = {k: v for k, v in (campos if isinstance(campos, dict) else {}).items()
                      if k in ("cor", "cor_gira", "gobo", "gobo_modo", "prisma", "frost", "mov", "forca", "tamanho", "velocidade")}
            if campos.get("mov") in ("entre", "trajeto"):
                campos.pop("mov")       # esses precisam de pontos: so na tela do beam
            estado = normalizar(campos, base)
            if x is None:
                x = {"id": uuid.uuid4().hex[:8]}
                self.d["efeitos"].append(x)
            x.update(nome=nome, estado=estado)
            self._gravar()
            return x

    def apagar(self, lista, ident):
        with self._tranca:
            self.d[lista].remove(self._achar(lista, ident))
            self._gravar()

    def ir(self, ident):
        with self._tranca:
            p = self._achar("posicoes", ident)
            self._exigir(area=False)
            self.mudar({"pan": p["pan"], "tilt": p["tilt"]}, escuro=True)

    def usar(self, ident, forca=None):
        """Poe um efeito salvo no ar."""
        with self._tranca:
            self._exigir()
            x = self._achar("efeitos", ident)
            self.mudar(dict(x["estado"], **({} if forca is None else {"forca": forca})), aberto=True, escuro=True)
            self.efeito = x["id"]

    def da_cena(self, pedido):
        """O beam de uma cena: {"efeito", "forca"}; sem isso, FECHA. Nunca
        levanta erro: o beam nao pode impedir a cena de entrar. Devolve o
        motivo quando o pedido nao saiu."""
        with self._tranca:
            if not self.d["ligado"]:
                return "beam desligado" if (pedido or {}).get("efeito") else None
            ident = (pedido or {}).get("efeito") if isinstance(pedido, dict) else None
            if not ident:
                self.fechar()
                return None
            if self.efeito == ident and self.aberto:
                # Mesma cena de novo: so a forca muda, sem piscar.
                forca = pedido.get("forca")
                if forca is not None and self.d["estado"]["forca"] != forca:
                    self._por({"forca": forca}, False)
                    self._avisar()
                return None
            try:
                self.usar(ident, pedido.get("forca"))
                return None
            except ErroBeam as erro:
                self.fechar()
                return str(erro)

    # -- area liberada ----------------------------------------------------------
    def mirar(self, pan=None, tilt=None, forca=None):
        """Feixe fraco e parado, sem cerca, para marcar a area. Cada chamada
        renova o prazo; sem noticia da tela, fecha sozinho."""
        with self._tranca:
            self._exigir(area=False)
            novo = self._mira_ate <= 0
            self._mira_ate = self._t() + PRAZO_DA_MIRA
            p = {"pan": 128 if pan is None else pan, "tilt": 128 if tilt is None else tilt} if novo or pan is not None else {}
            base = {"mov": "parado", "cor": 0, "cor_gira": False, "gobo": 0, "gobo_modo": "fixo", "prisma": "sem",
                    "frost": False, "forca": _forca_da_mira(forca)}
            self._por(dict(base, **p), novo)
            self.efeito, self.aberto = None, True
            self._avisar()

    def sair_da_mira(self):
        with self._tranca:
            if self._mira_ate > 0:
                self._mira_ate, self.aberto = 0.0, False
                self._por({"forca": 80}, True)
                self._avisar()

    def guardar_area(self, lados):
        with self._tranca:
            antes = self.d["lados"]
            limpa = self._ler_lados(lados)
            if limpa is None:
                self._ler_lados(antes)
                raise ErroBeam("a área ficou pequena demais: marque os quatro lados de novo")
            if not self.d["posicoes"]:
                self.d["posicoes"].append({"id": uuid.uuid4().hex[:8], "nome": "Centro",
                                           "pan": sum(limpa["pan"]) / 2, "tilt": sum(limpa["tilt"]) / 2})
            self._mira_ate = max(self._mira_ate, 1e-9)
            self.sair_da_mira()
            self._gravar()

    # -- zonas escuras (no lugar da area) --------------------------------------------
    def marcar_zona(self, zona, borda):
        """Guarda onde a MIRA esta agora como uma borda da zona."""
        with self._tranca:
            self._exigir(area=False)
            if borda not in ZONAS.get(zona, ()):
                raise ErroBeam("borda desconhecida")
            if not self.mirando():
                raise ErroBeam("a mira fechou: leve o feixe de novo antes de marcar")
            e = self.d["estado"]
            self.d["marcas_zonas"].setdefault(zona, {})[borda] = {"pan": round(e["pan"], 1), "tilt": round(e["tilt"], 1)}
            self._gravar()

    def apagar_zona(self, zona):
        with self._tranca:
            if zona not in ZONAS:
                raise ErroBeam("zona desconhecida")
            self.d["marcas_zonas"].pop(zona, None)
            if zona in OPCIONAIS and self.zonas is not None:
                self.zonas = montar_zonas(self.d["marcas_zonas"])
                self._avisar()
            self._gravar()

    def guardar_zonas(self):
        """Confere as marcas e passa a valer. Pan e tilt inteiros a partir daqui."""
        with self._tranca:
            self.zonas = montar_zonas(self.d["marcas_zonas"])
            if not self.d["posicoes"]:
                pl = next(c for c in self.zonas["caixas"] if c["nome"] == "plateia")
                pan = (pl["pan"][0] + pl["pan"][1] / 2 + VOLTA_PAN / 2) % VOLTA_PAN      # de costas para a plateia
                tilt = self.zonas["vertical"] + self.zonas["lado"] * 25
                self.d["posicoes"].append({"id": uuid.uuid4().hex[:8], "nome": "Alto", "pan": round(pan, 1),
                                           "tilt": round(max(0.0, min(255.0, tilt)), 1)})
            self._mira_ate = max(self._mira_ate, 1e-9)
            self.sair_da_mira()
            self._gravar()

    # -- conferencia no aparelho --------------------------------------------------
    def focar(self, indice, valor):
        """Escolhe o canal do foco (6 ou 8; None = sem ajuste) e o valor."""
        with self._tranca:
            if indice in (None, "", 0, "0"):
                self.d["foco"] = {}
            else:
                foco = ler_foco({"indice": indice, "valor": valor if valor is not None else 128})
                if foco is None:
                    raise ErroBeam("o foco é o canal {} ou o {}".format(BASE + _NULO, BASE + DIMMER2))
                self.d["foco"] = foco
            self._gravar()
            self._avisar()

    def conferir(self, item, certo):
        with self._tranca:
            if item not in CONFERENCIA:
                raise ErroBeam("item desconhecido")
            self.d["conferencia"][item] = "certo" if certo is True else "errado" if certo is False else None
            self._gravar()

    def rotular(self, roda, numero, dados):
        """O que a pessoa VIU naquele numero: cor (hex) ou desenho do gobo."""
        with self._tranca:
            try:
                n = int(numero)
            except (TypeError, ValueError):
                raise ErroBeam("número inválido")
            if roda == "cores" and 1 <= n <= CORES and _HEX.match(str(dados.get("hex") or "")):
                self.d["cores"][str(n)] = str(dados["hex"]).lower()
            elif roda == "gobos" and 1 <= n <= GOBOS:
                try:
                    forma = int(dados.get("forma"))
                except (TypeError, ValueError):
                    raise ErroBeam("desenho inválido")
                if not 1 <= forma <= FORMAS:
                    raise ErroBeam("desenho inválido")
                self.d["gobos"][str(n)] = forma
            else:
                raise ErroBeam("não entendi o que foi visto")
            self._gravar()

    def cor_de(self, estado):
        """Hex para desenhar, ou None enquanto a cor nao foi conferida."""
        if estado["cor_gira"]:
            return None
        return "#ffffff" if estado["cor"] == 0 else self.d["cores"].get(str(estado["cor"]))

    def resumo(self):
        """O pouco que as outras telas precisam (mesa e teatro)."""
        with self._tranca:
            return {"ligado": self.d["ligado"], "area": self.pronto(), "aberto": self.aberto, "efeito": self.efeito,
                    "cor": self.cor_de(self.d["estado"]), "forca": self.d["estado"]["forca"],
                    "efeitos": [{"id": x["id"], "nome": x["nome"], "cor": self.cor_de(x["estado"]),
                                 "forca": x["estado"]["forca"],
                                 "estado": {k: x["estado"].get(k) for k in ("cor", "cor_gira", "gobo", "mov", "forca")}}
                                for x in self.d["efeitos"]],
                    # Para montar efeito na Mesa de luz: as posicoes salvas e as
                    # cores conferidas no aparelho (numero -> hex).
                    "posicoes": [{"id": x["id"], "nome": x["nome"]} for x in self.d["posicoes"]],
                    "cores": dict(self.d["cores"]), "pronto": self.pronto()}

    def retrato(self):
        with self._tranca:
            return dict(copy.deepcopy(self.d), aberto=self.aberto, efeito=self.efeito, mirando=self.mirando(),
                        pronto=self.pronto(), zonas=copy.deepcopy(self.zonas), zonas_bordas={k: list(v) for k, v in ZONAS.items()},
                        efeitos=[dict(x, cor=self.cor_de(x["estado"]), forca=x["estado"]["forca"]) for x in self.d["efeitos"]],
                        itens_conferencia=list(CONFERENCIA))


def pedido_de_cena(bruto):
    """{"efeito", "forca"} limpo para gravar numa cena, ou None (apagado)."""
    if not isinstance(bruto, dict) or not re.match(r"^[0-9a-f]{8}$", str(bruto.get("efeito") or "")):
        return None
    return {"efeito": bruto["efeito"], "forca": int(_num(bruto.get("forca"), 0, 100, 80))}
