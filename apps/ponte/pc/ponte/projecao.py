"""Camada de projecao: o que as ferramentas da Ponte pedem ao telao.

As telas e o app.py falam com `Projecao` (verbos de operador: buscar,
mostrar, voltar, passar). Como cada verbo chega ao Holyrics fica num
ADAPTADOR. Hoje ha um, a API oficial (AdaptadorHolyricsAPI); o que a API nao
faz vira `NaoSuportado`, com a alternativa honesta (ex.: texto pronto para
importar no Holyrics). Um adaptador futuro (importacao por arquivo,
automacao de interface) entra sem mexer nas telas.

Regras:
  * nada de escrita no armazenamento interno do Holyrics daqui;
  * cada pedido ao Holyrics passa pela lista de acoes do adaptador (os nomes
    sao configuraveis em holyrics.acoes, porque mudam entre versoes);
  * uma acao recusada por permissao fica marcada, e a tela diz qual
    permissao falta no token, em vez de falhar em silencio toda vez;
  * "voltar ao anterior": antes de mostrar algo, guarda o que estava no
    telao. Nunca reabre sozinho.
"""

import re
import threading
import time

from . import musicas as mod_musicas

# verbo -> acao padrao do Holyrics (holyrics.acoes no config sobrescreve)
ACOES_PADRAO = {
    "estado": "GetCurrentPresentation",
    "buscar": "GetSongs",
    "musica": "GetSong",
    "mostrar_musica": "ShowLyrics",
    "mostrar_versiculo": "ShowVerse",
    "mostrar_imagem": "ShowImage",
    "mostrar_texto": "ShowQuickPresentation",
    "mostrar_video": "PlayVideo",
    "proximo": "ActionNext",
    "anterior": "ActionPrevious",
    "ir_slide": "ActionGoToIndex",
    "tirar": "CloseCurrentPresentation",
    "lista": "GetLyricsPlaylist",
    "lista_adicionar": "AddLyricsToPlaylist",
    "lista_remover": "RemoveFromLyricsPlaylist",
    "criar_musica": "CreateItem",          # exige Holyrics Plan (API-Server README)
    "editar_musica": "EditItem",           # exige Holyrics Plan
    "abrir_editor": "popup-createsong",    # sem Plan, so do proprio PC: abre o editor preenchido
    "buscar_letra": "SearchSong",
    "plano": "GetHolyricsPlanInfo",
    "token": "GetTokenInfo",
    "versao": "GetVersion",
    "lista_midia_adicionar": "AddToPlaylist",
}

# Verbos que escrevem no acervo do Holyrics: so com confirmacao na tela, e
# so se a igreja ligar (holyrics.permitir_escrita_no_acervo: true).
ESCRITA = ("criar_musica", "editar_musica")

_RECUSA = re.compile(r"permiss|permission|not allowed|unauthorized|forbidden|n[aã]o autoriz|plan", re.IGNORECASE)


class NaoSuportado(Exception):
    """O adaptador nao faz isso. `alternativa` diz o que a pessoa pode fazer."""

    def __init__(self, mensagem, alternativa=""):
        Exception.__init__(self, mensagem)
        self.alternativa = alternativa


def _dados(corpo):
    return corpo.get("data") if isinstance(corpo, dict) and "data" in corpo else corpo


