"""O mapa DMX v3 da igreja (catalogo de 16/12/2026): cada luz tem o endereco dela.

Antes, 3 blocos moviam 6 cabecas, 2 blocos as 6 fixas e 1 as 3 da frente. As
luzes foram reenderecadas NOS APARELHOS; aqui moram os enderecos novos e a
traducao de tudo que cada PC ja tinha salvo no mapa antigo:

  adaptar_config   grupos, protecao do seguidor, cenas do config, nomes
  traduzir         uma cena {canal: valor} do mapa antigo -> novo
  adaptar_modelo   o desenho do templo (enderecos por aparelho)
  seguro           a trava por canal, aplicada por todos os drivers

O config.yaml de cada PC e escrito a mao e nao vem na atualizacao: ele NAO e
regravado, e traduzido na memoria quando ainda traz os enderecos antigos.
Uma igreja com outros enderecos nao e reconhecida e nada muda para ela.
"""

import copy
import os
import re
import shutil

from . import beam

VERSAO = 3

# `sem_movimento`: a luz da frente nunca entra em movimento (camera e rosto).
# `aberto`: valor do obturador que acende sem piscar. ST-710: 0-7 apaga, 8-134
# dimmer, 135-239 ESTROBO, 240-255 aceso.
# Fixas (SOG-1465), conferido na igreja em 17/12/2026: R G B W Ambar do +0 ao
# +4 e SEM canal de forca (o catalogo v3 errou isso); a cor e a forca, como na
# barra antiga. +5 a +8 ficam em 0 ate alguem testar o que fazem.
# `passos`: o passo de cada cabeca nos giros. As dos pares (1+6, 2+3, 4+5)
# andam juntas, como sempre andaram; cor e forca sao de cada uma.
GRUPOS = {
    "cortina": {"nome": "Cortina", "luzes": ["C1", "C2", "C3", "C4"], "bases": [241, 251, 261, 271],
                "brilho": 0, "obturador": 1, "paleta": [4, 5, 6, 7, 8]},
    "teto": {"nome": "Móveis", "luzes": ["T1", "T2", "T3", "T4", "T5", "T6"], "bases": [113, 129, 145, 161, 177, 193],
             "pan": 0, "tilt": 2, "obturador": 5, "aberto": 255, "paleta": [6, 7, 8, 9], "passos": [1, 0, 0, 2, 2, 1]},
    "barra": {"nome": "Fixas do teto", "luzes": ["F1", "F2", "F3", "F4", "F5", "F6"], "bases": [49, 59, 69, 79, 89, 99],
              "cores": [0, 1, 2, 3, 4], "paleta": [0, 1, 2, 3, 4]},
    "frente": {"nome": "Frente", "luzes": ["FR1", "FR2", "FR3"], "bases": [1, 17, 33],
               "cores": [0, 1, 2, 3], "sem_movimento": True},
}
TAMANHO = {"cortina": 9, "teto": 14, "barra": 9, "frente": 16}

# Canais (a partir do endereco) que ficam SEMPRE em 0: programas, som, reset.
TRAVAS = {"cortina": (2, 3), "teto": (10, 11, 12, 13), "barra": (5, 6, 7, 8)}

ROTULOS = {
    "cortina": ("força", "estrobo", "programa (travado)", "velocidade do programa (travado)",
                "vermelho", "verde", "azul", "branco", "âmbar"),
    "teto": ("pan", "pan fino", "tilt", "tilt fino", "velocidade do pan/tilt", "obturador", "vermelho", "verde",
             "azul", "branco", "cor pronta (travado)", "velocidade da cor (travado)", "modo (travado)", "reset (travado)"),
    "barra": ("vermelho", "verde", "azul", "branco", "âmbar", "sem uso (travado)", "sem uso (travado)",
              "sem uso (travado)", "sem uso (travado)"),
    "frente": ("vermelho (a confirmar)", "verde (a confirmar)", "azul (a confirmar)", "branco (a confirmar)"),
}

# O mapa de 08/11/2026: endereco antigo -> enderecos novos das luzes do bloco.
ANTIGO = {
    "cortina": {49: [241], 65: [251], 81: [261], 97: [271]},
    "teto": {113: [129, 145], 129: [113, 193], 145: [161, 177]},
    "barra": {17: [49, 59, 69, 79], 33: [89, 99]},
    "frente": {1: [1, 17, 33]},
}
_USADOS_NO_ANTIGO = ({b + i for g in ("cortina", "teto") for b in ANTIGO[g] for i in range(9)}
                     | {b + i for g in ("barra", "frente") for b in ANTIGO[g] for i in range(4)} | set(range(300, 316)))
