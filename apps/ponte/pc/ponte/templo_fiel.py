"""Templo fiel: calibracao das cabecas moveis pelo salao inteiro, medidas do
templo e o formato publicado (entrega 2, 20/12/2026).

Nada aqui manda luz nem fala com Flask: so conta e guarda um JSON.

A conta (uma so para tudo):
  * cada cabeca tem posicao (x, y, z) e o modelo geometrico de geometria_luz
    (pan = zero + por_grau * phi, tilt = zero + por_grau * theta);
  * cada X mirado na igreja da um ponto {marca, x, y, z, pan, tilt};
  * com 4 X ou mais, a posicao TAMBEM e ajustada (Levenberg-Marquardt em Python
    puro, varias partidas, puxao leve para a posicao do modelo e para a escala
    do aparelho). Com 2-3 X, so os angulos, com a posicao do modelo;
  * o erro de cada X em metros: onde o facho gravado bate no plano do X, pela
    conta, contra onde o X esta.

A calibracao mora em <DADOS>/templo/fiel.json, fora do modelo, e entra no
modelo na hora de ler (sobrepor), para desenho e envio verem a mesma coisa.
"""

import copy
import json
import math
import os
import threading
import time

from . import geometria_luz

FORMATO = 1
MIN_COMPLETO = 4               # X para ajustar a posicao tambem
MIN_ANGULOS = 2                # X para "levar perto" (so angulos)
BATE_M = 0.5                   # ate aqui o desenho "bate"
PERTO_M = 1.0                  # ate aqui "perto"; acima, "longe"
FAIXA = {"pan": [64, 192], "tilt": [64, 192]}        # a mesma cerca dos movimentos
# ST-710: 540 graus de pan e 270 de tilt em 0..255.
ESCALA_PADRAO = {"pan": 255.0 / 540.0, "tilt": 255.0 / 270.0}
PESO_POSICAO = 1.0             # unidades DMX por metro longe do modelo
PESO_ESCALA = 3.0              # unidades DMX por 100% de escala fora do aparelho
TIPO_LUZ_TEMPLO = "luz-templo"
MEDIDAS = (("salao_largura", "Largura do salão"), ("salao_comprimento", "Comprimento do salão"),
           ("salao_altura", "Altura do forro"), ("palco_largura", "Largura do palco"),
           ("palco_profundidade", "Profundidade do palco"), ("palco_altura", "Altura do palco"))


class ErroFiel(Exception):
    pass


# -- marcas de referencia (X no chao) ------------------------------------------------
def _palco(modelo):
    for e in (modelo or {}).get("elementos") or []:
        if e.get("tipo") == "palco":
            return e
    d = (modelo or {}).get("dimensoes") or {}
    L = float(d.get("largura") or 14)
    return {"x": L * 0.06, "y": 0.0, "largura": L * 0.88, "profundidade": 5.5, "altura": 0.6}


def _corredor_x(modelo):
    """O meio entre os dois blocos de cadeiras (ou o meio do salao)."""
    blocos = sorted((e for e in (modelo or {}).get("elementos") or [] if e.get("tipo") == "plateia"),
                    key=lambda e: float(e.get("x") or 0))
    if len(blocos) >= 2:
        a, b = blocos[0], blocos[1]
        return round((float(a["x"]) + float(a.get("largura") or 0) + float(b["x"])) / 2, 2)
    return round(float(((modelo or {}).get("dimensoes") or {}).get("largura") or 14) / 2, 2)


