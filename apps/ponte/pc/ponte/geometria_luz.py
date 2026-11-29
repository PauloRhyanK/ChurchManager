"""Geometria das cabecas moveis: alvo no chao <-> pan/tilt (DMX).

Substitui, para quem tiver dados, a calibracao AFIM (adaptador_luz.calibrar):
ela era linear e nao conhecia a volta do motor. Aqui cada cabeca tem um
modelo geometrico pequeno:

    pan  = pan.zero  + pan.por_grau  * phi      (phi: direcao no plano, graus)
    tilt = tilt.zero + tilt.por_grau * theta    (theta: angulo a partir da vertical)

`por_grau` ja carrega o SENTIDO do eixo (negativo = anda ao contrario). A
posicao da cabeca (x, y, z) vem do modelo do templo. Os parametros saem dos
pontos medidos na igreja (minimos quadrados) ou, se a volta foi medida, so o
zero e ajustado.

Regras (LEIA-ME v0.2, LUZES-TETO-E-CALIBRACAO):
  * nada aqui envia luz: so conta;
  * a volta nunca e atravessada: entre as solucoes possiveis (phi + 360n, e a
    solucao "virada" phi + 180 com theta negativo) fica a que cabe nos limites
    e esta mais perto do RAMO medido; sem solucao nos limites, erro;
  * erro zero com poucos pontos NAO e qualidade: com pontos so suficientes
    para ajustar, o estado fica "medido sem conferencia";
  * estados: estimado < simulado < medido < validado. So "validado" libera
    movimento real automatico.
"""

import math

ESTADOS = ("estimado", "simulado", "medido", "validado")


class ErroGeometria(Exception):
    pass


def _angulos(cabeca, x, y, z=0.0):
    """(phi, theta) em graus da cabeca ate o ponto. phi: atan2(dy, dx) no
    plano do chao (x para a direita olhando da plateia, y para a plateia).
    theta: 0 = reto para baixo."""
    dx, dy, dz = float(x) - float(cabeca["x"]), float(y) - float(cabeca["y"]), float(cabeca["z"]) - float(z)
    if dz <= 0:
        raise ErroGeometria("o ponto está acima da cabeça")
    phi = math.degrees(math.atan2(dy, dx))
    theta = math.degrees(math.atan2(math.hypot(dx, dy), dz))
    return phi, theta


def _desenrolar(valores):
    """Tira saltos de 360 entre pontos vizinhos (phi perto de +-180)."""
    saida = []
    for v in valores:
        if saida:
            while v - saida[-1] > 180:
                v -= 360
            while v - saida[-1] < -180:
                v += 360
        saida.append(v)
    return saida


def _reta(xs, ys, inclinacao=None):
    """Minimos quadrados de y = a + b*x. Com `inclinacao` fixa, so o a."""
    n = len(xs)
    if inclinacao is not None:
        a = sum(y - inclinacao * x for x, y in zip(xs, ys)) / n
        return a, inclinacao
    mx, my = sum(xs) / n, sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx < 1e-9:
        raise ErroGeometria("os pontos estão na mesma direção: meça pontos espalhados")
    b = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx
    return my - b * mx, b


def ajustar(cabeca, pontos, unidades_por_volta=None, sentido=None):
    """Ajusta o modelo de uma cabeca com pontos [{x, y, pan, tilt}].

    `unidades_por_volta` {pan, tilt} (medido no passo da volta) fixa a escala;
    `sentido` {pan: +1/-1, tilt: +1/-1} fixa o sinal. Sem a volta, a escala
    sai dos pontos (precisa de 2+ pontos em direcoes diferentes; 3+ para ter
    conferencia). Escolhe o ramo do tilt (lado da vertical) que erra menos.
    Devolve o dicionario de `calibracao` (sem o estado)."""
    pts = [p for p in pontos or [] if all(k in p for k in ("x", "y", "pan", "tilt"))]
    upv = unidades_por_volta or {}
    sen = sentido or {}
    if len(pts) < 2:
        raise ErroGeometria("precisa de pelo menos 2 pontos medidos (melhor 4 a 6)")
    melhor = None
    for ramo in (1, -1):
        phis, thetas = [], []
        for p in pts:
            phi, theta = _angulos(cabeca, p["x"], p["y"], p.get("z", 0.0))
            if ramo < 0:
                phi, theta = phi + 180.0, -theta
            phis.append(phi)
            thetas.append(theta)
        phis = _desenrolar(phis)
        try:
            eixos = {}
            for eixo, angs in (("pan", phis), ("tilt", thetas)):
                fixa = None
                if upv.get(eixo):
                    fixa = abs(float(upv[eixo])) / 360.0 * (int(sen.get(eixo) or 1))
                zero, por_grau = _reta(angs, [float(p[eixo]) for p in pts], fixa)
                eixos[eixo] = {"zero": round(zero, 3), "por_grau": round(por_grau, 5)}
        except ErroGeometria:
            continue
        erro = max(abs(eixos[e]["zero"] + eixos[e]["por_grau"] * a - float(p[e]))
                   for p, ap, at in zip(pts, phis, thetas) for e, a in (("pan", ap), ("tilt", at)))
        if melhor is None or erro < melhor[0]:
            melhor = (erro, ramo, eixos)
    if melhor is None:
        raise ErroGeometria("os pontos não deixam calcular: meça pontos em direções diferentes")
    erro, ramo, eixos = melhor
    livres = sum(1 for e in ("pan", "tilt") if not upv.get(e)) + 2
    sem_conferencia = len(pts) * 2 <= livres
    return {
        "modelo": "geometrico",
        "pan": eixos["pan"], "tilt": eixos["tilt"], "ramo_tilt": ramo,
        "referencia": {"pan": round(sum(float(p["pan"]) for p in pts) / len(pts), 1),
                       "tilt": round(sum(float(p["tilt"]) for p in pts) / len(pts), 1)},
        "erro_max": round(erro, 2),
        "sem_conferencia": sem_conferencia,
        "pontos": [{k: p[k] for k in ("x", "y", "pan", "tilt") if k in p} for p in pts],
    }


