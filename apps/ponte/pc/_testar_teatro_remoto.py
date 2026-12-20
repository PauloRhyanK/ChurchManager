"""Teatro operado pelo celular (19/12/2026). Sem equipamento:

    python _testar_teatro_remoto.py

Cobre: Ao vivo aberto pelo celular do operador (confirmacoes, versao aprovada
na hora com o que foi editado), recusas para quem nao opera, tela preta no
telao da cena (Treino e adaptador real), o tocador que abre sozinho no PC da
projecao e os links da calibracao.
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import acesso   # noqa: E402
from ponte import apresentacao as ap   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:200] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


import app as ponte   # noqa: E402

ponte._apres["repo"] = ap.Repositorio(os.path.join(os.environ["PONTE_DADOS"], "_apres_remoto"))
ponte._apres["sessoes"].clear()
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
FORA = {"REMOTE_ADDR": "192.168.0.88"}
TODAS = {"equipe_tecnica": True, "salao_em_ensaio": True, "emissor_unico": True}


def aparelho(perfil):
    token, _ = ponte._acesso.parear(ponte._acesso.gerar_codigo(perfil), "Cel " + perfil, "teste-remoto-" + perfil)
    return token


def como(token, url, corpo):
    if token:
        cli.set_cookie(acesso.COOKIE, token)
    else:
        cli.delete_cookie(acesso.COOKIE)
    return cli.post(url, json=corpo, headers=H, environ_base=FORA)


celular, olhar = aparelho("operador"), aparelho("acompanhar")
repo = ponte._apres["repo"]
PID, _ = repo.criar("Peça remota", "", "teste")
p = repo.carregar(PID)
p, c1 = ap.nova_cena(p, None, "Abertura")
p, c2 = ap.nova_cena(p, c1, "Escuro")
repo.salvar_versao(PID, p, "teste", "v2")
P = "/api/apresentacao/" + PID + "/"

print("\n== cena nova do painel no lápis do teatro")
ponte._contexto.setdefault("looks", {})["Z - Cena Nova"] = {1: 255}
r = cli.post(P + "editar", json={"op": "cena_painel", "cue": c1, "painel": "Z - Cena Nova"}, headers=H)
rasc = repo.rascunho(PID)
lk = next(c for c in rasc["cues"] if c["id"] == c1)["look"]
conferir("a cena do teatro passa a usar a cena nova do painel", r.status_code == 200 and rasc["looks"][lk]["painel"] == "Z - Cena Nova",
         (r.status_code, r.get_json() if r.status_code != 200 else lk))
cli.post(P + "editar", json={"op": "cena_painel", "cue": c2, "painel": "Z - Cena Nova"}, headers=H)
rasc = repo.rascunho(PID)
conferir("a segunda cena reusa a mesma luz", next(c for c in rasc["cues"] if c["id"] == c2)["look"] == lk
         and sum(1 for l in rasc["looks"].values() if l.get("painel") == "Z - Cena Nova") == 1)
r = cli.post(P + "editar", json={"op": "cena_painel", "cue": c1, "painel": "não existe"}, headers=H)
conferir("cena que não existe no painel: recusada", r.status_code >= 400, r.status_code)
conferir("o projeto lista as cenas do painel de agora", "Z - Cena Nova" in (cli.get("/api/apresentacao/" + PID, headers=H).get_json().get("cenas_luz") or []))
conferir("apresentacao-editar.js oferece as cenas do painel", "editar('cena_painel'" in open(os.path.join(AQUI, "apresentacao-editar.js"), encoding="utf-8").read())

print("\n== tela preta no telão da cena")
r = cli.post(P + "editar", json={"op": "campos", "cue": c2, "campos": {"projecao": "tela_preta"}}, headers=H)
rasc = repo.rascunho(PID)
conferir("a cena aceita tela preta", r.status_code == 200 and next(c for c in rasc["cues"] if c["id"] == c2)["projecao"] == "tela_preta",
         (r.status_code, r.get_json()))
conferir("tela preta não pede mapa na área técnica", "tela_preta" not in ((rasc.get("mapeamento") or {}).get("projecao") or {}))
sim = ap.AdaptadoresSimulados({})
conferir("no Treino só anota", sim.projecao("tela_preta", {"tela_preta": True}, {})["estado"] == "simulado")


class HolyricsFalso:
    def __init__(self):
        self.pedidos = []

    def pedir(self, acao, dados):
        # Leituras (Get...) nao mudam o telao: ficam fora da lista de pedidos.
        if acao.startswith("Get"):
            return {"data": getattr(self, "atual", None)}
        self.pedidos.append((acao, dados))


holy = HolyricsFalso()
guardado_holy = ponte._contexto.get("holyrics")
ponte._contexto["holyrics"] = holy
try:
    ad = ponte._AdaptadoresReais()
    r = ad.projecao("tela_preta", {"tela_preta": True}, {})
    conferir("adaptador real: liga a tela preta do Holyrics", r["estado"] == "enviado" and holy.pedidos == [("SetF10", {"enable": True})], holy.pedidos)
    holy.pedidos.clear()
    ad.projecao("slide", {"acao": "ShowSlide"}, {})
    conferir("a cena seguinte tira a tela preta antes de mostrar", holy.pedidos == [("SetF10", {"enable": False}), ("ShowSlide", {})], holy.pedidos)
    holy.pedidos.clear()
    ad.projecao("slide", {"acao": "ShowSlide"}, {})
    conferir("sem tela preta, não manda o F10 de novo", holy.pedidos == [("ShowSlide", {})], holy.pedidos)
    holy.pedidos.clear()
    conferir("manter não mexe", ad.projecao("manter", None, {})["estado"] == "ok" and holy.pedidos == [])
    # 19/12: o video de uma cena nao parava nunca
    PARA = [("MediaPlayerAction", {"action": "stop"}), ("CloseCurrentPresentation", {})]
    ad.video = "pastores.mp4"
    holy.pedidos.clear()
    ad.projecao("tela_preta", {"tela_preta": True}, {})
    conferir("tela preta para o vídeo antes de escurecer", holy.pedidos == PARA + [("SetF10", {"enable": True})], holy.pedidos)
    ad.video = "pastores.mp4"
    holy.pedidos.clear()
    ad.projecao("slide", {"acao": "ShowSlide"}, {})
    conferir("outra coisa no telão para o vídeo antes", holy.pedidos[:2] == PARA and ("ShowSlide", {}) in holy.pedidos, holy.pedidos)
    holy.pedidos.clear()
    ad.projecao("slide", {"acao": "ShowSlide"}, {})
    conferir("sem vídeo tocando, não manda parar", holy.pedidos == [("ShowSlide", {})], holy.pedidos)
    holy.pedidos.clear()
    r = ad.projecao(ap.TIRAR, {"tirar": True}, {})
    conferir("Tirar do telão: para o vídeo e fecha, sempre", r["estado"] == "enviado" and holy.pedidos == PARA, holy.pedidos)
    r = cli.post(P + "editar", json={"op": "campos", "cue": c2, "campos": {"projecao": "tirar_telao"}}, headers=H)
    rasc = repo.rascunho(PID)
    conferir("a cena aceita Tirar do telão, sem mapa", r.status_code == 200 and next(c for c in rasc["cues"] if c["id"] == c2)["projecao"] == "tirar_telao"
             and "tirar_telao" not in ((rasc.get("mapeamento") or {}).get("projecao") or {}), r.get_json())
    conferir("no Treino, Tirar só anota", sim.projecao(ap.TIRAR, {"tirar": True}, {})["estado"] == "simulado")
finally:
    ponte._contexto["holyrics"] = guardado_holy
with ponte.app.test_request_context("/"):
    linhas = ponte._apres_pronto(PID)["linhas"]
conferir("o Pronto? não pede mapa da tela preta", not any("tela_preta" in l["texto"] for l in linhas), linhas)

print("\n== tela preta com o telão vazio (20/12/2026)")
# No ensaio de 20/12 a cena depois do video de abertura deu "Projeção: erro":
# o Holyrics de verdade recusa o F10 quando nao ha nada no telao.


class HolyricsQueRecusa(HolyricsFalso):
    """Como o Holyrics 2.30 da igreja: F10 so com alguma coisa no telao."""

    def __init__(self, no_telao=False):
        HolyricsFalso.__init__(self)
        self.no_telao = no_telao

    def pedir(self, acao, dados):
        if acao.startswith("Get"):
            return HolyricsFalso.pedir(self, acao, dados)
        HolyricsFalso.pedir(self, acao, dados)
        if acao in ("ShowImage", "ShowSlide", "PlayVideo"):
            self.no_telao = True
        elif acao == "CloseCurrentPresentation":
            self.no_telao = False
        elif acao == "SetF10" and not self.no_telao:
            raise RuntimeError("No presentation available")


class HolyricsFora(HolyricsFalso):
    def pedir(self, acao, dados):
        HolyricsFalso.pedir(self, acao, dados)
        raise RuntimeError("o Holyrics nao respondeu a tempo")


from ponte import midia as mod_midia   # noqa: E402

PASTA_IMG = tempfile.mkdtemp()
PRETA = ("ShowImage", {"file": "Ponte/tela-preta.png"})
F10 = ("SetF10", {"enable": True})
guardado_holy, guardado_pasta = ponte._contexto.get("holyrics"), ponte._pecas.get("pasta_imagens")
ponte._pecas["pasta_imagens"] = lambda: PASTA_IMG
try:
    holy = ponte._contexto["holyrics"] = HolyricsQueRecusa(no_telao=True)
    ad = ponte._AdaptadoresReais()
    ad.video = "capa.mp4"
    r = ad.projecao("tela_preta", {"tela_preta": True}, {})
    conferir("depois de um vídeo: a imagem preta entra por cima e só então o player para (sem fechar)",
             r["estado"] == "enviado" and holy.pedidos == [PRETA, ("MediaPlayerAction", {"action": "stop"})], (r, holy.pedidos))
    arq = os.path.join(PASTA_IMG, "Ponte", "tela-preta.png")
    cabeca = open(arq, "rb").read(24) if os.path.isfile(arq) else b""
    conferir("a imagem preta nasce na pasta de imagens do Holyrics, 1920x1080",
             cabeca[:8] == b"\x89PNG\r\n\x1a\n" and cabeca[16:24] == (1920).to_bytes(4, "big") + (1080).to_bytes(4, "big"), cabeca)
    conferir("e é um PNG que abre", mod_midia.tipo_da_imagem(open(arq, "rb").read()) == ".png")
    feita_em = os.path.getmtime(arq)
    holy.pedidos.clear()
    r = ad.projecao("tela_preta", {"tela_preta": True}, {})
    conferir("cena seguinte também em tela preta: agora o F10 entra", r["estado"] == "enviado" and holy.pedidos == [F10], (r, holy.pedidos))
    holy.pedidos.clear()
    ad.projecao("slide", {"acao": "ShowSlide"}, {})
    conferir("e a que vem depois tira o F10 antes de mostrar", holy.pedidos == [("SetF10", {"enable": False}), ("ShowSlide", {})], holy.pedidos)

    holy = ponte._contexto["holyrics"] = HolyricsQueRecusa()
    ad = ponte._AdaptadoresReais()
    r = ad.projecao("tela_preta", {"tela_preta": True}, {})
    conferir("telão vazio desde o começo: imagem preta, sem erro", r["estado"] == "enviado" and holy.pedidos == [F10, PRETA], (r, holy.pedidos))
    conferir("a imagem não é regravada a cada cena", os.path.getmtime(arq) == feita_em)
    holy.pedidos.clear()
    ad.projecao("slide", {"acao": "ShowSlide"}, {})
    conferir("depois da imagem preta a cena seguinte só mostra (não manda F10)", holy.pedidos == [("ShowSlide", {})], holy.pedidos)
    holy.pedidos.clear()
    holy.no_telao = False
    ad.projecao("tela_preta", {"tela_preta": True}, {})
    holy.pedidos.clear()
    r = ad.projecao(ap.TIRAR, {"tirar": True}, {})
    conferir("Tirar do telão fecha a imagem preta", r["estado"] == "enviado" and ("CloseCurrentPresentation", {}) in holy.pedidos
             and holy.no_telao is False, holy.pedidos)

    ponte._pecas["pasta_imagens"] = lambda: None
    holy = ponte._contexto["holyrics"] = HolyricsQueRecusa()
    r = ponte._AdaptadoresReais().projecao("tela_preta", {"tela_preta": True}, {})
    conferir("sem a pasta de imagens: erro que manda fazer à mão", r["estado"] == "erro" and "à mão" in r["detalhe"]
             and PRETA not in holy.pedidos, (r, holy.pedidos))
    ponte._pecas["pasta_imagens"] = lambda: PASTA_IMG

    ponte._contexto["holyrics"] = HolyricsFora()
    try:
        ponte._AdaptadoresReais().projecao("tela_preta", {"tela_preta": True}, {})
        outro = None
    except RuntimeError as erro:
        outro = str(erro)
    conferir("outra falha do Holyrics continua sendo erro", outro == "o Holyrics nao respondeu a tempo"
             and PRETA not in ponte._contexto["holyrics"].pedidos, outro)
    conferir("sem pasta, a função não inventa caminho", mod_midia.imagem_preta(None) is None
             and mod_midia.imagem_preta(os.path.join(PASTA_IMG, "não existe")) is None)

    # Os outros caminhos da tela preta (passo de midia, encerramento, botao do
    # painel) usam a mesma funcao: F10 ou imagem preta.
    holy = ponte._contexto["holyrics"] = HolyricsQueRecusa()
    ponte._tela_preta()
    conferir("_tela_preta com o telão vazio: imagem preta, sem erro", holy.pedidos == [F10, PRETA], holy.pedidos)
    holy.pedidos.clear()
    ponte._tela_preta()
    conferir("_tela_preta com algo no telão: só o F10", holy.pedidos == [F10], holy.pedidos)
    holy = ponte._contexto["holyrics"] = HolyricsQueRecusa()
    ok, det, f10 = ponte._f10_ou_imagem_preta(holy)
    conferir("_f10_ou_imagem_preta conta que não ligou o F10", ok and f10 is False and "imagem preta" in det, (ok, det, f10))
    ponte._pecas["pasta_imagens"] = lambda: None
    holy = ponte._contexto["holyrics"] = HolyricsQueRecusa()
    try:
        ponte._tela_preta()
        msg = None
    except RuntimeError as erro:
        msg = str(erro)
    conferir("_tela_preta sem pasta: erro que manda fazer à mão", msg and "à mão" in msg, msg)
    ponte._pecas["pasta_imagens"] = lambda: PASTA_IMG
    ponte._contexto["holyrics"] = HolyricsFora()
    try:
        ponte._tela_preta()
        msg = None
    except RuntimeError as erro:
        msg = str(erro)
    conferir("_tela_preta: outra falha do Holyrics continua erro", msg == "o Holyrics nao respondeu a tempo", msg)
finally:
    ponte._contexto["holyrics"] = guardado_holy
    ponte._pecas["pasta_imagens"] = guardado_pasta

print("\n== telão sem piscar o fundo do Holyrics (20/12/2026)")
# No ensaio, entre duas cenas pretas o telao mostrava o papel de parede do
# Holyrics por um instante: cada ShowImage abre uma apresentacao nova.


class TelaoDoHolyrics(HolyricsFalso):
    """Lembra o que esta no telao, como o GetCurrentPresentation de verdade."""

    def __init__(self, atual=None, responde=True):
        HolyricsFalso.__init__(self)
        self.atual, self.responde = atual, responde

    def pedir(self, acao, dados):
        if acao.startswith("Get"):
            if not self.responde:
                raise RuntimeError("o Holyrics nao respondeu a tempo")
            return HolyricsFalso.pedir(self, acao, dados)
        HolyricsFalso.pedir(self, acao, dados)
        if acao == "ShowImage":
            self.atual = {"type": "image", "name": os.path.basename(dados["file"])}
        elif acao == "PlayVideo":
            self.atual = {"type": "video", "name": os.path.basename(dados["file"])}
        elif acao == "CloseCurrentPresentation":
            self.atual = None


PASTA_TELAO = tempfile.mkdtemp()
open(os.path.join(PASTA_TELAO, "preto.png"), "wb").write(b"\x89PNG\r\n\x1a\n" + b"\0" * 16)
os.makedirs(os.path.join(PASTA_TELAO, "Ponte"), exist_ok=True)
CENA_PRETA = {"tipo": "imagem", "ref": "preto.png"}
MOSTRA_PRETO = ("ShowImage", {"file": "preto.png"})
STOP = ("MediaPlayerAction", {"action": "stop"})
FECHA = ("CloseCurrentPresentation", {})
guardado_holy, guardado_pasta = ponte._contexto.get("holyrics"), ponte._pecas.get("pasta_imagens")
ponte._pecas["pasta_imagens"] = lambda: PASTA_TELAO
try:
    holy = ponte._contexto["holyrics"] = TelaoDoHolyrics()
    ad = ponte._AdaptadoresReais()
    ad.projecao("preto", CENA_PRETA, {})
    conferir("primeira cena preta mostra a imagem", holy.pedidos == [MOSTRA_PRETO], holy.pedidos)
    holy.pedidos.clear()
    r = ad.projecao("preto", CENA_PRETA, {})
    conferir("preto → preto: nenhum ShowImage", holy.pedidos == [] and r["estado"] == "ok", (r, holy.pedidos))
    conferir("e o registro diz que já estava", "já estava no telão" in r["detalhe"], r["detalhe"])

    holy = ponte._contexto["holyrics"] = TelaoDoHolyrics({"type": "video", "name": "Video Inicial.mp4"})
    ad = ponte._AdaptadoresReais()
    ad.video = "Video Inicial.mp4"
    ad.projecao("preto", CENA_PRETA, {})
    conferir("vídeo → preto: ShowImage antes do stop e sem fechar", holy.pedidos == [MOSTRA_PRETO, STOP], holy.pedidos)
    conferir("e a imagem fica no telão", holy.atual == {"type": "image", "name": "preto.png"}, holy.atual)
    conferir("o vídeo sai da conta", ad.video is None)

    holy = ponte._contexto["holyrics"] = TelaoDoHolyrics({"type": "image", "name": "outra.png"})
    ad = ponte._AdaptadoresReais()
    ad.projecao("preto", CENA_PRETA, {})
    conferir("telão com outra coisa (mexeram à mão): manda o ShowImage", holy.pedidos == [MOSTRA_PRETO], holy.pedidos)

    holy = ponte._contexto["holyrics"] = TelaoDoHolyrics({"type": "image", "name": "preto.png"}, responde=False)
    ad = ponte._AdaptadoresReais()
    ad.projecao("preto", CENA_PRETA, {})
    conferir("sem resposta do GetCurrentPresentation: manda (na dúvida, mostra)", holy.pedidos == [MOSTRA_PRETO], holy.pedidos)

    holy = ponte._contexto["holyrics"] = TelaoDoHolyrics({"type": "image", "name": "preto.png"})
    ad = ponte._AdaptadoresReais()
    ad.tela_preta = True
    ad.projecao("preto", CENA_PRETA, {})
    conferir("com o F10 da Ponte ligado, tira o F10 e mostra de novo",
             holy.pedidos == [("SetF10", {"enable": False}), MOSTRA_PRETO], holy.pedidos)

    holy = ponte._contexto["holyrics"] = TelaoDoHolyrics({"type": "image", "name": "tela-preta.png"})
    ad = ponte._AdaptadoresReais()
    r = ad.projecao("tela_preta", {"tela_preta": True}, {})
    conferir("tela preta com a imagem preta já no telão: nada é mandado", holy.pedidos == [] and r["estado"] == "ok", (r, holy.pedidos))

    holy = ponte._contexto["holyrics"] = TelaoDoHolyrics({"type": "video", "name": "pastores.mp4"})
    ad = ponte._AdaptadoresReais()
    ad.video = "pastores.mp4"
    r = ad.projecao("tela_preta", {"tela_preta": True}, {})
    conferir("vídeo → tela preta: imagem preta antes do stop, sem fechar",
             holy.pedidos == [("ShowImage", {"file": "Ponte/tela-preta.png"}), STOP] and r["estado"] == "enviado", (r, holy.pedidos))

    holy = ponte._contexto["holyrics"] = TelaoDoHolyrics({"type": "image", "name": "preto.png"})
    ad = ponte._AdaptadoresReais()
    ad.projecao("video", {"tipo": "video", "ref": "nao-existe.mp4"}, {})
    conferir("vídeo que falta continua não sendo trocado", holy.pedidos == [], holy.pedidos)

    print("\n== volume do vídeo por cena (20/12/2026)")
    from ponte import apresentacao as mod_ap, midias_ao_vivo as mav
    conferir("mapeamento guarda o volume do vídeo", mod_ap.projecao_mapeada({"tipo": "video", "ref": "a.mp4", "volume": "35"})
             == {"tipo": "video", "ref": "a.mp4", "volume": 35})
    conferir("volume fora da faixa é limitado", mod_ap.projecao_mapeada({"tipo": "video", "ref": "a.mp4", "volume": 180})["volume"] == 100)
    conferir("imagem não leva volume", "volume" not in mod_ap.projecao_mapeada({"tipo": "imagem", "ref": "a.png", "volume": 30}))
    pasta_videos = os.path.join(os.path.dirname(os.path.normpath(PASTA_TELAO)), "video")
    os.makedirs(pasta_videos, exist_ok=True)
    for nome in ("pastores.mp4", "anjo.mp4"):
        open(os.path.join(pasta_videos, nome), "wb").write(b"\0" * 32)
    with mav.midias()._tranca:
        mav.midias()._telao = None
        mav.midias()._player["mexido"] = False
    holy = ponte._contexto["holyrics"] = TelaoDoHolyrics()
    ad = ponte._AdaptadoresReais()
    r = ad.projecao("pastores", {"tipo": "video", "ref": "pastores.mp4", "volume": 40}, {})
    acoes = [p[0] for p in holy.pedidos]
    conferir("vídeo com volume: PlayVideo e depois o volume",
             acoes[:1] == ["PlayVideo"] and ("MediaPlayerAction", {"volume": 40, "mute": False}) in holy.pedidos
             and acoes.index("MediaPlayerAction") > acoes.index("PlayVideo"), holy.pedidos)
    conferir("e o registro diz o volume", "volume 40" in r["detalhe"], r["detalhe"])
    conferir("o vídeo do teatro entra no Tocando agora", mav.midias()._telao is not None
             and mav.midias()._telao["ref"] == "pastores.mp4" and mav.midias()._telao["volume"] == 40, mav.midias()._telao)
    holy.pedidos.clear()
    ad.projecao("anjo", {"tipo": "video", "ref": "anjo.mp4"}, {})
    conferir("próximo vídeo sem volume: o player volta a 100 antes do PlayVideo",
             holy.pedidos.index(("MediaPlayerAction", {"volume": 100, "mute": False})) < [p[0] for p in holy.pedidos].index("PlayVideo"),
             holy.pedidos)
    holy.pedidos.clear()
    ad.projecao("preto", CENA_PRETA, {})
    conferir("imagem depois do vídeo tira ele do Tocando agora", mav.midias()._telao is None)
finally:
    ponte._contexto["holyrics"] = guardado_holy
    ponte._pecas["pasta_imagens"] = guardado_pasta

print("\n== Ao vivo pelo celular")
abertos = []
guardado = (ponte.SIMULAR, ponte._config.get("_isolado"), ponte._abrir_tocador_no_pc)
ponte.SIMULAR = False
ponte._config["_isolado"] = False
ponte._abrir_tocador_no_pc = lambda forcar=False: (abertos.append(forcar) or True, "tocador aberto no PC da projeção")
try:
    r = como(olhar, P + "abrir", {"modo": "ao_vivo", "confirmacoes": TODAS, "aprovar_agora": True, "confirmo_pendencias": True,
                                   "operador_id": "x"})
    conferir("quem só acompanha não abre o ao vivo", r.status_code == 403, r.status_code)
    r = como(celular, P + "abrir", {"modo": "ao_vivo", "aprovar_agora": True, "confirmo_pendencias": True, "operador_id": "cel"})
    conferir("sem as confirmações: recusado", r.status_code == 403 and "confirme" in r.get_json().get("erro", ""), r.get_json())
    r = como(celular, P + "abrir", {"modo": "ao_vivo", "confirmacoes": TODAS, "confirmo_pendencias": True, "operador_id": "cel"})
    conferir("sem aprovar: pede a versão aprovada", r.status_code == 403 and "aprovada" in r.get_json().get("erro", ""), r.get_json())
    r = como(celular, P + "abrir", {"modo": "ao_vivo", "confirmacoes": TODAS, "aprovar_agora": True, "confirmo_pendencias": True,
                                     "operador_id": "cel"})
    corpo = r.get_json()
    conferir("celular do operador abre o ao vivo", r.status_code == 200, (r.status_code, corpo))
    ind = repo.indice(PID)
    conferir("o que foi editado virou versão nova e ficou aprovada", ind.get("aprovada") == ind.get("atual") == 3, ind)
    conferir("a sessão está ao vivo com a versão aprovada",
             ponte._apres_sessao(PID).estado.get("modo") == "ao_vivo" and ponte._apres_sessao(PID).estado.get("versao") == 3,
             ponte._apres_sessao(PID).estado.get("versao"))
    conferir("e o tocador abriu no PC da projeção", abertos == [False] and (corpo.get("tocador") or {}).get("ok"), (abertos, corpo.get("tocador")))
    r = como(celular, P + "abrir-tocador", {"operador_id": "cel"})
    conferir("botão do GO abre o tocador de novo", r.status_code == 200 and abertos[-1] is True, r.get_json())
    r = como(olhar, P + "abrir-tocador", {"operador_id": "x"})
    conferir("quem só acompanha não abre o tocador", r.status_code == 403, r.status_code)
    cli.post(P + "encerrar", json={"operador_id": "cel"}, headers=H)
finally:
    ponte.SIMULAR, iso, ponte._abrir_tocador_no_pc = guardado
    ponte._config["_isolado"] = iso
    cli.delete_cookie(acesso.COOKIE)

print("\n== tocador em Ponte de treino")
ok, texto = ponte._abrir_tocador_no_pc()
conferir("em treino não abre navegador", ok is False and "treino" in texto, texto)

print("\n== calibrar: links")
# operador.html: o link foi para o menu Montar da luz (20/12/2026)
for arq in ("operador.html", "painel.html", "ao-vivo.js", "cenas.html", "configuracoes.html", "templo.html"):
    with open(os.path.join(AQUI, arq), encoding="utf-8") as f:
        conferir(arq + " leva ao /calibrar", 'href="/calibrar"' in f.read())
conferir("a tela /calibrar abre", cli.get("/calibrar").status_code == 200)

print("\nFALHAS:", len(FALHAS))
sys.exit(1 if FALHAS else 0)