def marcas(modelo):
    """Os X de referencia, em metros, a partir do modelo (palco e plateia)."""
    p = _palco(modelo)
    px, py, pl, pp, ph = (float(p.get(k) or 0) for k in ("x", "y", "largura", "profundidade", "altura"))
    d = (modelo or {}).get("dimensoes") or {}
    P = float(d.get("profundidade") or 22)
    blocos = [e for e in (modelo or {}).get("elementos") or [] if e.get("tipo") == "plateia"]
    ini = min((float(e["y"]) for e in blocos), default=py + pp + 2.0)
    fim = max((float(e["y"]) + float(e.get("profundidade") or 0) for e in blocos), default=P - 2.0)
    cx = _corredor_x(modelo)
    r = lambda v: round(v, 2)
    return [
        {"id": "P1", "nome": "Centro do palco", "x": r(px + pl / 2), "y": r(py + pp / 2), "z": r(ph)},
        {"id": "P2", "nome": "Frente do palco, esquerda", "x": r(px + pl * 0.12), "y": r(py + pp * 0.88), "z": r(ph)},
        {"id": "P3", "nome": "Frente do palco, direita", "x": r(px + pl * 0.88), "y": r(py + pp * 0.88), "z": r(ph)},
        {"id": "S1", "nome": "Corredor, 1ª fileira", "x": cx, "y": r(ini + 0.7), "z": 0.0},
        {"id": "S2", "nome": "Corredor, meio", "x": cx, "y": r((ini + fim) / 2), "z": 0.0},
        {"id": "S3", "nome": "Corredor, fundo", "x": cx, "y": r(fim - 1.0), "z": 0.0, "opcional": True},
        # Reserva para a cabeca que nao alcanca o corredor (20/12/2026): com
        # elas o palco sozinho ainda fecha 4 X. Ficam por ultimo de proposito,
        # para o corredor (onde a conta mais erra) vir antes.
        {"id": "P4", "nome": "Fundo do palco, esquerda", "x": r(px + pl * 0.2), "y": r(py + pp * 0.3), "z": r(ph), "opcional": True},
        {"id": "P5", "nome": "Fundo do palco, direita", "x": r(px + pl * 0.8), "y": r(py + pp * 0.3), "z": r(ph), "opcional": True},
    ]


# -- a conta --------------------------------------------------------------------------
def _escala_do_tipo(tipo):
    upv = (tipo or {}).get("unidades_por_volta") or {}
    saida = dict(ESCALA_PADRAO)
    for eixo in ("pan", "tilt"):
        if upv.get(eixo):
            saida[eixo] = abs(float(upv[eixo])) / 360.0
    return saida


def _prever(q, ramo, p):
    """(pan, tilt) previstos para o ponto p com parametros q =
    [x, y, z, pan.zero, pan.por_grau, tilt.zero, tilt.por_grau]. O pan fica na
    volta mais perto do medido (a volta nunca e atravessada dentro de uma
    cabeca: a escolha e so para comparar)."""
    dx, dy, dz = float(p["x"]) - q[0], float(p["y"]) - q[1], q[2] - float(p.get("z") or 0.0)
    if dz <= 0.05:
        dz = 0.05
    phi = math.degrees(math.atan2(dy, dx))
    theta = math.degrees(math.atan2(math.hypot(dx, dy), dz))
    if ramo < 0:
        phi, theta = phi + 180.0, -theta
    pan = q[3] + q[4] * phi
    if abs(q[4]) > 1e-6:
        volta = 360.0 * q[4]
        pan += volta * round((float(p["pan"]) - pan) / volta)
    return pan, q[5] + q[6] * theta


def _residuos(q, ramo, pontos, q0, escala):
    r = []
    for p in pontos:
        pp, pt = _prever(q, ramo, p)
        r.append(pp - float(p["pan"]))
        r.append(pt - float(p["tilt"]))
    for i in range(3):
        r.append(PESO_POSICAO * (q[i] - q0[i]))
    r.append(PESO_ESCALA * (abs(q[4]) / escala["pan"] - 1.0))
    r.append(PESO_ESCALA * (abs(q[6]) / escala["tilt"] - 1.0))
    return r


def _resolver(A, b):
    """A x = b (eliminacao de Gauss com pivo). None se singular."""
    n = len(b)
    M = [list(A[i]) + [b[i]] for i in range(n)]
    for c in range(n):
        piv = max(range(c, n), key=lambda i: abs(M[i][c]))
        if abs(M[piv][c]) < 1e-12:
            return None
        M[c], M[piv] = M[piv], M[c]
        for i in range(c + 1, n):
            f = M[i][c] / M[c][c]
            for j in range(c, n + 1):
                M[i][j] -= f * M[c][j]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        x[i] = (M[i][n] - sum(M[i][j] * x[j] for j in range(i + 1, n))) / M[i][i]
    return x