_USADOS_NO_NOVO = ({b + i for g, dados in GRUPOS.items() for b in dados["bases"] for i in range(TAMANHO[g])}
                   | set(range(beam.BASE, beam.BASE + beam.CANAIS)))

_travados = frozenset(b + d for g, ds in TRAVAS.items() for b in GRUPOS[g]["bases"] for d in ds)
_estrobos = frozenset(b + GRUPOS["cortina"]["obturador"] for b in GRUPOS["cortina"]["bases"])
_obturadores = frozenset(b + GRUPOS["teto"]["obturador"] for b in GRUPOS["teto"]["bases"])
_estado = {"ativo": False}

# As travas que seguro() le: (canais sempre 0, {canal: ((menor, maior), ...)}).
# Faixa inclusiva; o obturador do ST-710 (135 <= v < 240) e (135, 239).
_TRAVAS_V3 = (_travados | _estrobos, {c: ((135, 239),) for c in _obturadores})
# O cadastro de aparelhos em uso (aparelhos.derivar) e as travas dele. Sem
# cadastro, vale o v3 fixo acima. Trocado de uma vez so por usar().
_uso = {"derivado": None, "travas": _TRAVAS_V3}


def ativo():
    """Este PC trava pelo mapa? Sim quando adaptar_config reconheceu o v3 no
    config, ou quando ha um cadastro de aparelhos em uso."""
    return _estado["ativo"] or _uso["derivado"] is not None


def usar(derivado):
    """Poe em uso o cadastro de aparelhos (o dict de aparelhos.derivar) ou,
    com None, volta ao v3 fixo. None nao desliga o v3 que adaptar_config
    reconheceu: um PC no v3 sem cadastro continua travado. Derivado torto
    levanta ValueError e nada muda."""
    if derivado is None:
        _uso.update(derivado=None, travas=_TRAVAS_V3)
        return
    try:
        zero = frozenset(int(c) for c in list(derivado["sempre_zero"]) + list(derivado["estrobos"]))
        proibidos = {int(c): tuple((int(f[0]), int(f[1])) for f in faixas)
                     for c, faixas in derivado["proibidos"].items()}
        if not isinstance(derivado["grupos"], dict) or not isinstance(derivado["rotulos"], dict) \
                or not isinstance(derivado["vinculos"], list) or not isinstance(derivado["hash"], str):
            raise TypeError
    except (TypeError, KeyError, IndexError, ValueError, AttributeError):
        raise ValueError("cadastro de aparelhos ilegível")
    _uso.update(derivado=derivado, travas=(zero, proibidos))


def grupos_em_uso():
    """Os grupos de luz do cadastro em uso; sem cadastro, GRUPOS."""
    d = _uso["derivado"]
    return GRUPOS if d is None else d["grupos"]


def hash_em_uso():
    d = _uso["derivado"]
    return None if d is None else d["hash"]


# -- a trava dos drivers ----------------------------------------------------------

def seguro(canal, valor):
    """O valor que pode sair neste canal. Vale para cena, mesa por canal e rede.
    O estrobo so existe no movimento marcado perigoso, que escreve depois."""
    if beam.e_do_beam(canal):
        return 0
    if not ativo():
        return valor
    zero, proibidos = _uso["travas"]
    if canal in zero:
        return 0
    for menor, maior in proibidos.get(canal, ()):
        if menor <= valor < maior + 1:
            return 0
    return valor


def proteger(canais):
    return {c: seguro(c, v) for c, v in canais.items()}


# -- cenas ------------------------------------------------------------------------

def traduzir(canais):
    """Cena do mapa antigo -> novo. Grupo que a cena nao cita continua de fora."""
    velho, novo = {}, {}
    for c, v in (canais or {}).items():
        try:
            velho[int(c)] = max(0, min(255, int(v)))
        except (TypeError, ValueError):
            continue

    def por(bases, valores):
        for b in bases:
            for d, v in valores.items():
                novo[b + d] = v

    for base, destinos in ANTIGO["frente"].items():
        por(destinos, {d: velho[base + d] for d in range(4) if base + d in velho})
    for base, destinos in ANTIGO["barra"].items():
        if any(base + d in velho for d in range(4)):
            # A cor e a forca, nas duas: RGBW igual, ambar e o resto em 0.
            valores = {d: velho.get(base + d, 0) for d in range(4)}
            por(destinos, {**valores, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0})
    for base, destinos in ANTIGO["cortina"].items():
        por(destinos, {d: 0 if d in (1, 2, 3) else velho[base + d] for d in range(9) if base + d in velho})
    for base, destinos in ANTIGO["teto"].items():
        if not any(base + d in velho for d in range(9)):
            continue
        valores = {n: velho[base + a] for a, n in ((0, 0), (1, 2), (3, 6), (4, 7), (5, 8), (6, 9)) if base + a in velho}
        if base + 2 in velho:
            valores[5] = 255 if velho[base + 2] >= 251 else 0      # 140-250 era estrobo
        valores.update({d: 0 for d in (1, 3, 4, 10, 11, 12, 13)})
        por(destinos, valores)
    for c, v in velho.items():
        if c not in _USADOS_NO_ANTIGO and c not in _USADOS_NO_NOVO:
            novo[c] = v         # aparelho que o mapa nao conhece: fica onde estava
    return novo


