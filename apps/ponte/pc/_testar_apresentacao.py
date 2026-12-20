"""Testes do Modo Apresentacao (teatro). Sem equipamento:

    python _testar_apresentacao.py

Usa um pacote sintetico (o real tem audios e nomes do elenco e fica fora do
repositorio). Com PONTE_PACOTE_REAL=/caminho/do.zip confere tambem as
contagens do Especial de Natal 2026.
"""

import hashlib
import json
import copy
import os
import shutil
import sys
import tempfile
import threading

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import apresentacao as ap   # noqa: E402
from ponte import apresentacao_luz as luz   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:160] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def erro_de(fn, *a, **kw):
    try:
        fn(*a, **kw)
    except ap.ErroApresentacao as e:
        return e
    return None


GRUPOS = {"barra": {"bases": [17, 33], "cores": [0, 1, 2, 3]},
          "cortina": {"bases": [49, 65, 81, 97], "brilho": 0, "obturador": 1},
          "teto": {"bases": [113, 129, 145], "pan": 0, "tilt": 1, "obturador": 2}}
AUDIO = b"ID3" + b"\x00" * 64


def pacote_sintetico(pasta):
    os.makedirs(os.path.join(pasta, "audios"))
    with open(os.path.join(pasta, "audios", "a01.mp3"), "wb") as f:
        f.write(AUDIO)
    look = lambda i, z: {"id": i, "nome": i, "zonas": z, "barras": {"rgbw_0_255": [10, 20, 30, 5]},
                         "cortina": {"cor_intencao": "azul", "intensidade_pct": 40},
                         "teto": {"alvo_logico": "fundo", "intensidade_pct": 50}, "fade_s": 0}
    dados = {
        "schema_version": "1.0-proposta",
        "evento": {"nome": "Peça de Teste", "local": "templo"},
        "assets": [
            {"id": "a01", "path": "audios/a01.mp3", "original": "1- A TORRE (2).mp3", "duration_s": 60,
             "sha256": hashlib.sha256(AUDIO).hexdigest()},
            {"id": "a02", "path": "audios/a02.mp3", "original": "falta.mp3", "status": "pendente"},
        ],
        "looks": [look("P0", {"plateia": 60}), look("P1", {"palco_principal": 80, "foco_anjo": 100})],
        "movimentos": [{"id": "M01", "nome": "Subida", "fallback": "fachos estáticos"}],
        "mics": [{"id": 1, "usuarios": ["x"]}, {"id": 2, "usuarios": ["y"]}],
        "patch": {"barras_bases": [17, 33], "cortina_bases": [49, 65, 81, 97], "teto_bases": [113, 129, 145]},
        "cues": [
            {"id": "00", "look": "P0", "audio": "manter"},
            {"id": "01", "look": "P1", "audio": "start:a01", "auriculares_abertos": [1], "movimento": "M01"},
            {"id": "01.1", "look": "P1", "audio": "hold_end:a01", "subcue": True},
            {"id": "02", "look": "P0", "audio": "fade_stop_teatro", "confirmacoes": ["ator no lugar"]},
            {"id": "03", "look": "P0", "audio": "start:a02"},
            {"id": "04", "look": "P0", "audio": "parar_teatro"},
            {"id": "05", "look": "P1", "audio": "manter"},
        ],
    }
    with open(os.path.join(pasta, "02-cenas-e-cues.json"), "w", encoding="utf-8") as f:
        json.dump(dados, f, ensure_ascii=False)
    return pasta


print("\n== normalizacao")
conferir("sinônimos de parar viram stop", all(ap.normalizar_audio(x)["acao"] == "stop"
                                               for x in ("parar_teatro", "stop_teatro", "stop")))
conferir("fade_stop_teatro vira fade_stop", ap.normalizar_audio("fade_stop_teatro")["acao"] == "fade_stop")
conferir("start:X e hold_end:X", ap.normalizar_audio("start:a01") == {"acao": "start", "asset": "a01", "original": "start:a01"}
         and ap.normalizar_audio("hold_end:a01")["acao"] == "hold_end")
conferir("ação desconhecida recusada", erro_de(ap.normalizar_audio, "tocar_qualquer") is not None)

print("\n== importacao")
base = tempfile.mkdtemp()
repo = ap.Repositorio(os.path.join(base, "_apresentacoes"))
fonte = pacote_sintetico(os.path.join(base, "pacote"))
pid, versao = repo.importar(fonte)
proj = repo.carregar(pid)
conferir("id e versão 1", pid == "peca-de-teste" and versao == 1, (pid, versao))
conferir("sem referência quebrada", ap.validar(proj) == [], ap.validar(proj))
conferir("a01 presente por sha256, a02 pendente",
         proj["assets"]["a01"]["estado"] == "presente" and proj["assets"]["a02"]["estado"] != "presente",
         {k: v["estado"] for k, v in proj["assets"].items()})
