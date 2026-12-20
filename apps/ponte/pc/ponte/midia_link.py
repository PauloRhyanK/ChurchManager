"""Video ou imagem por link no culto montado (docs/api/ponte-acoes.md, acao
`midia` com `link`).

A Ponte baixa ANTES do culto, para a subpasta dela no acervo do Holyrics
(Ponte/<dia>/, a mesma das importacoes; ponte/midia.py). Na hora do momento o
passo so projeta o arquivo que ja esta no disco: se ele nao estiver pronto,
SO aquele passo da erro (ponte/cues.py) e os outros rodam.

O estado de cada link fica em _midia_links.json: {link: {de, ref, estado,
erro, nome, bytes, em}}; estado e "baixando", "pronto" ou "erro". O Plano do
dia mostra isso na conferencia.

NAO TESTADO no PC da igreja nem com link de verdade (20/12/2026).
"""

import hashlib
import json
import os
import re
import threading
import time
import urllib.parse

from . import midia as mod_midia

LIMITE = {"video": mod_midia.LIMITE_VIDEO, "imagem": mod_midia.LIMITE_BYTES, "audio": mod_midia.LIMITE_BYTES}
EXT_AUDIO = (".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac")


def tipo_do_audio(dados, nome=""):
    """A extensao certa do audio, olhando o conteudo (nao so o nome)."""
    if dados[:3] == b"ID3" or (len(dados) > 1 and dados[0] == 0xFF and dados[1] & 0xE0 == 0xE0):
        return ".aac" if str(nome).lower().endswith(".aac") else ".mp3"
    if dados[:4] == b"RIFF" and dados[8:12] == b"WAVE":
        return ".wav"
    if dados[:4] == b"OggS":
        return ".ogg"
    if dados[:4] == b"fLaC":
        return ".flac"
    if dados[4:8] == b"ftyp":
        return ".m4a"
    return None
ESPERA_ERRO_S = 10 * 60
_DRIVE = re.compile(r"(?:/d/|[?&]id=)([A-Za-z0-9_\-]{10,})")


def endereco_direto(link):
    """Link de compartilhamento do Google Drive vira o de baixar o arquivo.
    (Arquivo grande do Drive pede uma confirmacao que a Ponte nao responde:
    use um link direto.)"""
    partes = urllib.parse.urlsplit(link)
    if partes.netloc == "drive.google.com":
        achado = _DRIVE.search(partes.path + "?" + partes.query)
        if achado:
            return "https://drive.google.com/uc?export=download&id=" + achado.group(1)
    return link


def baixar_pela_rede(link, destino, limite):
    """Grava o conteudo do link em `destino`. Devolve o nome que o servidor
    sugeriu (ou o do fim do endereco). Levanta ErroMidia."""
    import requests
    with requests.get(endereco_direto(link), stream=True, timeout=(10, 60), allow_redirects=True) as resposta:
        if resposta.status_code != 200:
            raise mod_midia.ErroMidia("o link respondeu {}".format(resposta.status_code))
        total = 0
        with open(destino, "wb") as arq:
            for bloco in resposta.iter_content(1 << 20):
                total += len(bloco)
                if total > limite:
                    raise mod_midia.ErroMidia("o arquivo é grande demais")
                arq.write(bloco)
        nome = ""
        achado = re.search(r'filename\*?="?(?:UTF-8\'\')?([^";]+)', resposta.headers.get("Content-Disposition") or "")
        if achado:
            nome = urllib.parse.unquote(achado.group(1))
        return nome or os.path.basename(urllib.parse.urlsplit(link).path)


