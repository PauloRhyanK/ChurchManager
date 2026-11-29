"""A lista de projecao do culto: o que o operador vai mostrar hoje, na ordem.

E da Ponte, nao do Holyrics (spec §5.3): referencia o acervo do Holyrics pelo
id, nao copia letra. Guardada em disco por dia; reiniciar nao perde. Um dia
novo comeca vazio (a de ontem fica no arquivo de historico, se alguem quiser).

Item: {uid, tipo, titulo, ref, detalhe, origem}
  tipo   musica | versiculo | imagem | apresentacao | texto
  ref    musica: id no Holyrics; versiculo: "Jo 3:16"; imagem: arquivo na
         pasta do Holyrics ("Ponte/2026-11-29/aviso.png"); apresentacao:
         {"pasta", "arquivos": [...]}; texto: o proprio texto
  origem acervo | dia (ChurchManager) | busca | importado
"""

import datetime
import json
import os
import threading
import uuid

TIPOS = ("musica", "versiculo", "imagem", "apresentacao", "video", "texto")
LIMITE = 80


class ErroLista(Exception):
    pass


class ListaDoCulto:
    def __init__(self, caminho, hoje=None):
        self._caminho = caminho
        self._hoje = hoje or (lambda: datetime.date.today().isoformat())
        self._tranca = threading.Lock()
        self._dados = self._ler()

    def _vazia(self):
        return {"dia": self._hoje(), "versao": 0, "itens": [], "atual": None}

    def _ler(self):
        try:
            with open(self._caminho, "r", encoding="utf-8") as arq:
                dados = json.load(arq) or {}
            if dados.get("dia") == self._hoje() and isinstance(dados.get("itens"), list):
                dados.setdefault("versao", 0)
                dados.setdefault("atual", None)
                return dados
        except (OSError, ValueError):
            pass
        return self._vazia()

    def _gravar(self):
        self._dados["versao"] += 1
        temp = self._caminho + ".tmp"
        try:
            pasta = os.path.dirname(self._caminho)
            if pasta:
                os.makedirs(pasta, exist_ok=True)
            with open(temp, "w", encoding="utf-8") as arq:
                json.dump(self._dados, arq, ensure_ascii=False)
            os.replace(temp, self._caminho)
        except OSError:
            pass

    def _em_dia(self):
        if self._dados.get("dia") != self._hoje():
            self._dados = self._vazia()

    def retrato(self):
        with self._tranca:
            self._em_dia()
            return json.loads(json.dumps(self._dados))

    def _conferir_versao(self, versao):
        if versao is not None and int(versao) != self._dados["versao"]:
            raise ErroLista("a lista mudou agora há pouco. Confira e tente de novo.")

    def adicionar(self, item, posicao=None, versao=None):
        tipo = str((item or {}).get("tipo") or "")
        if tipo not in TIPOS:
            raise ErroLista("tipo de item desconhecido")
        if not (item.get("ref") or item.get("ref") == 0):
            raise ErroLista("item sem referência")
        with self._tranca:
            self._em_dia()
            self._conferir_versao(versao)
            if len(self._dados["itens"]) >= LIMITE:
                raise ErroLista("a lista já tem {} itens".format(LIMITE))
            novo = {"uid": uuid.uuid4().hex[:10], "tipo": tipo,
                    "titulo": str(item.get("titulo") or item.get("ref"))[:120],
                    "ref": item["ref"], "detalhe": str(item.get("detalhe") or "")[:120],
                    "origem": str(item.get("origem") or "busca")[:20]}
            itens = self._dados["itens"]
            if posicao is None or not 0 <= int(posicao) <= len(itens):
                itens.append(novo)
            else:
                itens.insert(int(posicao), novo)
            self._gravar()
            return novo

    def remover(self, uid, versao=None):
        with self._tranca:
            self._em_dia()
            self._conferir_versao(versao)
            antes = len(self._dados["itens"])
            self._dados["itens"] = [i for i in self._dados["itens"] if i["uid"] != uid]
            if len(self._dados["itens"]) == antes:
                raise ErroLista("esse item não está mais na lista")
            if self._dados.get("atual") == uid:
                self._dados["atual"] = None
            self._gravar()

    def mover(self, uid, para, versao=None):
        with self._tranca:
            self._em_dia()
            self._conferir_versao(versao)
            itens = self._dados["itens"]
            indice = next((n for n, i in enumerate(itens) if i["uid"] == uid), None)
            if indice is None:
                raise ErroLista("esse item não está mais na lista")
            para = max(0, min(len(itens) - 1, int(para)))
            itens.insert(para, itens.pop(indice))
            self._gravar()

    def item(self, uid):
        with self._tranca:
            self._em_dia()
            return next((dict(i) for i in self._dados["itens"] if i["uid"] == uid), None)

    def marcar_atual(self, uid, slide=None):
        with self._tranca:
            self._em_dia()
            if uid is None or any(i["uid"] == uid for i in self._dados["itens"]):
                self._dados["atual"] = uid
                self._dados["atual_slide"] = slide
                self._gravar()

    def limpar(self, versao=None):
        with self._tranca:
            self._em_dia()
            self._conferir_versao(versao)
            self._dados["itens"] = []
            self._dados["atual"] = None
            self._gravar()