conferir("rótulo sem extensão nem (2)", proj["assets"]["a01"]["rotulo"] == "1- A TORRE", proj["assets"]["a01"]["rotulo"])
conferir("movimento entra sem aprovação", proj["movimentos"]["M01"]["aprovado"] is False
         and proj["movimentos"]["M01"]["modo_ponte"] is None)
conferir("subcue com pai", proj["cues"][2]["subcue"] and proj["cues"][2]["pai"] == "01")
pend = ap.pendencias(proj, GRUPOS, False)
tipos = {p["tipo"] for p in pend}
conferir("pendências listam mídia, mic, zona e aprovação", {"midia", "aprovacao"} <= tipos, sorted(tipos))
# reimportar mantem o mapeamento que o tecnico preencheu
r = repo.rascunho(pid)
r["mapeamento"]["mics"]["1"] = {"canal": 9, "confirmado": True}
repo.salvar_rascunho(pid, r)
repo.salvar_versao(pid, r, "teste", "mapa")
pid2, v3 = repo.importar(fonte)
conferir("reimportar vira versão nova e mantém o mapa",
         v3 == 3 and repo.carregar(pid)["mapeamento"]["mics"]["1"]["canal"] == 9)

print("\n== plano de luz (seguranca)")
look = proj["looks"]["P1"]
pl = luz.plano(look, GRUPOS, proj["mapeamento"], {"frente": 0, "fundo": 0}, proj["patch"])
proibidos = luz.canais_proibidos(GRUPOS)
conferir("obturador, pan e tilt são proibidos", {50, 66, 82, 98, 113, 114, 115} <= proibidos)
conferir("nenhum canal proibido no plano", not (set(pl["canais"]) & proibidos), sorted(pl["canais"]))
conferir("teto e cor da cortina ficam pendentes",
         all(i["estado"] == "pendente" for i in pl["itens"] if i["area"] in ("teto", "cortina_cor")))
conferir("zona sem mapa não emite canal", all(i["estado"] == "pendente" for i in pl["itens"] if i["area"] in luz.ZONAS)
         and set(pl["canais"]) <= {17, 18, 19, 20, 33, 34, 35, 36, 49, 65, 81, 97})
conferir("canais da frente (1-4) nunca saem sem mapa", not ({1, 2, 3, 4} & set(pl["canais"])))
mapa = {"zonas": {"palco_principal": {"canais": [1, 50], "confirmado": True}}}
pl2 = luz.plano(look, GRUPOS, mapa, {"frente": -50}, None)
conferir("zona confirmada sai, com ajuste de frente", pl2["canais"].get(1) == round(80 * 2.55 * 0.5) or
         abs(pl2["canais"].get(1, 0) - 102) <= 1, pl2["canais"].get(1))
conferir("mesmo mapeado, canal proibido é tirado", 50 not in pl2["canais"])
pl3 = luz.plano(look, GRUPOS, None, None, {"barras_bases": [1, 2]})
conferir("patch divergente deixa as barras pendentes", not ({17, 33} & set(pl3["canais"])) and pl3["patch_divergente"])

print("\n== sessao em simulacao")
relogio = {"t": 1000.0}
sim = ap.AdaptadoresSimulados(GRUPOS)
sessao = ap.Sessao(repo, pid, lambda modo: sim, lambda: GRUPOS, relogio=lambda: relogio["t"])
sessao.abrir(modo="simulacao", autor="teste")
OP = "op-1"
conferir("GO sem operador é recusado", getattr(erro_de(sessao.go, "g0", "00", OP, "t"), "codigo", None) == 423)
sessao.assumir(OP, "Tablet")


def tocador(estado="parado", asset=None, pos=None, prontos=("a01",)):
    sessao.relato_do_tocador("toc", {"estado": estado, "asset": asset, "pos": pos, "dur": 60, "prontos": list(prontos)})


sessao.comando_do_tocador("toc", "PC do som")
tocador()
r = sessao.go("g0", "00", OP, "t")
conferir("GO 00 executa", r["cue"] == "00" and not r["duplicado"] and r["resultados"]["luz"]["estado"] == "simulado", r["estado"])
r2 = sessao.go("g0", "00", OP, "t")
conferir("GO repetido (mesmo id) não executa de novo", r2["duplicado"] and sessao.retrato()["atual_id"] == "00")
conferir("os passos do pacote foram registrados uma vez", sum(1 for l in sessao.log() if l["subsistema"] == "go") == 1)

