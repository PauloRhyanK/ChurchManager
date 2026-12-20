"""As musicas do dia, num formato so, venham de onde vierem.

ESTA E A FRONTEIRA. O condutor e a tela so conhecem o formato abaixo, que e o
do contrato do modulo Cultos com os nomes da ponte:

    musica  { id, titulo, pronta, holyrics_id, audio, duracao, total_slides,
              partes[], slides[] }
    parte   { nome, tipo, clima, luz {cena, modo}, tempo, primeiro_slide, quantos }
    slide   { indice, parte, tempo, tempo_estimado, linhas[], instrucoes[] }

`slides` e a SEQUENCIA que o telao percorre, nao a lista do Holyrics: um
refrao que volta aparece duas vezes, cada vez com o seu tempo. `indice` e o
numero do slide no Holyrics, que e o que se manda para ele.

Hoje quem entrega e a FonteLocal (config.yaml + _marcas_louvor.json + o texto
dos slides lido do Holyrics). Quando o modulo Cultos existir, entra uma
FonteCultos com os mesmos tres metodos, e nada do resto muda.
"""

import hashlib
import json
import os
import time
import unicodedata

CLIMAS = ("contemplativo", "adoracao", "crescendo", "celebracao", "explosao")
NOMES = {
    "contemplativo": "Contemplativo",
    "adoracao": "Adoração",
    "crescendo": "Crescendo",
    "celebracao": "Celebração",
    "explosao": "Explosão",
}
# O que cada clima acende quando o config.yaml nao diz. As chaves sao fixas (as
# mesmas do modulo Cultos); o que elas querem dizer em luz e desta igreja.
CLIMAS_PADRAO = {
    "contemplativo": {"cena": "oracao", "modo": "respiro"},
    "adoracao": {"cena": "louvor", "modo": "lento"},
    "crescendo": {"cena": "louvor", "modo": "onda"},
    "celebracao": {"cena": "celebracao", "modo": "animado"},
    "explosao": {"cena": "celebracao", "modo": "batida"},
}
MARCADOR = "//"
SEGUNDOS_POR_SLIDE_SEM_FIM = 4.0


def tabela_de_climas(config, cenas, modos):
    """Os cinco climas, com o que cada um acende e se este PC consegue.

    `cenas` sao as cenas de luz que existem; `modos` os movimentos que o
    painel pode ligar (sem os perigosos). 'parado' sempre vale.
    """
    escritos = (config or {}).get("climas") or {}
    cenas = {str(c) for c in cenas or []}
    modos = {str(m) for m in modos or []} | {"parado"}
    tabela = []
    for chave in CLIMAS:
        dados = escritos.get(chave) if isinstance(escritos.get(chave), dict) else None
        dados = dados or CLIMAS_PADRAO[chave]
        cena = str(dados.get("cena") or "")
        modo = str(dados.get("modo") or "parado")
        tabela.append({"id": chave, "nome": NOMES[chave], "cena": cena, "modo": modo,
                       "disponivel": cena in cenas and modo in modos})
    return tabela


def cores_da_cena(look, grupos):
    """As cores que uma cena de luz acende, para o painel MOSTRAR a cena.

    `look` e {canal: valor}; `grupos` e o `grupos_de_luz` do config. Devolve
    uma cor por grupo aceso, na ordem do config: [{"grupo", "cor": "#rrggbb"}].
    Os canais de cor de cada grupo (`cores` ou `paleta`) vem na ordem
    R G B Branco Ambar, como o config explica. A cor sai com o brilho cheio:
    na tela escura o que interessa e QUAL cor, nao quanto. Grupo apagado, ou
    sem canal de cor, fica de fora.
    """
    valores = {}
    for canal, valor in (look or {}).items():
        try:
            valores[int(canal)] = max(0, min(255, int(valor)))
        except (TypeError, ValueError):
            continue
    cores = []
    for nome, grupo in (grupos or {}).items():
        if not isinstance(grupo, dict):
            continue
        if grupo.get("sem_movimento"):
            continue        # a luz da frente nao da a cor do momento
        canais = list(grupo.get("cores") or grupo.get("paleta") or [])
        if len(canais) < 3:
            continue
        soma, acesos = [0.0, 0.0, 0.0], 0
        for base in grupo.get("bases") or []:
            try:
                v = [valores.get(int(base) + int(d), 0) for d in canais]
            except (TypeError, ValueError):
                continue
            branco = v[3] if len(v) > 3 else 0
            ambar = v[4] if len(v) > 4 else 0
            rgb = [v[0] + branco + ambar, v[1] + branco + ambar * 0.75, v[2] + branco]
            brilho = grupo.get("brilho")
            if brilho is not None:
                fator = valores.get(int(base) + int(brilho), 0) / 255.0
                rgb = [c * fator for c in rgb]
            if max(rgb) < 12:
                continue
            acesos += 1
            soma = [a + b for a, b in zip(soma, rgb)]
        if not acesos:
            continue
        maior = max(soma)
        cores.append({"grupo": str(nome),
                      "cor": "#%02x%02x%02x" % tuple(int(round(255 * c / maior)) for c in soma)})
    return cores