class AdaptadorHolyricsAPI:
    nome = "API do Holyrics"

    def __init__(self, cliente, config, agora=time.time):
        self._cliente = cliente          # funcao: ClienteHolyrics (ou o simulado), ou None
        self._config = config            # funcao: o config inteiro
        self._agora = agora
        self._recusadas = {}             # verbo -> motivo
        self._acervo = {"em": 0.0, "lista": []}
        self._tranca = threading.Lock()

    # -- base ---------------------------------------------------------------
    def _conf(self):
        return (self._config() or {}).get("holyrics") or {}

    def acao(self, verbo):
        escritas = self._conf().get("acoes") or {}
        return str(escritas.get(verbo) or ACOES_PADRAO[verbo])

    def pedir(self, verbo, payload=None):
        cliente = self._cliente()
        if cliente is None:
            raise RuntimeError("o Holyrics está desligado neste PC")
        acao = self.acao(verbo)
        try:
            corpo = cliente.pedir(acao, payload or {})
        except Exception as erro:
            if _RECUSA.search(str(erro)):
                self._recusadas[verbo] = "o token do Holyrics não tem permissão para {}".format(acao)
                raise NaoSuportado(self._recusadas[verbo],
                                   "No Holyrics: Arquivo › Configurações › API Server › permissões do token, marque {}.".format(acao))
            raise
        if isinstance(corpo, dict) and str(corpo.get("status") or "ok").lower() not in ("ok", "success", "true"):
            texto = str(corpo.get("error") or corpo.get("message") or corpo)
            if _RECUSA.search(texto):
                self._recusadas[verbo] = "o Holyrics recusou {}: {}".format(acao, texto[:80])
                raise NaoSuportado(self._recusadas[verbo], "Confira a permissão {} no token, ou o plano do Holyrics.".format(acao))
            raise RuntimeError("o Holyrics recusou {}: {}".format(acao, texto[:120]))
        self._recusadas.pop(verbo, None)
        return corpo

    def capacidades(self):
        ligado = self._cliente() is not None
        escrita = bool(self._conf().get("permitir_escrita_no_acervo"))
        saida = {}
        for verbo in ACOES_PADRAO:
            if not ligado:
                saida[verbo] = {"disponivel": False, "motivo": "Holyrics desligado"}
            elif verbo in self._recusadas:
                saida[verbo] = {"disponivel": False, "motivo": self._recusadas[verbo]}
            elif verbo in ESCRITA and not escrita:
                saida[verbo] = {"disponivel": False,
                                "motivo": "escrita no acervo desligada (holyrics.permitir_escrita_no_acervo)"}
            else:
                saida[verbo] = {"disponivel": None if verbo in ESCRITA else True, "acao": self.acao(verbo)}
        return saida

    # -- leitura -------------------------------------------------------------
    def acervo(self, forcar=False):
        with self._tranca:
            if forcar or self._agora() - self._acervo["em"] > 120:
                lista = _dados(self.pedir("buscar")) or []
                self._acervo = {"em": self._agora(),
                                "lista": [{"id": str(m.get("id")), "titulo": m.get("title") or m.get("titulo") or "",
                                           "artista": m.get("artist") or ""} for m in lista if isinstance(m, dict)]}
            return list(self._acervo["lista"])

    def musica(self, identificador):
        corpo = _dados(self.pedir("musica", {"id": str(identificador)})) or {}
        slides = []
        for n, s in enumerate(corpo.get("slides") or []):
            texto = s.get("text") if isinstance(s, dict) else str(s)
            slides.append({"indice": n, "texto": str(texto or ""),
                           "parte": (s.get("slide_description") if isinstance(s, dict) else "") or ""})
        return {"id": str(identificador), "titulo": corpo.get("title") or "", "artista": corpo.get("artist") or "",
                "tom": corpo.get("key") or "", "slides": slides}

    def estado(self):
        corpo = _dados(self.pedir("estado")) or None
        if not corpo:
            return None
        try:
            slide = int(corpo.get("slide_number")) - 1
        except (TypeError, ValueError):
            slide = None
        return {"id": str(corpo.get("id") or ""), "tipo": str(corpo.get("type") or ""),
                "nome": str(corpo.get("name") or ""), "slide": slide}

    def lista(self):
        return [{"id": str(m.get("id")), "titulo": m.get("title") or ""}
                for m in (_dados(self.pedir("lista")) or []) if isinstance(m, dict)]

    # -- telao -----------------------------------------------------------------
    def mostrar_musica(self, identificador, slide=None):
        pedido = {"id": str(identificador)}
        if slide:
            pedido["initial_index"] = int(slide)     # Holyrics 2.23+
        self.pedir("mostrar_musica", pedido)

    def mostrar_versiculo(self, ref, conf=None):
        acao = (conf or {}).get("acao")
        if acao:
            # operador.versiculo.acao (como antes do redesenho) vale primeiro.
            cliente = self._cliente()
            if cliente is None:
                raise RuntimeError("o Holyrics está desligado neste PC")
            cliente.pedir(str(acao), pedido_de_versiculo(ref, conf))
            return
        self.pedir("mostrar_versiculo", pedido_de_versiculo(ref, conf))

    def mostrar_imagem(self, arquivo):
        self.pedir("mostrar_imagem", {"file": str(arquivo)})

    def mostrar_video(self, arquivo):
        self.pedir("mostrar_video", {"file": str(arquivo)})

    def mostrar_texto(self, texto):
        self.pedir("mostrar_texto", {"text": str(texto)})

    def passar(self, para):
        if para == "proximo":
            self.pedir("proximo")
        elif para == "anterior":
            self.pedir("anterior")
        else:
            self.pedir("ir_slide", {"index": int(para)})

    def tirar(self):
        self.pedir("tirar")

    def lista_adicionar(self, identificador):
        self.pedir("lista_adicionar", {"id": str(identificador)})

    # -- diagnostico (so leitura; NUNCA CheckPermissions, que abre pedido na tela do Holyrics)
    def diagnostico(self):
        saida = {}
        for verbo in ("versao", "plano", "token"):
            try:
                saida[verbo] = _dados(self.pedir(verbo))
            except Exception as erro:
                saida[verbo] = {"erro": str(erro)[:120]}
        plano = saida.get("plano") if isinstance(saida.get("plano"), dict) else {}
        saida["tem_plano"] = str(plano.get("type") or "none") not in ("none", "")
        return saida

    def tem_plano(self):
        try:
            dados = _dados(self.pedir("plano")) or {}
            return str(dados.get("type") or "none") not in ("none", "")
        except Exception:
            return False

    def buscar_letra(self, texto):
        """Musicas do acervo que tem este trecho na LETRA (SearchSong)."""
        try:
            lista = _dados(self.pedir("buscar_letra", {"text": str(texto)[:200], "lyrics": True,
                                                         "fields": "id,title,artist"})) or []
        except Exception:
            return []
        return [{"id": str(m.get("id")), "titulo": m.get("title") or "", "artista": m.get("artist") or ""}
                for m in lista if isinstance(m, dict)]

    # -- escrita no acervo ---------------------------------------------------
    #
    # Ordem de preferencia (pesquisa de 29/11/2026, docs/HOLYRICS-INTEGRACAO.md):
    #   1. CreateItem/EditItem — so com Holyrics Plan, permissao no token e
    #      holyrics.permitir_escrita_no_acervo: true;
    #   2. popup-createsong — sem Plan: o Holyrics abre o editor de musica ja
    #      preenchido e o operador confere e salva LA (nada e gravado sozinho);
    #   3. texto pronto para colar (com ##(Refrão) marcando as partes).
    # Escrita direta no banco do Holyrics: NAO (formato nao documentado e os
    # termos de uso proibem engenharia reversa).
    def _escrita_ligada(self):
        return bool(self._conf().get("permitir_escrita_no_acervo"))

    def criar_musica(self, mapa, texto, conf=None):
        if self._escrita_ligada() and self.tem_plano():
            corpo = self.pedir("criar_musica", item_lyrics(mapa, conf))
            dados = _dados(corpo) or {}
            self._acervo["em"] = 0.0
            return {"via": "api", "id": str(dados.get("id") or "") if isinstance(dados, dict) else ""}
        return self.abrir_editor(mapa, conf=conf)

    def abrir_editor(self, mapa, pedido=None, conf=None):
        try:
            self.pedir("abrir_editor", pedido or pedido_do_editor(mapa, conf))
        except NaoSuportado:
            raise
        except Exception as erro:
            raise NaoSuportado("o Holyrics não abriu o editor de música ({})".format(str(erro)[:80]),
                               "Copie o texto e cole numa música nova no Holyrics.")
        self._acervo["em"] = 0.0
        return {"via": "editor", "id": ""}

    def editar_musica(self, identificador, mapa, texto, conf=None):
        if not (self._escrita_ligada() and self.tem_plano()):
            raise NaoSuportado("atualizar uma música existente pela Ponte exige o Holyrics Plan",
                               "Copie o texto, abra a música no Holyrics (Editar) e cole a letra nova; "
                               "ou crie uma versão alternativa.")
        pedido = item_lyrics(mapa, conf)
        pedido["id"] = str(identificador)
        self.pedir("editar_musica", pedido)
        self._acervo["em"] = 0.0
        return {"via": "api", "id": str(identificador)}

    def sincronizar_lista_de_musicas(self, ids):
        """Deixa a lista de MUSICAS selecionada no Holyrics igual a `ids`, na
        ordem. Sem acao de mover na API: tira tudo e poe de novo (sem
        event_id, que exige Plan). Devolve quantas ficaram."""
        atuais = self.lista()
        if atuais:
            self.pedir("lista_remover", {"indexes": list(range(len(atuais)))})
        for i in ids:
            self.pedir("lista_adicionar", {"id": str(i)})
        return len(ids)

    def lista_enviar(self, itens):
        """Manda a lista do culto para a lista de MIDIA selecionada no Holyrics
        (AddToPlaylist, sem event_id: nao exige Plan)."""
        convertidos = [x for x in (item_de_playlist(i) for i in itens) if x]
        if not convertidos:
            raise ValueError("nada na lista que o Holyrics aceite")
        self.pedir("lista_midia_adicionar", {"items": convertidos, "ignore_duplicates": True})
        return len(convertidos)


