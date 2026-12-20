"""Midias ao vivo (20/12/2026): o que esta tocando AGORA, cada uma com o seu
volume. Ate tres audios no tocador do PC e a midia do telao (o video do
Holyrics), mudados ao vivo pela faixa "Tocando agora" do /operador.

Independente do culto: o culto montado (ponte/cues.py) usa as tres funcoes do
contexto; o teatro vai usar depois. Ver docs/MIDIAS-SIMULTANEAS.md.

Onde cada coisa toca:
  audio  no navegador do PC ligado a mesa, na MESMA pagina do tocador do
         teatro (/apresentacao/tocador, que a Ponte abre sozinha no PC da
         projecao). A pagina busca /api/midias/tocador a cada 300 ms, toca e
         relata o que toca.
  video  no Holyrics (PlayVideo, como sempre). Volume e mudo pelo
         MediaPlayerAction (API do Holyrics 2.19+: `volume` 0-100 e `mute`).
         O player do Holyrics e um so e guarda o volume: se a Ponte mexeu, ela
         devolve 100 e som ligado antes do proximo video.

As tres funcoes do contexto (assinaturas combinadas com a sessao do culto
montado; NAO mudar):
  tocar_audio(ref=None, caminho=None, volume=100, som=True, loop=False, origem=None)
      -> {"ok": bool, "erro": texto ou None, "id": texto}
  volume_do_telao(volume, som) -> {"ok": bool, "erro": texto ou None}
  parar_audios(origem=None)
      origem None: para os audios que algum momento comecou (origem nao vazia);
      os tocados a mao pelo operador seguem. Com origem: so os daquela origem.
E acervo_de_audio() -> [{"ref", "nome"}] para o catalogo.

Regra de ouro do tocador (a mesma do teatro): ao abrir ou recarregar a pagina,
audio pedido ha mais de JANELA_S nao toca de novo; ele e relatado como
ignorado e sai da lista. Nada aqui levanta excecao para o motor de cues.
"""

import os
import threading
import time
import uuid

from . import midia as mod_midia