sessao.selecionar("04", OP, "t")
conferir("selecionar não executa", sessao.retrato()["atual_id"] == "00" and sessao.estado["playback"]["n"] == 0)
sessao.selecionar(None, OP, "t")
e = erro_de(sessao.go, "g-velho", "05", OP, "t")
conferir("GO com alvo velho é recusado (409)", e is not None and e.codigo == 409 and e.extra.get("alvo") == "01", e)

n0 = sessao.estado["playback"]["n"]
r = sessao.go("g1", "01", OP, "t")
cmd = sessao.estado["playback"]["comando"]
conferir("GO 01 manda tocar a01 do início", cmd["acao"] == "tocar" and cmd["asset"] == "a01" and cmd["pos"] == 0.0
         and sessao.estado["playback"]["n"] == n0 + 1, cmd)
conferir("movimento bloqueado na simulação", r["resultados"]["movimento"]["estado"] == "bloqueado")
conferir("mic 1 aberto, mic 2 fechado", sessao.estado["mics"] == {"1": True, "2": False}, sessao.estado["mics"])
tocador("tocando", "a01", 59.5)
conferir("fim do áudio não avança", (tocador("parado", "a01", 60.0) or True) and sessao.retrato()["atual_id"] == "01")
tocador("tocando", "a01", 3.0)
n1 = sessao.estado["playback"]["n"]
sessao.go("g11", "01.1", OP, "t")
conferir("subcue com hold_end não reinicia o áudio", sessao.estado["playback"]["n"] == n1)
sessao.audio("pausar", OP, "t")
conferir("pausar", sessao.estado["playback"]["comando"]["acao"] == "pausar")
tocador("pausado", "a01", 3.0)
sessao.audio("retomar", OP, "t")
conferir("retomar", sessao.estado["playback"]["comando"]["acao"] == "retomar")
tocador("tocando", "a01", 4.0)

sessao.go("g2", "02", OP, "t")
conferir("lembrete do roteiro não trava o GO", sessao.retrato()["atual_id"] == "02")
conferir("fade_stop manda parar com fade", sessao.estado["playback"]["comando"]["acao"] == "fade_parar")
tocador("parado", None, None)

n2 = sessao.estado["playback"]["n"]
r = sessao.go("g3", "03", OP, "t")
conferir("mídia ausente não trava o GO: segue sem áudio, nada toca no lugar", r["resultados"]["audio"]["estado"] == "pulado"
         and sessao.estado["playback"]["n"] == n2)

# salto com audio tocando
sessao.go("g4", "04", OP, "t")
tocador("tocando", "a01", 10.0)
sessao.selecionar("01.1", OP, "t")
e = erro_de(sessao.go, "g5", "01.1", OP, "t")
conferir("salto com áudio tocando pede manter/parar", e is not None and e.extra["requisitos"].get("decidir_audio_ativo"))
sessao.go("g5", "01.1", OP, "t", {"audio_ativo": "parar"})
conferir("salto com 'parar' manda fade", sessao.estado["playback"]["comando"]["acao"] == "fade_parar")

print("\n== operador e concorrencia")
e = erro_de(sessao.assumir, "op-2", "Celular")
conferir("outro aparelho precisa forçar", e is not None and e.codigo == 409 and e.extra.get("precisa_forcar"))
relogio["t"] += 200
sessao.assumir("op-2", "Celular")
conferir("operador sem sinal libera o controle", sessao.estado["operador"]["id"] == "op-2")
conferir("o antigo não comanda mais", getattr(erro_de(sessao.go, "gx", "02", OP, "t"), "codigo", None) == 423)
sessao.assumir(OP, "Tablet", forcar=True)
tocador()
alvo = sessao.retrato()["alvo_id"]
resultados = []


def disparar(i):
    try:
        resultados.append(sessao.go("par-{}".format(i), alvo, OP, "t", {"confirmado": True})["cue"])
    except ap.ErroApresentacao as erro:
        resultados.append(erro.codigo)


fios = [threading.Thread(target=disparar, args=(i,)) for i in range(6)]
[f.start() for f in fios]
[f.join() for f in fios]
conferir("seis GOs ao mesmo tempo executam um só", resultados.count(alvo) == 1, resultados)

print("\n== reidratacao")
atual = sessao.retrato()["atual_id"]
outra = ap.Sessao(repo, pid, lambda modo: sim, lambda: GRUPOS, relogio=lambda: relogio["t"])
conferir("sessão volta depois de reiniciar", outra.estado and outra.retrato()["atual_id"] == atual)
conferir("GO já feito continua idempotente", outra.go("g0", "00", OP, "t")["duplicado"])
conferir("log é append-only e tem reidratada", any(l["acao"] == "reidratada" for l in outra.log()))
linhas = len(outra.log())
outra.encerrar("t")
conferir("encerrar guarda o log", len(ap.Sessao(repo, pid, lambda m: sim).log()) == linhas + 1)

