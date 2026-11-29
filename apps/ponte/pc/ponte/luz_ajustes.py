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
