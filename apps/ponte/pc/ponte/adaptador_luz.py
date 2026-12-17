"""Adaptador de luz pelo MODELO do templo (spec §7).

Traduz intencoes semanticas ("refletor X em azul a 60%", "cabeca Y mirando
o pulpito") em canais DMX, usando o que o modelo diz: o TIPO do equipamento
(capacidades e canais relativos) e o VINCULO (endereco). Nada aqui conhece
quantidade fixa de luz ou grupo, e nada aqui envia: devolve o quadro; quem
manda (e so com o modo real ligado) e o app.

Regras de seguranca:
  * canal de estrobo NUNCA pisca: so e escrito no tipo que diz o valor `aberto`
    (cabeca movel, que sem ele nao acende), aberto ou fechado;
  * equipamento marcado `fixo: true` (ex.: a luz da frente, que a camera
    precisa) nao recebe posicao;
  * pan/tilt ficam dentro dos `limites` do tipo/equipamento;
  * alvo so vira pan/tilt com CALIBRACAO (3+ pontos medidos na igreja);
  * o quadro parte do atual: o que nao foi pedido fica como esta;
  * aparelhos que dividem um vinculo (pares do teto) sao UMA unidade: pedidos
    contraditorios para ela sao recusados (luz_virtual.resolver), e a posicao
    e escrita uma vez so, pela cabeca de referencia;
  * calibracao geometrica (geometria_luz) quando existir; a afim antiga
    continua valendo para quem ainda a tem.
"""

from . import geometria_luz, luz_virtual

CORES = {
    "vermelho": (255, 0, 0), "laranja": (255, 90, 0), "ambar": (255, 160, 0), "amarelo": (255, 220, 0),
    "verde": (0, 255, 40), "ciano": (0, 220, 255), "azul": (0, 40, 255), "roxo": (140, 0, 255),
    "rosa": (255, 40, 160), "branco": (255, 255, 255),
}


class ErroAdaptador(Exception):
    pass


def _rgb(cor):
    if cor in CORES:
        return CORES[cor]
    texto = str(cor or "").lstrip("#")
    if len(texto) != 6:
        raise ErroAdaptador("cor inválida")
    try:
        return tuple(int(texto[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        raise ErroAdaptador("cor inválida")


def _limitar(v, lo=0, hi=255):
    return max(lo, min(hi, int(round(float(v)))))


# -- calibracao: alvo no chao (x, y em metros) -> (pan, tilt) ------------------

def _resolver3(m, v):
    """Resolve m (3x3) * x = v por Cramer. None se singular."""
    def det(a):
        return (a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
                + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]))
    d = det(m)
    if abs(d) < 1e-9:
        return None
    saida = []
    for col in range(3):
        a = [list(linha) for linha in m]
        for lin in range(3):
            a[lin][col] = v[lin]
        saida.append(det(a) / d)
    return saida


def calibrar(pontos):
    """Ajuste afim por minimos quadrados: pan = a*x + b*y + c (idem tilt).
    `pontos`: [{x, y, pan, tilt}] medidos no palco (3 ou mais, nao alinhados).
    Devolve {"pan": [a, b, c], "tilt": [...], "erro_max"} ou levanta."""
    pts = [p for p in pontos or [] if all(k in p for k in ("x", "y", "pan", "tilt"))]
    if len(pts) < 3:
        raise ErroAdaptador("a calibração precisa de pelo menos 3 pontos medidos")
    sxx = sum(p["x"] ** 2 for p in pts)
    sxy = sum(p["x"] * p["y"] for p in pts)
    syy = sum(p["y"] ** 2 for p in pts)
    sx = sum(p["x"] for p in pts)
    sy = sum(p["y"] for p in pts)
    n = float(len(pts))
    m = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]]
    saida = {}
    for eixo in ("pan", "tilt"):
        v = [sum(p["x"] * p[eixo] for p in pts), sum(p["y"] * p[eixo] for p in pts), sum(p[eixo] for p in pts)]
        coef = _resolver3(m, v)
        if coef is None:
            raise ErroAdaptador("os pontos estão alinhados: meça pontos espalhados pelo palco")
        saida[eixo] = coef
    saida["erro_max"] = round(max(abs(sum(c * t for c, t in zip(saida[e], (p["x"], p["y"], 1))) - p[e])
                                  for p in pts for e in ("pan", "tilt")), 2)
    return saida


def alvo_para_pan_tilt(calibracao, x, y, limites=None):
    if not calibracao or "pan" not in calibracao:
        raise ErroAdaptador("este refletor não foi calibrado: o alvo só existe no desenho")
    pan = sum(c * t for c, t in zip(calibracao["pan"], (x, y, 1)))
    tilt = sum(c * t for c, t in zip(calibracao["tilt"], (x, y, 1)))
    lim = limites or {}
    lo_p, hi_p = (lim.get("pan") or [0, 255])[:2]
    lo_t, hi_t = (lim.get("tilt") or [0, 255])[:2]
    return _limitar(pan, lo_p, hi_p), _limitar(tilt, lo_t, hi_t)


# -- intencoes -> quadro ------------------------------------------------------------

def membros(modelo, alvo):
    """Ids de equipamento de um alvo (id de equipamento ou de grupo)."""
    equips = {e["id"] for e in modelo.get("equipamentos") or []}
    if alvo in equips:
        return [alvo]
    grupo = next((g for g in modelo.get("grupos") or [] if g["id"] == alvo), None)
    if grupo is None:
        raise ErroAdaptador("refletor ou grupo desconhecido: {}".format(alvo))
    return [m for m in grupo.get("membros") or [] if m in equips]


