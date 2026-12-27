"""Avisos do painel do operador: texto digitado na hora e pre-sets salvos.

Dois destinos, e a tela sempre diz qual:
  * "palco": o painel de comunicacao do Holyrics (so o retorno do palco ve);
  * "telao": uma apresentacao rapida no telao do PUBLICO.

Os pre-sets moram num JSON proprio (nao no config.yaml): a equipe cria e apaga
pela tela sem mexer em arquivo. Logica pura, testada em _testar_avisos.py.
"""

import copy
import json
import os
import re
import threading
import time
import unicodedata

from . import doc_na_memoria

DESTINOS = ("palco", "telao")
LIMITE_TEXTO = 240
LIMITE_NOME = 40
LIMITE_PRESETS = 40


def limpar_texto(texto, limite=LIMITE_TEXTO):
    texto = str(texto or "").replace("\r\n", "\n").replace("\r", "\n")
    texto = "\n".join(linha.strip() for linha in texto.split("\n")).strip()
    texto = re.sub(r"\n{3,}", "\n\n", texto)
    return texto[:limite]


def _id_de(nome, existentes):
    base = unicodedata.normalize("NFKD", nome)
    base = "".join(c for c in base if not unicodedata.combining(c)).lower()
    base = re.sub(r"[^a-z0-9]+", "-", base).strip("-")[:30] or "aviso"
    alvo, n = base, 2
    while alvo in existentes:
        alvo = "{}-{}".format(base, n)
        n += 1
    return alvo


class Avisos:
    def __init__(self, caminho, documento=None):
        """`documento`: a alca do documento "avisos" na porta da Base (Alicerce,
        passo B). Com ela, le e grava pela porta e recarrega quando a Base muda
        os pre-sets por outro caminho; sem ela, o arquivo `caminho`."""
        self._caminho = caminho
        self._documento = documento
        # RLock: o aviso da propria gravacao chega durante ela, na mesma thread.
        self._tranca = threading.RLock()
        self._presets = []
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
        presets = []
        for p in (lido or {}).get("presets") or []:
            if isinstance(p, dict) and p.get("id") and p.get("texto") and p.get("destino") in DESTINOS:
                presets.append({"id": str(p["id"]), "nome": str(p.get("nome") or p["texto"])[:LIMITE_NOME],
                                "texto": limpar_texto(p["texto"]), "destino": p["destino"]})
        self._presets = presets

    def _de_fora(self):
        with self._tranca:
            lido = self._documento.ler()
            if doc_na_memoria.assinatura(lido) != self._visto:
                self._carregar(lido)

    def lista(self):
        with self._tranca:
            return [dict(p) for p in self._presets]

    def pegar(self, preset_id):
        with self._tranca:
            return next((dict(p) for p in self._presets if p["id"] == str(preset_id)), None)

    def salvar(self, nome, texto, destino):
        """Cria um pre-set. Mesmo nome e destino: substitui o texto."""
        texto = limpar_texto(texto)
        nome = limpar_texto(nome, LIMITE_NOME).replace("\n", " ") or texto.split("\n")[0][:LIMITE_NOME]
        if not texto:
            raise ValueError("escreva o texto do aviso")
        if destino not in DESTINOS:
            raise ValueError("destino desconhecido")
        with self._tranca:
            igual = next((p for p in self._presets if p["nome"].lower() == nome.lower() and p["destino"] == destino), None)
            if igual is not None:
                igual["texto"] = texto
                novo = dict(igual)
            else:
                if len(self._presets) >= LIMITE_PRESETS:
                    raise ValueError("já há {} avisos salvos: apague algum antes".format(LIMITE_PRESETS))
                novo = {"id": _id_de(nome, {p["id"] for p in self._presets}), "nome": nome,
                        "texto": texto, "destino": destino}
                self._presets.append(novo)
            self._gravar()
        return dict(novo)

    def apagar(self, preset_id):
        with self._tranca:
            antes = len(self._presets)
            self._presets = [p for p in self._presets if p["id"] != str(preset_id)]
            if len(self._presets) == antes:
                return False
            self._gravar()
            return True

    def _gravar(self):
        if self._documento is not None:
            dados = copy.deepcopy({"presets": self._presets, "em": time.time()})
            self._visto = doc_na_memoria.assinatura(dados)
            doc_na_memoria.gravar(self._documento, dados, lambda: self._carregar(self._documento.ler()))
            return
        pasta = os.path.dirname(self._caminho)
        if pasta:
            os.makedirs(pasta, exist_ok=True)
        temp = self._caminho + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump({"presets": self._presets, "em": time.time()}, arq, ensure_ascii=False, indent=1)
        os.replace(temp, self._caminho)
