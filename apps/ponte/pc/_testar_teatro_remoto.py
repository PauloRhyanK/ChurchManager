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