LIMITE_AUDIOS = 3
FADE_S = 0.8                 # parada com fade curto
SEM_SINAL_S = 5.0            # tocador calado ha mais que isso: desligado
JANELA_S = 20.0              # tocador que abre atrasado ainda pega o audio pedido ha pouco
LER_PLAYER_S = 2.0           # de quanto em quanto tempo le o player do Holyrics
EXT_AUDIO = (".mp3", ".wav", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac")
LIMITE_AUDIO_BYTES = 120 * 1024 * 1024


class ErroMidias(Exception):
    def __init__(self, mensagem, codigo=400):
        Exception.__init__(self, mensagem)
        self.codigo = codigo


# -- arquivos de audio ----------------------------------------------------------

def tipo_do_audio(dados, nome=""):
    """A extensao certa do audio, olhando o conteudo. None se nao for audio
    (um .mp4 de video NAO e audio: so ftyp com marca M4A, ou nome .m4a)."""
    nome = str(nome or "").lower()
    if dados[:3] == b"ID3":
        return ".mp3"
    if len(dados) > 1 and dados[0] == 0xFF and (dados[1] & 0xF6) == 0xF0:
        return ".aac"                       # ADTS
    if len(dados) > 1 and dados[0] == 0xFF and (dados[1] & 0xE0) == 0xE0:
        return ".mp3"                       # quadro MPEG sem ID3
    if dados[:4] == b"RIFF" and dados[8:12] == b"WAVE":
        return ".wav"
    if dados[:4] == b"OggS":
        return ".opus" if nome.endswith(".opus") else ".ogg"
    if dados[:4] == b"fLaC":
        return ".flac"
    if dados[4:8] == b"ftyp" and (dados[8:11] == b"M4A" or dados[8:11] == b"M4B" or nome.endswith(".m4a")):
        return ".m4a"
    return None


def pasta_de_audios(raiz_imagens, reserva=None):
    """files/media/audio do Holyrics (irma de image e video), se existir; senao
    a pasta `reserva` (nos dados da Ponte), criada na hora."""
    if raiz_imagens:
        irma = os.path.join(os.path.dirname(os.path.normpath(raiz_imagens)), "audio")
        if os.path.isdir(irma):
            return irma
    if reserva:
        try:
            os.makedirs(reserva, exist_ok=True)
        except OSError:
            return None
        return reserva
    return None


def nome_de(ref):
    """'Ponte/2026-12-20/Fundo piano.mp3' -> 'Fundo piano'."""
    return os.path.splitext(os.path.basename(str(ref or "")))[0] or str(ref or "")


def listar_audios(raiz):
    """Os audios da pasta (ate duas subpastas), o mexido por ultimo primeiro."""
    saida = []
    if not raiz or not os.path.isdir(raiz):
        return saida
    for pasta_atual, subpastas, arquivos in os.walk(raiz):
        fundo = os.path.relpath(pasta_atual, raiz).count(os.sep) + (0 if pasta_atual == raiz else 1)
        subpastas[:] = [d for d in subpastas if not d.startswith(".")] if fundo < 2 else []
        for f in arquivos:
            if f.startswith(".") or not f.lower().endswith(EXT_AUDIO):
                continue
            caminho = os.path.join(pasta_atual, f)
            try:
                mudou = int(os.path.getmtime(caminho))
            except OSError:
                continue
            ref = os.path.relpath(caminho, raiz).replace(os.sep, "/")
            saida.append({"ref": ref, "nome": nome_de(f), "mudou": mudou})
    saida.sort(key=lambda x: -x["mudou"])
    return saida


def importar_audio(dados, nome, raiz, hoje=None):
    """Grava o audio em <raiz>/Ponte/<dia>/ (como os videos). Devolve o ref."""
    if not raiz or not os.path.isdir(raiz):
        raise mod_midia.ErroMidia("não achei a pasta de áudios deste PC")
    if len(dados) > LIMITE_AUDIO_BYTES:
        raise mod_midia.ErroMidia("o áudio é grande demais para importar por aqui")
    ext = tipo_do_audio(dados, nome)
    if ext is None:
        raise mod_midia.ErroMidia("isso não parece um áudio (MP3, WAV, M4A, AAC, OGG ou FLAC)")
    return mod_midia._gravar(dados, nome, raiz, ext, "audio", hoje)


def eh_audio(dados, nome=""):
    return tipo_do_audio(dados, nome) is not None or str(nome or "").lower().endswith(EXT_AUDIO)


def _volume(valor, padrao=100):
    try:
        return max(0, min(100, int(round(float(valor)))))
    except (TypeError, ValueError):
        return padrao


def _erro(texto):
    return {"ok": False, "erro": str(texto), "id": None}


# -- o que esta tocando -----------------------------------------------------------

class MidiasAoVivo:
    """Estado em memoria (reiniciar a Ponte zera: nada volta a tocar sozinho).

    Ganchos (todos opcionais, funcoes):
      pasta_audio()       a pasta de audios deste PC, ou None
      holyrics()          o cliente do Holyrics das cues (pedir(acao, dados)), ou None
      holyrics_leitura()  o cliente de status, so para ler o player; padrao: holyrics
      abrir_tocador()     (ok, texto): abre o tocador no PC (navegador sem toque)
      anotar(titulo, ok, detalhe)   o historico do culto
    """

    def __init__(self, pasta_audio=None, holyrics=None, holyrics_leitura=None, abrir_tocador=None,
                 anotar=None, agora=time.time):
        self._pasta_audio = pasta_audio or (lambda: None)
        self._holyrics = holyrics or (lambda: None)
        self._holyrics_leitura = holyrics_leitura or self._holyrics
        self._abrir_tocador = abrir_tocador
        self._anotar_fn = anotar
        self._agora = agora
        self._tranca = threading.RLock()
        self._audios = {}                  # id -> item (na ordem em que comecaram)
        self._telao = None                 # o video no Holyrics, ou None
        self._player = {"mexido": False, "lido_em": 0.0, "parado_vezes": 0}
        self._tocador = {"id": None, "nome": None, "visto_em": 0.0}

    # -- base -----------------------------------------------------------------
    def _anotar(self, titulo, ok=True, detalhe=""):
        if self._anotar_fn is None:
            return
        try:
            self._anotar_fn(titulo, ok, detalhe)
        except Exception:
            pass

    def _cliente(self, leitura=False):
        try:
            return (self._holyrics_leitura if leitura else self._holyrics)()
        except Exception:
            return None

    def pasta(self):
        try:
            return self._pasta_audio()
        except Exception:
            return None

    def tocador_online(self):
        return self._agora() - self._tocador["visto_em"] < SEM_SINAL_S

    def acervo(self):
        return listar_audios(self.pasta())

    # -- audio --------------------------------------------------------------------
    def tocar_audio(self, ref=None, caminho=None, volume=100, som=True, loop=False, origem=None):
        try:
            return self._tocar_audio(ref, caminho, volume, som, loop, origem)
        except Exception as erro:          # o motor de cues nunca cai por causa do audio
            return _erro("o áudio não começou: {}".format(str(erro)[:120]))

    def _tocar_audio(self, ref, caminho, volume, som, loop, origem):
        if bool(ref) == bool(caminho):
            return _erro("diga qual áudio tocar")
        if ref:
            raiz = self.pasta()
            arquivo = mod_midia.arquivo_de_midia(raiz, ref, EXT_AUDIO) if raiz else None
            if arquivo is None:
                return _erro("o áudio \"{}\" não está na pasta de áudios deste PC".format(nome_de(ref)))
            nome = nome_de(ref)
        else:
            arquivo = os.path.realpath(str(caminho))
            if not os.path.isfile(arquivo) or not arquivo.lower().endswith(EXT_AUDIO):
                return _erro("o arquivo de áudio \"{}\" não existe neste PC".format(nome_de(caminho)))
            nome = nome_de(caminho)
        with self._tranca:
            self._limpar()
            tocando = [a for a in self._audios.values() if a["estado"] == "tocando"]
            if len(tocando) >= LIMITE_AUDIOS:
                return _erro("já há {} áudios tocando: pare um antes".format(LIMITE_AUDIOS))
            online = self.tocador_online()
        if not online:
            ok, texto = self._abrir()
            if not ok:
                return _erro("o tocador de áudio não está ligado ({}): abra /apresentacao/tocador "
                             "no PC ligado à mesa".format(texto))
        agora = self._agora()
        with self._tranca:
            ident = uuid.uuid4().hex[:10]
            self._audios[ident] = {
                "id": ident, "tipo": "audio", "nome": nome, "ref": ref or None, "_arquivo": arquivo,
                "volume": _volume(volume), "mudo": not bool(som), "loop": bool(loop), "origem": origem,
                "inicio": agora, "estado": "tocando", "fade_s": None, "parar_ate": None,
                "confirmado": False, "erro": None, "pos": None, "dur": None}
        self._anotar("Áudio: " + nome, True, "volume {}%{}{}".format(
            _volume(volume), ", sem som" if not som else "", ", repetindo" if loop else ""))
        return {"ok": True, "erro": None, "id": ident}

    def _abrir(self):
        if self._abrir_tocador is None:
            return False, "esta Ponte não abre o tocador sozinha"
        try:
            ok, texto = self._abrir_tocador()
            return bool(ok), str(texto or "")
        except Exception as erro:
            return False, str(erro)[:100]

    def abrir_tocador(self):
        return self._abrir()

    def parar_audios(self, origem=None):
        try:
            with self._tranca:
                alvos = [a for a in self._audios.values() if a["estado"] == "tocando" and
                         (a["origem"] is not None if origem is None else a["origem"] == origem)]
                for a in alvos:
                    self._parar_audio(a)
            if alvos:
                self._anotar("Áudios do momento anterior parados", True, ", ".join(a["nome"] for a in alvos)[:160])
            return {"ok": True, "erro": None, "parados": len(alvos)}
        except Exception as erro:
            return {"ok": False, "erro": str(erro)[:120], "parados": 0}

    def _parar_audio(self, a, fade_s=FADE_S):
        a["estado"] = "parando"
        a["fade_s"] = fade_s
        a["parar_ate"] = self._agora() + fade_s + 3.0

    # -- telao (player do Holyrics) ---------------------------------------------------
    def _player_mandar(self, dados):
        cliente = self._cliente()
        if cliente is None:
            raise ErroMidias("o telão está desligado neste PC", 409)
        try:
            cliente.pedir("MediaPlayerAction", dados)
        except Exception as erro:
            raise ErroMidias("o Holyrics não aceitou: {}".format(str(erro)[:120]), 502)

    def volume_do_telao(self, volume, som):
        volume = _volume(volume)
        try:
            self._player_mandar({"volume": volume, "mute": not bool(som)})
        except ErroMidias as erro:
            return {"ok": False, "erro": "volume do vídeo: {}".format(erro)}
        except Exception as erro:
            return {"ok": False, "erro": "volume do vídeo: {}".format(str(erro)[:120])}
        with self._tranca:
            self._player["mexido"] = volume != 100 or not som
            if self._telao is not None:
                self._telao.update(volume=volume, mudo=not bool(som))
        return {"ok": True, "erro": None}

    def antes_de_projetar(self, tipo):
        """Antes de um video novo no telao: se a Ponte deixou o player do
        Holyrics baixo ou mudo, devolve 100 e som ligado. Nunca levanta erro."""
        if tipo != "video" or not self._player["mexido"]:
            return
        try:
            self._player_mandar({"volume": 100, "mute": False})
            self._player["mexido"] = False
        except Exception:
            pass

    def telao_mostrou(self, tipo, ref, loop=False, origem=None):
        """A Ponte pos algo no telao. Video entra na faixa; imagem tira o video."""
        with self._tranca:
            if tipo != "video":
                self._telao = None
                return
            self._telao = {
                "id": "telao", "tipo": "video", "nome": nome_de(ref), "ref": ref, "_arquivo": None,
                "volume": 100, "mudo": False, "loop": bool(loop), "origem": origem, "inicio": self._agora(),
                "estado": "tocando", "fade_s": None, "parar_ate": None, "confirmado": True, "erro": None,
                "pos": None, "dur": None}
            self._player["parado_vezes"] = 0
            self._player["lido_em"] = self._agora()     # da tempo ao player de comecar

    def _ler_player(self):
        """Le o player do Holyrics (de LER_PLAYER_S em LER_PLAYER_S): volume e
        mudo de verdade, e se o video acabou. Sem leitura, fica como esta."""
        agora = self._agora()
        if agora - self._player["lido_em"] < LER_PLAYER_S:
            return
        self._player["lido_em"] = agora
        cliente = self._cliente(leitura=True)
        if cliente is None:
            return
        try:
            corpo = cliente.pedir("GetMediaPlayerInfo")
        except Exception:
            return
        dados = corpo.get("data") if isinstance(corpo, dict) else None
        if not isinstance(dados, dict):
            return
        tocando = bool(dados.get("playing"))
        with self._tranca:
            t = self._telao
            if t is not None and t["estado"] == "tocando":
                if tocando:
                    self._player["parado_vezes"] = 0
                    if dados.get("volume") is not None:
                        t["volume"] = _volume(dados.get("volume"), t["volume"])
                    if dados.get("mute") is not None:
                        t["mudo"] = bool(dados.get("mute"))
                    if dados.get("duration_ms"):
                        t["dur"] = float(dados["duration_ms"]) / 1000.0
                    if dados.get("time_ms") is not None:
                        t["pos"] = float(dados["time_ms"]) / 1000.0
                elif agora - t["inicio"] > 4:
                    self._player["parado_vezes"] += 1
                    if self._player["parado_vezes"] >= 2:
                        self._telao = None
            elif t is None and tocando and dados.get("name"):
                # Alguem tocou um video direto no Holyrics: a faixa mostra igual.
                nome = str(dados.get("name"))
                self._telao = {
                    "id": "telao", "tipo": "audio" if nome.lower().endswith(EXT_AUDIO) else "video",
                    "nome": nome_de(nome), "ref": None, "_arquivo": None,
                    "volume": _volume(dados.get("volume")), "mudo": bool(dados.get("mute")), "loop": bool(dados.get("repeat")),
                    "origem": "holyrics", "inicio": agora, "estado": "tocando", "fade_s": None, "parar_ate": None,
                    "confirmado": True, "erro": None, "pos": None, "dur": None}

    def _parar_telao(self):
        t = self._telao
        if t is None:
            return
        self._telao = None
        antes = (t["volume"], t["mudo"])
        cliente = self._cliente()
        if cliente is None:
            raise ErroMidias("o telão está desligado neste PC", 409)

        def esmaecer():
            # Fade curto no player, para, fecha o telao e devolve o volume de
            # antes: um video tocado depois direto no Holyrics nao sai mudo.
            passos = 5
            for i in range(1, passos + 1):
                try:
                    cliente.pedir("MediaPlayerAction", {"volume": int(antes[0] * (1 - i / float(passos)))})
                except Exception:
                    break
                time.sleep(FADE_S / passos)
            for verbo, dados in (("MediaPlayerAction", {"action": "stop"}), ("CloseCurrentPresentation", {}),
                                 ("MediaPlayerAction", {"volume": antes[0], "mute": antes[1]})):
                try:
                    cliente.pedir(verbo, dados)
                except Exception:
                    pass
            self._player["mexido"] = antes[0] != 100 or antes[1]
        threading.Thread(target=esmaecer, name="midias-parar-telao", daemon=True).start()

    # -- controle ao vivo (a faixa do operador) ---------------------------------------
    def ajustar(self, ident, volume=None, mudo=None):
        if ident == "telao":
            t = self._telao
            if t is None:
                raise ErroMidias("o vídeo já parou", 404)
            dados = {}
            if volume is not None:
                dados["volume"] = _volume(volume, t["volume"])
            if mudo is not None:
                dados["mute"] = bool(mudo)
            if dados:
                self._player_mandar(dados)          # fora da tranca: o Holyrics pode demorar
                with self._tranca:
                    t["volume"] = dados.get("volume", t["volume"])
                    t["mudo"] = dados.get("mute", t["mudo"])
                    self._player["mexido"] = t["volume"] != 100 or t["mudo"]
            return self.estado(ler=False)
        with self._tranca:
            a = self._audios.get(ident)
            if a is None or a["estado"] != "tocando":
                raise ErroMidias("esse áudio já parou", 404)
            if volume is not None:
                a["volume"] = _volume(volume, a["volume"])
            if mudo is not None:
                a["mudo"] = bool(mudo)
            return self.estado(ler=False)

    def parar(self, ident):
        with self._tranca:
            if ident == "telao":
                if self._telao is None:
                    raise ErroMidias("o vídeo já parou", 404)
                nome = self._telao["nome"]
                self._parar_telao()
            else:
                a = self._audios.get(ident)
                if a is None or a["estado"] != "tocando":
                    raise ErroMidias("esse áudio já parou", 404)
                nome = a["nome"]
                self._parar_audio(a)
        self._anotar("Parado: " + nome, True, "")
        return self.estado(ler=False)

    def parar_tudo(self):
        with self._tranca:
            nomes = []
            for a in self._audios.values():
                if a["estado"] == "tocando":
                    self._parar_audio(a)
                    nomes.append(a["nome"])
            if self._telao is not None:
                nomes.append(self._telao["nome"])
                try:
                    self._parar_telao()
                except ErroMidias:
                    self._telao = None
        if nomes:
            self._anotar("Parado tudo o que tocava", True, ", ".join(nomes)[:160])
        return self.estado(ler=False)

    # -- leitura ----------------------------------------------------------------------
    def _limpar(self):
        agora = self._agora()
        online = self.tocador_online()
        for ident, a in list(self._audios.items()):
            if a["estado"] == "parando" and a["parar_ate"] and agora > a["parar_ate"]:
                del self._audios[ident]
            elif not a["confirmado"] and not online and agora - a["inicio"] > JANELA_S + 5:
                del self._audios[ident]
                self._anotar("Áudio não tocou: " + a["nome"], False, "o tocador do PC não estava ligado")

    @staticmethod
    def _publico(item, aviso=None):
        saida = {k: v for k, v in item.items() if not k.startswith("_") and k not in ("parar_ate",)}
        saida["aviso"] = aviso
        return saida

    def estado(self, ler=True):
        if ler:
            self._ler_player()
        with self._tranca:
            self._limpar()
            online = self.tocador_online()
            itens = []
            if self._telao is not None:
                itens.append(self._publico(self._telao))
            for a in self._audios.values():
                aviso = None
                if not online:
                    aviso = "o tocador do PC não responde: abra /apresentacao/tocador no PC ligado à mesa"
                elif not a["confirmado"] and a["estado"] == "tocando":
                    aviso = "esperando o tocador começar"
                itens.append(self._publico(a, aviso))
            return {"itens": itens, "limite_audios": LIMITE_AUDIOS,
                    "tocador": {"online": online, "nome": self._tocador["nome"]}}

    def arquivo(self, ident):
        with self._tranca:
            a = self._audios.get(ident)
            return a["_arquivo"] if a else None

    # -- o tocador (a pagina no PC ligado a mesa) -------------------------------------------
    def comando_do_tocador(self, tocador_id, nome):
        tocador_id = str(tocador_id or "")[:64]
        with self._tranca:
            agora = self._agora()
            toc = self._tocador
            ativo = bool(tocador_id) and (not toc["id"] or toc["id"] == tocador_id or
                                          agora - toc["visto_em"] > SEM_SINAL_S * 3)
            if ativo:
                if toc["id"] != tocador_id:
                    self._tocador = {"id": tocador_id, "nome": str(nome or "")[:80], "visto_em": agora}
                    self._anotar("Tocador de áudio ligado", True, str(nome or "")[:80])
                else:
                    toc["visto_em"] = agora
            self._limpar()
            audios = [{"id": a["id"], "nome": a["nome"], "url": "/api/midias/arquivo/" + a["id"],
                       "volume": a["volume"], "mudo": a["mudo"], "loop": a["loop"], "estado": a["estado"],
                       "fade_s": a["fade_s"], "confirmado": a["confirmado"], "ha_s": round(agora - a["inicio"], 2)}
                      for a in self._audios.values()]
            return {"ativo": ativo, "tocador": {"nome": self._tocador["nome"]}, "janela_s": JANELA_S,
                    "audios": audios if ativo else []}

    def relato_do_tocador(self, tocador_id, dados):
        tocador_id = str(tocador_id or "")[:64]
        with self._tranca:
            if self._tocador["id"] != tocador_id:
                raise ErroMidias("outro tocador está ativo", 409)
            self._tocador["visto_em"] = self._agora()
            tocando = {str(x) for x in (dados.get("tocando") or [])}
            erros = {str(k): str(v)[:120] for k, v in (dados.get("erros") or {}).items()}
            pos = dados.get("pos") or {}
            dur = dados.get("dur") or {}
            for ident in [str(x) for x in dados.get("terminou") or []]:
                a = self._audios.pop(ident, None)
                if a is not None:
                    self._anotar("Áudio terminou: " + a["nome"], True, "")
            for ident in [str(x) for x in dados.get("ignorados") or []]:
                a = self._audios.pop(ident, None)
                if a is not None:
                    self._anotar("Áudio não tocou: " + a["nome"], False, "o tocador abriu depois; não toca de novo")
            for ident, a in list(self._audios.items()):
                if ident in tocando:
                    a["confirmado"] = True
                    a["erro"] = None
                    a["pos"] = _numero(pos.get(ident))
                    a["dur"] = _numero(dur.get(ident))
                elif a["estado"] == "parando":
                    del self._audios[ident]
                    continue
                if ident in erros and a.get("erro") != erros[ident]:
                    a["erro"] = erros[ident]
                    self._anotar("Áudio com problema: " + a["nome"], False, erros[ident])
            return {"ok": True}


def _numero(valor):
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return None
    return round(n, 2) if n == n and n not in (float("inf"), float("-inf")) else None


# -- a instancia da Ponte e as funcoes do contexto ----------------------------------------
_unica = {"midias": None}


def configurar(**ganchos):
    """O app.py chama uma vez, com os ganchos. Devolve a instancia."""
    _unica["midias"] = MidiasAoVivo(**ganchos)
    return _unica["midias"]


def midias():
    if _unica["midias"] is None:
        _unica["midias"] = MidiasAoVivo()
    return _unica["midias"]


def tocar_audio(ref=None, caminho=None, volume=100, som=True, loop=False, origem=None):
    return midias().tocar_audio(ref=ref, caminho=caminho, volume=volume, som=som, loop=loop, origem=origem)


def volume_do_telao(volume, som):
    return midias().volume_do_telao(volume, som)


def parar_audios(origem=None):
    return midias().parar_audios(origem=origem)


def acervo_de_audio():
    """Os audios deste PC para o catalogo: [{"ref", "nome"}]."""
    try:
        return [{"ref": a["ref"], "nome": a["nome"]} for a in midias().acervo()]
    except Exception:
        return []


def antes_de_projetar(tipo):
    try:
        midias().antes_de_projetar(tipo)
    except Exception:
        pass


def telao_mostrou(tipo, ref, loop=False):
    try:
        midias().telao_mostrou(tipo, ref, loop)
    except Exception:
        pass