def _lm(q, ramo, pontos, q0, escala, iteracoes=60):
    custo = lambda v: sum(e * e for e in _residuos(v, ramo, pontos, q0, escala))
    atual, lam = custo(q), 1e-2
    for _ in range(iteracoes):
        r = _residuos(q, ramo, pontos, q0, escala)
        J = []
        for k in range(len(q)):
            h = 1e-4 * max(1.0, abs(q[k]))
            qq = list(q)
            qq[k] += h
            rk = _residuos(qq, ramo, pontos, q0, escala)
            J.append([(a - b) / h for a, b in zip(rk, r)])
        n = len(q)
        JtJ = [[sum(J[i][m] * J[j][m] for m in range(len(r))) for j in range(n)] for i in range(n)]
        Jtr = [sum(J[i][m] * r[m] for m in range(len(r))) for i in range(n)]
        melhorou = False
        for _ in range(8):
            A = [[JtJ[i][j] + (lam * (JtJ[i][i] + 1e-9) if i == j else 0.0) for j in range(n)] for i in range(n)]
            passo = _resolver(A, [-v for v in Jtr])
            if passo is None:
                lam *= 10
                continue
            novo = [a + b for a, b in zip(q, passo)]
            novo[2] = max(novo[2], 0.5)
            c = custo(novo)
            if c < atual:
                q, atual, lam, melhorou = novo, c, max(lam / 3, 1e-7), True
                break
            lam *= 10
        if not melhorou or atual < 1e-10:
            break
    return q, atual


def ponto_no_plano(cabeca, calibracao, pan, tilt, z=0.0):
    """Onde o facho com este pan/tilt cruza o plano de altura z. None se aponta
    para cima ou quase na horizontal."""
    if not calibracao or calibracao.get("modelo") != "geometrico":
        return None
    try:
        phi = (float(pan) - calibracao["pan"]["zero"]) / calibracao["pan"]["por_grau"]
        theta = (float(tilt) - calibracao["tilt"]["zero"]) / calibracao["tilt"]["por_grau"]
    except (ZeroDivisionError, KeyError, TypeError, ValueError):
        return None
    if abs(theta) >= 85:
        return None
    dz = float(cabeca["z"]) - float(z or 0)
    if dz <= 0:
        return None
    dist = math.tan(math.radians(abs(theta))) * dz
    if theta < 0:
        phi += 180.0
    return {"x": round(float(cabeca["x"]) + dist * math.cos(math.radians(phi)), 3),
            "y": round(float(cabeca["y"]) + dist * math.sin(math.radians(phi)), 3)}


def _erros_m(cabeca, cal, pontos):
    saida = []
    for p in pontos:
        onde = ponto_no_plano(cabeca, cal, p["pan"], p["tilt"], p.get("z") or 0.0)
        saida.append(None if onde is None else round(math.hypot(onde["x"] - float(p["x"]), onde["y"] - float(p["y"])), 2))
    return saida


