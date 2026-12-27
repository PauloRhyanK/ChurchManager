"""Musicas preparadas na Ponte, esperando entrar no acervo do Holyrics.

Sem Holyrics Plan, a API nao grava musica. Esta e a fila do que o operador
revisou na Ponte (mapa -> partes -> slides) e que precisa chegar ao Holyrics
por um caminho OFICIAL, sem escrever no banco dele:

  1. PESQUISA WEB do Holyrics: um script JavaScript (contrato oficial
     WebSearch_JavaScript) faz o Holyrics buscar as musicas na propria Ponte
     (127.0.0.1). O operador pesquisa no Holyrics e salva por la.
  2. ARQUIVO de importacao: um JSON no formato que o Holyrics exporta
     ("Holyrics File JSON"), para Musicas > Importar.
  3. EDITOR: popup-createsong (ponte/projecao.py) abre o editor preenchido.

O formato JSON e o caminho do menu NAO sao documentados oficialmente:
conferir na igreja (docs/HOLYRICS-INTEGRACAO.md).
"""

import copy
import json
import os
import threading
import time
import uuid

from . import doc_na_memoria

LIMITE = 200


class Preparadas:
    def __init__(self, caminho, documento=None):
        """`documento`: a alca do documento "musicas_preparadas" na porta da
        Base (Alicerce, passo B). Com ela, le e grava pela porta e recarrega
        quando a Base muda a fila por outro caminho; sem ela, o arquivo."""
        self._caminho = caminho
        self._documento = documento
        # RLock: o aviso da propria gravacao chega durante ela, na mesma thread.
        self._tranca = threading.RLock()
        self._visto = None
        self._carregar(self._ler())
        if documento is not None:
            doc_na_memoria.inscrever(documento, self)

    def _ler(self):
        if self._documento is not None:
            return self._documento.ler()
        try:
            with open(self._caminho, "r", encoding="utf-8") as arq:
                return json.load(arq)
        except (OSError, ValueError):
            return None

    def _carregar(self, lido):
        self._visto = doc_na_memoria.assinatura(lido)
        self._itens = [i for i in (lido or []) if isinstance(i, dict)]

    def _de_fora(self):
        with self._tranca:
            lido = self._documento.ler()
            if doc_na_memoria.assinatura(lido) != self._visto:
                self._carregar(lido)

    def _gravar(self):
        if self._documento is not None:
            dados = copy.deepcopy(self._itens)
            self._visto = doc_na_memoria.assinatura(dados)
            try:
                doc_na_memoria.gravar(self._documento, dados, lambda: self._carregar(self._documento.ler()))
            except OSError:
                # Como antes: no arquivo, a fila que nao grava continua na
                # memoria. No modo base a tela fica sabendo, e nada muda.
                if self._documento.modo() == "base":
                    raise
            return
        temp = self._caminho + ".tmp"
        try:
            pasta = os.path.dirname(self._caminho)
            if pasta:
                os.makedirs(pasta, exist_ok=True)
            with open(temp, "w", encoding="utf-8") as arq:
                json.dump(self._itens, arq, ensure_ascii=False)
            os.replace(temp, self._caminho)
        except OSError:
            pass

    def guardar(self, mapa, slides, texto, substitui=None):
        """slides: [{text, slide_description}] (cada parte uma vez), texto com ##()."""
        with self._tranca:
            item = {"id": uuid.uuid4().hex[:12], "titulo": str(mapa.get("titulo") or "")[:120],
                    "artista": str(mapa.get("artista") or "")[:120], "tom": str(mapa.get("tom") or "")[:8],
                    "slides": slides, "texto": texto, "criada": time.time(), "estado": "aguardando",
                    "substitui": substitui}
            self._itens = [i for i in self._itens if not (i["titulo"] == item["titulo"] and i["estado"] == "aguardando")]
            self._itens.insert(0, item)
            del self._itens[LIMITE:]
            self._gravar()
            return dict(item)

    def listar(self, so_aguardando=False):
        with self._tranca:
            return [dict(i) for i in self._itens if not so_aguardando or i["estado"] == "aguardando"]

    def item(self, ident):
        with self._tranca:
            return next((dict(i) for i in self._itens if i["id"] == ident), None)

    def marcar(self, ident, estado):
        if estado not in ("aguardando", "importada", "descartada"):
            raise ValueError("estado desconhecido")
        with self._tranca:
            for i in self._itens:
                if i["id"] == ident:
                    i["estado"] = estado
                    self._gravar()
                    return True
        return False

    def buscar(self, texto):
        alvo = str(texto or "").lower().strip()
        return [i for i in self.listar(True) if not alvo or alvo in i["titulo"].lower() or alvo in i["artista"].lower()
                or alvo in i["texto"].lower()]


def para_pesquisa_web(item):
    """O que o parseGetResponseToSong do script devolve ao Holyrics."""
    return {"id": item["id"], "title": item["titulo"], "artist": item["artista"], "author": "",
            "lyrics": item["texto"]}


def para_editor(item):
    """Corpo do popup-createsong a partir de uma preparada."""
    pedido = {"title": item["titulo"], "paragraphs": [{"text": s["text"], "description": s.get("slide_description") or ""}
                                                       for s in item["slides"]]}
    if item.get("artista"):
        pedido["artist"] = item["artista"]
    if item.get("tom"):
        pedido["key"] = item["tom"]
    return pedido


def para_json_do_holyrics(itens):
    """Lista no formato de exportacao do Holyrics (para Musicas > Importar)."""
    saida = []
    for n, item in enumerate(itens):
        paragrafos = [{"number": k + 1, "description": s.get("slide_description") or "", "text": s["text"],
                       "text_with_comment": None, "translations": None} for k, s in enumerate(item["slides"])]
        saida.append({
            "id": int(time.time() * 1000) + n, "title": item["titulo"], "artist": item["artista"], "author": "",
            "note": "Preparada na Ponte do Culto", "copyright": "", "language": "", "key": item.get("tom") or "",
            "bpm": 0, "time_sig": "", "midi": None, "order": "", "arrangements": [],
            "lyrics": {"full_text": "\n\n".join(p["text"] for p in paragrafos), "full_text_with_comment": None,
                       "paragraphs": paragrafos},
            "streaming": {"audio": {}, "backing_track": {}}, "extras": {}})
    return saida


SCRIPT = r"""// Ponte do Culto -> pesquisa web do Holyrics.
// Busca as musicas que a equipe preparou na Ponte (mesmo PC). Nao precisa de
// internet nem de assinatura. Gerado pela Ponte; endereco: __BASE__
function createUrlToSearch(input) {
  return '__BASE__/holyrics/busca?q=' + encodeURIComponent(input.text || '');
}
function parseSearchResponseToList(response) {
  var lista = JSON.parse(response);
  var saida = [];
  for (var i = 0; i < lista.length; i++) {
    saida.push({id: lista[i].id, title: lista[i].title, artist_or_author: lista[i].artist_or_author});
  }
  return saida;
}
function createUrlToGetById(id) {
  return '__BASE__/holyrics/musica/' + encodeURIComponent(id);
}
function parseGetResponseToSong(response) {
  var m = JSON.parse(response);
  return {title: m.title, artist: m.artist, author: m.author, lyrics: m.lyrics};
}
"""


def script(base):
    return SCRIPT.replace("__BASE__", str(base).rstrip("/"))