def traduzir_canal(canal):
    """Os canais novos que fazem o que este fazia (a cor das fixas leva a forca)."""
    return sorted(c for c, v in traduzir({canal: 255}).items() if v)


# -- config de cada PC --------------------------------------------------------------

def _bases(grupo):
    return list((grupo or {}).get("bases") or []) if isinstance(grupo, dict) else []


def _e_antigo(config):
    grupos = config.get("grupos_de_luz")
    if isinstance(grupos, dict) and grupos:
        return any(_bases(grupos.get(n)) and _bases(grupos.get(n)) == list(ANTIGO[n]) for n in ("cortina", "teto", "barra"))
    # PC do som sem grupos: ele so leva a luz do principal ate a interface.
    return bool((config.get("seguidor") or {}).get("ativo"))


def _e_novo(config):
    grupos = config.get("grupos_de_luz")
    return isinstance(grupos, dict) and any(_bases(grupos.get(n)) == GRUPOS[n]["bases"] for n in ("cortina", "teto", "barra"))


def adaptar_config(config):
    """Poe o config (na memoria) no mapa v3. Muda e devolve o proprio config."""
    if not isinstance(config, dict):
        return config
    antigo = _e_antigo(config)
    _estado["ativo"] = antigo or _e_novo(config)
    if not _estado["ativo"]:
        return config
    grupos = config.get("grupos_de_luz")
    if not isinstance(grupos, dict):
        grupos = {}
    novos = copy.deepcopy(GRUPOS)
    if not antigo:
        # Ja no mapa novo: o que o PC escreveu vale; o que falta vem daqui.
        for nome, g in novos.items():
            if isinstance(grupos.get(nome), dict) and _bases(grupos[nome]) == g["bases"]:
                proprio = dict(grupos[nome])
                if nome == "barra":
                    # Config copiado do catalogo v3 (forca no +0): vale o testado na igreja.
                    for chave in ("brilho", "obturador", "paleta", "cores"):
                        proprio.pop(chave, None)
                g.update(proprio)
            elif isinstance(grupos.get(nome), dict):
                novos[nome] = grupos[nome]
    config["grupos_de_luz"] = dict(novos, **{n: g for n, g in grupos.items() if n not in novos})
    if not antigo:
        return config

    config["looks"] = {n: traduzir(c) if isinstance(c, dict) else c for n, c in (config.get("looks") or {}).items()}
    for modo in (config.get("movimentos") or {}).values():
        for e in (modo.get("efeitos") or []) if isinstance(modo, dict) else []:
            if isinstance(e, dict) and e.get("tipo") == "estrobo":
                _adaptar_estrobo(e)
        if isinstance(modo, dict) and isinstance(modo.get("efeitos"), list):
            modo["efeitos"] = [e for e in modo["efeitos"] if not (isinstance(e, dict) and e.get("tipo") == "_fora")]
    seguidor = config.get("seguidor")
    if isinstance(seguidor, dict):
        # A lista antiga zeraria cor e tilt de luzes novas. A trava agora e seguro().
        seguidor["saneamento"] = {}
    if isinstance(config.get("seguir"), dict):
        config["seguir"].pop("nomes", None)
    luz = (config.get("som") or {}).get("luz") if isinstance(config.get("som"), dict) else None
    if isinstance(luz, dict):
        luz.pop("pares", None)
    print("  [luz] config.yaml com os enderecos antigos: usando o mapa DMX v3 (cada luz no seu endereco)")
    return config


def _adaptar_estrobo(e):
    if e.get("grupo") == "teto":
        e["guarda"] = GRUPOS["teto"]["obturador"]
        e["valor"] = max(135, min(239, int(e.get("valor", 180))))
    elif e.get("grupo") == "barra":
        e["tipo"] = "_fora"     # as fixas nao tem estrobo conhecido: o efeito sai


