"""Estado VIRTUAL da luz: o que cada aparelho do modelo estaria fazendo.

Camadas separadas (LEIA-ME v0.2):
  modelo (templo.py)  ->  estado virtual (aqui)  ->  quadro DMX (adaptador_luz.py)
                                                   ->  envio (luzes.py, so modo real)

Aqui nada envia e nada conhece rede. Duas entradas:
  * INTENCOES da tela {alvo: {cor, intensidade, pan, tilt, alvo:{x,y}}}, onde
    alvo e um aparelho ou um grupo;
  * um QUADRO DMX (cena salva), lido de volta pelo modelo, para desenhar a
    cena sem acender nada.

UNIDADE DE CONTROLE: aparelhos que dividem um vinculo (o mesmo endereco DMX)
recebem sempre os mesmos valores. Sem vinculo, o campo `par` do modelo faz o
mesmo papel (a cabeca 1 e a 6 andam juntas mesmo antes de achar o endereco).
Pedir valores diferentes para a mesma unidade e CONTRADITORIO e e recusado;
pedir um alvo para um par mostra os dois fachos (paralelos), sem prometer que
os dois batem no mesmo ponto.
"""

from . import geometria_luz


class ErroConflito(Exception):
    pass


CAMPOS = ("cor", "intensidade", "pan", "tilt", "alvo")


def unidade_de(e):
    if e.get("vinculo"):
        return "vinculo:" + str(e["vinculo"])
    if e.get("par"):
        return "par:" + str(e["par"])
    return "eq:" + str(e["id"])


def unidades(modelo):
    """{unidade: [ids na ordem do modelo]}"""
    saida = {}
    for e in modelo.get("equipamentos") or []:
        saida.setdefault(unidade_de(e), []).append(e["id"])
    return saida


def membros(modelo, alvo):
    equips = [e["id"] for e in modelo.get("equipamentos") or []]
    if alvo in equips:
        return [alvo]
    grupo = next((g for g in modelo.get("grupos") or [] if g.get("id") == alvo), None)
    if grupo is None:
        raise ErroConflito("aparelho ou grupo desconhecido: {}".format(alvo))
    return [m for m in grupo.get("membros") or [] if m in equips]


def _igual(a, b):
    if isinstance(a, dict) and isinstance(b, dict):
        return all(abs(float(a.get(k, 0)) - float(b.get(k, 0))) < 1e-6 for k in ("x", "y"))
    return a == b


def resolver(modelo, intencoes):
    """Junta as intencoes por unidade de controle. Levanta ErroConflito se a
    mesma unidade recebe valores diferentes. Devolve
    {unidade: {"campos": {...}, "referencia": id do aparelho que pediu o alvo}}."""
    por_id = {e["id"]: e for e in modelo.get("equipamentos") or []}
    saida = {}
    for alvo, quer in (intencoes or {}).items():
        if not isinstance(quer, dict):
            raise ErroConflito("pedido inválido para {}".format(alvo))
        for eid in membros(modelo, alvo):
            u = unidade_de(por_id[eid])
            reg = saida.setdefault(u, {"campos": {}, "origem": {}, "referencia": None})
            for campo in CAMPOS:
                if quer.get(campo) is None:
                    continue
                valor = quer[campo]
                if campo in reg["campos"] and not _igual(reg["campos"][campo], valor):
                    nomes = sorted({por_id[i].get("nome") or i for i in unidades(modelo)[u]})
                    raise ErroConflito("{} dividem o mesmo controle: não dá para pedir {} diferentes ao mesmo tempo".format(
                        " e ".join(nomes), {"alvo": "miras", "cor": "cores"}.get(campo, campo)))
                reg["campos"][campo] = valor
                if campo == "alvo" and reg["referencia"] is None:
                    reg["referencia"] = eid
    return saida


