"""O catalogo da igreja (docs/api/ponte-acoes.md, secao 2): o que a Ponte tem
para o painel do ChurchManager oferecer pelo nome ao montar o culto.

  montar(dados)   o corpo do PUT a partir do que o app.py juntou (funcao pura:
                  corta listas e textos nos limites do contrato e confere os
                  ids que tem regra);
  Publicador      manda do PC principal, ao abrir e quando o conteudo muda,
                  sem repetir conteudo igual e no maximo uma vez a cada
                  2 minutos. Falha de rede so vai para o log.
"""

import hashlib
import json
import re
import threading
import time

from . import ajustes

FORMATO = 1
MAX_LISTA = 300
MAX_MOMENTOS = 40
MAX_TEXTO = 200
MAX_CORPO = 256 * 1024
INTERVALO_MIN_S = 120
ESPERA_NAO_ATUALIZADO_S = 15 * 60

_ID_TEMPLO = re.compile(r"^[A-Za-z0-9_\-]{1,20}$")
_CENA_TEMPLO = re.compile(r"^[a-z0-9_\-]{1,24}$")
_ACAO_SOM = re.compile(r"^[a-z0-9]{1,32}$")
_ID_MOVIMENTO = re.compile(r"^[\w\-]{1,60}$")
_COR = re.compile(r"^#[0-9a-fA-F]{6}$")


def _texto(valor):
    return str(valor if valor is not None else "").strip()[:MAX_TEXTO]


def _par(ident, nome):
    ident = _texto(ident)
    return {"id": ident, "nome": _texto(nome) or ident} if ident else None


def _lista(itens, limite=MAX_LISTA):
    vistos, saida = set(), []
    for item in itens:
        if not item:
            continue
        chave = (item.get("de"), item.get("id", item.get("ref", item.get("preset"))))
        if chave in vistos:
            continue
        vistos.add(chave)
        saida.append(item)
        if len(saida) >= limite:
            break
    return saida


def acoes_validas(passos):
    """As acoes que valem pela secao 1 (a invalida sai, sem derrubar as outras)."""
    saida = []
    for p in passos or []:
        try:
            saida.append(ajustes.validar_acoes([p])[0])
        except (ValueError, TypeError, IndexError):
            continue
    return saida[:12]