print("\n== tocador nao repete comando velho")
s3 = ap.Sessao(repo, pid, lambda modo: sim, lambda: GRUPOS, relogio=lambda: relogio["t"])
s3.abrir(modo="simulacao")
s3.assumir(OP, "Tablet")
s3.comando_do_tocador("toc-a", "A")
e = erro_de(s3.relato_do_tocador, "toc-b", {"estado": "tocando"})
conferir("só um tocador relata", e is not None and e.codigo == 409)
s3.encerrar("t")

print("\n== modo Editar (nucleo)")
base_p = repo.rascunho(pid)
p1 = ap.luz_da_cena(base_p, "01", {"barras": {"rgbw": [0, 0, 255, 0], "cor": "azul", "forca_pct": 80}, "zonas": {"plateia": 30}})
conferir("luz própria criada para a cena", p1["cues"][1]["look"] == "01-luz" and p1["looks"]["01-luz"]["barras"]["rgbw_0_255"] == [0, 0, 255, 0])
conferir("as outras cenas não mudam", p1["cues"][2]["look"] == "P1" and p1["looks"]["P1"] == base_p["looks"]["P1"])
p2 = ap.luz_da_cena(p1, "01", {"cortina": 10})
conferir("segunda mudança edita a mesma luz própria", p2["looks"]["01-luz"]["cortina"]["intensidade_pct"] == 10
         and p2["looks"]["01-luz"]["zonas"]["plateia"] == 30)
p3 = ap.luz_da_cena(p2, "01", {"partir_de": "P0"})
conferir("começar de uma pronta copia a look", p3["looks"]["01-luz"]["zonas"] == base_p["looks"]["P0"]["zonas"]
         and p3["looks"]["01-luz"]["origem"] == "P0")
conferir("área inexistente recusada", erro_de(ap.luz_da_cena, base_p, "01", {"zonas": {"teto_x": 5}}) is not None)
pa = ap.audio_da_cena(base_p, "00", "start", "a01", 3)
conferir("som: tocar um áudio da lista com volume", pa["cues"][0]["audio"] == {"acao": "start", "asset": "a01", "original": "start:a01", "ganho_db": 3.0}, pa["cues"][0]["audio"])
conferir("som: áudio que falta não é escolhível", erro_de(ap.audio_da_cena, base_p, "00", "start", "a02") is not None)
conferir("som: 'continua' mantém hold_end", ap.audio_da_cena(base_p, "01.1", "manter")["cues"][2]["audio"]["acao"] == "hold_end")
pi, nova = ap.inserir_cue(p1, "01")
conferir("nova cena entra depois e não copia o tocar", nova == "01.2" and [c["id"] for c in pi["cues"]][2] == "01.2"
         and pi["cues"][2]["audio"]["acao"] == "manter" and pi["cues"][2]["look"] == "01.2-luz", (nova, [c["id"] for c in pi["cues"]]))
pe = ap.excluir_cue(pi, "01.2")
conferir("apagar cena tira a luz própria dela", "01.2-luz" not in pe["looks"] and len(pe["cues"]) == len(p1["cues"]))
pm = ap.mover_cue_para(base_p, "05", 0)
conferir("arrastar muda a ordem", pm["cues"][0]["id"] == "05")
# 19/12/2026: o construtor cria nome de telao novo (entra no mapa sem arquivo);
# nome fora do padrao continua recusado.
conferir("telão com nome estranho é recusado", erro_de(ap.aplicar_edicao, base_p, "campos", {"cue": "00", "campos": {"projecao": "Qualquer Coisa!"}}) is not None)
pt, _ = ap.aplicar_edicao(base_p, "campos", {"cue": "00", "campos": {"projecao": "telao_novo"}})
conferir("telão novo entra no mapa sem arquivo", pt["mapeamento"]["projecao"].get("telao_novo", "x") is None
         and next(c for c in pt["cues"] if c["id"] == "00")["projecao"] == "telao_novo"
         and "telao_novo" not in (base_p["mapeamento"].get("projecao") or {}))
conferir("cena escolhe luz existente ou 'manter'", next(c for c in ap.aplicar_edicao(base_p, "campos", {"cue": "00", "campos": {"look": ""}})[0]["cues"] if c["id"] == "00")["look"] is None
         and erro_de(ap.aplicar_edicao, base_p, "campos", {"cue": "00", "campos": {"look": "nao-existe"}}) is not None)