def clima_de(cena, modo, tabela):
    """Que clima tem esta cena e este movimento? None se nenhum."""
    for item in tabela or []:
        if item["cena"] == str(cena or "") and item["modo"] == str(modo or "parado"):
            return item["id"]
    return None


def _sem_acento(texto):
    return "".join(c for c in unicodedata.normalize("NFD", str(texto)) if unicodedata.category(c) != "Mn")


def tipo_da_parte(nome):
    n = _sem_acento(nome or "").lower().strip()
    if n.startswith("pre"):
        return "pre_refrao"
    if "refr" in n or n.startswith("coro"):
        return "refrao"
    if n.startswith("intro") or n.startswith("inicio"):
        return "intro"
    if n.startswith("verso") or n.startswith("estrofe"):
        return "verso"
    if n.startswith("ponte"):
        return "ponte"
    if n.startswith("instrumental") or n.startswith("solo") or n.startswith("interl"):
        return "instrumental"
    if n.startswith("final") or n.startswith("fim") or n.startswith("encerr"):
        return "final"
    return "outra"


def _texto_do_slide(slide):
    """(linhas do telao, instrucoes da banda) de um slide do Holyrics."""
    linhas, instrucoes = [], []
    texto = (slide or {}).get("text") if isinstance(slide, dict) else None
    for linha in str(texto or "").split("\n"):
        linha = linha.strip()
        if not linha:
            continue
        if linha.startswith(MARCADOR):
            recado = linha[len(MARCADOR):].strip().rstrip(".").strip()
            if not recado:
                continue
            para, resto = "Banda", recado
            if ":" in recado:
                antes, depois = recado.split(":", 1)
                if 0 < len(antes.strip()) <= 20 and depois.strip():
                    para, resto = antes.strip(), depois.strip()
            instrucoes.append({"para": para, "texto": resto})
        else:
            linhas.append(linha)
    return linhas, instrucoes


def _numero(valor):
    try:
        numero = float(valor)
    except (TypeError, ValueError):
        return None
    return numero if numero >= 0 and numero == numero else None


def _inteiro(valor):
    try:
        return max(0, int(valor))
    except (TypeError, ValueError):
        return None


