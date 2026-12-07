"""Catalogo dos parametros da X32 que a Ponte observa (X01).

Caminho SEM barra inicial: "ch/01/mix/fader". Endereco OSC = "/" + caminho.
Recurso na linha do tempo (RT01) = "x32/" + caminho.

Todo float da X32 por OSC e normalizado 0..1 (fader, pan, ganho, frequencia):
`unidade` diz o que trafega; `exibicao` diz como mostrar a pessoas (db, hz).

Cobertura (o que a mesa avisa sozinha por /xremote):
  suportado_push   a mesa empurra a mudanca para quem assinou /xremote
  apenas_polling   so se descobre lendo (GET)
  desconhecido     ainda nao conferido na mesa real (TUDO comeca assim)
  nao_observavel   nem por leitura
So teste presencial muda a cobertura (atualizar_cobertura / carregar_cobertura).

escrita_possivel=False e definitivo para roteamento, patch, headamp, ganho de
entrada, cenas, config, links e nomes. True NAO autoriza nada: quem decide e a
allowlist da GuardaDeEscrita.
"""

import fnmatch
import math
import threading
from collections import OrderedDict, Counter

from ponte.som.tempo import iso_utc

COBERTURAS = ("suportado_push", "apenas_polling", "desconhecido", "nao_observavel")
CATEGORIAS = ("fader", "mute", "pan", "ganho", "eq", "dinamica", "gate", "send", "dca", "grupo_mute",
              "roteamento", "patch", "nome", "cena", "fx", "link", "config")
UNIDADES = ("osc_normalized", "db", "hz", "enum", "bool", "texto")
TIPOS = ("f", "i", "s")

PASSOS_FADER = 1023                  # a mesa guarda o fader em 1024 passos
TOLERANCIA_FADER = 1.0 / PASSOS_FADER
MAX_NOME = 12                        # nomes da X32 tem ate 12 caracteres


class ErroCatalogo(ValueError):
    pass


# -- conversoes de fader (formula oficial por trechos) --------------------------
def fader_para_db(f):
    f = float(f)
    if f <= 0.0:
        return float("-inf")
    f = min(f, 1.0)
    if f >= 0.5:
        return f * 40.0 - 30.0
    if f >= 0.25:
        return f * 80.0 - 50.0
    if f >= 0.0625:
        return f * 160.0 - 70.0
    return f * 480.0 - 90.0


def db_para_fader(d):
    if d is None:
        return 0.0
    d = float(d)
    if math.isnan(d) or d <= -90.0:
        return 0.0
    d = min(d, 10.0)
    if d >= -10.0:
        f = (d + 30.0) / 40.0
    elif d >= -30.0:
        f = (d + 50.0) / 80.0
    elif d >= -60.0:
        f = (d + 70.0) / 160.0
    else:
        f = (d + 90.0) / 480.0
    return max(0.0, min(1.0, f))


def quantizar_fader(f):
    return round(max(0.0, min(1.0, float(f))) * PASSOS_FADER) / PASSOS_FADER


def fader_iguais(a, b, tolerancia=TOLERANCIA_FADER):
    return abs(float(a) - float(b)) <= tolerancia + 1e-6


def normalizar(caminho):
    c = str(caminho or "").strip()
    while c.startswith("/"):
        c = c[1:]
    return c.rstrip("/")


class Parametro:
    __slots__ = ("caminho", "tipo", "unidade", "exibicao", "categoria", "prioridade", "cobertura",
                 "escrita_possivel", "minimo", "maximo", "tolerancia", "fonte_cobertura", "cobertura_em",
                 "nota_cobertura")

    def __init__(self, caminho, tipo, unidade, categoria, prioridade, escrita_possivel=True, minimo=None,
                 maximo=None, exibicao=None, tolerancia=None):
        self.caminho = caminho
        self.tipo = tipo
        self.unidade = unidade
        self.exibicao = exibicao or unidade
        self.categoria = categoria
        self.prioridade = prioridade
        self.cobertura = "desconhecido"
        self.escrita_possivel = bool(escrita_possivel)
        if tipo == "f":
            minimo = 0.0 if minimo is None else minimo
            maximo = 1.0 if maximo is None else maximo
            tolerancia = TOLERANCIA_FADER if tolerancia is None else tolerancia
        elif unidade == "bool":
            minimo, maximo = 0, 1
        self.minimo = minimo
        self.maximo = maximo
        self.tolerancia = tolerancia
        self.fonte_cobertura = None
        self.cobertura_em = None
        self.nota_cobertura = None

    @property
    def endereco(self):
        return "/" + self.caminho

    @property
    def recurso(self):
        return "x32/" + self.caminho

    def como_dict(self):
        return {"caminho": self.caminho, "recurso": self.recurso, "tipo": self.tipo, "unidade": self.unidade,
                "exibicao": self.exibicao, "categoria": self.categoria, "prioridade": self.prioridade,
                "cobertura": self.cobertura, "escrita_possivel": self.escrita_possivel, "minimo": self.minimo,
                "maximo": self.maximo, "fonte_cobertura": self.fonte_cobertura,
                "cobertura_em": self.cobertura_em, "nota_cobertura": self.nota_cobertura}


