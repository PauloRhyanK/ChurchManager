"""Letras e slides vindos do ChurchManager (a fonte unica do padrao de slide).

O editor da Ponte continua trabalhando com o "mapa" (ponte/musicas.py:
partes + ordem com repeticoes). O que muda: quando a Ponte le o ChurchManager
(repertorio.fonte: cultos no config), as linhas de cada parte passam pelo
organizador do ChurchManager, com o padrao de slide da igreja (caracteres por
linha e linhas por slide, em Configuracoes > Louvor). A resposta volta para o
mapa com uma linha em branco entre slides, e os slides da Ponte saem iguais
aos do painel. Sem rede, a Ponte segue com o padrao local do config.yaml.

Rotas usadas (todas com a chave x-ponte-key, a mesma da leitura do culto):
    GET  /public/tenants/<slug>/worship/songs?q=
    GET  /public/tenants/<slug>/worship/songs/<id>
    POST /public/tenants/<slug>/worship/songs/preview   (nao grava)
    POST /public/tenants/<slug>/worship/songs
    PUT  /public/tenants/<slug>/worship/songs/<id>      (409 se ja tem tempos)
"""

import re

from . import musicas

# tipo da Ponte -> tipo do ChurchManager. "tag" e "outro" nao existem la:
# vao com o nome da parte.
PARA_CM = {"intro": "INTRO", "verso": "VERSE", "pre_refrao": "PRE_CHORUS", "refrao": "CHORUS",
           "ponte": "BRIDGE", "instrumental": "INSTRUMENTAL", "final": "ENDING", "tag": "ENDING",
           "outro": "VERSE"}
DO_CM = {"INTRO": "intro", "VERSE": "verso", "PRE_CHORUS": "pre_refrao", "CHORUS": "refrao",
         "BRIDGE": "ponte", "INSTRUMENTAL": "instrumental", "ENDING": "final"}


class ErroCM(RuntimeError):
    """O ChurchManager nao respondeu como esperado. `status` e o HTTP (0 = sem rede)."""

    def __init__(self, texto, status=0):
        RuntimeError.__init__(self, texto)
        self.status = status


def _tem_conteudo(linhas):
    """Mesmo criterio do ChurchManager para a parte nao ser descartada."""
    for linha in linhas or []:
        texto = str(linha).strip()
        if texto and re.sub(r"\s", "", texto) != "//":
            return True
    return False


def _nome_proprio(parte):
    """O nome so vai quando nao e o que o ChurchManager daria sozinho."""
    tipo, nome = parte.get("tipo") or "outro", str(parte.get("nome") or "").strip()
    if tipo in ("tag", "outro"):
        return nome or musicas.NOMES.get(tipo, "Parte")
    padrao = musicas.NOMES.get(tipo, "")
    if not nome or re.fullmatch(re.escape(padrao) + r"(\s+\d+)?", nome, re.IGNORECASE):
        return None
    return nome


def parte_para_cm(parte):
    corpo = {"kind": PARA_CM.get(parte.get("tipo"), "VERSE"),
             "lines": [str(x)[:200] for x in parte.get("linhas") or []][:200]}
    nome = _nome_proprio(parte)
    if nome:
        corpo["name"] = nome[:40]
    return corpo


def partes_na_ordem(mapa):
    """As partes na ordem cantada (com as repeticoes): e assim que o
    ChurchManager guarda a musica (uma linha do tempo, slide a slide)."""
    por_id = {p["id"]: p for p in mapa.get("partes") or []}
    return [parte_para_cm(por_id[pid]) for pid in mapa.get("ordem") or [] if pid in por_id]


def aplicar_padrao(mapa, previa):
    """Troca as linhas de cada parte (com letra) do mapa pelas linhas que o
    ChurchManager devolveu para ela. `previa` e a resposta de /preview feita
    com as partes de `partes_unicas(mapa)`. Estrutura, ids, nomes e ordem
    do mapa ficam como estao."""
    com_letra = [p for p in mapa.get("partes") or [] if _tem_conteudo(p.get("linhas"))]
    voltaram = previa.get("parts") or []
    if len(voltaram) != len(com_letra):
        raise ErroCM("o ChurchManager devolveu {} partes para {}".format(len(voltaram), len(com_letra)))
    novo = dict(mapa)
    trocar = {id(p): list(v.get("lines") or []) for p, v in zip(com_letra, voltaram)}
    novo["partes"] = [dict(p, linhas=trocar[id(p)]) if id(p) in trocar else dict(p) for p in mapa.get("partes") or []]
    return novo


def partes_unicas(mapa):
    """Cada parte com letra uma vez, na ordem do mapa (para a /preview)."""
    return [parte_para_cm(p) for p in mapa.get("partes") or [] if _tem_conteudo(p.get("linhas"))]


def conf_do_padrao(formato, conf=None):
    """O bloco conteudo.musicas com o padrao da igreja. Os slides do mapa ja
    vem quebrados (linha em branco entre slides), entao basta agrupar."""
    saida = dict(conf or {})
    saida["linhas_por_slide"] = int(formato.get("maxLines") or 3)
    saida["caracteres_por_linha"] = max(int(formato.get("maxChars") or 28), 200)
    return saida


