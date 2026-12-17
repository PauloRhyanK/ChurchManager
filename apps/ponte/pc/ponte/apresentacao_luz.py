"""Luz do Modo Apresentacao: look logica -> canais que a Ponte JA conhece.

O pacote de uma apresentacao descreve a luz em linguagem de direcao (zonas em %,
RGBW das barras, intencao de cor da cortina, alvo do teto). Daqui so sai DMX
para o que esta confirmado no patch da igreja (`grupos_de_luz` do config) e no
mapeamento que o tecnico marcar como confirmado no projeto:

  barras    RGBW nas luzes do grupo `barra` (as fixas do teto), com a forca no
            dimmer quando o aparelho tem um
  cortina   so o canal de brilho do grupo `cortina` (cor ainda sem mapa)
  zonas     cafeteria, palco, parte inferior, anjo e plateia: SO se o tecnico
            ligou a zona a canais e marcou `confirmado` no projeto
  teto      nunca: alvo e intensidade dependem de calibracao e de dimmer que o
            levantamento nao confirmou. Os fachos ficam como estao.

Nada aqui escreve obturador (estrobo), pan ou tilt. Canal que nao e do teatro
nao entra no plano e fica como estava no quadro.
"""

import threading
import time

from . import mapa_luz

ZONAS = ("cafeteria", "palco_principal", "parte_inferior", "foco_anjo", "plateia")
NOMES_ZONAS = {"cafeteria": "Cafeteria (cenário A)", "palco_principal": "Palco principal",
               "parte_inferior": "Parte inferior", "foco_anjo": "Foco do anjo", "plateia": "Plateia"}
# "Luz frontal" nos ajustes rapidos: as zonas de cena. A plateia fica de fora
# (circulacao e publico nao sao luz de cena).
ZONAS_FRENTE = ("cafeteria", "palco_principal", "parte_inferior", "foco_anjo")


def _limitar(valor):
    return max(0, min(255, int(round(valor))))


def _pct(valor):
    try:
        return max(0.0, min(100.0, float(valor)))
    except (TypeError, ValueError):
        return 0.0


def _fator(ajustes, chave):
    """Ajuste rapido em pontos percentuais relativos: -100..+50 -> fator."""
    try:
        delta = float((ajustes or {}).get(chave) or 0)
    except (TypeError, ValueError):
        delta = 0.0
    delta = max(-100.0, min(50.0, delta))
    return (100.0 + delta) / 100.0


def _grupo(grupos, nome):
    g = (grupos or {}).get(nome)
    return g if isinstance(g, dict) and g.get("bases") else None


def canais_proibidos(grupos):
    """Obturador, pan e tilt de todos os grupos: o teatro nunca escreve neles."""
    proibidos = set()
    for g in (grupos or {}).values():
        if not isinstance(g, dict):
            continue
        for chave in ("obturador", "pan", "tilt"):
            if isinstance(g.get(chave), int):
                for base in g.get("bases") or []:
                    proibidos.add(int(base) + int(g[chave]))
    return proibidos


def conferir_patch(patch_do_pacote, grupos):
    """Diferencas entre o que o pacote diz e o patch atual da Ponte."""
    p = patch_do_pacote or {}
    avisos = []
    barra, cortina, teto = _grupo(grupos, "barra"), _grupo(grupos, "cortina"), _grupo(grupos, "teto")
    if p.get("barras_bases") and (not barra or not mapa_luz.mesmo_grupo("barra", p["barras_bases"], barra["bases"])):
        avisos.append("barras: o pacote diz bases {} e a Ponte tem {}".format(
            p["barras_bases"], barra["bases"] if barra else "nenhuma"))
    if p.get("cortina_bases") and (not cortina or not mapa_luz.mesmo_grupo("cortina", p["cortina_bases"], cortina["bases"])):
        avisos.append("cortina: o pacote diz bases {} e a Ponte tem {}".format(
            p["cortina_bases"], cortina["bases"] if cortina else "nenhuma"))
    if p.get("teto_bases") and (not teto or not mapa_luz.mesmo_grupo("teto", p["teto_bases"], teto["bases"])):
        avisos.append("teto: o pacote diz bases {} e a Ponte tem {}".format(
            p["teto_bases"], teto["bases"] if teto else "nenhuma"))
    return avisos