s4 = ap.Sessao(repo, pid, lambda modo: sim, lambda: GRUPOS, relogio=lambda: relogio["t"])
s4.abrir(modo="simulacao")
s4.assumir(OP, "Tablet")
s4.comando_do_tocador("toc", "PC")
s4.relato_do_tocador("toc", {"estado": "parado", "prontos": ["a01"]})
s4.go("e0", "00", OP, "t")
pe1 = ap.luz_da_cena(repo.rascunho(pid), "01", {"barras": {"rgbw": [0, 0, 200, 0]}})
pe1 = ap.audio_da_cena(pe1, "01", "start", "a01", -4)
s4.usar_projeto(pe1, OP, "t", {"op": "luz"})
r = s4.go("e1", "01", OP, "t")
conferir("sessão segue o rascunho: o próximo GO usa a edição",
         s4.estado["luz_logica"]["look"] == "01-luz" and s4.estado["playback"]["comando"]["ganho_db"] == -4.0)
pv = s4.previa_luz("02", {"barras": {"rgbw": [255, 0, 0, 0]}}, OP, "t")
conferir("prévia acende sem gravar", pv["resultado"]["estado"] == "simulado" and "02-luz" not in s4.projeto["looks"])
conferir("prévia nunca emite canal proibido", not (set(sim.quadro) & luz.canais_proibidos(GRUPOS)))
conferir("cena com partes pede apagar as partes antes", "partes" in str(erro_de(ap.excluir_cue, s4.projeto, "01")))
# 19/12/2026: fora do ao vivo a ultima do GO pode sair; o proximo GO e a que ficou no lugar
_s4b = copy.deepcopy(s4.estado), copy.deepcopy(s4.projeto)
_ids = [c["id"] for c in s4.projeto["cues"]]
_depois = _ids[_ids.index("01") + 1:]
_depois = [i for i in _depois if i != "01.1"]
s4.usar_projeto(ap.excluir_cue(ap.excluir_cue(s4.projeto, "01.1"), "01"), OP, "t")
conferir("a cena do GO pode sair fora do ao vivo", s4.estado["atual"] is None
         and s4.projeto["cues"][s4.estado["proxima"]]["id"] == _depois[0], (s4.estado["atual"], s4.estado["proxima"]))
s4.estado, s4.projeto = _s4b
conferir("outro aparelho não edita", getattr(erro_de(s4.usar_projeto, pe1, "op-x", "t"), "codigo", None) == 423)
s4.trocar_modo("ao_vivo", "t")
conferir("ao vivo recusa edição", getattr(erro_de(s4.usar_projeto, pe1, OP, "t"), "codigo", None) == 423)
conferir("ao vivo recusa prévia", getattr(erro_de(s4.previa_luz, "02", {}, OP, "t"), "codigo", None) == 423)
s4.trocar_modo("simulacao", "t")
s4.encerrar("t")
repo.descartar_rascunho(pid)
# o teatro nunca herda movimento do culto (pode ser o estrobo): todo GO sem
# movimento liberado manda parar o que estiver andando, mesmo sem "anterior"
class Espiao:
    def __init__(self, base):
        self.base, self.parados = base, 0
    def parar_movimento(self, ctx):
        self.parados += 1
        return self.base.parar_movimento(ctx)
    def __getattr__(self, nome):
        return getattr(self.base, nome)
espiao = Espiao(sim)
s5 = ap.Sessao(repo, pid, lambda modo: espiao, lambda: GRUPOS, relogio=lambda: relogio["t"])
s5.abrir(modo="simulacao")
s5.assumir(OP, "Tablet")
s5.comando_do_tocador("toc", "PC")
s5.relato_do_tocador("toc", {"estado": "parado", "prontos": ["a01"]})
s5.go("m0", "00", OP, "t")
conferir("GO sem movimento para o movimento do culto", espiao.parados >= 1, espiao.parados)
s5.encerrar("t")

print("\n== telao: o arquivo de mesmo nome no Holyrics")
from ponte import midia   # noqa: E402
media = tempfile.mkdtemp()
holy, videos = os.path.join(media, "image"), os.path.join(media, "video")
os.makedirs(holy)
os.makedirs(os.path.join(videos, "Natal"))
for f in ("Natal/Céu Estrelado.mp4", "abertura 1.mp4", "abertura 2.mp4"):
    open(os.path.join(videos, f), "wb").write(b"x")
for f in ("Slide_Especial.png", "outra.jpg"):
    open(os.path.join(holy, f), "wb").write(b"x")
conferir("nome sem acento nem _ acha o video", midia.achar_pelo_nome(holy, "ceu_estrelado") == {"tipo": "video", "ref": "Natal/Céu Estrelado.mp4"},
         midia.achar_pelo_nome(holy, "ceu_estrelado"))