def _nn(n):
    return "{:02d}".format(n)


class Catalogo:
    """Thread-safe (a cobertura pode ser atualizada com o observador rodando)."""

    def __init__(self):
        self._tranca = threading.Lock()
        self._p = OrderedDict()
        self._gerar()

    # -- geracao -----------------------------------------------------------------
    def _add(self, caminho, tipo, unidade, categoria, prioridade, escrita=True, minimo=None, maximo=None,
             exibicao=None):
        if caminho in self._p:
            raise ErroCatalogo("caminho repetido: " + caminho)
        self._p[caminho] = Parametro(caminho, tipo, unidade, categoria, prioridade, escrita, minimo, maximo,
                                     exibicao)

    def _bool(self, caminho, categoria, prioridade, escrita=True):
        self._add(caminho, "i", "bool", categoria, prioridade, escrita)

    def _gerar(self):
        a = self._add
        for n in range(1, 33):
            b = "ch/" + _nn(n)
            a(b + "/config/name", "s", "texto", "nome", 3, False, maximo=MAX_NOME)
            a(b + "/config/color", "i", "enum", "config", 3, False, 0, 15)
            a(b + "/config/source", "i", "enum", "patch", 3, False, 0, 64)
            a(b + "/preamp/trim", "f", "osc_normalized", "ganho", 2, False, exibicao="db")
            self._bool(b + "/preamp/invert", "config", 3)
            self._bool(b + "/preamp/hpon", "eq", 2)
            a(b + "/preamp/hpf", "f", "osc_normalized", "eq", 2, exibicao="hz")
            self._bool(b + "/gate/on", "gate", 2)
            for k, ex in (("thr", "db"), ("range", "db"), ("attack", None), ("hold", None), ("release", None)):
                a(b + "/gate/" + k, "f", "osc_normalized", "gate", 2, exibicao=ex)
            self._bool(b + "/dyn/on", "dinamica", 2)
            a(b + "/dyn/thr", "f", "osc_normalized", "dinamica", 2, exibicao="db")
            a(b + "/dyn/ratio", "i", "enum", "dinamica", 2, True, 0, 11)
            for k, ex in (("attack", None), ("release", None), ("knee", None), ("mgain", "db")):
                a(b + "/dyn/" + k, "f", "osc_normalized", "dinamica", 2, exibicao=ex)
            self._bool(b + "/eq/on", "eq", 2)
            for banda in range(1, 5):
                e = "{}/eq/{}/".format(b, banda)
                a(e + "type", "i", "enum", "eq", 2, True, 0, 5)
                a(e + "f", "f", "osc_normalized", "eq", 2, exibicao="hz")
                a(e + "g", "f", "osc_normalized", "eq", 2, exibicao="db")
                a(e + "q", "f", "osc_normalized", "eq", 2)
            self._bool(b + "/mix/on", "mute", 1)
            a(b + "/mix/fader", "f", "osc_normalized", "fader", 1, exibicao="db")
            a(b + "/mix/pan", "f", "osc_normalized", "pan", 2)
            self._bool(b + "/mix/st", "send", 2)
            for s in range(1, 17):
                self._bool("{}/mix/{}/on".format(b, _nn(s)), "send", 2)
                a("{}/mix/{}/level".format(b, _nn(s)), "f", "osc_normalized", "send", 2, exibicao="db")
            a(b + "/grp/dca", "i", "enum", "dca", 2, True, 0, 255)
            a(b + "/grp/mute", "i", "enum", "grupo_mute", 2, True, 0, 63)
            self._bool(b + "/insert/on", "fx", 2)
        for n in range(1, 9):
            b = "auxin/" + _nn(n)
            a(b + "/config/name", "s", "texto", "nome", 3, False, maximo=MAX_NOME)
            a(b + "/preamp/trim", "f", "osc_normalized", "ganho", 2, False, exibicao="db")
            self._bool(b + "/eq/on", "eq", 2)
            self._bool(b + "/mix/on", "mute", 1)
            a(b + "/mix/fader", "f", "osc_normalized", "fader", 1, exibicao="db")
            a(b + "/mix/pan", "f", "osc_normalized", "pan", 2)
            for s in range(1, 17):
                a("{}/mix/{}/level".format(b, _nn(s)), "f", "osc_normalized", "send", 2, exibicao="db")
            a(b + "/grp/dca", "i", "enum", "dca", 2, True, 0, 255)
            a(b + "/grp/mute", "i", "enum", "grupo_mute", 2, True, 0, 63)
        for n in range(1, 9):
            b = "fxrtn/" + _nn(n)
            self._bool(b + "/mix/on", "mute", 1)
            a(b + "/mix/fader", "f", "osc_normalized", "fader", 1, exibicao="db")
        for n in range(1, 17):
            b = "bus/" + _nn(n)
            a(b + "/config/name", "s", "texto", "nome", 3, False, maximo=MAX_NOME)
            self._bool(b + "/mix/on", "mute", 1)
            a(b + "/mix/fader", "f", "osc_normalized", "fader", 1, exibicao="db")
            a(b + "/mix/pan", "f", "osc_normalized", "pan", 2)
            self._bool(b + "/dyn/on", "dinamica", 2)
            self._bool(b + "/eq/on", "eq", 2)
        for n in range(1, 7):
            b = "mtx/" + _nn(n)
            a(b + "/config/name", "s", "texto", "nome", 3, False, maximo=MAX_NOME)
            self._bool(b + "/mix/on", "mute", 1)
            a(b + "/mix/fader", "f", "osc_normalized", "fader", 1, exibicao="db")
        self._bool("main/st/mix/on", "mute", 1)
        a("main/st/mix/fader", "f", "osc_normalized", "fader", 1, exibicao="db")
        a("main/st/mix/pan", "f", "osc_normalized", "pan", 2)
        self._bool("main/st/dyn/on", "dinamica", 2)
        self._bool("main/st/eq/on", "eq", 2)
        self._bool("main/m/mix/on", "mute", 1)
        a("main/m/mix/fader", "f", "osc_normalized", "fader", 1, exibicao="db")
        for n in range(1, 9):
            b = "dca/{}".format(n)
            self._bool(b + "/on", "mute", 1)
            a(b + "/fader", "f", "osc_normalized", "fader", 1, exibicao="db")
            a(b + "/config/name", "s", "texto", "nome", 3, False, maximo=MAX_NOME)
        for n in range(0, 128):
            b = "headamp/{:03d}".format(n)
            a(b + "/gain", "f", "osc_normalized", "ganho", 2, False, exibicao="db")
            self._bool(b + "/phantom", "config", 2, False)
        for n in range(1, 9):
            a("fx/{}/type".format(n), "i", "enum", "fx", 3, False, 0, 60)
        for n in range(1, 7):
            self._bool("config/mute/{}".format(n), "grupo_mute", 1, False)
        for nome, total in (("chlink", 32), ("auxlink", 8), ("buslink", 16), ("mtxlink", 6)):
            for i in range(1, total, 2):
                self._bool("config/{}/{}-{}".format(nome, i, i + 1), "link", 3, False)
        blocos = {"IN": ["1-8", "9-16", "17-24", "25-32", "AUX"],
                  "AES50A": ["1-8", "9-16", "17-24", "25-32", "33-40", "41-48"],
                  "AES50B": ["1-8", "9-16", "17-24", "25-32", "33-40", "41-48"],
                  "CARD": ["1-8", "9-16", "17-24", "25-32"],
                  "OUT": ["1-4", "9-12", "5-8", "13-16"],
                  "PLAY": ["1-8", "9-16", "17-24", "25-32", "AUX"]}
        for grupo, lista in blocos.items():
            for blk in lista:
                a("config/routing/{}/{}".format(grupo, blk), "i", "enum", "roteamento",
                  1 if grupo == "CARD" else 2, False, 0, 255)
        a("config/routing/routswitch", "i", "enum", "roteamento", 2, False, 0, 1)
        for n in range(1, 33):
            a("config/userrout/in/" + _nn(n), "i", "enum", "patch", 2, False, 0, 255)
        for n in range(1, 49):
            a("config/userrout/out/" + _nn(n), "i", "enum", "patch", 2, False, 0, 255)
        a("-show/prepos/current", "i", "enum", "cena", 1, False, -1, 99)
        for n in range(0, 100):
            a("-show/showfile/scene/{:03d}/name".format(n), "s", "texto", "cena", 3, False, maximo=32)

    # -- consulta ----------------------------------------------------------------
    def __len__(self):
        return len(self._p)

    def __contains__(self, caminho):
        return normalizar(caminho) in self._p

    def __iter__(self):
        return iter(list(self._p.values()))

    def obter(self, caminho):
        return self._p.get(normalizar(caminho))

    def caminhos(self, prefixo=None, prioridade=None, categoria=None):
        pre = normalizar(prefixo) if prefixo else None
        return [c for c, p in self._p.items()
                if (pre is None or c == pre or c.startswith(pre + "/"))
                and (prioridade is None or p.prioridade == prioridade)
                and (categoria is None or p.categoria == categoria)]

    def por_prioridade(self):
        saida = {1: [], 2: [], 3: []}
        for c, p in self._p.items():
            saida.setdefault(p.prioridade, []).append(c)
        return saida

    def contagem(self, por="categoria"):
        return dict(Counter(getattr(p, por) for p in self._p.values()))

    # -- valores -----------------------------------------------------------------
    def converter(self, caminho, valor):
        """Valor vindo da rede -> tipo do catalogo. ErroCatalogo se nao der."""
        p = self.obter(caminho)
        if p is None:
            raise ErroCatalogo("parametro desconhecido")
        if p.tipo == "s":
            if not isinstance(valor, str):
                raise ErroCatalogo("esperava texto")
            return valor
        if isinstance(valor, bool) or not isinstance(valor, (int, float)):
            raise ErroCatalogo("esperava número")
        if isinstance(valor, float) and not math.isfinite(valor):
            raise ErroCatalogo("número inválido")
        return float(valor) if p.tipo == "f" else int(round(valor))

    def validar_valor(self, caminho, valor):
        """-> (ok, valor_normalizado, motivo). Motivo em pt-BR para pessoas."""
        p = self.obter(caminho)
        if p is None:
            return False, None, "Parâmetro desconhecido na X32."
        if p.tipo == "s":
            if not isinstance(valor, str):
                return False, None, "Este parâmetro espera texto."
            if p.maximo is not None and len(valor) > p.maximo:
                return False, None, "Texto maior que {} caracteres.".format(p.maximo)
            return True, valor, ""
        if isinstance(valor, bool):
            valor = int(valor)
        if not isinstance(valor, (int, float)) or (isinstance(valor, float) and not math.isfinite(valor)):
            return False, None, "Este parâmetro espera um número."
        if p.tipo == "i":
            if isinstance(valor, float) and not float(valor).is_integer():
                return False, None, "Este parâmetro espera um número inteiro."
            valor = int(valor)
        else:
            valor = float(valor)
        if p.minimo is not None and valor < p.minimo:
            return False, None, "Valor abaixo do mínimo ({}).".format(p.minimo)
        if p.maximo is not None and valor > p.maximo:
            return False, None, "Valor acima do máximo ({}).".format(p.maximo)
        return True, valor, ""

    def iguais(self, caminho, a, b, tolerancia=None):
        if a is None or b is None:
            return a is b
        p = self.obter(caminho)
        if p is not None and p.tipo == "f":
            try:
                tol = p.tolerancia if tolerancia is None else tolerancia
                return abs(float(a) - float(b)) <= tol + 1e-6
            except (TypeError, ValueError):
                return False
        return a == b

    # -- cobertura ---------------------------------------------------------------
    def atualizar_cobertura(self, padrao, cobertura, fonte="teste_presencial", quando=None, nota=None):
        """Resultado de teste presencial. padrao aceita glob ("ch/*/mix/fader").
        Devolve quantos parametros mudaram."""
        if cobertura not in COBERTURAS:
            raise ErroCatalogo("cobertura inválida: {}".format(cobertura))
        padrao = normalizar(padrao)
        quando = iso_utc(quando) if isinstance(quando, (int, float)) else quando
        n = 0
        with self._tranca:
            for c, p in self._p.items():
                if c == padrao or fnmatch.fnmatchcase(c, padrao):
                    p.cobertura = cobertura
                    p.fonte_cobertura = fonte
                    p.cobertura_em = quando
                    p.nota_cobertura = nota
                    n += 1
        return n

    def carregar_cobertura(self, linhas):
        """Lista de dicts {caminho (ou glob), cobertura, fonte?, quando?, nota?}."""
        total = 0
        for l in linhas or []:
            total += self.atualizar_cobertura(l["caminho"], l["cobertura"], l.get("fonte", "teste_presencial"),
                                              l.get("quando"), l.get("nota"))
        return total

    def matriz_cobertura(self):
        with self._tranca:
            return [p.como_dict() for p in self._p.values()]

    def resumo_cobertura(self):
        with self._tranca:
            return dict(Counter(p.cobertura for p in self._p.values()))
