"""CENAS DE MOVIMENTO (/movimentos) e as MARCAS DO PALCO (/calibrar).

Quem monta um movimento nao ve canal DMX: toca no desenho do palco, ponto a
ponto, e diz quanto tempo a luz leva de um ao outro. Este modulo, no PC
principal, transforma isso em pan/tilt de cada cabeca:

  UNIDADES   as cabecas que andam juntas. As do par (1+6, 2+3, 4+5) sempre
             andaram juntas (mapa_luz.GRUPOS["teto"]["passos"]); cada par e
             uma unidade. Vem do config (grupos_de_luz com pan e tilt).
  MARCAS     a calibracao simples: cada unidade mirada em 3 X no chao do
             palco (centro, canto esquerdo, canto direito, olhando da
             plateia). Tres pontos nao alinhados dao uma conta exata (afim)
             do desenho para pan/tilt. Sem as 3, a posicao e ESTIMADA (a
             tela avisa) dentro da faixa segura.
  CENAS      {id, nome, usos, fim, luzes, pontos: [{x, y, tempo, pausa}],
             beam}. x e y vao de 0 a 1 no desenho (x: esquerda -> direita;
             y: fundo -> frente). Guardadas em _trajetos.json.

O que vai para o motor (ponte/movimento.py) e um MODO "t_<id>" com os
alvos ja em pan/tilt por endereco. O PC do som confere tudo de novo com o
config dele (faixa segura, tempos) antes de mexer em qualquer cabeca.
"""

import copy
import json
import os
import re
import threading
import uuid

from . import doc_na_memoria, linha_tempo

# Onde ficam os X no chao do palco, no desenho (0-1). Iguais na tela.
MARCAS = {"centro": (0.5, 0.5), "esquerda": (0.12, 0.88), "direita": (0.88, 0.88)}
FAIXA_SEGURA = (64, 192)    # a mesma das pecas do painel e da cerca da calibracao
USOS = ("culto", "teatro")
LIMITE = 60


class ErroTrajeto(Exception):
    pass


# -- unidades -----------------------------------------------------------------


def unidades(grupos):
    """[{id, nome, grupo, bases, pan, tilt}] das cabecas moveis do config.

    19/12/2026: CADA CABECA e uma unidade (id "1", nome "T1"). Antes o par
    (1+6) andava e calibrava junto; as cabecas do par ficam penduradas em
    lados opostos e uma so marca nao servia para as duas. Cenas e marcas
    antigas ("1+6") continuam valendo: veja `expandir` e Marcas.pan_tilt."""
    saida = []
    for nome_grupo, g in (grupos or {}).items():
        if not isinstance(g, dict) or g.get("sem_movimento"):
            continue
        if not isinstance(g.get("pan"), int) or not isinstance(g.get("tilt"), int):
            continue
        bases = [int(b) for b in g.get("bases") or [] if isinstance(b, int)]
        if not bases:
            continue
        luzes = [str(x) for x in g.get("luzes") or []]
        for i, b in enumerate(bases):
            if len(luzes) == len(bases):
                ident, nome = re.sub(r"^[A-Za-z]+", "", luzes[i]) or luzes[i], luzes[i]
            else:
                ident = nome = str(b)
            saida.append({"id": ident, "nome": nome, "grupo": str(nome_grupo), "bases": [b],
                          "pan": int(g["pan"]), "tilt": int(g["tilt"])})
    return sorted(saida, key=lambda u: [int(x) if x.isdigit() else 999 for x in u["id"].split("+")])


def expandir(ids, ids_unidades):
    """Ids de luz de cenas antigas ("1+6") -> as cabecas de agora ("1", "6")."""
    saida = []
    for u in ids or []:
        u = str(u)
        partes = [u] if u in ids_unidades or "+" not in u else [p for p in u.split("+") if p in ids_unidades]
        saida.extend(p for p in partes if p in ids_unidades)
    return list(dict.fromkeys(saida))


# -- marcas do palco (calibracao simples) ------------------------------------------