def mapa_da_musica(musica):
    """Mapa a partir de uma musica do ChurchManager: partes iguais (mesmo
    tipo, nome e letra) viram uma parte so, repetida na ordem."""
    partes, ordem, vistas, conta = [], [], {}, {}
    for p in musica.get("parts") or []:
        tipo = DO_CM.get(p.get("kind"), "verso")
        nome = str(p.get("name") or musicas.NOMES[tipo])
        if tipo == "final" and musicas.sem_acento(nome) == "tag":
            tipo = "tag"
        linhas = [str(x) for x in p.get("lines") or []]
        chave = (tipo, nome, tuple(linhas))
        if chave not in vistas:
            conta[tipo] = conta.get(tipo, 0) + 1
            pid = musicas.SIGLAS[tipo] + (str(conta[tipo]) if conta[tipo] > 1 or tipo == "verso" else "")
            vistas[chave] = pid
            partes.append({"id": pid, "tipo": tipo, "nome": nome[:40], "linhas": linhas})
        ordem.append(vistas[chave])
    return {"titulo": str(musica.get("title") or "")[:120], "artista": str(musica.get("artist") or "")[:120],
            "tom": str(musica.get("musicalKey") or "")[:8], "partes": partes, "ordem": ordem, "avisos": []}


class LetrasChurchManager:
    """Cliente das rotas de letra. `enviar(metodo, endereco, corpo, params)`
    devolve (status, json) — trocavel nos testes."""

    def __init__(self, url, slug, chave, enviar=None):
        base = str(url).rstrip("/")
        if not base.endswith("/api"):
            base += "/api"
        self._base = "{}/public/tenants/{}/worship/songs".format(base, slug)
        self._chave = str(chave or "")
        self._enviar = enviar or self._pela_rede
        self.formato = None           # ultimo padrao lido: {"maxChars", "maxLines"}

    def _pela_rede(self, metodo, endereco, corpo=None, params=None):
        import requests
        resposta = requests.request(metodo, endereco, json=corpo, params=params,
                                    headers={"x-ponte-key": self._chave}, timeout=10)
        try:
            dados = resposta.json()
        except ValueError:
            dados = {}
        return resposta.status_code, dados

    def _pedir(self, metodo, caminho="", corpo=None, params=None):
        try:
            status, dados = self._enviar(metodo, self._base + caminho, corpo, params)
        except Exception as erro:
            texto = (type(erro).__name__ + ": " + str(erro)[:120]).replace(self._chave or "\0", "***")
            raise ErroCM("sem conexão com o ChurchManager (" + texto + ")")
        if status == 401:
            raise ErroCM("o ChurchManager recusou a chave da integração", 401)
        if status >= 400:
            msg = (dados or {}).get("message") if isinstance(dados, dict) else None
            if isinstance(msg, list):
                msg = "; ".join(str(m) for m in msg)
            raise ErroCM(str(msg or "o ChurchManager respondeu {}".format(status))[:200], status)
        if isinstance(dados, dict) and isinstance(dados.get("format"), dict):
            self.formato = dados["format"]
        return dados if isinstance(dados, dict) else {}

    def buscar(self, q=""):
        return self._pedir("GET", "", params={"q": str(q or "")[:100]}).get("items") or []

    def abrir(self, musica_id):
        return self._pedir("GET", "/" + _id_seguro(musica_id))

    def padronizar(self, mapa):
        """(mapa com as linhas no padrao da igreja, formato). Nao grava nada."""
        unicas = partes_unicas(mapa)
        if not unicas:
            return mapa, self.formato
        previa = self._pedir("POST", "/preview", {"parts": unicas})
        return aplicar_padrao(mapa, previa), previa.get("format") or self.formato

    def criar(self, mapa, holyrics_id=None):
        corpo = {"title": str(mapa.get("titulo") or "").strip()[:255], "parts": partes_na_ordem(mapa)}
        if mapa.get("artista"):
            corpo["artist"] = str(mapa["artista"])[:255]
        if holyrics_id:
            corpo["holyricsId"] = str(holyrics_id)[:64]
        return self._pedir("POST", "", corpo)

    def atualizar(self, musica_id, mapa, confirmado=False, holyrics_id=None):
        corpo = {"title": str(mapa.get("titulo") or "").strip()[:255], "parts": partes_na_ordem(mapa)}
        if mapa.get("artista"):
            corpo["artist"] = str(mapa["artista"])[:255]
        if holyrics_id:
            corpo["holyricsId"] = str(holyrics_id)[:64]
        if confirmado:
            corpo["confirmed"] = True
        return self._pedir("PUT", "/" + _id_seguro(musica_id), corpo)


def _id_seguro(valor):
    valor = str(valor or "").strip()
    if not re.fullmatch(r"[0-9a-fA-F-]{36}", valor):
        raise ValueError("id de música inválido")
    return valor