def montar_musica(louvor, marcas, slides, tabela, duracao=None):
    """Junta o que o config, as marcas e o Holyrics sabem de uma musica."""
    louvor = louvor if isinstance(louvor, dict) else {}
    marcas = [m for m in (marcas or []) if isinstance(m, dict)]
    if marcas:
        cruas = sorted(marcas, key=lambda m: _numero(m.get("segundo")) or 0.0)
        tempos = [_numero(m.get("segundo")) for m in cruas]
    else:
        cruas = [s for s in (louvor.get("secoes") or []) if isinstance(s, dict)]
        tempos = [None] * len(cruas)

    primeiros = []
    for crua in cruas:
        indice = _inteiro(crua.get("slide"))
        primeiros.append(indice if indice is not None else (primeiros[-1] if primeiros else 0))
    total = len(slides) if slides else ((max(primeiros) + 1) if primeiros else 0)
    duracao = _numero(duracao)

    partes, sequencia = [], []
    for i, crua in enumerate(cruas):
        primeiro = min(primeiros[i], max(0, total - 1))
        if i + 1 < len(cruas):
            proximo = primeiros[i + 1]
            # Marca com o mesmo slide da anterior, ou voltando (o refrao que
            # repete): a parte fica com um slide, nunca com nenhum.
            quantos = proximo - primeiro if proximo > primeiro else 1
        else:
            quantos = max(1, total - primeiro)
        quantos = max(1, min(quantos, max(1, total - primeiro)))
        tempo = tempos[i]
        fim = None
        if tempo is not None:
            seguintes = [t for t in tempos[i + 1:] if t is not None]
            fim = seguintes[0] if seguintes else (
                duracao if duracao and duracao > tempo else tempo + SEGUNDOS_POR_SLIDE_SEM_FIM * quantos)
        cena = str(crua.get("cena") or "") or None
        modo = str(crua.get("modo") or "") or None
        nome = str(crua.get("nome") or "parte")
        partes.append({
            "nome": nome, "tipo": tipo_da_parte(nome),
            "clima": clima_de(cena, modo, tabela) if cena else None,
            "luz": {"cena": cena, "modo": modo or "parado"} if cena else None,
            "tempo": tempo, "primeiro_slide": len(sequencia), "quantos": quantos,
        })
        for k in range(quantos):
            indice = primeiro + k
            linhas, instrucoes = _texto_do_slide(slides[indice]) if slides and indice < len(slides) else ([], [])
            sequencia.append({
                "indice": indice, "parte": i,
                "tempo": round(tempo + (fim - tempo) * k / quantos, 3) if tempo is not None else None,
                "tempo_estimado": bool(tempo is not None and k > 0),
                "linhas": linhas, "instrucoes": instrucoes,
            })

    pronta = bool(marcas) and bool(partes) and all(p["tempo"] is not None for p in partes)
    if duracao is None and pronta:
        ultima = partes[-1]
        duracao = ultima["tempo"] + SEGUNDOS_POR_SLIDE_SEM_FIM * ultima["quantos"]
    return {
        "id": str(louvor.get("id") or ""),
        "titulo": str(louvor.get("nome") or louvor.get("id") or ""),
        "pronta": pronta,
        "tom": str(louvor["tom"]) if louvor.get("tom") else None,
        "bpm": _numero(louvor.get("bpm")),
        "holyrics_id": str(louvor["holyrics_id"]) if louvor.get("holyrics_id") else None,
        "audio": str(louvor["audio"]) if louvor.get("audio") else None,
        "duracao": duracao,
        "total_slides": total,
        "tem_letra": bool(slides),
        "partes": partes,
        "slides": sequencia,
    }