conferir("e a imagem", midia.achar_pelo_nome(holy, "slide_especial") == {"tipo": "imagem", "ref": "Slide_Especial.png"})
conferir("dois parecidos: nao escolhe", midia.achar_pelo_nome(holy, "abertura") is None)
conferir("nenhum: nao inventa", midia.achar_pelo_nome(holy, "neutro") is None and midia.achar_pelo_nome(holy, "") is None)
s6 = ap.Sessao(repo, pid, lambda modo: sim, lambda: GRUPOS, relogio=lambda: relogio["t"],
               achar_projecao=lambda n: midia.achar_pelo_nome(holy, n))
s6.abrir(modo="simulacao")
s6.assumir(OP, "Tablet")
s6.comando_do_tocador("toc", "PC")
s6.relato_do_tocador("toc", {"estado": "parado", "prontos": ["a01"]})
s6.projeto["cues"][0]["projecao"] = "ceu_estrelado"
s6.projeto["cues"][1]["projecao"] = "neutro"
r6 = s6.go("t0", "00", OP, "t")["resultados"]["projecao"]
conferir("GO projeta sozinho o arquivo achado", "Céu Estrelado" in r6.get("detalhe", ""), r6)
r6 = s6.go("t1", "01", OP, "t")["resultados"]["projecao"]
conferir("sem arquivo: continua pedindo a troca a mao", r6.get("estado") == "manual", r6)
s6.encerrar("t")

print("\n== servidor (Flask)")
import app as ponte   # noqa: E402

ponte._apres["repo"] = ap.Repositorio(os.path.join(os.environ["PONTE_DADOS"], "_apres_flask"))
ponte._apres["sessoes"].clear()
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
conferir("painel do culto ainda abre", cli.get("/").status_code == 200)
conferir("páginas da apresentação abrem", all(cli.get(u).status_code == 200 for u in
                                               ("/apresentacao", "/apresentacao/tocador", "/apresentacao/tecnica",
                                                "/apresentacao.js", "/apresentacao-tocador.js")))
zip_ = shutil.make_archive(os.path.join(base, "pacote_zip"), "zip", fonte)
with open(zip_, "rb") as f:
    r = cli.post("/api/apresentacao/importar", data={"pacote": (f, "pacote.zip")}, headers=H,
                 content_type="multipart/form-data")
conferir("importar pela rota", r.status_code == 200, r.get_json())
P = "/api/apresentacao/peca-de-teste/"
r = cli.post(P + "abrir", json={"modo": "ao_vivo", "operador_id": OP}, headers=H)
conferir("ao vivo bloqueado", r.status_code == 403 and r.get_json().get("bloqueado"), r.get_json())
r = cli.post(P + "abrir", json={"modo": "ensaio_tecnico", "operador_id": OP}, headers=H)
conferir("ensaio técnico bloqueado em simulação", r.status_code == 403, r.get_json())
r = cli.post(P + "abrir", json={"modo": "simulacao", "operador_id": OP})
conferir("escrita sem a marca do painel é recusada", r.status_code == 403)
r = cli.post(P + "abrir", json={"modo": "simulacao", "operador_id": OP}, headers=H)
conferir("abrir simulação", r.status_code == 200 and r.get_json().get("modo") == "simulacao", r.get_json())
r = cli.post(P + "go", json={"go_id": "w1", "alvo": "00", "operador_id": OP}, headers=H)
r2 = cli.post(P + "go", json={"go_id": "w1", "alvo": "00", "operador_id": OP}, headers=H)
conferir("GO pela rota é idempotente", r.status_code == 200 and r2.get_json()["duplicado"], r.get_json().get("erro"))
r = cli.post(P + "go", json={"go_id": "w2", "alvo": "01", "operador_id": "intruso"}, headers=H)
conferir("GO de quem não assumiu: 423", r.status_code == 423)
r = cli.get(P + "log?formato=csv")
conferir("log em CSV", r.status_code == 200 and b"go" in r.data)
conferir("exportar", cli.get(P + "exportar").status_code == 200)
r = cli.post(P + "editar", json={"op": "inserir", "cue": "00", "operador_id": OP}, headers=H)
conferir("editar pela rota: nova cena", r.status_code == 200 and r.get_json()["foco"] == "00.1", r.get_json())
r = cli.post(P + "editar", json={"op": "campos", "cue": "00.1", "campos": {"nome": "Entrada", "gatilho": "luz baixa"},
                                  "operador_id": OP}, headers=H)