def ajustar(cabeca, pontos, tipo=None):
    """O ajuste de uma cabeca a partir dos X mirados.

    `cabeca` {x, y, z} do modelo (o ponto de partida); `pontos` [{marca, x, y,
    z, pan, tilt}]. Devolve {x, y, z, completo, calibracao, erros_m, erro_m,
    erro_medio_m} ou ErroFiel."""
    pts = [p for p in pontos or [] if all(k in p for k in ("x", "y", "pan", "tilt"))]
    if len(pts) < MIN_ANGULOS:
        raise ErroFiel("mire pelo menos {} X".format(MIN_ANGULOS))
    escala = _escala_do_tipo(tipo)
    base = {k: float(cabeca.get(k) if cabeca.get(k) is not None else d) for k, d in (("x", 7.0), ("y", 3.4), ("z", 5.5))}
    completo = len(pts) >= MIN_COMPLETO
    if not completo:
        try:
            cal = geometria_luz.ajustar(base, pts)
        except geometria_luz.ErroGeometria as erro:
            raise ErroFiel(str(erro))
        pos = base
    else:
        q0 = [base["x"], base["y"], base["z"]]
        melhor = None
        partidas = [(ox, oy, oz) for ox in (0.0, -1.2, 1.2) for oy in (0.0, -1.2, 1.2) for oz in (0.0, -0.8, 0.8)]
        for ox, oy, oz in partidas:
            ini = {"x": base["x"] + ox, "y": base["y"] + oy, "z": max(1.0, base["z"] + oz)}
            try:
                c0 = geometria_luz.ajustar(ini, pts)
            except geometria_luz.ErroGeometria:
                continue
            q = [ini["x"], ini["y"], ini["z"], c0["pan"]["zero"], c0["pan"]["por_grau"], c0["tilt"]["zero"], c0["tilt"]["por_grau"]]
            q, custo = _lm(q, c0["ramo_tilt"], pts, q0, escala)
            if melhor is None or custo < melhor[0]:
                melhor = (custo, q, c0["ramo_tilt"])
        if melhor is None:
            raise ErroFiel("os X não deixam calcular: mire X espalhados")
        _, q, ramo = melhor
        pos = {"x": q[0], "y": q[1], "z": q[2]}
        erro_u = max(abs(a - float(p[e])) for p in pts for a, e in zip(_prever(q, ramo, p), ("pan", "tilt")))
        cal = {"modelo": "geometrico",
               "pan": {"zero": round(q[3], 3), "por_grau": round(q[4], 5)},
               "tilt": {"zero": round(q[5], 3), "por_grau": round(q[6], 5)},
               "ramo_tilt": ramo,
               "referencia": {"pan": round(sum(float(p["pan"]) for p in pts) / len(pts), 1),
                              "tilt": round(sum(float(p["tilt"]) for p in pts) / len(pts), 1)},
               "erro_max": round(erro_u, 2),
               "sem_conferencia": len(pts) * 2 <= 8,
               "pontos": [{k: p[k] for k in ("x", "y", "pan", "tilt") if k in p} for p in pts]}
    pos = {k: round(float(v), 3) for k, v in pos.items()}
    erros = _erros_m(pos, cal, pts)
    validos = [e for e in erros if e is not None]
    return {"x": pos["x"], "y": pos["y"], "z": pos["z"], "completo": completo, "calibracao": cal,
            "erros_m": erros, "erro_m": max(validos) if validos else None,
            "erro_medio_m": round(sum(validos) / len(validos), 2) if validos else None}


def mirar(ajuste, x, y, z=0.0, faixa=None):
    """(pan, tilt) inteiros para levar a cabeca ao ponto, ou ErroFiel."""
    if not ajuste:
        raise ErroFiel("cabeça sem X gravado")
    cab = {"x": ajuste["x"], "y": ajuste["y"], "z": ajuste["z"]}
    try:
        return geometria_luz.alvo_para_pan_tilt(cab, ajuste["calibracao"], x, y, faixa or FAIXA, z)
    except geometria_luz.ErroGeometria as erro:
        raise ErroFiel(str(erro))


def situacao(cab):
    """Resumo de uma cabeca para a tela: {estado, rotulo, erro_m, marcas}."""
    pontos = cab.get("pontos") or []
    aj = cab.get("ajuste")
    n = len(pontos)
    if not n:
        return {"estado": "falta", "marcas": 0, "erro_m": None, "validada": False}
    if not aj or not aj.get("completo"):
        return {"estado": "parcial", "marcas": n, "erro_m": None, "validada": False}
    e = aj.get("erro_m")
    estado = "bate" if e is not None and e <= BATE_M else "perto" if e is not None and e <= PERTO_M else "longe"
    if cab.get("fora"):
        estado = "longe"
    return {"estado": estado, "marcas": n, "erro_m": e, "validada": bool(cab.get("conferida")) and not cab.get("fora"),
            "sem_conferencia": bool(aj["calibracao"].get("sem_conferencia"))}