def pedido_de_versiculo(ref, conf=None):
    """Payload do ShowVerse. Padrao: `id` BBCCCVVV (nao depende do idioma das
    siglas); intervalo vira `ids`; capitulo inteiro vai pela referencia.
    conf (operador.versiculo): formato = auto | referencia | texto | ids,
    versao ("pt_acf"), rapido (quick_presentation: mostra sem fechar o atual)."""
    conf = conf or {}
    # Padrao: pela REFERENCIA, como ja funcionava. "auto" (pelo numero
    # BBCCCVVV, que nao depende das siglas) so depois de testar na igreja.
    formato = str(conf.get("formato") or "referencia")
    if formato == "auto":
        if ref.get("versiculo") is None:
            pedido = {"references": ref["referencia"]}
        elif ref.get("ate"):
            base = ref["ids"][:5]
            pedido = {"ids": ["{}{:03d}".format(base, v) for v in range(ref["versiculo"], ref["ate"] + 1)][:100]}
        else:
            pedido = {"id": ref["ids"]}
    elif formato == "ids":
        pedido = {str(conf.get("campo") or "id"): ref["ids"]}
    else:
        pedido = {str(conf.get("campo") or "references"): ref.get(formato) or ref["referencia"]}
    if conf.get("versao"):
        pedido["version"] = str(conf["versao"])
    if conf.get("rapido"):
        pedido["quick_presentation"] = True
    return pedido


