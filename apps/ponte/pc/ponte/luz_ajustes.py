"""Ajustes rapidos de luz por grupo, por cima da cena salva (spec §5.5).

Pega o quadro da cena escolhida e muda SO os canais do grupo ajustado:
intensidade, cor e (onde ha) posicao. Os outros grupos ficam exatamente como
na cena. O canal do obturador (estrobo) nunca e mexido aqui.

O mapa de canais vem de grupos_de_luz do config (o mesmo que as cenas e o
estudio usam): bases + deslocamentos (brilho, cores/paleta R G B W A, pan,
tilt). O ajuste nao e salvo como cena sozinho: salvar e outro pedido.
"""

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


def capacidades(grupos):
    """Para a tela: o que cada grupo deixa ajustar."""
    saida = []
    for nome, g in (grupos or {}).items():
        if not isinstance(g, dict):
            continue
        cores = _offsets(g)
        saida.append({"id": str(nome), "nome": str(nome).capitalize(), "quantos": len(g.get("bases") or []),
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
    for nome, aj in (ajustes or {}).items():
        g = (grupos or {}).get(nome)
        if not isinstance(g, dict):
            raise ErroAjuste("grupo de luz desconhecido: {}".format(nome))
        cores = _offsets(g)
        for base in g.get("bases") or []:
            if not isinstance(base, int):
                continue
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
        cores = _offsets(g)
        bases = [b for b in g.get("bases") or [] if isinstance(b, int)]
        brilho = g.get("brilho") if isinstance(g.get("brilho"), int) else None
        soma, acesos, forcas = [0.0, 0.0, 0.0], 0, []
        for base in bases:
            v = {n: canais.get(base + o, 0) for n, o in cores.items()}
            w, a = v.get("w", 0), v.get("a", 0)
            rgb = [v.get("r", 0) + w + a, v.get("g", 0) + w + a * 0.75, v.get("b", 0) + w]
            maior = max(rgb) if cap["cor"] else 0
            forca = canais.get(base + brilho, 0) / 255.0 if brilho is not None else min(255.0, maior) / 255.0
            forcas.append(forca)
            if maior >= 12 and forca > 0:
                acesos += 1
                soma = [s + x * 255.0 / maior for s, x in zip(soma, rgb)]
        cor = None
        if acesos:
            media = [s / acesos for s in soma]
            topo = max(media) or 1
            cor = "#{:02x}{:02x}{:02x}".format(*(_limitar(x * 255 / topo) for x in media))
        saida.append({"id": cap["id"], "nome": cap["nome"], "quantos": len(bases), "cor": cor,
                      "intensidade": int(round(100 * max(forcas))) if forcas else 0,
                      "pode_cor": cap["cor"], "so_cores": brilho is None})
    return saida


def completar(look, grupos, ajustes):
    """Nos grupos sem canal de brilho, a forca escala a cor ja gravada: pedir
    50% duas vezes daria 25%. Para a forca pedida ser a forca final, manda a
    cor junto (na forca cheia), lida da propria cena quando nao veio."""
    lidas = {x["id"]: x for x in ler(look, grupos)}
    saida = {}
    for nome, aj in (ajustes or {}).items():
        if not isinstance(aj, dict):
            raise ErroAjuste("ajuste inválido para {}".format(nome))
        if nome not in (grupos or {}):
            raise ErroAjuste("grupo de luz desconhecido: {}".format(nome))
        novo = {k: aj[k] for k in ("cor", "intensidade", "pan", "tilt") if aj.get(k) is not None}
        info = lidas.get(nome) or {}
        if info.get("so_cores") and "intensidade" in novo and "cor" not in novo:
            novo["cor"] = info.get("cor") or "#ffffff"
        saida[nome] = novo
    return saida