class MidiaPorLink:
    def __init__(self, caminho, raiz_imagens, baixar=None, agora=time.time, hoje=None, raiz_audio=None):
        self._caminho = caminho
        self._raiz_audio = raiz_audio       # funcao: onde guardar o audio baixado (o tocador le o caminho)
        self._raiz = raiz_imagens           # funcao: a pasta de imagens do Holyrics (ou None)
        self._baixar = baixar or baixar_pela_rede
        self._agora = agora
        self._hoje = hoje
        self._tranca = threading.Lock()
        self._querer = []
        try:
            with open(caminho, "r", encoding="utf-8") as arq:
                self._itens = {k: v for k, v in (json.load(arq) or {}).items() if isinstance(v, dict)}
        except (OSError, ValueError, AttributeError):
            self._itens = {}

    def _gravar(self):
        try:
            temp = self._caminho + ".tmp"
            with open(temp, "w", encoding="utf-8") as arq:
                json.dump(self._itens, arq, ensure_ascii=False, indent=1)
            os.replace(temp, self._caminho)
        except OSError:
            pass

    def _pasta(self, de):
        if de == "audio":
            raiz = self._raiz_audio() if callable(self._raiz_audio) else self._raiz_audio
            if not raiz:
                raise mod_midia.ErroMidia("este PC não guarda áudio baixado")
            os.makedirs(raiz, exist_ok=True)
            return raiz
        raiz = self._raiz() if callable(self._raiz) else self._raiz
        if de == "video":
            raiz = mod_midia.pasta_de_videos(raiz)
            if not raiz:
                raise mod_midia.ErroMidia("não achei a pasta de vídeos do Holyrics (files/media/video)")
        elif not raiz or not os.path.isdir(raiz):
            raise mod_midia.ErroMidia("não achei a pasta de imagens do Holyrics")
        return raiz

    def _no_disco(self, item):
        try:
            raiz = self._pasta(item.get("de"))
        except mod_midia.ErroMidia:
            return None
        extensoes = {"video": mod_midia.VIDEOS, "audio": EXT_AUDIO}.get(item.get("de"), mod_midia.EXT_IMAGENS)
        return mod_midia.arquivo_de_midia(raiz, item.get("ref"), extensoes)

    # -- o que o culto pede ---------------------------------------------------

    def querer(self, pares):
        """[(de, link)] que o culto de hoje usa. So estes sao baixados."""
        with self._tranca:
            self._querer = [(str(d), str(l)) for d, l in pares or []]

    def ref(self, link, de):
        """O arquivo pronto do link (relativo a pasta do Holyrics), para o
        passo projetar. Levanta RuntimeError com o motivo quando nao esta."""
        with self._tranca:
            item = dict(self._itens.get(link) or {})
        if item.get("de") == de and item.get("estado") == "pronto" and self._no_disco(item):
            return item["ref"]
        if item.get("estado") == "erro":
            raise RuntimeError("o arquivo do link não baixou: " + str(item.get("erro") or "erro"))
        if item.get("estado") == "baixando":
            raise RuntimeError("o arquivo do link ainda está baixando")
        raise RuntimeError("o arquivo do link ainda não foi baixado")

    def caminho(self, link, de):
        """Como ref(), mas o caminho completo no disco (o tocador de audio quer assim)."""
        ref = self.ref(link, de)
        return os.path.join(self._pasta(de), *ref.split("/"))

    def retrato(self):
        """[{de, link, nome, estado, erro}] do que o culto pede, na ordem."""
        with self._tranca:
            querer = list(self._querer)
            itens = {k: dict(v) for k, v in self._itens.items()}
        saida = []
        for de, link in querer:
            item = itens.get(link) or {}
            estado = item.get("estado") or "esperando"
            if estado == "pronto" and (item.get("de") != de or not self._no_disco(item)):
                estado = "esperando"
            saida.append({"de": de, "link": link, "nome": item.get("nome") or os.path.basename(urllib.parse.urlsplit(link).path)[:80],
                          "estado": estado, "erro": item.get("erro")})
        return saida

    # -- baixar ---------------------------------------------------------------

    def uma_volta(self):
        """Baixa o que falta, um de cada vez. Nunca levanta."""
        with self._tranca:
            querer = list(self._querer)
        for de, link in querer:
            with self._tranca:
                item = dict(self._itens.get(link) or {})
            if item.get("de") == de and item.get("estado") == "pronto" and self._no_disco(item):
                continue
            if item.get("de") == de and item.get("estado") == "erro" and self._agora() - (item.get("em") or 0) < ESPERA_ERRO_S:
                continue
            self._baixar_um(de, link)

    def _baixar_um(self, de, link):
        with self._tranca:
            self._itens[link] = {"de": de, "estado": "baixando", "em": self._agora(), "erro": None}
        temp = None
        try:
            raiz = self._pasta(de)
            pasta, relativo = mod_midia.pasta_do_dia(raiz, self._hoje)
            os.makedirs(pasta, exist_ok=True)
            marca = hashlib.sha1(link.encode("utf-8")).hexdigest()[:6]
            temp = os.path.join(pasta, ".link-{}.tmp".format(marca))
            nome = self._baixar(link, temp, LIMITE[de])
            with open(temp, "rb") as arq:
                comeco = arq.read(64)
            ext = (mod_midia.tipo_do_video(comeco, nome) if de == "video" else
                   tipo_do_audio(comeco, nome) if de == "audio" else mod_midia.tipo_da_imagem(comeco))
            if ext is None:
                raise mod_midia.ErroMidia("o link não devolveu {} (é um link direto para o arquivo?)".format(
                    {"video": "um vídeo", "audio": "um áudio"}.get(de, "uma imagem")))
            base = os.path.splitext(mod_midia.nome_seguro(nome, de))[0][:60]
            final = "{}-{}{}".format(base, marca, ext)
            os.replace(temp, os.path.join(pasta, final))
            temp = None
            with self._tranca:
                self._itens[link] = {"de": de, "estado": "pronto", "ref": relativo + "/" + final, "nome": base,
                                     "bytes": os.path.getsize(os.path.join(pasta, final)), "em": self._agora(), "erro": None}
                self._gravar()
            print("  [culto montado] baixado: {}".format(final))
        except Exception as erro:
            # Na tela, uma frase curta; o detalhe tecnico vai para o log.
            texto = str(erro)[:160] if isinstance(erro, mod_midia.ErroMidia) else \
                "não consegui baixar (sem internet, ou o link não abre direto o arquivo)"
            print("  [culto montado] {}: {}: {}".format(link[:80], type(erro).__name__, str(erro)[:160]))
            with self._tranca:
                self._itens[link] = {"de": de, "estado": "erro", "erro": texto, "em": self._agora()}
                self._gravar()
            print("  [culto montado] o link de mídia não baixou: {}".format(texto))
        finally:
            if temp and os.path.exists(temp):
                try:
                    os.remove(temp)
                except OSError:
                    pass

    def comecar(self, pedir_links, intervalo=60.0):
        """Thread: a cada `intervalo` pergunta que links o culto usa e baixa o que falta."""
        def laco():
            time.sleep(15)
            while True:
                try:
                    self.querer(pedir_links())
                    self.uma_volta()
                except Exception as erro:
                    print("  [culto montado] mídia por link: {}".format(erro))
                time.sleep(intervalo)
        threading.Thread(target=laco, daemon=True).start()
