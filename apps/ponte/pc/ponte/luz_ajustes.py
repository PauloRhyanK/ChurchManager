"""Ajustes rapidos de luz por grupo, por cima da cena salva (spec §5.5).

Pega o quadro da cena escolhida e muda SO os canais do grupo ajustado:
intensidade, cor e (onde ha) posicao. Os outros grupos ficam exatamente como
na cena. Um ajuste vale para o grupo inteiro ("teto") ou para UMA luz ("T3").
O canal do obturador so e mexido onde o grupo diz o valor `aberto` (as cabecas
moveis, que sem ele nao acendem): aberto ou fechado, nunca estrobo.

O mapa de canais vem de grupos_de_luz do config (o mesmo que as cenas e o
estudio usam): bases + deslocamentos (brilho, cores/paleta R G B W A, pan,
tilt). O ajuste nao e salvo como cena sozinho: salvar e outro pedido.
"""

from . import mapa_luz

CORES = {
    "vermelho": (255, 0, 0), "laranja": (255, 90, 0), "ambar": (255, 160, 0), "amarelo": (255, 220, 0),
    "verde": (0, 255, 40), "ciano": (0, 220, 255), "azul": (0, 40, 255), "roxo": (140, 0, 255),
    "rosa": (255, 40, 160), "branco": None,
}


class ErroAjuste(Exception):
    pass


def _offsets(g):
    cores = list(g.get("cores") or g.get("paleta") or [])
    nomes = ("r", "g", "b", "w", "a")
    return {n: int(o) for n, o in zip(nomes, cores)}


def _nome(nome, g):
    return str(g.get("nome") or str(nome).capitalize())


def _alvo(grupos, nome):
    """(grupo, enderecos) de um grupo ou de uma luz, ou (None, [])."""
    g = (grupos or {}).get(nome)
    if isinstance(g, dict):
        return g, [b for b in g.get("bases") or [] if isinstance(b, int)]
    for gid, g in (grupos or {}).items():
        if isinstance(g, dict):
            for luz, base in mapa_luz.luzes_do_grupo(gid, g):
                if luz == nome:
                    return g, [base]
    return None, []


def capacidades(grupos):
    """Para a tela: o que cada grupo deixa ajustar."""
    saida = []
    for nome, g in (grupos or {}).items():
        if not isinstance(g, dict):
            continue
        cores = _offsets(g)
        saida.append({"id": str(nome), "nome": _nome(nome, g), "quantos": len(g.get("bases") or []),
                      "luzes": [{"id": i, "base": b} for i, b in mapa_luz.luzes_do_grupo(nome, g)],
                      "intensidade": True, "cor": all(c in cores for c in ("r", "g", "b")),
                      "posicao": isinstance(g.get("pan"), int) and isinstance(g.get("tilt"), int)})
    return saida