# -- o arquivo ------------------------------------------------------------------------
class Fiel:
    """<DADOS>/templo/fiel.json: {formato, cabecas: {unidade: {pontos, ajuste,
    conferida, fora}}, medidas: {chave: true}}."""

    def __init__(self, caminho):
        self._caminho = caminho
        self._tranca = threading.Lock()
        self.d = self._ler()

    def _ler(self):
        try:
            with open(self._caminho, "r", encoding="utf-8") as arq:
                d = json.load(arq)
        except (OSError, ValueError):
            d = {}
        if not isinstance(d, dict):
            d = {}
        d.setdefault("formato", FORMATO)
        d["cabecas"] = d.get("cabecas") if isinstance(d.get("cabecas"), dict) else {}
        d["medidas"] = d.get("medidas") if isinstance(d.get("medidas"), dict) else {}
        return d

    def _gravar(self):
        os.makedirs(os.path.dirname(self._caminho) or ".", exist_ok=True)
        temp = self._caminho + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump(self.d, arq, ensure_ascii=False, indent=1)
        os.replace(temp, self._caminho)

    def cabeca(self, unidade):
        return copy.deepcopy(self.d["cabecas"].get(str(unidade)) or {})

    def marcar(self, unidade, marca, pan, tilt, cabeca_modelo, tipo=None):
        """Grava o X (troca o mesmo X se ja havia) e refaz o ajuste. Desfaz a
        conferencia: a cabeca precisa ser conferida de novo."""
        if not isinstance(marca, dict) or not marca.get("id"):
            raise ErroFiel("X desconhecido")
        with self._tranca:
            c = self.d["cabecas"].setdefault(str(unidade), {})
            pts = [p for p in c.get("pontos") or [] if p.get("marca") != marca["id"]]
            pts.append({"marca": marca["id"], "x": float(marca["x"]), "y": float(marca["y"]), "z": float(marca.get("z") or 0),
                        "pan": int(pan), "tilt": int(tilt), "em": int(time.time())})
            c["pontos"] = pts
            c["conferida"], c["fora"] = False, False
            c["ajuste"] = self._ajustar(cabeca_modelo, pts, tipo)
            self._gravar()
            return copy.deepcopy(c)

    @staticmethod
    def _ajustar(cabeca_modelo, pts, tipo):
        try:
            return ajustar(cabeca_modelo, pts, tipo) if len(pts) >= MIN_ANGULOS else None
        except ErroFiel:
            return None

    def desmarcar(self, unidade, marca_id, cabeca_modelo, tipo=None):
        with self._tranca:
            c = self.d["cabecas"].get(str(unidade))
            if not c:
                return {}
            c["pontos"] = [p for p in c.get("pontos") or [] if p.get("marca") != marca_id]
            c["conferida"], c["fora"] = False, False
            c["ajuste"] = self._ajustar(cabeca_modelo, c["pontos"], tipo)
            self._gravar()
            return copy.deepcopy(c)

    def apagar(self, unidade):
        with self._tranca:
            self.d["cabecas"].pop(str(unidade), None)
            self._gravar()

    def conferir(self, fora):
        """Guarda o "O desenho bate?": as com ajuste completo que nao ficaram
        fora viram conferidas (validado); as de fora, para refazer."""
        fora = {str(u) for u in fora or []}
        with self._tranca:
            feitas = []
            for u, c in self.d["cabecas"].items():
                if not (c.get("ajuste") or {}).get("completo"):
                    continue
                c["fora"] = u in fora
                c["conferida"] = u not in fora
                feitas.append(u)
            self._gravar()
            return feitas

    def marcar_medidas(self, chaves):
        with self._tranca:
            for k in chaves:
                if k in dict(MEDIDAS):
                    self.d["medidas"][k] = True
            self._gravar()


# -- o modelo com a calibracao por cima -----------------------------------------------
def _estado(cab):
    s = situacao(cab)
    if s["validada"]:
        return "validado"
    return "medido" if (cab.get("ajuste") or {}).get("completo") else "estimado"