def _slides_unicos(mapa, conf=None):
    """(slides [{text, slide_description}], order "1,2,3,2") para o Holyrics:
    cada parte uma vez, e a ordem repete pelos numeros dos slides."""
    conf = conf or {}
    lps, cpl = int(conf.get("linhas_por_slide") or 2), int(conf.get("caracteres_por_linha") or 40)
    slides, primeiro_de, numeros_de = [], {}, {}
    por_id = {p["id"]: p for p in mapa["partes"]}
    for pid in dict.fromkeys(mapa["ordem"]):
        parte = por_id.get(pid)
        if parte is None:
            continue
        numeros = []
        for n, linhas in enumerate(mod_musicas.slides_da_parte(parte, lps, cpl)):
            slides.append({"text": "\n".join(linhas), "slide_description": parte["nome"] if n == 0 else ""})
            numeros.append(len(slides))
        numeros_de[pid] = numeros
        primeiro_de[pid] = numeros[0] if numeros else None
    ordem = []
    for pid in mapa["ordem"]:
        ordem.extend(numeros_de.get(pid) or [])
    return slides, ",".join(str(n) for n in ordem)


slides_unicos = _slides_unicos      # nome publico (ponte/preparadas e app.py)


def item_lyrics(mapa, conf=None):
    """Objeto Lyrics para CreateItem/EditItem."""
    slides, ordem = _slides_unicos(mapa, conf)
    item = {"title": mapa["titulo"], "artist": mapa.get("artista") or "", "slides": slides, "order": ordem}
    if mapa.get("tom"):
        item["key"] = mapa["tom"]
    return item


def pedido_do_editor(mapa, conf=None):
    """Corpo do popup-createsong (paragraphs com descricao, Holyrics 2.23+)."""
    slides, _ = _slides_unicos(mapa, conf)
    pedido = {"title": mapa["titulo"],
              "paragraphs": [{"text": s["text"], "description": s["slide_description"]} for s in slides]}
    if mapa.get("artista"):
        pedido["artist"] = mapa["artista"]
    if mapa.get("tom"):
        pedido["key"] = mapa["tom"]
    return pedido


def item_de_playlist(item):
    tipo, ref = item.get("tipo"), item.get("ref")
    if tipo == "musica":
        return {"type": "song", "id": str(ref)}
    if tipo == "versiculo":
        return {"type": "verse", "references": str(ref)}
    if tipo == "imagem":
        return {"type": "image", "name": str(ref)}
    if tipo == "video":
        return {"type": "video", "name": str(ref)}
    if tipo == "apresentacao":
        return {"type": "image", "name": str((ref or {}).get("pasta") or "")} if (ref or {}).get("pasta") else None
    if tipo == "texto":
        return {"type": "text", "name": str(ref)[:80]}
    return None