def _afim(marcas):
    """{pan: (a, b, c), tilt: (a, b, c)} com valor = a*x + b*y + c, ou None."""
    try:
        pts = [(MARCAS[k][0], MARCAS[k][1], float(marcas[k]["pan"]), float(marcas[k]["tilt"])) for k in ("centro", "esquerda", "direita")]
    except (KeyError, TypeError, ValueError):
        return None
    (x1, y1, *_), (x2, y2, *_), (x3, y3, *_) = pts
    det = x1 * (y2 - y3) - y1 * (x2 - x3) + (x2 * y3 - x3 * y2)
    if abs(det) < 1e-9:
        return None
    saida = {}
    for k, eixo in ((2, "pan"), (3, "tilt")):
        v1, v2, v3 = pts[0][k], pts[1][k], pts[2][k]
        a = (v1 * (y2 - y3) - y1 * (v2 - v3) + (v2 * y3 - v3 * y2)) / det
        b = (x1 * (v2 - v3) - v1 * (x2 - x3) + (x2 * v3 - x3 * v2)) / det
        c = (x1 * (y2 * v3 - y3 * v2) - y1 * (x2 * v3 - x3 * v2) + v1 * (x2 * y3 - x3 * y2)) / det
        saida[eixo] = (a, b, c)
    return saida


def estimar(x, y):
    """Sem calibracao: o desenho espalhado na faixa segura. Aproximado."""
    lo, hi = FAIXA_SEGURA
    return {"pan": round(lo + max(0.0, min(1.0, x)) * (hi - lo), 1), "tilt": round(lo + max(0.0, min(1.0, y)) * (hi - lo), 1)}


class Marcas:
    """{unidade: {centro|esquerda|direita: {pan, tilt}}} em _marcas_palco.json.

    `documento`: a alca do documento "marcas_palco" na porta da Base (Alicerce,
    passo B). Com ela, le e grava pela porta e recarrega quando a Base muda as
    marcas por outro caminho; sem ela, o arquivo `caminho`."""

    def __init__(self, caminho, documento=None):
        self._caminho = caminho
        self._documento = documento
        self._tranca = threading.RLock()
        self.d = {}
        self._visto = None
        self._carregar(self._ler())
        if documento is not None:
            doc_na_memoria.inscrever(documento, self)

    def _ler(self):
        if self._documento is not None:
            return self._documento.ler()
        try:
            with open(self._caminho, encoding="utf-8") as arq:
                return json.load(arq)
        except (OSError, ValueError):
            return None

    def _carregar(self, lido):
        self._visto = doc_na_memoria.assinatura(lido)
        try:
            self.d = {str(u): {k: {"pan": int(v["pan"]), "tilt": int(v["tilt"])} for k, v in m.items() if k in MARCAS}
                      for u, m in lido.items() if isinstance(m, dict)} if isinstance(lido, dict) else {}
        except (ValueError, KeyError, TypeError):
            self.d = {}

    def _de_fora(self):
        with self._tranca:
            lido = self._documento.ler()
            if doc_na_memoria.assinatura(lido) != self._visto:
                self._carregar(lido)

    def _gravar(self):
        if self._documento is not None:
            dados = copy.deepcopy(self.d)
            self._visto = doc_na_memoria.assinatura(dados)
            doc_na_memoria.gravar(self._documento, dados, lambda: self._carregar(self._documento.ler()))
            return
        tmp = self._caminho + ".tmp"
        with open(tmp, "w", encoding="utf-8") as arq:
            json.dump(self.d, arq, ensure_ascii=False)
        os.replace(tmp, self._caminho)

    def marcar(self, unidade, marca, pan, tilt):
        if marca not in MARCAS:
            raise ErroTrajeto("marca desconhecida")
        with self._tranca:
            self.d.setdefault(str(unidade), {})[marca] = {"pan": int(round(pan)), "tilt": int(round(tilt))}
            self._gravar()

    def desmarcar(self, unidade, marca):
        """Tira so uma marca (a dada sem querer)."""
        with self._tranca:
            if (self.d.get(str(unidade)) or {}).pop(marca, None) is not None:
                self._gravar()

    def apagar(self, unidade):
        with self._tranca:
            if self.d.pop(str(unidade), None) is not None:
                self._gravar()

    # Gancho do templo fiel (20/12/2026): geometria(unidade, x, y) -> {pan, tilt}
    # | None. Quando a cabeca tem o ajuste do salao, ele vale antes das marcas.
    geometria = None

    def _geo(self, unidade, x, y):
        if self.geometria is None:
            return None
        try:
            return self.geometria(str(unidade), float(x), float(y))
        except Exception:
            return None

    def pronta(self, unidade):
        if self._geo(unidade, 0.5, 0.5) is not None:
            return True
        return _afim(self.d.get(str(unidade)) or {}) is not None

    def _marcas_de(self, unidade):
        """(marcas, proprias?): as da cabeca; sem elas, as do par antigo que a
        continha (aproximadas: a cabeca do outro lado do par nao bate)."""
        u = str(unidade)
        if _afim(self.d.get(u) or {}) is not None:
            return self.d[u], True
        for chave, m in self.d.items():
            if "+" in chave and u in chave.split("+") and _afim(m) is not None:
                return m, False
        return {}, False

    def pan_tilt(self, unidade, x, y):
        """({pan, tilt}, calibrado?) do ponto (x, y) do desenho."""
        geo = self._geo(unidade, x, y)
        if geo is not None:
            return {"pan": float(geo["pan"]), "tilt": float(geo["tilt"])}, True
        marcas, proprias = self._marcas_de(unidade)
        f = _afim(marcas)
        if f is None:
            return estimar(x, y), False
        v = {e: f[e][0] * x + f[e][1] * y + f[e][2] for e in ("pan", "tilt")}
        return {e: round(max(0.0, min(255.0, v[e])), 1) for e in v}, proprias

    def afim_proprio(self, unidade):
        """{pan: [a, b, c], tilt: [a, b, c]} das marcas da propria cabeca, ou
        None. O 3D da Mesa inverte isto para saber onde a cabeca aponta."""
        marcas, proprias = self._marcas_de(unidade)
        f = _afim(marcas) if proprias else None
        return {e: [round(v, 6) for v in f[e]] for e in ("pan", "tilt")} if f else None

    def retrato(self):
        with self._tranca:
            return copy.deepcopy(self.d)