def quadro(modelo, atual, intencoes, exigir_validada=False):
    """Quadro (1..512) = `atual` + intencoes. intencoes: {alvo: {intensidade
    (0-100), cor, pan, tilt (0-255), alvo: {x, y}}}. Devolve (quadro, avisos)."""
    try:
        luz_virtual.resolver(modelo, intencoes)
    except luz_virtual.ErroConflito as erro:
        raise ErroAdaptador(str(erro))
    canais = {c: 0 for c in range(1, 513)}
    for c, v in (atual or {}).items():
        try:
            canais[int(c)] = _limitar(v)
        except (TypeError, ValueError):
            continue
    tipos = {t["id"]: t for t in modelo.get("tipos_de_equipamento") or []}
    vinculos = {v["id"]: v for v in modelo.get("vinculos") or []}
    por_id = {e["id"]: e for e in modelo.get("equipamentos") or []}
    avisos = []
    posicionadas = {}   # unidade de controle -> nome de quem ja escreveu a posicao
    for alvo, quer in (intencoes or {}).items():
        for eid in membros(modelo, alvo):
            e = por_id[eid]
            tipo = tipos.get(e.get("tipo")) or {}
            rel = dict(tipo.get("canais") or {})
            v = vinculos.get(e.get("vinculo"))
            if not v or v.get("adaptador") != "dmx" or not isinstance(v.get("endereco"), int):
                avisos.append("{}: sem endereço DMX (só no desenho)".format(e.get("nome") or eid))
                continue
            base = v["endereco"]
            caps = set(tipo.get("capacidades") or [])

            def por(cap, valor):
                if cap == "estrobo" or cap not in rel:
                    return
                canal = base + int(rel[cap])
                if 1 <= canal <= 512:
                    canais[canal] = _limitar(valor)
            if quer.get("cor") is not None and "rgb" in caps:
                r, g, b = _rgb(quer["cor"])
                if quer["cor"] == "branco" and "w" in rel:
                    r = g = b = 0
                    por("w", 255)
                else:
                    por("w", 0)
                    por("a", 0)
                por("r", r)
                por("g", g)
                por("b", b)
            if quer.get("intensidade") is not None:
                pct = max(0.0, min(100.0, float(quer["intensidade"]))) / 100.0
                if "dimmer" in rel:
                    por("dimmer", 255 * pct)
                else:
                    for cap in ("r", "g", "b", "w", "a"):
                        if cap in rel:
                            por(cap, canais[base + int(rel[cap])] * pct)
            if isinstance(tipo.get("aberto"), int) and "estrobo" in rel and \
                    (quer.get("cor") is not None or quer.get("intensidade") is not None):
                acesa = any(canais[base + int(rel[c])] for c in ("r", "g", "b", "w", "a") if c in rel)
                canais[base + int(rel["estrobo"])] = tipo["aberto"] if acesa else 0
            querpos = any(quer.get(k) is not None for k in ("pan", "tilt", "alvo"))
            if querpos and ("pan_tilt" not in caps or e.get("fixo")):
                avisos.append("{}: não se move{}".format(e.get("nome") or eid, " (fixo)" if e.get("fixo") else ""))
                continue
            limites = e.get("limites") or tipo.get("limites") or {}
            if not querpos:
                continue
            unidade = luz_virtual.unidade_de(e)
            if unidade in posicionadas:
                avisos.append("{}: segue {} (mesmo controle)".format(e.get("nome") or eid, posicionadas[unidade]))
                continue
            posicionadas[unidade] = e.get("nome") or eid
            if quer.get("alvo") is not None:
                if exigir_validada and geometria_luz.estado(e.get("calibracao")) != "validado":
                    avisos.append("{}: mira no palco só com calibração validada (fica no desenho)".format(e.get("nome") or eid))
                    continue
                try:
                    cal = e.get("calibracao") or {}
                    if cal.get("modelo") == "geometrico":
                        pan, tilt = geometria_luz.alvo_para_pan_tilt(e, cal, float(quer["alvo"]["x"]), float(quer["alvo"]["y"]), limites)
                    else:
                        pan, tilt = alvo_para_pan_tilt(cal, float(quer["alvo"]["x"]), float(quer["alvo"]["y"]), limites)
                except (ErroAdaptador, geometria_luz.ErroGeometria, KeyError, TypeError, ValueError) as erro:
                    avisos.append("{}: {}".format(e.get("nome") or eid, erro))
                    continue
                por("pan", pan)
                por("tilt", tilt)
            for eixo in ("pan", "tilt"):
                if quer.get(eixo) is not None:
                    lo, hi = (limites.get(eixo) or [0, 255])[:2]
                    por(eixo, max(lo, min(hi, float(quer[eixo]))))
    return canais, avisos


def canais_de_posicao(modelo, equipamentos):
    """Os canais de pan/tilt destes refletores (para quem so mexe na posicao,
    como um percurso, nao regravar o resto do palco)."""
    tipos = {t["id"]: t for t in modelo.get("tipos_de_equipamento") or []}
    vinculos = {v["id"]: v for v in modelo.get("vinculos") or []}
    saida = []
    for e in modelo.get("equipamentos") or []:
        if e["id"] not in equipamentos:
            continue
        rel = (tipos.get(e.get("tipo")) or {}).get("canais") or {}
        v = vinculos.get(e.get("vinculo")) or {}
        if not isinstance(v.get("endereco"), int):
            continue
        for eixo in ("pan", "tilt"):
            if eixo in rel and 1 <= v["endereco"] + int(rel[eixo]) <= 512:
                saida.append(v["endereco"] + int(rel[eixo]))
    return saida