def ler_medidas(caminho, dados):
    """Medicoes guardadas por endereco (seguir, calibracao). As do mapa antigo
    sao de pares de cabecas em outro modo: ficam numa copia e recomecam vazias."""
    if not _estado["ativo"] or not isinstance(dados, dict) or dados.get("mapa_dmx") == VERSAO:
        return dados
    copia = caminho + ".antes-do-mapa-v3"
    try:
        if not os.path.exists(copia):
            shutil.copyfile(caminho, copia)
    except OSError:
        pass
    return {}


def carimbar(dados):
    return dict(dados, mapa_dmx=VERSAO) if _estado["ativo"] else dados


# -- nomes das luzes ----------------------------------------------------------------

def luzes_do_grupo(nome, grupo):
    """[(id, base)] das luzes de um grupo, com nome proprio ou numerado."""
    nomes = list((grupo or {}).get("luzes") or [])
    return [(str(nomes[i]) if i < len(nomes) else "{}-{}".format(nome, i + 1), b)
            for i, b in enumerate((grupo or {}).get("bases") or []) if isinstance(b, int)]


def rotulos():
    """{canal: "F1 vermelho"} para a mesa por canal (do cadastro em uso, se houver)."""
    d = _uso["derivado"]
    if d is not None:
        return dict(d["rotulos"])
    saida = {}
    for g, dados in GRUPOS.items():
        for luz, base in zip(dados["luzes"], dados["bases"]):
            for d, texto in enumerate(ROTULOS[g]):
                saida[base + d] = luz + " " + texto
    for i in range(beam.CANAIS):
        saida[beam.BASE + i] = "Beam (só pela tela Beam)"
    return saida


# -- modelo do templo -----------------------------------------------------------------

_NO_MODELO = {"teto": "teto", "cortina": "cortina", "fixa": "barra", "frente": "frente"}
_CANAL = {"brilho": "dimmer", "obturador": "estrobo", "pan": "pan", "tilt": "tilt"}


def canais_do_tipo(nome):
    g = GRUPOS[nome]
    canais = {cap: g[k] for k, cap in _CANAL.items() if k in g}
    canais.update(zip(("r", "g", "b", "w", "a"), g.get("paleta") or g.get("cores")))
    return canais


def adaptar_modelo(modelo):
    """Desenho do templo salvo antes do v3: cada aparelho ganha o vinculo dele,
    pelo id do modelo da igreja (teto-1..6, fixa-1..6...). Quem nao e
    reconhecido perde o endereco antigo, que hoje e de outra luz. Com um
    cadastro de aparelhos em uso, os vinculos seguem o cadastro."""
    if not ativo() or not isinstance(modelo, dict):
        return modelo
    return _seguir_cadastro(_no_v3(modelo))


def _seguir_cadastro(modelo):
    """Desenho ainda sem o carimbo do cadastro em uso: cada aparelho do
    cadastro (por `equipamento`) vai para o vinculo dele; o vinculo que ficou
    sem ninguem sai. Quem o cadastro nao cita fica como esta."""
    d = _uso["derivado"]
    if d is None or modelo.get("aparelhos") == d["hash"]:
        return modelo
    m = copy.deepcopy(modelo)
    novos = {v["equipamento"]: {k: v[k] for k in ("id", "adaptador", "universo", "endereco", "nome")}
             for v in d["vinculos"] if isinstance(v, dict) and v.get("equipamento")}
    equips = [e for e in m.get("equipamentos") or [] if isinstance(e, dict)]
    largados, trazidos = set(), {}
    for e in equips:
        v = novos.get(e.get("id"))
        if v is None:
            continue
        if e.get("vinculo") != v["id"]:
            if e.get("vinculo"):
                largados.add(e["vinculo"])
            if isinstance(e.get("calibracao"), dict) and e["calibracao"].get("estado") == "validado":
                e["calibracao"]["estado"] = "medido"        # endereco mudou: conferir de novo
            e["vinculo"] = v["id"]
        trazidos[v["id"]] = v
    em_uso = {e.get("vinculo") for e in equips if e.get("vinculo")}
    vinculos = []
    for v in m.get("vinculos") or []:
        vid = v.get("id") if isinstance(v, dict) else None
        if vid in trazidos:
            vinculos.append(dict(trazidos.pop(vid)))
        elif not (vid in largados and vid not in em_uso):
            vinculos.append(v)
    m["vinculos"] = vinculos + [dict(v) for v in trazidos.values()]
    m["aparelhos"] = d["hash"]
    return m