def sobrepor(modelo, fiel, unidades=None, luzes=None):
    """Copia do modelo com: posicao e calibracao ajustadas nas cabecas (casadas
    pelo vinculo dmx-<base> das unidades), e as luzes do templo quando o modelo
    nao as tem. `unidades` [{id, bases}], `luzes` [{id, nome}] do luzes_templo."""
    if not isinstance(modelo, dict):
        return modelo
    m = copy.deepcopy(modelo)
    cabecas = (fiel or {}).get("cabecas") or {}
    por_vinculo = {}
    for u in unidades or []:
        c = cabecas.get(str(u["id"]))
        # Menos de 4 X so serve para "levar perto": o desenho continua palpite.
        if c and (c.get("ajuste") or {}).get("completo"):
            for b in u.get("bases") or []:
                por_vinculo["dmx-{}".format(b)] = c
    for e in m.get("equipamentos") or []:
        c = por_vinculo.get(e.get("vinculo"))
        if not c:
            continue
        aj = c["ajuste"]
        cal = dict(aj["calibracao"], estado=_estado(c))
        e["calibracao"] = cal
        if aj.get("completo"):
            e.update({"x": aj["x"], "y": aj["y"], "z": aj["z"], "posicao_estimada": False})
        e["calibracao_pendente"] = cal["estado"] != "validado"
        e["erro_m"] = aj.get("erro_m")
    _por_luzes_do_templo(m, luzes)
    return m


def _por_luzes_do_templo(m, luzes):
    if not luzes:
        return
    tipos = m.setdefault("tipos_de_equipamento", [])
    if not any(t.get("id") == TIPO_LUZ_TEMPLO for t in tipos):
        tipos.append({"id": TIPO_LUZ_TEMPLO, "nome": "Luz do templo (liga/desliga)", "categoria": "luz",
                      "capacidades": [], "canais": {}, "liga_desliga": True})
    equip = m.setdefault("equipamentos", [])
    ja = {e.get("luz_templo") for e in equip if e.get("luz_templo")}
    d = m.get("dimensoes") or {}
    L, P, H = float(d.get("largura") or 14), float(d.get("profundidade") or 22), float(d.get("altura") or 7)
    blocos = [e for e in m.get("elementos") or [] if e.get("tipo") == "plateia"]
    y0 = min((float(e["y"]) for e in blocos), default=P * 0.35)
    y1 = max((float(e["y"]) + float(e.get("profundidade") or 0) for e in blocos), default=P - 1.5)
    faltam = [l for l in luzes if l.get("id") not in ja]
    colunas = 2
    linhas = max(1, math.ceil(len(luzes) / colunas))
    for i, luz in enumerate(luzes):
        if luz.get("id") in ja:
            continue
        lin, col = divmod(i, colunas)
        equip.append({"id": "templo-{}".format(i + 1), "tipo": TIPO_LUZ_TEMPLO, "nome": luz.get("nome") or "Luz {}".format(i + 1),
                      "luz_templo": luz["id"], "numero": i + 1,
                      "x": round(L * (0.27 if col == 0 else 0.73), 2),
                      "y": round(y0 + (y1 - y0) * (lin + 0.5) / linhas, 2), "z": round(H - 0.1, 2),
                      "posicao_estimada": True})
    return faltam


# -- medidas ----------------------------------------------------------------------------
def medidas_do_modelo(modelo, fiel=None):
    d = (modelo or {}).get("dimensoes") or {}
    p = _palco(modelo)
    feitas = (fiel or {}).get("medidas") or {}
    valores = {"salao_largura": d.get("largura"), "salao_comprimento": d.get("profundidade"), "salao_altura": d.get("altura"),
               "palco_largura": p.get("largura"), "palco_profundidade": p.get("profundidade"), "palco_altura": p.get("altura")}
    return [{"id": k, "nome": n, "valor": valores.get(k), "medido": bool(feitas.get(k))} for k, n in MEDIDAS]