conferir("editar nome e quando", r.status_code == 200)
r = cli.post(P + "editar", json={"op": "campos", "cue": "00", "campos": {"nome": "x"}, "operador_id": "intruso"}, headers=H)
conferir("editar de quem não assumiu: 423", r.status_code == 423)
r = cli.post(P + "previa-luz", json={"cue": "00.1", "luz": {"cortina": 50}, "operador_id": OP}, headers=H)
conferir("prévia pela rota", r.status_code == 200 and r.get_json()["resultado"]["estado"] in ("simulado", "pendente"), r.get_json())
r = cli.post(P + "concluir", json={"operador_id": OP}, headers=H)
conferir("concluir salva versão com nota", r.status_code == 200 and r.get_json()["versao"] and "00.1" in r.get_json()["nota"], r.get_json())
r = cli.post(P + "concluir", json={"operador_id": OP}, headers=H)
conferir("concluir sem mudança não cria versão", r.get_json()["versao"] is None)
# 20/12/2026: mudar so o mapeamento tambem vira versao pelo Concluir
ZONA = list(ponte.mod_apres_luz.ZONAS)[0]
r = cli.post(P + "rascunho", json={"op": "mapeamento", "campos": {"zonas": {ZONA: {"canais": [7], "confirmado": True}}},
                                    "operador_id": OP}, headers=H)
conferir("rascunho só de mapeamento", r.status_code == 200, r.get_json())
r = cli.post(P + "concluir", json={"operador_id": OP}, headers=H)
conferir("concluir com mudança só de mapeamento cria versão", r.status_code == 200 and r.get_json()["versao"]
         and "mapeamento" in r.get_json()["nota"], r.get_json())
conferir("comparar conta o mapeamento", ap.comparar({"mapeamento": {"mics": {"1": {"canal": 11}}}},
                                                    {"mapeamento": {"mics": {"1": {"canal": 12}}}}) == [{"mapeamento": "mics", "mudou": "valores"}])
r = cli.post(P + "encerrar", json={"operador_id": OP}, headers=H)
conferir("encerrar", r.status_code == 200)

print("\n== telão: vídeo ou imagem do Holyrics")
conferir("mapa aceita vídeo", ap.projecao_mapeada({"tipo": "video", "ref": "Natal/vinheta.mp4"}) == {"tipo": "video", "ref": "Natal/vinheta.mp4"})
conferir("mapa recusa sair da pasta", ap.projecao_mapeada({"tipo": "video", "ref": "../x.mp4"}) is None
         and ap.projecao_mapeada({"tipo": "video", "ref": "/etc/x.mp4"}) is None)
conferir("mapa vazio = trocar à mão", ap.projecao_mapeada(None) is None and ap.projecao_mapeada({"tipo": "som", "ref": "a"}) is None)
conferir("ação da API continua", ap.projecao_mapeada({"acao": "ShowX"}) == {"acao": "ShowX", "dados": {}})
conferir("simulação anota o vídeo", sim.projecao("vinheta", {"tipo": "video", "ref": "v.mp4"}, {})["estado"] == "simulado")
midia_tmp = tempfile.mkdtemp()
os.makedirs(os.path.join(midia_tmp, "image")); os.makedirs(os.path.join(midia_tmp, "video"))
open(os.path.join(midia_tmp, "video", "vinheta.mp4"), "wb").write(b"\x00" * 16)
mostrados = []
pasta_antes, mostrar_antes = ponte._pasta_imagens, ponte._projecao.mostrar
ponte._pasta_imagens = lambda: os.path.join(midia_tmp, "image")
ponte._projecao.mostrar = lambda item, **k: mostrados.append(item)
try:
    reais = ponte._AdaptadoresReais()
    r1 = reais.projecao("vinheta", {"tipo": "video", "ref": "vinheta.mp4"}, {})
    conferir("real: vídeo vai ao Holyrics", r1["estado"] == "enviado" and mostrados and mostrados[0]["tipo"] == "video", r1)
    r2 = reais.projecao("vinheta", {"tipo": "video", "ref": "falta.mp4"}, {})
    conferir("real: vídeo que falta não é trocado", r2["estado"] == "erro" and len(mostrados) == 1, r2)
    conferir("real: sem mapa = à mão", reais.projecao("vinheta", None, {})["estado"] == "manual")
finally:
    ponte._pasta_imagens, ponte._projecao.mostrar = pasta_antes, mostrar_antes

class MotorFalso:
    def __init__(self): self.modo, self.estudio = "estrobo", "x"
    def escolher(self, nome): self.modo = nome
    def definir_estudio(self, e): self.estudio = e
motor_antes = ponte._contexto.get("movimento")
ponte._contexto["movimento"] = motor_falso = MotorFalso()
try:
    ponte._AdaptadoresReais().parar_movimento({})
    conferir("real: GO do teatro para o movimento do culto (até o estrobo)", motor_falso.modo is None and motor_falso.estudio is None,
             motor_falso.modo)
finally:
    ponte._contexto["movimento"] = motor_antes