def alvo_para_pan_tilt(cabeca, calibracao, x, y, limites=None, z=0.0):
    """(pan, tilt) inteiros para mirar no ponto, ou ErroGeometria.

    Gera as solucoes candidatas (voltas vizinhas e o lado virado do tilt),
    descarta as fora dos `limites` e fica com a mais perto da referencia (o
    ramo onde os pontos foram medidos). Nunca escolhe uma solucao que exija
    atravessar a volta: a referencia e o ramo medido, nao o valor anterior."""
    if not calibracao or calibracao.get("modelo") != "geometrico":
        raise ErroGeometria("sem calibração geométrica")
    phi, theta = _angulos(cabeca, x, y, z)
    pan, tilt = calibracao["pan"], calibracao["tilt"]
    lim = limites or {}
    lo_p, hi_p = (lim.get("pan") or [0, 255])[:2]
    lo_t, hi_t = (lim.get("tilt") or [0, 255])[:2]
    ref = calibracao.get("referencia") or {"pan": (lo_p + hi_p) / 2, "tilt": (lo_t + hi_t) / 2}
    candidatos = []
    for ramo in (1, -1):
        p_base = phi if ramo > 0 else phi + 180.0
        t_ang = theta if ramo > 0 else -theta
        for volta in range(-3, 4):
            pv = pan["zero"] + pan["por_grau"] * (p_base + 360.0 * volta)
            tv = tilt["zero"] + tilt["por_grau"] * t_ang
            if lo_p <= pv <= hi_p and lo_t <= tv <= hi_t:
                distancia = abs(pv - ref["pan"]) + abs(tv - ref["tilt"]) + (0 if ramo == calibracao.get("ramo_tilt", 1) else 1000)
                candidatos.append((distancia, pv, tv))
    if not candidatos:
        raise ErroGeometria("esse ponto fica fora da faixa segura desta luz")
    _, pv, tv = min(candidatos)
    return int(round(pv)), int(round(tv))


def pan_tilt_para_alvo(cabeca, calibracao, pan, tilt):
    """Onde o facho bate no chao para um pan/tilt (so para o desenho).
    None se aponta para cima ou sem calibracao."""
    if not calibracao or calibracao.get("modelo") != "geometrico":
        return None
    try:
        phi = (float(pan) - calibracao["pan"]["zero"]) / calibracao["pan"]["por_grau"]
        theta = (float(tilt) - calibracao["tilt"]["zero"]) / calibracao["tilt"]["por_grau"]
    except (ZeroDivisionError, KeyError, TypeError, ValueError):
        return None
    if abs(theta) >= 85:
        return None
    dist = math.tan(math.radians(abs(theta))) * float(cabeca["z"])
    if theta < 0:
        phi += 180.0
    return {"x": round(float(cabeca["x"]) + dist * math.cos(math.radians(phi)), 2),
            "y": round(float(cabeca["y"]) + dist * math.sin(math.radians(phi)), 2)}


def validar_pontos(cabeca, calibracao, pontos, tolerancia_m=0.5):
    """Confere a calibracao em pontos NAO usados no ajuste: onde o modelo diz
    que o facho bate, contra onde a pessoa viu (x, y). Devolve o resumo."""
    resultados = []
    for p in pontos or []:
        previsto = pan_tilt_para_alvo(cabeca, calibracao, p["pan"], p["tilt"])
        if previsto is None:
            resultados.append({"x": p["x"], "y": p["y"], "erro_m": None, "ok": False})
            continue
        erro = math.hypot(previsto["x"] - float(p["x"]), previsto["y"] - float(p["y"]))
        resultados.append({"x": p["x"], "y": p["y"], "previsto": previsto, "erro_m": round(erro, 2), "ok": erro <= tolerancia_m})
    ok = len(resultados) >= 2 and all(r["ok"] for r in resultados)
    return {"pontos": resultados, "tolerancia_m": tolerancia_m, "ok": ok}


def estado(calibracao):
    """O nivel de confianca de uma calibracao (ver ESTADOS)."""
    if not calibracao:
        return "estimado"
    if calibracao.get("estado") in ESTADOS:
        return calibracao["estado"]
    # Calibracao afim antiga: mediu pontos, mas nunca foi conferida.
    return "medido" if calibracao.get("pan") else "estimado"