def estado(modelo, intencoes):
    """Estado virtual por aparelho: {id: {cor, intensidade, pan, tilt, alvo,
    referencia, compartilha, avisos}}. O alvo dos outros membros de um par e
    o facho PARALELO (mesmos valores DMX, outra posicao no teto)."""
    resolvido = resolver(modelo, intencoes)
    grupos = unidades(modelo)
    por_id = {e["id"]: e for e in modelo.get("equipamentos") or []}
    tipos = {t["id"]: t for t in modelo.get("tipos_de_equipamento") or []}
    saida = {}
    for u, ids in grupos.items():
        reg = resolvido.get(u)
        if reg is None:
            continue
        campos = reg["campos"]
        ref = por_id[reg["referencia"]] if reg["referencia"] else None
        for eid in ids:
            e = por_id[eid]
            caps = set((tipos.get(e.get("tipo")) or {}).get("capacidades") or [])
            item = {"compartilha": [i for i in ids if i != eid], "avisos": []}
            for campo in ("cor", "intensidade"):
                if campo in campos:
                    item[campo] = campos[campo]
            quer_pos = any(k in campos for k in ("pan", "tilt", "alvo"))
            if quer_pos and (e.get("fixo") or "pan_tilt" not in caps):
                item["avisos"].append("{} não se move".format(e.get("nome") or eid))
            elif quer_pos:
                for k in ("pan", "tilt"):
                    if k in campos:
                        item[k] = campos[k]
                if "alvo" in campos and ref is not None:
                    a = campos["alvo"]
                    if eid == ref["id"]:
                        item["alvo"] = {"x": float(a["x"]), "y": float(a["y"])}
                        item["referencia"] = True
                    else:
                        dx, dy = float(a["x"]) - float(ref["x"]), float(a["y"]) - float(ref["y"])
                        espelho = e.get("mesmo_lado_do_par") is False
                        item["alvo"] = {"x": round(float(e["x"]) + (-dx if espelho else dx), 2), "y": round(float(e["y"]) + dy, 2)}
                        item["avisos"].append("{} segue {} (mesmo controle): o facho vai {}, não para o mesmo ponto".format(
                            e.get("nome") or eid, ref.get("nome") or ref["id"],
                            "para o lado oposto (par invertido)" if espelho else "paralelo"))
            saida[eid] = item
    return saida


def _hex(r, g, b):
    return "#{:02x}{:02x}{:02x}".format(*(max(0, min(255, int(v))) for v in (r, g, b)))


def estado_do_quadro(modelo, quadro):
    """Le uma cena (quadro DMX {canal: valor}) pelo modelo, para DESENHAR.
    So aparelhos com vinculo DMX e canais conhecidos; os outros ficam como
    "desconhecido" (nao se inventa o que o canal faz)."""
    canais = {}
    for c, v in (quadro or {}).items():
        try:
            canais[int(c)] = int(v)
        except (TypeError, ValueError):
            continue
    tipos = {t["id"]: t for t in modelo.get("tipos_de_equipamento") or []}
    vinculos = {v["id"]: v for v in modelo.get("vinculos") or []}
    saida = {}
    for e in modelo.get("equipamentos") or []:
        v = vinculos.get(e.get("vinculo"))
        rel = (tipos.get(e.get("tipo")) or {}).get("canais") or {}
        if not v or v.get("adaptador") != "dmx" or not isinstance(v.get("endereco"), int) or not rel:
            saida[e["id"]] = {"desconhecido": True}
            continue
        base = v["endereco"]
        val = {k: canais.get(base + int(o), 0) for k, o in rel.items()}
        item = {}
        if all(k in val for k in ("r", "g", "b")):
            w = val.get("w", 0) + val.get("a", 0) * 0.6
            r, g, b = val["r"] + w, val["g"] + w * (0.85 if val.get("a") else 1), val["b"] + w * (0.4 if val.get("a") else 1)
            maior = max(r, g, b)
            if maior > 0:
                item["cor"] = _hex(r * 255 / maior, g * 255 / maior, b * 255 / maior)
            item["intensidade"] = round(min(255, maior) / 2.55)
        if "dimmer" in val:
            item["intensidade"] = round(val["dimmer"] / 2.55)
        if (tipos.get(e.get("tipo")) or {}).get("aberto") and not val.get("estrobo"):
            item["intensidade"] = 0         # obturador fechado: apagada
        for k in ("pan", "tilt"):
            if k in val:
                item[k] = val[k]
        if "pan" in item and "tilt" in item:
            alvo = geometria_luz.pan_tilt_para_alvo(e, e.get("calibracao"), item["pan"], item["tilt"])
            if alvo:
                item["alvo"] = alvo
        saida[e["id"]] = item
    return saida