print("\n== entrada simplificada")
r = cli.get("/api/apresentacao/peca-de-teste/pronto")
pr = r.get_json() or {}
conferir("pronto responde luz, telão e som", r.status_code == 200 and [l["area"] for l in pr.get("linhas", [])] == ["luz", "telao", "som"], pr)
conferir("pronto: Ponte de treino avisa que a luz não sai", pr.get("treino") and pr["linhas"][0]["estado"] == "aviso")
conferir("pronto: ensaio bloqueado numa Ponte de treino", "simulação" in str(pr.get("ensaio")))
sim_antes, local_antes, pode_antes, iso_antes = ponte.SIMULAR, ponte._e_local, ponte._pode_ao_vivo, ponte._config.get("_isolado")
try:
    # celular pareado como operador (19/12/2026: ensaio e ao vivo pelo celular)
    ponte.SIMULAR = False; ponte._config["_isolado"] = False; ponte._e_local = lambda: False
    ponte._pode_ao_vivo = lambda: True
    todas = {"equipe_tecnica": True, "salao_em_ensaio": True, "emissor_unico": True}
    with ponte.app.test_request_context("/"):
        m_ens = ponte._apres_bloqueio_modo("peca-de-teste", "ensaio_tecnico", {"confirmacoes": todas})
        m_sem = ponte._apres_bloqueio_modo("peca-de-teste", "ensaio_tecnico", {"confirmacoes": {}})
        m_viv = ponte._apres_bloqueio_modo("peca-de-teste", "ao_vivo", {})
    conferir("celular pareado abre o ensaio de verdade com as 3 confirmações", not m_ens or "luz" in m_ens, m_ens)
    conferir("sem as confirmações o ensaio não abre", "confirme" in str(m_sem) or "luz" in str(m_sem), m_sem)
    conferir("ao vivo do celular pede as confirmações", "confirme" in str(m_viv), m_viv)
    ponte._pode_ao_vivo = lambda: False
    with ponte.app.test_request_context("/"):
        m_olha = ponte._apres_bloqueio_modo("peca-de-teste", "ao_vivo", {"confirmacoes": todas})
    conferir("quem não opera não abre o ao vivo", "operador" in str(m_olha), m_olha)
finally:
    ponte.SIMULAR, ponte._e_local, ponte._pode_ao_vivo = sim_antes, local_antes, pode_antes
    ponte._config["_isolado"] = iso_antes
conferir("nome do modo de treino", ap.NOMES_MODOS["simulacao"] == "Treino" and ap.NOMES_MODOS["ensaio_tecnico"] == "Ensaio de verdade")

print("\n== construtor (resumo; o detalhe esta em _testar_apresentacao_construtor.py)")
semluz = ap.editar_cue(repo.carregar(pid), "05", {"look": None})
conferir("cena sem look é válida (mantém a luz)", ap.validar(semluz) == [] and semluz["cues"][-1]["look"] is None)
semluz["cues"][-1]["look"] = "inexistente"
conferir("look inexistente continua erro", any("look inexistente" in e for e in ap.validar(semluz)))
novo_p = ap.editar_cue(repo.carregar(pid), "05", {"templo": {"T1": True}, "mesa": ["micpastor"], "transmissao": "iniciar_transmissao"})
conferir("campos novos entram na cena e a transmissão ganha confirmação",
         novo_p["cues"][-1]["templo"] == {"T1": True} and novo_p["cues"][-1]["confirmacoes"] == ["Confirmar: iniciar a transmissão"])
conferir("pacote sem os campos novos não gera partes",
         all(c["templo"] is None and c["mesa"] == [] and c["transmissao"] is None for c in repo.carregar(pid)["cues"]))
conferir("projeto_novo é válido e criar grava v1", ap.validar(ap.projeto_novo("X")) == []
         and repo.criar("Peça nova", "", "teste") == ("peca-nova", 1))

real = os.environ.get("PONTE_PACOTE_REAL")
if real and os.path.exists(real):
    print("\n== pacote real")
    rr = ap.Repositorio(tempfile.mkdtemp())
    pr, _ = rr.importar(real)
    p = rr.carregar(pr)
    c = ap.contagem(p)
    conferir("42 cues (34 + 8), 32 looks, 9 movimentos", (len(p["cues"]), sum(1 for x in p["cues"] if x["subcue"]),
                                                           len(p["looks"]), len(p["movimentos"])) == (42, 8, 32, 9), c)
    conferir("sem referência quebrada", ap.validar(p) == [])
    for look in p["looks"].values():
        pl = luz.plano(look, GRUPOS, p["mapeamento"], None, p["patch"])
        if set(pl["canais"]) & luz.canais_proibidos(GRUPOS):
            conferir("look {} sem canal proibido".format(look["id"]), False)

print("\n{} falha(s)".format(len(FALHAS)) if FALHAS else "\ntodos os testes passaram")
sys.exit(1 if FALHAS else 0)