def aplicar_medidas(modelo, novas):
    """Copia do modelo com as medidas novas (metros). O que nao foi medido
    acompanha na proporcao: elementos e aparelhos com posicao estimada. Devolve
    (modelo, chaves mudadas) ou ErroFiel."""
    m = copy.deepcopy(modelo or {})
    lim = {"salao_largura": (3, 80), "salao_comprimento": (3, 120), "salao_altura": (2, 30),
           "palco_largura": (1, 80), "palco_profundidade": (0.5, 40), "palco_altura": (0, 3)}
    val = {}
    for k, v in (novas or {}).items():
        if k not in lim or v in (None, ""):
            continue
        try:
            f = float(str(v).replace(",", "."))
        except ValueError:
            raise ErroFiel("medida inválida: " + dict(MEDIDAS)[k])
        lo, hi = lim[k]
        if not lo <= f <= hi:
            raise ErroFiel("{} fora do possível ({}–{} m)".format(dict(MEDIDAS)[k], lo, hi))
        val[k] = round(f, 2)
    d = m.setdefault("dimensoes", {})
    L0, P0, H0 = float(d.get("largura") or 14), float(d.get("profundidade") or 22), float(d.get("altura") or 7)
    sx = val.get("salao_largura", L0) / L0
    sy = val.get("salao_comprimento", P0) / P0
    sz = val.get("salao_altura", H0) / H0
    palco = next((e for e in m.get("elementos") or [] if e.get("tipo") == "palco"), None)
    alt0 = float(palco.get("altura") or 0) if palco else 0.0
    for e in m.get("elementos") or []:
        if e is palco:
            continue
        cx = (float(e.get("x") or 0) + float(e.get("largura") or 0) / 2) * sx
        e["largura"] = round(float(e.get("largura") or 0) * sx, 3)
        e["x"] = round(cx - e["largura"] / 2, 3)
        e["y"] = round(float(e.get("y") or 0) * sy, 3)
        e["profundidade"] = round(float(e.get("profundidade") or 0) * sy, 3)
        z = float(e.get("z") or 0)
        if palco and "palco_altura" in val and abs(z - alt0) < 0.01:
            e["z"] = val["palco_altura"]
        elif z > 0:
            e["z"] = round(z * sz, 3)
    for e in m.get("equipamentos") or []:
        if not e.get("posicao_estimada"):
            continue
        for k, s in (("x", sx), ("y", sy), ("z", sz)):
            if isinstance(e.get(k), (int, float)):
                e[k] = round(float(e[k]) * s, 3)
    d["largura"] = val.get("salao_largura", d.get("largura"))
    d["profundidade"] = val.get("salao_comprimento", d.get("profundidade"))
    d["altura"] = val.get("salao_altura", d.get("altura"))
    if palco:
        cx = (float(palco.get("x") or 0) + float(palco.get("largura") or 0) / 2) * sx
        palco["largura"] = val.get("palco_largura", round(float(palco.get("largura") or 0) * sx, 3))
        palco["x"] = round(max(0.0, cx - palco["largura"] / 2), 3)
        palco["profundidade"] = val.get("palco_profundidade", round(float(palco.get("profundidade") or 0) * sy, 3))
        palco["altura"] = val.get("palco_altura", palco.get("altura"))
    return m, sorted(val)


# -- o que vai para o ChurchManager (entrega 3) ---------------------------------------
def publicado(modelo_sobreposto, fiel, unidades=None):
    """{formato, modelo, calibracao}: o modelo ja com a calibracao por cima e,
    a parte, o estado de cada cabeca (ver docs/TEMPLO-FORMATO.md)."""
    m = modelo_sobreposto or {}
    chaves = ("id", "nome", "versao", "unidades", "dimensoes", "elementos", "tipos_de_equipamento", "equipamentos", "grupos", "vinculos")
    cabecas = []
    for u in unidades or []:
        c = ((fiel or {}).get("cabecas") or {}).get(str(u["id"])) or {}
        s = situacao(c)
        cabecas.append({"unidade": str(u["id"]), "nome": u.get("nome"), "vinculos": ["dmx-{}".format(b) for b in u.get("bases") or []],
                        "estado": _estado(c), "situacao": s["estado"], "marcas": s["marcas"], "erro_m": s["erro_m"]})
    return {"formato": "ponte-templo/{}".format(FORMATO),
            "modelo": {k: copy.deepcopy(m[k]) for k in chaves if k in m},
            "calibracao": {"cabecas": cabecas, "medidas": dict((fiel or {}).get("medidas") or {}),
                           "marcas": marcas(m)}}