# -- cenas de movimento ------------------------------------------------------------


def normalizar(bruto, ids_unidades, ids_beam=()):
    """A cena como a tela mandou -> a cena limpa, ou ErroTrajeto."""
    if not isinstance(bruto, dict):
        raise ErroTrajeto("movimento mal escrito")
    nome = " ".join(str(bruto.get("nome") or "").split())[:30]
    if not nome:
        raise ErroTrajeto("dê um nome ao movimento")
    luzes = expandir(bruto.get("luzes"), set(ids_unidades))
    beam = str(bruto.get("beam") or "") or None
    if beam is not None and beam not in ids_beam:
        beam = None
    pontos = bruto.get("pontos") if isinstance(bruto.get("pontos"), list) else []
    if not luzes and beam is None:
        raise ErroTrajeto("escolha ao menos uma luz")
    if luzes and not 1 <= len(pontos) <= linha_tempo.PONTOS_MAX:
        raise ErroTrajeto("de 1 a {} pontos".format(linha_tempo.PONTOS_MAX))
    limpos = []
    for p, (tempo, pausa) in zip(pontos, linha_tempo.tempos(pontos)):
        if not isinstance(p, dict):
            raise ErroTrajeto("ponto mal escrito")
        x, y = linha_tempo.numero(p.get("x"), 0, 1, None), linha_tempo.numero(p.get("y"), 0, 1, None)
        if x is None or y is None:
            raise ErroTrajeto("ponto fora do palco")
        limpos.append({"x": round(x, 4), "y": round(y, 4), "tempo": round(tempo, 1), "pausa": round(pausa, 1)})
    fim = bruto.get("fim") if bruto.get("fim") in linha_tempo.FINS else "uma"
    usos = [u for u in USOS if u in (bruto.get("usos") or [])]
    if not usos:
        raise ErroTrajeto("marque Culto, Teatro ou os dois")
    return {"nome": nome, "luzes": luzes, "beam": beam, "pontos": limpos, "fim": fim, "usos": usos}