def plano(look, grupos, mapeamento=None, ajustes=None, patch_do_pacote=None):
    """Plano de luz de uma look. Nao toca em nada.

    Devolve {"canais": {canal: valor}, "itens": [...], "fade_s": n}. Cada item
    diz o que a look pede numa area e se isso sai ("executavel") ou nao
    ("pendente", com o motivo).
    """
    look = look or {}
    mapa = (mapeamento or {}).get("zonas") or {}
    canais, itens = {}, []
    fundo = _fator(ajustes, "fundo")
    frente = _fator(ajustes, "frente")
    divergencia = conferir_patch(patch_do_pacote, grupos)

    # barras RGBW
    rgbw = list(((look.get("barras") or {}).get("rgbw_0_255")) or [0, 0, 0, 0])[:4]
    rgbw += [0] * (4 - len(rgbw))
    barra = _grupo(grupos, "barra")
    cores = list((barra or {}).get("cores") or (barra or {}).get("paleta") or [])
    dimmer = (barra or {}).get("brilho")
    maior = max(float(v) for v in rgbw)
    if barra and len(cores) >= 4 and not any(a.startswith("barras") for a in divergencia):
        for base in barra["bases"]:
            if isinstance(dimmer, int):
                canais[int(base) + dimmer] = _limitar(maior * fundo)
            for valor, desloc in zip(rgbw + [0], cores):
                canais[int(base) + int(desloc)] = _limitar(float(valor) * (255 / maior if maior else 0)
                                                           if isinstance(dimmer, int) else float(valor) * fundo)
        itens.append({"area": "barras", "nome": "Barras RGBW", "pedido": rgbw, "estado": "executavel",
                      "cor": _hex_rgbw(rgbw)})
    else:
        itens.append({"area": "barras", "nome": "Barras RGBW", "pedido": rgbw, "estado": "pendente",
                      "motivo": "grupo barra sem 4 canais de cor no patch da Ponte ou patch divergente",
                      "cor": _hex_rgbw(rgbw)})

    # cortina: brilho sim, cor nao
    cort = look.get("cortina") or {}
    pct_cortina = _pct(cort.get("intensidade_pct"))
    cortina = _grupo(grupos, "cortina")
    if cortina and isinstance(cortina.get("brilho"), int) and not any(a.startswith("cortina") for a in divergencia):
        for base in cortina["bases"]:
            canais[int(base) + int(cortina["brilho"])] = _limitar(pct_cortina * 2.55 * fundo)
        itens.append({"area": "cortina", "nome": "Cortina (brilho)", "pedido": pct_cortina, "estado": "executavel"})
    else:
        itens.append({"area": "cortina", "nome": "Cortina (brilho)", "pedido": pct_cortina, "estado": "pendente",
                      "motivo": "canal de brilho da cortina não confirmado"})
    intencao = str(cort.get("cor_intencao") or "").strip()
    if intencao and intencao.lower() != "apagado":
        itens.append({"area": "cortina_cor", "nome": "Cor da cortina", "pedido": intencao, "estado": "pendente",
                      "motivo": "canais de cor da cortina sem mapa confirmado: a cor fica a de antes"})

    # teto: nunca sai daqui
    teto = look.get("teto") or {}
    itens.append({"area": "teto", "nome": "Teto (cabeças móveis)",
                  "pedido": "{} · {}%".format(teto.get("alvo_logico") or "-", _pct(teto.get("intensidade_pct"))),
                  "estado": "pendente",
                  "motivo": "alvo exige calibração validada: os fachos ficam como estão"})

    # zonas
    for zona in ZONAS:
        pct = _pct((look.get("zonas") or {}).get(zona))
        m = mapa.get(zona) if isinstance(mapa.get(zona), dict) else None
        alvo = [int(c) for c in (m or {}).get("canais") or [] if str(c).isdigit()]
        if m and m.get("confirmado") and alvo:
            fator = frente if zona in ZONAS_FRENTE else 1.0
            for c in alvo:
                canais[c] = _limitar(pct * 2.55 * fator)
            itens.append({"area": zona, "nome": NOMES_ZONAS[zona], "pedido": pct, "estado": "executavel"})
        else:
            itens.append({"area": zona, "nome": NOMES_ZONAS[zona], "pedido": pct, "estado": "pendente",
                          "motivo": "zona sem aparelho confirmado no mapeamento"})

    proibidos = canais_proibidos(grupos)
    for c in list(canais):
        if c in proibidos or not 1 <= c <= 512 or mapa_luz.seguro(c, 1) == 0:
            del canais[c]
    try:
        fade = max(0.0, min(30.0, float(look.get("fade_s") or 0)))
    except (TypeError, ValueError):
        fade = 0.0
    return {"canais": canais, "itens": itens, "fade_s": fade, "patch_divergente": divergencia}


def _hex_rgbw(rgbw):
    r, g, b, w = [max(0, min(255, int(x or 0))) for x in rgbw[:4]]
    return "#{:02x}{:02x}{:02x}".format(min(255, r + w), min(255, g + w), min(255, b + w))


class Esmaecedor:
    """Leva canais do valor atual ao destino em `fade_s`, um passo a cada
    `passo` segundos. Um esmaecimento novo cancela o anterior. `aplicar` recebe
    so os canais do plano: o resto do quadro nunca e tocado."""

    def __init__(self, ler_atual, aplicar, passo=0.1):
        self._ler = ler_atual
        self._aplicar = aplicar
        self._passo = passo
        self._tranca = threading.Lock()
        self._cancelar = None
        self._fio = None

    def cancelar(self):
        with self._tranca:
            if self._cancelar is not None:
                self._cancelar.set()
            self._cancelar = None

    def ativo(self):
        return self._fio is not None and self._fio.is_alive()

    def ir(self, destino, fade_s):
        """Aplica o primeiro passo ja (erro de envio volta aqui) e segue numa
        linha de execucao. Devolve o primeiro quadro aplicado."""
        self.cancelar()
        destino = {int(c): _limitar(v) for c, v in (destino or {}).items()}
        if not destino:
            return {}
        atual = self._ler() or {}
        inicio = {c: _limitar(atual.get(c, 0)) for c in destino}
        if fade_s <= 0 or inicio == destino:
            self._aplicar(destino)
            return destino
        passos = max(1, int(round(fade_s / self._passo)))
        primeiro = {c: _limitar(inicio[c] + (destino[c] - inicio[c]) / passos) for c in destino}
        self._aplicar(primeiro)
        cancelar = threading.Event()
        with self._tranca:
            self._cancelar = cancelar

        def correr():
            for i in range(2, passos + 1):
                if cancelar.wait(self._passo):
                    return
                quadro = {c: _limitar(inicio[c] + (destino[c] - inicio[c]) * i / passos) for c in destino}
                try:
                    self._aplicar(quadro)
                except Exception:
                    return

        self._fio = threading.Thread(target=correr, name="apresentacao-fade", daemon=True)
        self._fio.start()
        return primeiro


def esperar(esmaecedor, limite=10.0):
    """So para teste: espera o esmaecimento acabar."""
    fim = time.time() + limite
    while esmaecedor.ativo() and time.time() < fim:
        time.sleep(0.02)