def _hex(cor):
    if cor in CORES:
        return CORES[cor]
    texto = str(cor or "").lstrip("#")
    if len(texto) != 6:
        raise ErroAjuste("cor inválida")
    try:
        return tuple(int(texto[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        raise ErroAjuste("cor inválida")


def _limitar(v):
    return max(0, min(255, int(round(v))))


def quadro(look, grupos, ajustes):
    """Quadro completo (1..512) = cena + ajustes. Nao altera `look`."""
    canais = {c: 0 for c in range(1, 513)}
    for c, v in (look or {}).items():
        try:
            canais[int(c)] = _limitar(int(v))
        except (TypeError, ValueError):
            continue
    # Primeiro os grupos, depois as luzes: a luz escolhida sozinha vence.
    for nome, aj in sorted((ajustes or {}).items(), key=lambda x: x[0] not in (grupos or {})):
        g, bases = _alvo(grupos, nome)
        if g is None:
            raise ErroAjuste("luz desconhecida: {}".format(nome))
        cores = _offsets(g)
        for base in bases:
            if aj.get("cor") is not None and all(c in cores for c in ("r", "g", "b")):
                rgb = _hex(aj["cor"])
                if rgb is None:                       # branco: canal W se houver
                    if "w" in cores:
                        rgb = (0, 0, 0)
                        canais[base + cores["w"]] = 255
                    else:
                        rgb = (255, 255, 255)
                else:
                    for extra in ("w", "a"):
                        if extra in cores:
                            canais[base + cores[extra]] = 0
                for n, v in zip(("r", "g", "b"), rgb):
                    canais[base + cores[n]] = v
            if aj.get("intensidade") is not None:
                pct = max(0.0, min(100.0, float(aj["intensidade"]))) / 100.0
                if isinstance(g.get("brilho"), int):
                    canais[base + g["brilho"]] = _limitar(255 * pct)
                else:
                    # Sem canal de brilho (a barra): escala as cores.
                    for off in cores.values():
                        original = canais[base + off] if aj.get("cor") is not None else int((look or {}).get(base + off, (look or {}).get(str(base + off), 0)) or 0)
                        canais[base + off] = _limitar(original * pct)
            if isinstance(g.get("aberto"), int) and isinstance(g.get("obturador"), int) and \
                    (aj.get("cor") is not None or aj.get("intensidade") is not None):
                canais[base + g["obturador"]] = g["aberto"] if any(canais[base + o] for o in cores.values()) else 0
            for eixo in ("pan", "tilt"):
                if aj.get(eixo) is not None and isinstance(g.get(eixo), int):
                    canais[base + g[eixo]] = _limitar(float(aj[eixo]))
    return canais


def diferente(look, quadro_atual):
    """O quadro difere da cena salva?"""
    for c in range(1, 513):
        salvo = int((look or {}).get(c, (look or {}).get(str(c), 0)) or 0)
        if salvo != quadro_atual.get(c, 0):
            return True
    return False


def ler(look, grupos):
    """Le uma cena POR GRUPO, para a mesa mostrar e editar: [{id, nome,
    quantos, cor ("#rrggbb" na forca cheia, ou None), intensidade (0-100),
    pode_cor, so_cores}]. `so_cores` = grupo sem canal de brilho (a barra):
    ali a forca e a propria cor. A cor e a media dos refletores acesos do
    grupo; a tela pinta o GRUPO, nunca diz qual refletor e qual."""
    canais = {}
    for c, v in (look or {}).items():
        try:
            canais[int(c)] = _limitar(int(v))
        except (TypeError, ValueError):
            continue
    saida = []
    for cap in capacidades(grupos):
        g = grupos[cap["id"]]
        item = dict(_ler_bases(canais, g, [l["base"] for l in cap["luzes"]], cap["cor"]),
                    id=cap["id"], nome=cap["nome"], quantos=cap["quantos"])
        item["luzes"] = [dict(_ler_bases(canais, g, [l["base"]], cap["cor"]), id=l["id"]) for l in cap["luzes"]]
        saida.append(item)
    return saida


def _ler_bases(canais, g, bases, pode_cor):
    cores = _offsets(g)
    brilho = g.get("brilho") if isinstance(g.get("brilho"), int) else None
    soma, acesos, forcas = [0.0, 0.0, 0.0], 0, []
    for base in bases:
        v = {n: canais.get(base + o, 0) for n, o in cores.items()}
        w, a = v.get("w", 0), v.get("a", 0)
        rgb = [v.get("r", 0) + w + a, v.get("g", 0) + w + a * 0.75, v.get("b", 0) + w]
        maior = max(rgb) if pode_cor else 0
        forca = canais.get(base + brilho, 0) / 255.0 if brilho is not None else min(255.0, maior) / 255.0
        if isinstance(g.get("aberto"), int) and isinstance(g.get("obturador"), int) and not canais.get(base + g["obturador"]):
            forca = 0.0         # cabeca com o obturador fechado: apagada
        forcas.append(forca)
        if maior >= 12 and forca > 0:
            acesos += 1
            soma = [s + x * 255.0 / maior for s, x in zip(soma, rgb)]
    cor = None
    if acesos:
        media = [s / acesos for s in soma]
        topo = max(media) or 1
        cor = "#{:02x}{:02x}{:02x}".format(*(_limitar(x * 255 / topo) for x in media))
    return {"cor": cor, "intensidade": int(round(100 * max(forcas))) if forcas else 0,
            "pode_cor": pode_cor, "so_cores": brilho is None}


def completar(look, grupos, ajustes):
    """Nos grupos sem canal de brilho, a forca escala a cor ja gravada: pedir
    50% duas vezes daria 25%. Para a forca pedida ser a forca final, manda a
    cor junto (na forca cheia), lida da propria cena quando nao veio."""
    lidas = {}
    for x in ler(look, grupos):
        lidas[x["id"]] = x
        for luz in x["luzes"]:
            lidas[luz["id"]] = luz
    saida = {}
    for nome, aj in (ajustes or {}).items():
        if not isinstance(aj, dict):
            raise ErroAjuste("ajuste inválido para {}".format(nome))
        if nome not in lidas:
            raise ErroAjuste("luz desconhecida: {}".format(nome))
        novo = {k: aj[k] for k in ("cor", "intensidade", "pan", "tilt") if aj.get(k) is not None}
        info = lidas[nome]
        if info["so_cores"] and "cor" in novo and "intensidade" not in novo:
            # Trocar so a cor mantem a forca que a tela mostra.
            dona = next((ajustes.get(x["id"]) or {} for x in lidas.values() if any(l["id"] == nome for l in x.get("luzes") or [])), {})
            forca = dona.get("intensidade")
            novo["intensidade"] = forca if forca is not None else info["intensidade"] or 100
        if info["so_cores"] and "intensidade" in novo and "cor" not in novo:
            if "luzes" in info:
                # Cada luz mantem a cor dela.
                for luz in info["luzes"]:
                    saida[luz["id"]] = dict({"cor": luz["cor"] or info["cor"] or "#ffffff", "intensidade": novo["intensidade"]},
                                            **(saida.get(luz["id"]) or {}))
                del novo["intensidade"]
            else:
                grupo = next((x["id"] for x in lidas.values() if any(l["id"] == nome for l in x.get("luzes") or [])), None)
                novo["cor"] = ((ajustes.get(grupo) or {}).get("cor") or (saida.get(nome) or {}).get("cor")
                               or info["cor"] or (lidas.get(grupo) or {}).get("cor") or "#ffffff")
        saida[nome] = dict(saida.get(nome) or {}, **novo)
    return saida


def juntar(ajustes, grupos, alvo, mudancas):
    """Os ajustes com mais um pedido. Mexer no grupo inteiro desfaz, so no que
    mudou, o que as luzes dele tinham de proprio."""
    novo = {k: dict(v) for k, v in (ajustes or {}).items()}
    novo[alvo] = dict(novo.get(alvo) or {}, **mudancas)
    if alvo in (grupos or {}):
        for luz, _ in mapa_luz.luzes_do_grupo(alvo, grupos[alvo]):
            if luz in novo:
                novo[luz] = {k: v for k, v in novo[luz].items() if k not in mudancas}
                if not novo[luz]:
                    del novo[luz]
    return novo