class FonteLocal:
    """As musicas que ja moram neste PC."""

    RELER_SEM_LETRA = 60.0

    def __init__(self, config, ler_marcas, ler_slides, tabela, agora=time.monotonic):
        self._config = config or {}
        self._ler_marcas = ler_marcas
        self._ler_slides = ler_slides
        self._tabela = tabela
        self._agora = agora
        self._musicas = None
        self._versao = ""
        self._lido_em = None

    def _do_dia(self):
        louvores = [l for l in (self._config.get("louvores") or [])
                    if isinstance(l, dict) and l.get("id")]
        escolhidos = self._config.get("louvor_do_dia")
        if not escolhidos:
            return louvores
        por_id = {str(l["id"]): l for l in louvores}
        return [por_id[str(i)] for i in escolhidos if str(i) in por_id]

    def recarregar(self):
        self._musicas = None

    def musicas(self):
        sem_letra = self._musicas is not None and any(
            m["holyrics_id"] and not m["tem_letra"] for m in self._musicas)
        if self._musicas is not None and not (
                sem_letra and self._agora() - self._lido_em > self.RELER_SEM_LETRA):
            return self._musicas
        try:
            marcas = self._ler_marcas() or {}
        except Exception:
            marcas = {}
        tabela = self._tabela()
        musicas = []
        for louvor in self._do_dia():
            slides = None
            if louvor.get("holyrics_id"):
                try:
                    slides = self._ler_slides(str(louvor["holyrics_id"])) or None
                except Exception:
                    slides = None
            musicas.append(montar_musica(louvor, marcas.get(str(louvor["id"])), slides, tabela))
        self._musicas = musicas
        self._lido_em = self._agora()
        self._versao = hashlib.sha1(
            json.dumps(musicas, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:12]
        return self._musicas

    def versao(self):
        self.musicas()
        return self._versao


# ---------------------------------------------------------------------------
#  A FONTE CULTOS: as musicas montadas no ChurchManager
#
#  Le o culto pronto para executar, no formato fixado na especificacao do
#  modulo Cultos ("Contrato para a Ponte"). A rota existe no ChurchManager
#  desde 20/11/2026 (PR #27), mas ESTE CODIGO SO FOI TESTADO CONTRA O FORMATO,
#  nunca contra o servidor de verdade.
#
#  A igreja liga para fora, como sempre; se a internet cair, vale a ultima
#  resposta guardada em disco (_culto_do_dia.json).
# ---------------------------------------------------------------------------

CLIMA_DO_CULTOS = {"CONTEMPLATIVE": "contemplativo", "WORSHIP": "adoracao", "BUILD": "crescendo",
                   "CELEBRATION": "celebracao", "EXPLOSION": "explosao"}
TIPO_DO_CULTOS = {"INTRO": "intro", "VERSE": "verso", "PRE_CHORUS": "pre_refrao", "CHORUS": "refrao",
                  "BRIDGE": "ponte", "INSTRUMENTAL": "instrumental", "ENDING": "final"}
PARA_QUEM = {"ALL": "Todos", "VOCAL": "Voz", "KEYS": "Teclado", "ACOUSTIC_GUITAR": "Violão",
             "ELECTRIC_GUITAR": "Guitarra", "BASS": "Baixo", "DRUMS": "Bateria"}


def _chave_de_titulo(texto):
    return " ".join(_sem_acento(texto or "").lower().split())


def achar_no_acervo(acervo, titulo):
    """O id, no acervo do Holyrics (GetSongs: [{id, title, artist}]), da musica
    com este titulo. None se nao achar.

    No ChurchManager o titulo costuma vir como "Titulo - Artista" (o nome do
    arquivo do YouTube), e no Holyrics so "Titulo". Vale, nesta ordem: o
    titulo inteiro; "titulo - artista" do Holyrics; o pedaco antes do primeiro
    " - ", preferindo a que tem o mesmo artista.
    """
    alvo = _chave_de_titulo(titulo)
    if not alvo:
        return None
    musicas = [m for m in acervo or [] if isinstance(m, dict) and m.get("id")]
    for m in musicas:
        if _chave_de_titulo(m.get("title")) == alvo:
            return str(m["id"])
    for m in musicas:
        if m.get("artist") and _chave_de_titulo("{} - {}".format(m.get("title"), m.get("artist"))) == alvo:
            return str(m["id"])
    if " - " not in alvo:
        return None
    base, resto = alvo.split(" - ", 1)
    mesmas = [m for m in musicas if _chave_de_titulo(m.get("title")) == base]
    for m in mesmas:
        artista = _chave_de_titulo(m.get("artist"))
        if artista and artista in resto:
            return str(m["id"])
    return str(mesmas[0]["id"]) if mesmas else None


def musica_do_cultos(song, tabela, achar_no_holyrics=None):
    """Uma musica do contrato do Cultos -> o formato da ponte."""
    song = song if isinstance(song, dict) else {}
    climas = {item["id"]: item for item in tabela or []}
    partes = []
    for crua in song.get("parts") or []:
        if not isinstance(crua, dict):
            continue
        clima = CLIMA_DO_CULTOS.get(str(crua.get("mood") or ""))
        item = climas.get(clima)
        partes.append({
            "nome": str(crua.get("name") or "parte"),
            "tipo": TIPO_DO_CULTOS.get(str(crua.get("kind") or ""), "outra"),
            "clima": clima,
            "luz": {"cena": item["cena"], "modo": item["modo"]} if item else None,
            "tempo": _numero(crua.get("time")),
            "primeiro_slide": _inteiro(crua.get("firstSlide")) or 0,
            "quantos": max(1, _inteiro(crua.get("slideCount")) or 1),
        })
    slides = []
    for crua in song.get("slides") or []:
        if not isinstance(crua, dict):
            continue
        indice = _inteiro(crua.get("index"))
        slides.append({
            # O slide N do ChurchManager e o slide N da musica no Holyrics, DESDE
            # QUE a letra de la tenha sido colada no Holyrics pelo botao "Letra
            # para o Holyrics". E a combinacao que precisa ser conferida.
            "indice": indice if indice is not None else len(slides),
            "parte": _inteiro(crua.get("part")) or 0,
            "tempo": _numero(crua.get("time")),
            "tempo_estimado": False,
            "linhas": [str(linha) for linha in (crua.get("lines") or [])],
            "instrucoes": [{"para": PARA_QUEM.get(str(c.get("target") or ""), "Banda"), "texto": str(c.get("text") or "")}
                           for c in (crua.get("cues") or []) if isinstance(c, dict) and c.get("text")],
        })
    audio = song.get("audio") if isinstance(song.get("audio"), dict) else {}
    titulo = str(song.get("title") or "")
    # O id vem da ficha da musica no ChurchManager quando alguem preencheu;
    # senao, procura-se pelo titulo.
    holyrics_id = song.get("holyricsId") or None
    if not holyrics_id and achar_no_holyrics is not None and titulo:
        try:
            holyrics_id = achar_no_holyrics(titulo)
        except Exception:
            holyrics_id = None
    pronta = (song.get("status") == "READY" and bool(slides) and bool(partes)
              and all(s["tempo"] is not None for s in slides) and all(p["tempo"] is not None for p in partes))
    return {
        "id": str(song.get("id") or ""), "titulo": titulo, "pronta": pronta,
        "tom": str(song["musicalKey"]) if song.get("musicalKey") else None, "bpm": _numero(song.get("bpm")),
        "holyrics_id": str(holyrics_id) if holyrics_id else None,
        "audio": None, "audio_url": audio.get("url"),
        "duracao": _numero(audio.get("durationSeconds")),
        "total_slides": len(slides), "tem_letra": any(s["linhas"] for s in slides),
        "partes": partes, "slides": slides,
    }


class FonteCultos:
    """As musicas (e a palavra) do proximo culto, lidas do ChurchManager."""

    RELER = 300.0

    def __init__(self, url, slug, chave, caminho, tabela, achar_no_holyrics=None, buscar=None,
                 agora=time.monotonic):
        base = str(url).rstrip("/")
        if not base.endswith("/api"):
            base += "/api"
        self._base_cultos = "{}/public/tenants/{}/worship/services".format(base, slug)
        self._endereco = self._base_cultos + "/next"
        self.fixo = None              # id de um culto escolhido (segundo culto do dia, outra data)
        self.congelar = None          # funcao: True durante o culto (nao troca o conteudo no meio)
        self._pendente = None         # versao nova que chegou durante o culto
        self.sem_culto = False        # o ChurchManager respondeu que nao ha culto (nao e erro)
        self._chave = str(chave or "")
        self._caminho = caminho
        self._tabela = tabela
        self._achar = achar_no_holyrics
        self._buscar = buscar or self._pela_rede
        self._agora = agora
        self._resposta = None
        self._musicas = None
        self._versao = ""
        self._lido_em = None
        self.erro = None
        # O culto escolhido sobrevive a reinicio (senao, no segundo culto do
        # dia, a Ponte reiniciada voltaria para o primeiro). Vale ate a data
        # do culto passar.
        self._caminho_fixo = (caminho + ".escolhido") if caminho else None
        self._ler_fixo()

    def _ler_fixo(self):
        if not self._caminho_fixo:
            return
        try:
            with open(self._caminho_fixo, "r", encoding="utf-8") as arq:
                dados = json.load(arq) or {}
            if str(dados.get("ate") or "") >= time.strftime("%Y-%m-%d") and dados.get("id"):
                self.fixo = str(dados["id"])
        except (OSError, ValueError):
            pass

    def _gravar_fixo(self):
        if not self._caminho_fixo:
            return
        try:
            if self.fixo:
                ate = self._dia_do(self._resposta) or time.strftime("%Y-%m-%d")
                with open(self._caminho_fixo, "w", encoding="utf-8") as arq:
                    json.dump({"id": self.fixo, "ate": ate}, arq)
            elif os.path.exists(self._caminho_fixo):
                os.remove(self._caminho_fixo)
        except OSError:
            pass

    def _pela_rede(self, endereco=None):
        import requests
        endereco = endereco or (self._base_cultos + "/" + self.fixo if self.fixo else self._endereco)
        resposta = requests.get(endereco, headers={"x-ponte-key": self._chave}, timeout=8)
        if resposta.status_code == 401:
            raise RuntimeError("o ChurchManager recusou a chave da integração (bloco cultos do config.yaml)")
        if resposta.status_code != 200:
            raise RuntimeError("o ChurchManager respondeu {}".format(resposta.status_code))
        return resposta.json()

    @staticmethod
    def _dia_do(resposta):
        return str(((resposta or {}).get("service") or {}).get("date") or "")[:10]

    def _vale(self, resposta):
        """Resposta com culto de hoje em diante (cache de outro dia nao serve)."""
        if resposta is None:
            return False
        dia = self._dia_do(resposta)
        return not dia or dia >= time.strftime("%Y-%m-%d")

    def atualizar(self):
        """Busca de novo. Se falhar, fica com o que ja tinha (ou com o disco).

        * "sem culto" do ChurchManager nao apaga o cache que ainda serve;
        * durante o culto (congelar), uma versao nova fica PENDENTE: o
          operador decide quando aplicar;
        * cache de outro dia nao e usado."""
        try:
            resposta = self._buscar()
            if not isinstance(resposta, dict):
                raise RuntimeError("resposta inesperada")
            self.erro = None
            # "Sem culto" e o ChurchManager dizendo que nao ha nada marcado
            # (sem culto, sem musicas, sem roteiro); nao e erro.
            self.sem_culto = (not resposta.get("service") and not resposta.get("songs")
                              and not resposta.get("roteiro") and not resposta.get("sermon"))
            if self.sem_culto:
                resposta = self._resposta if self._vale(self._resposta) else None
            elif (self.congelar is not None and self._resposta is not None and self.congelar()
                  and resposta.get("version") != self._resposta.get("version")):
                self._pendente = resposta
                self._lido_em = self._agora()
                return
            else:
                self._pendente = None
                try:
                    with open(self._caminho, "w", encoding="utf-8") as arquivo:
                        json.dump(resposta, arquivo, ensure_ascii=False)
                except OSError:
                    pass
        except Exception as erro:
            # A chave nunca aparece numa mensagem: so o tipo e o texto do erro.
            self.erro = (type(erro).__name__ + ": " + str(erro)[:120]).replace(self._chave or "\0", "***")
            resposta = self._resposta
            if resposta is None:
                try:
                    with open(self._caminho, "r", encoding="utf-8-sig") as arquivo:
                        resposta = json.load(arquivo)
                except (OSError, ValueError):
                    resposta = None
                if resposta is not None and not self._vale(resposta):
                    resposta = None
        self._lido_em = self._agora()
        if resposta is not self._resposta:
            self._resposta = resposta
            self._musicas = None

    # -- escolha do culto e o que chegou durante o culto ---------------------
    def escolher(self, culto_id):
        """Fixa um culto pelo id (None = volta ao proximo). Busca na hora."""
        if culto_id is not None and not all(c.isalnum() or c in "-_" for c in str(culto_id)):
            raise ValueError("id de culto inválido")
        anterior = self.fixo
        self.fixo = str(culto_id) if culto_id else None
        self._pendente = None
        congelar, self.congelar = self.congelar, None    # escolher e decisao do operador: aplica ja
        try:
            self.atualizar()
        finally:
            self.congelar = congelar
        if self.erro and culto_id:
            self.fixo = anterior
            raise RuntimeError(self.erro)
        self._gravar_fixo()

    def listar(self, dias=21):
        """Os cultos dos proximos dias no ChurchManager: [{id, date, startTime,
        name}]. A API antiga nao tem esta rota: levanta RuntimeError e a tela
        pede o id."""
        if self._buscar != self._pela_rede:
            raise RuntimeError("a lista de cultos só existe lendo o ChurchManager pela rede")
        import requests
        resposta = requests.get(self._base_cultos, params={"dias": int(dias)},
                                headers={"x-ponte-key": self._chave}, timeout=8)
        if resposta.status_code == 404:
            raise RuntimeError("o ChurchManager ainda não lista os cultos: digite o id do culto")
        if resposta.status_code != 200:
            raise RuntimeError("o ChurchManager respondeu {}".format(resposta.status_code))
        return (resposta.json() or {}).get("services") or []

    def aplicar_pendente(self):
        if self._pendente is None:
            return False
        self._resposta, self._pendente, self._musicas = self._pendente, None, None
        try:
            with open(self._caminho, "w", encoding="utf-8") as arquivo:
                json.dump(self._resposta, arquivo, ensure_ascii=False)
        except OSError:
            pass
        return True

    def estado(self):
        culto = (self._resposta or {}).get("service") or {}
        pendente = (self._pendente or {}).get("service") or {}
        return {"origem": "ChurchManager", "fixo": self.fixo, "erro": self.erro, "sem_culto": self.sem_culto,
                "culto": {"id": culto.get("id"), "nome": culto.get("name"), "data": culto.get("date"),
                          "inicio": culto.get("startTime")} if culto else None,
                "versao": (self._resposta or {}).get("version"),
                "pendente": bool(self._pendente), "pendente_versao": (self._pendente or {}).get("version"),
                "pendente_nome": pendente.get("name"),
                "musicas": len((self._resposta or {}).get("songs") or []),
                "itens_roteiro": len((self._resposta or {}).get("roteiro") or [])}

    def comecar(self):
        """Uma thread que rele de 5 em 5 minutos. As leituras nunca esperam a rede."""
        import threading

        def laco():
            while True:
                self.atualizar()
                time.sleep(self.RELER)
        threading.Thread(target=laco, daemon=True).start()

    def recarregar(self):
        self._musicas = None

    def musicas(self):
        if self._musicas is None:
            tabela = self._tabela()
            cruas = (self._resposta or {}).get("songs") or []
            self._musicas = [musica_do_cultos(s, tabela, self._achar) for s in cruas if isinstance(s, dict)]
            self._versao = hashlib.sha1(
                json.dumps(self._musicas, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:12]
        return self._musicas

    def versao(self):
        self.musicas()
        return self._versao

    def palavra(self):
        """O sermao do culto, no formato de ponte/palavra.py (ou None)."""
        from .palavra import normalizar
        resposta = self._resposta or {}
        return normalizar(resposta.get("sermon") or (resposta.get("service") or {}).get("sermon"))

    def culto(self):
        return (self._resposta or {}).get("service")

    def roteiro(self):
        """Momentos e musicas intercalados, na ordem do culto (ponte/roteiro.py).
        None quando o ChurchManager nao manda o campo `roteiro`: ai a Ponte
        segue a ordem do culto dela, como sempre."""
        from .roteiro import normalizar
        return normalizar((self._resposta or {}).get("roteiro"))

    def acoes_aceitas(self, momento_id, acoes, acoes_versao, versao=None):
        """Acoes de um momento que ja valem no ChurchManager (a Ponte mandou e
        ele aceitou, ou o operador ficou com a do painel num conflito): entram
        no culto lido sem esperar a proxima leitura (culto montado, 20/12/2026).
        Com `versao` (a nova do culto inteiro), a proxima leitura durante o
        culto nao vira "versao nova" so por causa do que a Ponte mandou."""
        import copy
        resposta = self._resposta
        if not isinstance(resposta, dict):
            return False
        achou = False
        for item in resposta.get("roteiro") or []:
            if isinstance(item, dict) and str(item.get("id")) == str(momento_id):
                item["acoes"] = copy.deepcopy(acoes)
                item["acoesVersao"] = acoes_versao
                achou = True
        if not achou:
            return False
        if versao:
            resposta["version"] = versao
            if self._pendente is not None and self._pendente.get("version") == versao:
                self._resposta, self._pendente = self._pendente, None   # a "nova" era so a nossa
        try:
            with open(self._caminho, "w", encoding="utf-8") as arquivo:
                json.dump(self._resposta, arquivo, ensure_ascii=False)
        except (OSError, TypeError):
            pass
        return True
