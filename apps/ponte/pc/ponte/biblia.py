"""A Biblia dentro da Ponte (06/12/2026): o texto do versiculo no ar, do
anterior e do proximo, no painel do operador.

O Holyrics nao entrega texto de versiculo pela API (conferido na documentacao
oficial do API Server em 06/12/2026). A Ponte usa uma Biblia propria, de
licenca livre: a Biblia Livre (2018, atualizada da traducao de Almeida de
1819), Creative Commons Atribuicao 3.0 Brasil. O credito tem que aparecer onde
o texto aparece. A redacao pode NAO ser a mesma da versao que o Holyrics
projeta (ARA, NVI... tem direitos autorais e nao vem aqui).

Arquivo: biblia/biblia-livre.json.gz, gerado do USFM do eBible.org (porbr2018).
Os livros vem na ordem de LIVROS (ponte/operador.py): indice 0 = Genesis.
"""

import gzip
import json
import os
import threading

ARQUIVO = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "biblia", "biblia-livre.json.gz")


class Biblia:
    def __init__(self, caminho=ARQUIVO):
        self._caminho = caminho
        self._dados = None
        self._tranca = threading.Lock()

    def _carregar(self):
        with self._tranca:
            if self._dados is None:
                with gzip.open(self._caminho, "rt", encoding="utf-8") as arq:
                    self._dados = json.load(arq)
            return self._dados

    def existe(self):
        return os.path.exists(self._caminho)

    def credito(self):
        return self._carregar().get("credito", "")

    def _verso(self, livro, cap, vers):
        livros = self._carregar()["livros"]
        try:
            texto = livros[livro - 1][cap - 1][vers - 1]
        except (IndexError, TypeError):
            return None
        return texto or None

    def _vizinho(self, livro, cap, vers, passo):
        """(livro, cap, vers) do versiculo seguinte (passo 1) ou anterior (-1),
        virando de capitulo e de livro. None no comeco de Genesis / fim de Apocalipse."""
        livros = self._carregar()["livros"]
        vers += passo
        while True:
            if not (1 <= livro <= len(livros)):
                return None
            caps = livros[livro - 1]
            if not (1 <= cap <= len(caps)):
                livro += passo
                if not (1 <= livro <= len(livros)):
                    return None
                cap = 1 if passo > 0 else len(livros[livro - 1])
                vers = 1 if passo > 0 else len(livros[livro - 1][cap - 1])
                continue
            if 1 <= vers <= len(caps[cap - 1]):
                return livro, cap, vers
            cap += passo
            if 1 <= cap <= len(caps):
                vers = 1 if passo > 0 else len(caps[cap - 1])
            # senao o laco vira o livro

    def capitulos(self, livro):
        """Quantos versiculos tem cada capitulo do livro (1 = Genesis):
        [31, 25, ...]. Para a grade de capitulo e versiculo do painel."""
        livros = self._carregar()["livros"]
        if not (1 <= livro <= len(livros)):
            return []
        return [len(cap) for cap in livros[livro - 1]]

    def trecho(self, ref, nomes):
        """O versiculo (ou intervalo) de `ref` (o dict de ler_referencia) com o
        anterior e o proximo: {atual, anterior, proximo, credito}. Cada um e
        {referencia, texto}. `nomes(livro)` -> (abreviacao, nome)."""
        if not ref:
            return None
        livro, cap = ref["numero"], ref["capitulo"]
        ini = ref["versiculo"] or 1
        fim = ref.get("ate") or ini
        textos = [self._verso(livro, cap, v) for v in range(ini, fim + 1)]
        if not any(textos):
            return None

        def rotulo(l, c, v, ate=None):
            return "{} {}:{}{}".format(nomes(l)[0], c, v, "-{}".format(ate) if ate else "")

        def item(pos):
            if pos is None:
                return None
            return {"referencia": rotulo(*pos), "texto": self._verso(*pos) or ""}

        atual = {"referencia": rotulo(livro, cap, ini, fim if fim != ini else None),
                 "texto": " ".join("{}{}".format("" if len(textos) == 1 else "{} ".format(ini + i), t or "")
                                   for i, t in enumerate(textos)).strip()}
        return {"atual": atual, "anterior": item(self._vizinho(livro, cap, ini, -1)),
                "proximo": item(self._vizinho(livro, cap, fim, 1)), "credito": self.credito(),
                # Onde o versiculo esta, para a grade de numeros do painel.
                "livro": {"numero": livro, "abrev": nomes(livro)[0], "nome": nomes(livro)[1],
                          "capitulos": self.capitulos(livro)},
                "capitulo": cap, "versiculo": ini, "ate": fim}
