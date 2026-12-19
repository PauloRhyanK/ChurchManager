"""A linha do tempo de uma CENA DE MOVIMENTO: pontos com tempo, sem DMX.

Um movimento e uma lista de pontos. Cada ponto diz quanto tempo a luz leva
para chegar nele (`tempo`) e quanto tempo fica parada ali (`pausa`). No fim:

  uma       para no ultimo ponto
  repetir   volta ao primeiro e recomeca
  vai       volta pelo mesmo caminho, ponto a ponto, e vai de novo

Serve as cabecas moveis (ponte/movimento.py, no PC que alcanca a luz) e ao
beam (ponte/beam.py). Aqui so ha conta: quem chama diz o que e um "ponto"
(pan/tilt de cada cabeca, ou do beam) e o que fazer com o resultado.
"""

import math

FINS = ("uma", "repetir", "vai")
TEMPO_MIN = 0.5         # s: mais rapido que isso e tranco no motor
TEMPO_MAX = 60.0
PAUSA_MAX = 60.0
PONTOS_MAX = 12


def numero(v, menor, maior, padrao):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return padrao
    if not math.isfinite(n):
        return padrao
    return max(menor, min(maior, n))


def tempos(pontos):
    """[(tempo, pausa)] limpos, um por ponto."""
    return [(numero((p or {}).get("tempo"), TEMPO_MIN, TEMPO_MAX, 2.0), numero((p or {}).get("pausa"), 0.0, PAUSA_MAX, 0.0))
            for p in pontos]


def _suave(k):
    """Sai e chega devagar: sem tranco nas pontas."""
    k = max(0.0, min(1.0, k))
    return k * k * (3.0 - 2.0 * k)


def passos(tp, fim, do_inicio):
    """(inicial, ciclo) em passos (duracao_da_ida, indice_do_ponto, pausa).

    `do_inicio` True: a ida ao ponto 1 parte de onde a luz estava (cabecas,
    vindo da cena). False: comeca JA no ponto 1 (o beam abre no lugar)."""
    n = len(tp)
    inicial = [(tp[i][0], i, tp[i][1]) for i in range(n)]
    if not do_inicio:
        inicial[0] = (0.0, 0, tp[0][1])
    if n < 2 or fim == "uma":
        return inicial, []
    if fim == "repetir":
        return inicial, [(tp[i][0], i, tp[i][1]) for i in range(n)]
    volta = [(tp[i + 1][0], i, tp[i][1]) for i in range(n - 2, -1, -1)]
    ida = [(tp[i][0], i, tp[i][1]) for i in range(1, n)]
    return inicial, volta + ida


def _andar(lista, decorrido, de):
    """Onde se esta `decorrido` segundos depois de comecar `lista` em `de`.
    Devolve (de, ate, fracao) ou None se a lista acabou antes."""
    t = decorrido
    for ida, i, pausa in lista:
        if t < ida:
            return de, i, _suave(t / ida if ida > 0 else 1.0)
        t -= ida
        if t < pausa:
            return i, i, 1.0
        t -= pausa
        de = i
    return None


def onde(tp, fim, decorrido, do_inicio=True):
    """(de, ate, k): ir de `de` a `ate` (indices; -1 = de onde a luz estava)
    com a fracao `k` ja suavizada. Quem chama mistura os seus valores."""
    if not tp:
        return -1, -1, 0.0
    decorrido = max(0.0, float(decorrido))
    inicial, ciclo = passos(tp, fim, do_inicio)
    r = _andar(inicial, decorrido, -1)
    if r is not None:
        return r
    ultimo = len(tp) - 1
    dur = sum(ida + pausa for ida, _, pausa in ciclo)
    if not ciclo or dur <= 0:
        return ultimo, ultimo, 1.0
    gasto = sum(ida + pausa for ida, _, pausa in inicial)
    r = _andar(ciclo, (decorrido - gasto) % dur, ultimo)
    return r if r is not None else (ultimo, ultimo, 1.0)


def duracao(tp, fim, do_inicio=True):
    """Segundos ate parar (fim "uma") ou de uma volta inteira; para a tela."""
    inicial, ciclo = passos(tp, fim, do_inicio)
    return round(sum(a + p for a, _, p in inicial) + sum(a + p for a, _, p in ciclo), 1)


def misturar(a, b, k):
    return a + (b - a) * k