def _no_v3(modelo):
    if modelo.get("mapa_dmx") == VERSAO:
        return _corrigir_fixas(modelo)
    m = copy.deepcopy(modelo)
    vinculos, tipos, membros = [], {}, {}
    por_tipo = {t.get("id"): t for t in m.get("tipos_de_equipamento") or [] if isinstance(t, dict)}
    for e in m.get("equipamentos") or []:
        if not isinstance(e, dict):
            continue
        achado = re.fullmatch(r"(teto|cortina|fixa|frente)-(\d)", str(e.get("id") or ""))
        grupo = _NO_MODELO[achado.group(1)] if achado else None
        n = int(achado.group(2)) - 1 if achado else -1
        tinha = e.pop("vinculo", None)
        e.pop("par", None)
        e.pop("mesmo_lado_do_par", None)
        if grupo is None or not 0 <= n < len(GRUPOS[grupo]["bases"]):
            if tinha:
                e["vinculo"] = None
            continue
        luz, base = GRUPOS[grupo]["luzes"][n], GRUPOS[grupo]["bases"][n]
        e.update(vinculo="dmx-{}".format(base), nome=luz)
        if isinstance(e.get("calibracao"), dict) and e["calibracao"].get("estado") == "validado":
            e["calibracao"]["estado"] = "medido"        # aparelho mexido: conferir de novo
        vinculos.append({"id": "dmx-{}".format(base), "adaptador": "dmx", "universo": 1, "endereco": base, "nome": luz})
        tipos[e.get("tipo")] = grupo
        membros.setdefault(grupo, []).append(e["id"])
    for tid, grupo in tipos.items():
        if tid in por_tipo:
            canais = canais_do_tipo(grupo)
            por_tipo[tid].update(canais=canais, capacidades=_capacidades(canais))
            if "aberto" in GRUPOS[grupo]:
                por_tipo[tid]["aberto"] = GRUPOS[grupo]["aberto"]
    existentes = {g.get("id"): g for g in m.get("grupos") or [] if isinstance(g, dict)}
    for grupo, ids in membros.items():
        if grupo in existentes:
            existentes[grupo].update(membros=ids, nome=GRUPOS[grupo]["nome"])
        else:
            m.setdefault("grupos", []).append({"id": grupo, "nome": GRUPOS[grupo]["nome"], "membros": ids})
    m["vinculos"] = vinculos
    m["mapa_dmx"] = VERSAO
    return m


def _capacidades(canais):
    return [c for c, ok in (("dimmer", "dimmer" in canais), ("rgb", True), ("branco", True), ("ambar", "a" in canais),
                            ("pan_tilt", "pan" in canais), ("estrobo", "estrobo" in canais)) if ok]


def _corrigir_fixas(modelo):
    """Desenho ja salvo no mapa v3 com a fixa do catalogo (forca no +0): as
    fixas passam para a ordem conferida na igreja em 17/12/2026."""
    certo = canais_do_tipo("barra")
    usados = {e.get("tipo") for e in modelo.get("equipamentos") or []
              if isinstance(e, dict) and re.fullmatch(r"fixa-\d", str(e.get("id") or ""))}
    errados = [t for t in modelo.get("tipos_de_equipamento") or []
               if isinstance(t, dict) and t.get("id") in usados and t.get("canais") != certo]
    if not errados:
        return modelo
    m = copy.deepcopy(modelo)
    for t in m.get("tipos_de_equipamento") or []:
        if isinstance(t, dict) and t.get("id") in usados:
            t.update(canais=dict(certo), capacidades=_capacidades(certo))
    return m


# -- projeto do teatro ------------------------------------------------------------------

def mesmo_grupo(nome, do_pacote, da_ponte):
    """O pacote da direcao foi escrito com os enderecos antigos: sao as mesmas luzes."""
    return list(do_pacote) == list(da_ponte) or (
        list(da_ponte) == GRUPOS[nome]["bases"] and list(do_pacote) == list(ANTIGO[nome]))


def adaptar_projeto(projeto):
    """Canais que o tecnico marcou no projeto da peca, no mapa novo. Muda o
    proprio projeto; pode ser chamada varias vezes."""
    if not _estado["ativo"] or not isinstance(projeto, dict):
        return projeto
    mapa = projeto.get("mapeamento")
    if isinstance(mapa, dict) and mapa.get("mapa_dmx") != VERSAO:
        for z in (mapa.get("zonas") or {}).values():
            if isinstance(z, dict) and z.get("canais"):
                z["canais"] = sorted({n for c in z["canais"] if str(c).isdigit() for n in traduzir_canal(int(c))})
        mapa["mapa_dmx"] = VERSAO
    return projeto