class Cenas:
    """As cenas de movimento deste PC, em _trajetos.json.

    `documento`: a alca do documento "trajetos" na porta da Base (Alicerce,
    passo B), como em Marcas."""

    def __init__(self, caminho, documento=None):
        self._caminho = caminho
        self._documento = documento
        self._tranca = threading.RLock()
        self.lista = []
        self._visto = None
        self._carregar(self._ler())
        if documento is not None:
            doc_na_memoria.inscrever(documento, self)

    def _ler(self):
        if self._documento is not None:
            return self._documento.ler()
        try:
            with open(self._caminho, encoding="utf-8") as arq:
                return json.load(arq)
        except (OSError, ValueError):
            return None

    def _carregar(self, lido):
        self._visto = doc_na_memoria.assinatura(lido)
        self.lista = ([c for c in lido if isinstance(c, dict) and re.match(r"^[0-9a-f]{8}$", str(c.get("id") or ""))]
                      if isinstance(lido, list) else [])

    def _de_fora(self):
        with self._tranca:
            lido = self._documento.ler()
            if doc_na_memoria.assinatura(lido) != self._visto:
                self._carregar(lido)

    def _gravar(self):
        if self._documento is not None:
            dados = copy.deepcopy(self.lista)
            self._visto = doc_na_memoria.assinatura(dados)
            doc_na_memoria.gravar(self._documento, dados, lambda: self._carregar(self._documento.ler()))
            return
        tmp = self._caminho + ".tmp"
        with open(tmp, "w", encoding="utf-8") as arq:
            json.dump(self.lista, arq, ensure_ascii=False)
        os.replace(tmp, self._caminho)

    def achar(self, ident):
        return next((c for c in self.lista if c["id"] == str(ident)), None)

    def salvar(self, bruto, ids_unidades, ids_beam=()):
        limpa = normalizar(bruto, ids_unidades, ids_beam)
        with self._tranca:
            ident = str((bruto or {}).get("id") or "")
            if any(c["nome"].lower() == limpa["nome"].lower() and c["id"] != ident for c in self.lista):
                raise ErroTrajeto("já existe \"{}\"".format(limpa["nome"]))
            atual = self.achar(ident) if ident else None
            if atual is None:
                if len(self.lista) >= LIMITE:
                    raise ErroTrajeto("chegou ao limite de {}: apague algum antes".format(LIMITE))
                atual = {"id": uuid.uuid4().hex[:8]}
                self.lista.append(atual)
            atual.update(limpa)
            self._gravar()
            return copy.deepcopy(atual)

    def apagar(self, ident):
        with self._tranca:
            c = self.achar(ident)
            if c is None:
                raise ErroTrajeto("isso não existe mais")
            self.lista.remove(c)
            self._gravar()

    def todas(self):
        with self._tranca:
            return copy.deepcopy(self.lista)


def modo_de(cena, lista_unidades, marcas):
    """A cena -> o modo do motor {nome, fim, usos, pontos: [{tempo, pausa,
    alvos: {base: [pan, tilt]}}]}, e quais unidades ficaram estimadas."""
    por_id = {u["id"]: u for u in lista_unidades}
    pontos, estimadas = [], set()
    luzes = expandir(cena.get("luzes"), set(por_id))
    for p in cena.get("pontos") or []:
        alvos = {}
        for uid in luzes:
            u = por_id.get(uid)
            if u is None:
                continue
            pt, calibrado = marcas.pan_tilt(uid, p["x"], p["y"])
            if not calibrado:
                estimadas.add(uid)
            for b in u["bases"]:
                alvos[str(b)] = [pt["pan"], pt["tilt"]]
        pontos.append({"tempo": p["tempo"], "pausa": p["pausa"], "alvos": alvos})
    modo = {"nome": cena["nome"], "fim": cena.get("fim") or "uma", "usos": list(cena.get("usos") or []),
            "pontos": pontos if any(p["alvos"] for p in pontos) else []}
    return modo, sorted(estimadas)