def montar(dados):
    """`dados` (o que o app.py juntou):
      luz        [{id, nome, cor (#rrggbb|None), teatro (bool)}]
      templo     {luzes: [{id, nome}], grupos: [{id, nome}], cenas: [{id, nome}]}
      camera     [{id, nome}]  (cenas do OBS)     letras  [nome da fonte do OBS]
      ptz        {numero: nome}                   som     [{id, nome}]
      midias     [{ref, nome, de}]                movimentos [{id, nome}]
      momentos   [{id, nome, acoes (formato de tela)}]
      ponteVersao"""
    luz = []
    for c in dados.get("luz") or []:
        ident = _texto(c.get("id"))
        if not ident or len(ident) > 60 or "estrob" in ident.lower():
            continue
        cor = c.get("cor") if isinstance(c.get("cor"), str) and _COR.match(c.get("cor")) else None
        luz.append({"id": ident, "nome": _texto(c.get("nome")) or ident, "cor": cor,
                    "grupo": "teatro" if c.get("teatro") else "culto"})
    templo = dados.get("templo") or {}
    corpo = {
        "formato": FORMATO,
        "ponteVersao": _texto(dados.get("ponteVersao")) or None,
        "luz": _lista(luz),
        "templo": {
            "luzes": _lista(_par(l.get("id"), l.get("nome")) for l in templo.get("luzes") or []
                            if _ID_TEMPLO.match(str(l.get("id") or ""))),
            "grupos": _lista(_par(g.get("id"), g.get("nome")) for g in templo.get("grupos") or [] if g.get("id")),
            "cenas": _lista(_par(c.get("id"), c.get("nome")) for c in templo.get("cenas") or []
                            if _CENA_TEMPLO.match(str(c.get("id") or ""))),
        },
        "camera": _lista(_par(c.get("id"), c.get("nome")) for c in dados.get("camera") or []
                         if 1 <= len(str(c.get("id") or "")) <= 80),
        "letras": _lista(_par(f, f) for f in dados.get("letras") or [] if 1 <= len(str(f or "")) <= 80),
        "ptz": _lista({"preset": n, "nome": _texto(nome) or "Posição {}".format(n)}
                      for n, nome in sorted((int(k), v) for k, v in (dados.get("ptz") or {}).items()
                                            if str(k).isdigit() and 1 <= int(k) <= 128)),
        "som": _lista(_par(a.get("id"), a.get("nome")) for a in dados.get("som") or []
                      if _ACAO_SOM.match(str(a.get("id") or ""))),
        "midias": _lista({"ref": _texto(m.get("ref")), "nome": _texto(m.get("nome")) or _texto(m.get("ref")),
                          "de": m.get("de")} for m in dados.get("midias") or []
                         if m.get("de") in ("video", "imagem") and 1 <= len(str(m.get("ref") or "")) <= 200),
        "movimentos": _lista(_par(m.get("id"), m.get("nome")) for m in dados.get("movimentos") or []
                             if _ID_MOVIMENTO.match(str(m.get("id") or ""))),
        "momentos": _lista(({"id": _texto(m.get("id")), "nome": _texto(m.get("nome")) or _texto(m.get("id")),
                             "acoes": acoes_validas(m.get("acoes"))} for m in dados.get("momentos") or [] if m.get("id")),
                           MAX_MOMENTOS),
    }
    # O teto do corpo: o que mais pesa (e menos importa) sai primeiro.
    for chave in ("midias", "letras", "camera", "luz"):
        while len(json.dumps(corpo, ensure_ascii=False).encode("utf-8")) > MAX_CORPO and corpo[chave]:
            corpo[chave] = corpo[chave][: len(corpo[chave]) // 2]
    return corpo


def impressao(corpo):
    """Para nao mandar de novo o mesmo conteudo."""
    return hashlib.sha1(json.dumps(corpo, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:12]


class Publicador:
    """Manda o catalogo ao ChurchManager numa thread propria (no molde de
    ponte/espelho.py). `montar()` devolve o corpo; `pode()` diz se este PC e o
    principal e tem o ChurchManager configurado."""

    def __init__(self, cliente, montar_corpo, pode=lambda: True, agora=time.time):
        self._cliente = cliente
        self._montar = montar_corpo
        self._pode = pode
        self._agora = agora
        self._acordar = threading.Event()
        self._enviada = None            # impressao do ultimo corpo aceito
        self._tentou_em = None
        self._espera_ate = 0.0
        self._estado = {"estado": "nunca", "em": None, "versao": None, "erro": None, "itens": None}

    def retrato(self):
        return dict(self._estado)

    def uma_volta(self):
        """Manda se o conteudo mudou e ja passou o intervalo. Nunca levanta."""
        if not self._pode():
            return False
        agora = self._agora()
        if agora < self._espera_ate:
            return False
        if self._tentou_em is not None and agora - self._tentou_em < INTERVALO_MIN_S:
            return False
        try:
            corpo = self._montar()
        except Exception as erro:
            print("  [catalogo] não deu para montar: {}".format(erro))
            return False
        marca = impressao(corpo)
        if marca == self._enviada:
            return False
        self._tentou_em = agora
        codigo, resposta = self._cliente.publicar_catalogo(corpo)
        resposta = resposta if isinstance(resposta, dict) else {}
        itens = {k: len(v) for k, v in corpo.items() if isinstance(v, list)}
        if codigo == 200:
            self._enviada = marca
            self._estado = {"estado": "enviado", "em": agora, "versao": resposta.get("version"), "erro": None, "itens": itens}
            print("  [catalogo] enviado ao ChurchManager (versão {})".format(resposta.get("version")))
            return True
        from .culto_montado import texto_do_codigo
        texto = texto_do_codigo(codigo, resposta, "o catálogo")
        if codigo == 404:
            self._espera_ate = agora + ESPERA_NAO_ATUALIZADO_S
        anterior = self._estado.get("erro")
        self._estado = dict(self._estado, estado="erro", erro=texto, tentou_em=agora)
        if texto != anterior:
            print("  [catalogo] {}".format(texto))
        return False

    def mudou(self):
        """Algo mudou (cenas, midia, movimentos): confere ja, sem esperar a volta."""
        self._acordar.set()

    def comecar(self, primeira_espera=20.0, intervalo=30.0):
        def laco():
            time.sleep(primeira_espera)
            while True:
                try:
                    self.uma_volta()
                except Exception as erro:
                    print("  [catalogo] falhou: {}".format(erro))
                self._acordar.wait(intervalo)
                self._acordar.clear()
        threading.Thread(target=laco, daemon=True).start()