class Projecao:
    """O que as telas usam. Guarda o anterior para o "Voltar ao anterior"."""

    PILHA = 10

    def __init__(self, adaptador, anotar=None):
        self.adaptador = adaptador
        self._anotar = anotar
        self._pilha = []        # o que estava no telao antes de cada mostrar (mais recente no fim)
        self._ultimo = None      # o ultimo item que a Ponte mostrou
        self._tranca = threading.Lock()

    # -- o que esta no telao, num formato que da para reabrir ---------------
    def _agora_no_telao(self):
        try:
            e = self.adaptador.estado()
        except Exception:
            return None
        if not e:
            return None
        ultimo = self._ultimo
        if ultimo and ultimo.get("nome_no_holyrics") and ultimo["nome_no_holyrics"] == e["nome"]:
            item = dict(ultimo)
            item["slide"] = e["slide"]
            return item
        if e["tipo"] in ("song", "music", "lyrics") and e["id"]:
            return {"tipo": "musica", "ref": e["id"], "titulo": e["nome"], "slide": e["slide"]}
        if e["tipo"] in ("verse", "bible"):
            ref = mod_musicas_ref(e["nome"])
            if ref:
                return {"tipo": "versiculo", "ref": ref, "titulo": e["nome"]}
        return {"tipo": "desconhecido", "titulo": e["nome"] or e["tipo"], "ref": None}

    def _guardar_anterior(self):
        atual = self._agora_no_telao()
        if atual is None:
            return
        with self._tranca:
            if self._pilha and self._pilha[-1].get("ref") == atual.get("ref") and self._pilha[-1]["tipo"] == atual["tipo"]:
                self._pilha[-1] = atual
            else:
                self._pilha.append(atual)
            del self._pilha[:-self.PILHA]

    def anterior(self):
        with self._tranca:
            return dict(self._pilha[-1]) if self._pilha else None

    # -- mostrar -------------------------------------------------------------
    def mostrar(self, item, guardar=True, conf_versiculo=None):
        """item: {tipo, ref, titulo, slide?}. Devolve o titulo mostrado."""
        if guardar:
            self._guardar_anterior()
        tipo, ref = item.get("tipo"), item.get("ref")
        if tipo == "musica":
            self.adaptador.mostrar_musica(ref, item.get("slide"))
            nome = None
        elif tipo == "versiculo":
            from . import operador as mod_operador
            lido = ref if isinstance(ref, dict) else mod_operador.ler_referencia(ref)
            if lido is None:
                raise ValueError("referência que não entendi: {}".format(ref))
            self.adaptador.mostrar_versiculo(lido, conf_versiculo)
            nome = None
        elif tipo == "imagem":
            self.adaptador.mostrar_imagem(ref)
            nome = None
        elif tipo == "apresentacao":
            arquivos = (ref or {}).get("arquivos") or []
            if not arquivos:
                raise ValueError("a apresentação não tem imagens")
            slide = int(item.get("slide") or 0)
            self.adaptador.mostrar_imagem(arquivos[max(0, min(slide, len(arquivos) - 1))])
            nome = None
        elif tipo == "video":
            self.adaptador.mostrar_video(ref)
            nome = None
        elif tipo == "texto":
            self.adaptador.mostrar_texto(ref)
            nome = None
        else:
            raise ValueError("não sei mostrar isso")
        with self._tranca:
            self._ultimo = dict(item, nome_no_holyrics=nome)
        return item.get("titulo") or str(ref)

    def voltar(self, conf_versiculo=None):
        """Reabre o que estava antes da ultima projecao. So a pedido."""
        with self._tranca:
            if not self._pilha:
                return None
            anterior = self._pilha.pop()
        if anterior.get("tipo") == "desconhecido" or not anterior.get("ref"):
            raise NaoSuportado("não sei reabrir \"{}\" daqui".format(anterior.get("titulo")),
                               "Abra de novo pelo Holyrics.")
        self.mostrar(anterior, guardar=False, conf_versiculo=conf_versiculo)
        return anterior


def mod_musicas_ref(nome):
    from . import operador as mod_operador
    return mod_operador.ler_referencia(nome) and nome


def texto_da_musica(mapa, conf=None):
    """Texto para colar no Holyrics: linha em branco entre slides e a parte
    marcada no primeiro slide dela com ##(Nome) (sintaxe do Holyrics)."""
    slides, _ = _slides_unicos(mapa, conf)
    blocos = []
    for s in slides:
        rotulo = "##({})\n".format(s["slide_description"]) if s["slide_description"] else ""
        blocos.append(rotulo + s["text"])
    return "\n\n".join(blocos)
