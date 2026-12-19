"""Testes do construtor de apresentacao (logica pura de ponte/apresentacao.py).
Sem equipamento e sem Flask:

    python _testar_apresentacao_construtor.py

Cobre: projeto novo, cena sem look, campos novos (templo, mesa, transmissao),
execucao no GO (simulacao nunca toca o adaptador) e compatibilidade com o
pacote antigo. Com PONTE_PACOTE_REAL=/caminho/do.zip (ou o ZIP do Especial de
Natal em ~/Downloads) confere tambem o pacote real.
"""

import copy
import hashlib
import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import apresentacao as ap   # noqa: E402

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
base = tempfile.mkdtemp()
repo = ap.Repositorio(os.path.join(base, "_apresentacoes"))

print("\n== projeto novo")
p0 = ap.projeto_novo("  Peça   de Natal ", "templo")
conferir("formato, rascunho, vazio e válido", p0["formato"] == ap.FORMATO and p0["status"] == "rascunho"
         and p0["cues"] == [] and p0["looks"] == {} and ap.validar(p0) == [], p0["id"])
conferir("nome limpo, origem diz que foi criada na Ponte", p0["nome"] == "Peça de Natal"
         and p0["origem"]["criado_na_ponte"] is True and p0["local"] == "templo")
conferir("mapeamento vazio (zonas sem canal, nada confirmado)", p0["mapeamento"]["mics"] == {}
         and p0["mapeamento"]["projecao"] == {} and all(not z["confirmado"] for z in p0["mapeamento"]["zonas"].values()))
conferir("mesmas chaves do projeto importado",
         set(p0) >= {"formato", "id", "nome", "local", "status", "origem", "evento", "assets", "looks", "movimentos",
                     "cues", "mics", "patch", "politicas", "audio", "mapeamento", "divergencias", "extra"})
conferir("nome vazio é recusado", erro_de(ap.projeto_novo, "   ") is not None)
pid, v = repo.criar("Peça de Natal", "templo", "teste")
c = repo.carregar(pid)
conferir("criar grava v1 como rascunho", (pid, v) == ("peca-de-natal", 1) and c["status"] == "rascunho"
         and c["versao"] == 1 and c["id"] == pid, (pid, v))
pid2, v2 = repo.criar("Peça de Natal", "", "teste")
pid3, _ = repo.criar("peca de natal!", "", "teste")
conferir("id repetido ganha sufixo e não sobrescreve", (pid2, v2, pid3) == ("peca-de-natal-2", 1, "peca-de-natal-3")
         and repo.carregar(pid)["local"] == "templo")
conferir("aparece na listagem", {"peca-de-natal", "peca-de-natal-2"} <= {i["id"] for i in repo.listar()})
conferir("criar sem nome é recusado", erro_de(repo.criar, "", "x") is not None)

print("\n== cenas novas, luz e áudio")
p, c1 = ap.nova_cena(repo.carregar(pid))
p, c2 = ap.nova_cena(p, None, "Entrada")
p, c3 = ap.nova_cena(p, c1, "Meio")
conferir("ids únicos e estáveis, na ordem pedida", (c1, c2, c3) == ("01", "02", "03")
         and [c["id"] for c in p["cues"]] == ["01", "03", "02"], [c["id"] for c in p["cues"]])
conferir("cena nova: sem luz, sem áudio, sem partes extras", p["cues"][0]["look"] is None
         and p["cues"][0]["audio"]["acao"] == "manter" and p["cues"][0]["templo"] is None
         and p["cues"][0]["mesa"] == [] and p["cues"][0]["transmissao"] is None and ap.validar(p) == [])
conferir("nome vazio vira 'Nova cena'", ap.nova_cena(p, "01", "  ")[0]["cues"][1]["nome"] == "Nova cena")
conferir("apos_id inexistente dá 404", getattr(erro_de(ap.nova_cena, p, "99"), "codigo", None) == 404)
pp = copy.deepcopy(p)
pp["cues"].insert(1, ap._cue({"id": "01.1", "subcue": True}, 1))
pp, cx = ap.nova_cena(pp, "01")
conferir("depois de uma cena com partes entra depois das partes", [c["id"] for c in pp["cues"]][:4] == ["01", "01.1", cx, "03"],
         [c["id"] for c in pp["cues"]])
p2, lid = ap.salvar_look(p, "", "Luz Azul", {"palco_principal": 80, "plateia": 20})
conferir("salvar_look cria a luz com id do nome", lid == "luz-azul" and p2["looks"][lid]["zonas"]["palco_principal"] == 80
         and p2["looks"][lid]["nome"] == "Luz Azul", lid)
p2, lid2 = ap.salvar_look(p2, "", "Luz Azul", {"zonas": {"foco_anjo": 100}, "fade_s": 2})
conferir("mesmo nome não sobrescreve", lid2 == "luz-azul-2" and p2["looks"][lid]["zonas"].get("foco_anjo") is None)
p2, _ = ap.salvar_look(p2, lid, "Azul forte", {"zonas": {"palco_principal": 100}})
conferir("com id existente atualiza no lugar", p2["looks"][lid]["zonas"] == {"palco_principal": 100, "plateia": 20}
         and p2["looks"][lid]["nome"] == "Azul forte")
conferir("canal solto e área desconhecida são recusados", erro_de(ap.salvar_look, p2, "x", "X", {"12": 100}) is not None
         and erro_de(ap.salvar_look, p2, "x", "X", {"galeria": 10}) is not None
         and erro_de(ap.salvar_look, p2, "x", "X", {"palco_principal": "abc"}) is not None)
p3 = ap.editar_cue(p2, "01", {"look": lid})
conferir("cena escolhe a luz guardada", p3["cues"][0]["look"] == lid and ap.validar(p3) == [])
p3 = ap.editar_cue(p3, "01", {"look": ""})
conferir("limpar a luz volta a manter", p3["cues"][0]["look"] is None)
conferir("look inexistente continua erro", erro_de(ap.editar_cue, p2, "01", {"look": "nao-existe"}) is not None)
p4 = ap.luz_da_cena(p2, "01", {"zonas": {"plateia": 50}})
conferir("luz da cena sem luz parte do branco (nada ligado) e ganha luz própria",
         p4["cues"][0]["look"] == "01-luz" and p4["looks"]["01-luz"]["zonas"] == {"plateia": 50}
         and p4["looks"]["01-luz"]["barras"]["rgbw_0_255"] == [0, 0, 0, 0])
p5 = ap.editar_cue(p2, "03", {"look": lid})            # cena 03 define a luz; 02 (depois dela) está sem luz
p5 = ap.luz_da_cena(p5, "02", {"zonas": {"plateia": 5}})
conferir("cena sem luz parte da luz que estava no ar", p5["looks"]["02-luz"]["zonas"] == {"palco_principal": 100, "plateia": 5},
         p5["looks"]["02-luz"]["zonas"])
conferir("excluir cena sem luz funciona", [c["id"] for c in ap.excluir_cue(p, "02")["cues"]] == ["01", "03"])
p6, lid_a = None, None
ARQ = hashlib.sha256(b"x").hexdigest()
p6 = ap.definir_asset(p, "musica1", "Entrada  do coro", "audios/musica1.mp3", ARQ, "61.234")
a = p6["assets"]["musica1"]
conferir("definir_asset registra como presente", a["estado"] == "presente" and a["arquivo"] == "audios/musica1.mp3"
         and a["rotulo"] == "Entrada do coro" and a["duracao_s"] == 61.23 and a["sha256"] == ARQ and p["assets"] == {})
p7 = ap.audio_da_cena(p6, "01", "start", "musica1")
conferir("o áudio registrado já toca numa cena", p7["cues"][0]["audio"]["asset"] == "musica1" and ap.validar(p7) == [])
conferir("definir_asset recusa caminho, extensão, hash e id inválidos",
         all(erro_de(ap.definir_asset, p, *args) is not None for args in (
             ("a", "r", "../fora.mp3", ARQ, 1), ("a", "r", "/etc/x.mp3", ARQ, 1), ("a", "r", "x.exe", ARQ, 1),
             ("a", "r", "x.mp3", "zzz", 1), ("a b", "r", "x.mp3", ARQ, 1), ("a", "r", "x.mp3", ARQ, "abc"),
             ("a", "r", "x.mp3", ARQ, -3))))
p8 = ap.definir_asset(p6, "musica1", "", "audios/nova.wav", None, None)
conferir("trocar o arquivo mantém o id e usa o nome do arquivo como rótulo", p8["assets"]["musica1"]["rotulo"] == "nova"
         and p8["assets"]["musica1"]["duracao_s"] is None and len(p8["assets"]) == 1)
op = ap.opcoes(p7, {"acoes_som": [{"id": "micpastor", "nome": "Mic do pastor"}, {"nome": "sem id"}],
                    "luzes_templo": [{"id": "T1", "nome": "Entrada"}]})
conferir("opcoes: formato da rota", set(op) == {"looks", "movimentos", "audios", "projecao", "projecoes", "acoes_som",
                                                  "luzes_templo", "mics"} - {"projecao"}
         and op["audios"] == [{"id": "musica1", "rotulo": "Entrada do coro", "estado": "presente"}]
         and op["acoes_som"] == [{"id": "micpastor", "nome": "Mic do pastor"}]
         and op["luzes_templo"] == [{"id": "T1", "nome": "Entrada"}] and op["projecoes"] == ["manter"]
         and op["looks"] == [] and op["movimentos"] == [] and op["mics"] == [], op)
conferir("opcoes sem contexto não quebra", ap.opcoes(p7)["acoes_som"] == [] and ap.opcoes(p2)["looks"][0]["id"] == "luz-azul")

print("\n== campos novos: templo, mesa, transmissão")
c = ap._cue({"id": "x", "templo": {"T1": True, " T2 ": 0}, "mesa": [" MicPastor", "micpastor", "tela1"],
             "transmissao": " iniciar_transmissao "}, 0)
conferir("normalizar: templo, mesa (sem repetir, minúsculas) e transmissão",
         c["templo"] == {"T1": True, "T2": False} and c["mesa"] == ["micpastor", "tela1"]
         and c["transmissao"] == "iniciar_transmissao")
conferir("transmissão sem confirmação ganha uma sozinha", c["confirmacoes"] == ["Confirmar: iniciar a transmissão"], c["confirmacoes"])
c2 = ap._cue({"id": "x", "transmissao": "parar_gravacao", "confirmacoes": ["Câmera ok"]}, 0)
conferir("confirmação do roteiro é preservada", c2["confirmacoes"] == ["Câmera ok"])
c0 = ap._cue({"id": "x", "templo": {}, "mesa": [], "transmissao": ""}, 0)
conferir("vazios viram None/[]", c0["templo"] is None and c0["mesa"] == [] and c0["transmissao"] is None and c0["confirmacoes"] == [])
pe = ap.editar_cue(p, "01", {"templo": {"T1": True}, "mesa": ["micpastor"], "transmissao": "iniciar_gravacao"})
cue = pe["cues"][0]
conferir("editar_cue aceita os três e completa a confirmação", cue["templo"] == {"T1": True} and cue["mesa"] == ["micpastor"]
         and cue["transmissao"] == "iniciar_gravacao" and cue["confirmacoes"] == ["Confirmar: iniciar a gravação"])
pe2 = ap.editar_cue(pe, "01", {"confirmacoes": []})
conferir("limpar confirmações com transmissão ativa refaz a confirmação", pe2["cues"][0]["confirmacoes"] == ["Confirmar: iniciar a gravação"])
pe3 = ap.editar_cue(pe, "01", {"transmissao": None, "templo": None, "mesa": []})
conferir("limpar volta a None/[]", pe3["cues"][0]["transmissao"] is None and pe3["cues"][0]["templo"] is None
         and pe3["cues"][0]["mesa"] == [])
conferir("transmissão desconhecida é recusada", erro_de(ap.editar_cue, p, "01", {"transmissao": "explodir"}) is not None)
conferir("templo com id ou valor ruim é recusado", erro_de(ap.editar_cue, p, "01", {"templo": {"T 1": True}}) is not None
         and erro_de(ap.editar_cue, p, "01", {"templo": {"T1": "sim"}}) is not None
         and erro_de(ap.editar_cue, p, "01", {"templo": ["T1"]}) is not None)
conferir("mesa com id ruim é recusada", erro_de(ap.editar_cue, p, "01", {"mesa": ["Mic Pastor!"]}) is not None
         and erro_de(ap.editar_cue, p, "01", {"mesa": "micpastor"}) is not None)
ruim = copy.deepcopy(pe)
ruim["cues"][0]["confirmacoes"] = []
conferir("validar exige confirmação para transmissão (projeto à mão)", any("confirmação" in e for e in ap.validar(ruim)))
conferir("aplicar_edicao (painel) aceita os campos novos",
         ap.aplicar_edicao(p, "campos", {"cue": "01", "campos": {"mesa": ["micpastor"], "templo": {"T3": False}}})[0]
         ["cues"][0]["templo"] == {"T3": False})
dup = ap.duplicar_cue(pe, "01")
conferir("duplicar não repete a transmissão", dup["cues"][1]["transmissao"] is None and dup["cues"][1]["mesa"] == ["micpastor"]
         and dup["cues"][1]["templo"] == {"T1": True})
ins, nid = ap.inserir_cue(pe, "01")
nv = next(c for c in ins["cues"] if c["id"] == nid)
conferir("cena inserida depois não copia mesa nem transmissão", nv["mesa"] == [] and nv["transmissao"] is None
         and nv["templo"] == {"T1": True} and ap.validar(ins) == [])
dados = {"evento": {"nome": "Pacote"}, "looks": [{"id": "L"}], "cues": [
    {"id": "1", "look": "L", "templo": {"T1": True}, "mesa": ["micpastor"], "transmissao": "parar_transmissao"},
    {"id": "2", "look": "L"}, {"id": "3"}]}
pk = ap.projeto_do_pacote(dados, {})
conferir("projeto_do_pacote preserva os campos novos e aceita cena sem look",
         pk["cues"][0]["templo"] == {"T1": True} and pk["cues"][0]["mesa"] == ["micpastor"]
         and pk["cues"][0]["transmissao"] == "parar_transmissao" and pk["cues"][2]["look"] is None and ap.validar(pk) == [])
conferir("pacote antigo (sem os campos) fica sem templo/mesa/transmissão", pk["cues"][1]["templo"] is None
         and pk["cues"][1]["mesa"] == [] and pk["cues"][1]["transmissao"] is None and pk["cues"][1]["confirmacoes"] == [])
conferir("pendências avisam das partes novas", {"templo", "mesa", "transmissao"} <= {x["tipo"] for x in ap.pendencias(pk, GRUPOS)})
conferir("sem as partes, sem esses avisos", not ({"templo", "mesa", "transmissao"} & {x["tipo"] for x in ap.pendencias(p, GRUPOS)}))
conferir("comparar enxerga a mudança de templo", any(d.get("cue") == "01" and "templo" in d["mudou"] for d in ap.comparar(p, pe)))


# -- execucao no GO ----------------------------------------------------------
class Falso(ap.AdaptadoresSimulados):
    """Registra o que foi chamado, na ordem. `vivo` devolve o resultado do equipamento."""

    def __init__(self):
        super().__init__(GRUPOS)
        self.chamadas = []
        self.falha = set()

    def _reg(self, nome, arg, resultado):
        self.chamadas.append((nome, arg))
        if nome in self.falha:
            raise RuntimeError("falhou " + nome)
        return resultado

    def luz(self, plano, ctx):
        return self._reg("luz", None, {"estado": "enviado", "detalhe": "luz real"})

    def movimento(self, mov, ctx):
        return self._reg("movimento", None, {"estado": "ok"})

    def mics(self, desejado, mapa, ctx):
        return self._reg("mics", None, {"estado": "enviado"})

    def projecao(self, v, acao, ctx):
        return self._reg("projecao", v, {"estado": "ok"})

    def templo(self, estado, ctx):
        return self._reg("templo", estado, {"estado": "enviado", "detalhe": "T ok", "itens": {k: {"ok": True} for k in estado}})

    def mesa(self, ids, ctx):
        return self._reg("mesa", ids, {"estado": "enviado", "detalhe": "mesa ok"})

    def transmissao(self, acao, ctx):
        return self._reg("transmissao", acao, {"estado": "enviado", "detalhe": "obs ok"})


def montar_sessao(modo, adaptador):
    pid_s, _ = repo.criar("Sessão " + modo, "", "teste")
    pj = repo.carregar(pid_s)
    pj, l1 = ap.salvar_look(pj, "", "Azul", {"palco_principal": 80})
    pj, a = ap.nova_cena(pj, None, "Só luz")
    pj, b = ap.nova_cena(pj, a, "Sem luz, com tudo")
    pj, c = ap.nova_cena(pj, b, "Sem nada")
    pj = ap.editar_cue(pj, a, {"look": l1})
    pj = ap.editar_cue(pj, b, {"templo": {"T1": True, "T2": False}, "mesa": ["micpastor"], "transmissao": "iniciar_transmissao"})
    repo.salvar_versao(pid_s, pj, "teste", "montada")
    s = ap.Sessao(repo, pid_s, lambda m: adaptador, lambda: GRUPOS)
    s.abrir(modo=modo, autor="teste")
    s.assumir("op", "Tablet")
    return s, (a, b, c)


print("\n== GO em simulação (adaptador real nunca é chamado)")
fk = Falso()
s, (a, b, c) = montar_sessao("simulacao", fk)
r = s.go("g1", a, "op", "t")
conferir("cena só com luz: sem partes novas", list(r["resultados"]) == ["movimento", "luz", "audio", "microfones", "projecao"], list(r["resultados"]))
luz_antes = copy.deepcopy(s.estado["luz_logica"])
fk.chamadas.clear()
req = s.requisitos()
conferir("simulação não pede confirmação de transmissão", req["confirmar_transmissao"] is False and req["transmissao"] == "iniciar_transmissao")
r = s.go("g2", b, "op", "t")
res = r["resultados"]
conferir("partes novas em simulação só anotam", [res[k]["estado"] for k in ("templo", "mesa", "transmissao")] == ["simulado"] * 3
         and "T1 ligada" in res["templo"]["detalhe"] and "micpastor" in res["mesa"]["detalhe"]
         and "iniciar a transmissão" in res["transmissao"]["detalhe"], {k: res[k].get("detalhe") for k in ("templo", "mesa", "transmissao")})
conferir("simulação nunca chama o adaptador de templo, mesa nem transmissão",
         not {n for n, _ in fk.chamadas} & {"templo", "mesa", "transmissao"}, fk.chamadas)
conferir("cena sem luz: luz 'manter' (ok), adaptador de luz não é chamado, quadro intacto",
         res["luz"]["estado"] == "ok" and res["luz"]["detalhe"].startswith("manter") and "luz" not in {n for n, _ in fk.chamadas}
         and s.estado["luz_logica"] == luz_antes)
conferir("ordem das partes", list(res) == ["movimento", "luz", "audio", "microfones", "projecao", "templo", "mesa", "transmissao"], list(res))
conferir("estado geral da cena não vira erro", r["estado"] in ("ok", "parcial"), r["estado"])
fk.chamadas.clear()
r = s.go("g3", c, "op", "t")
conferir("cena sem os campos não gera parte nenhuma", list(r["resultados"]) == ["movimento", "luz", "audio", "microfones", "projecao"])
conferir("o log registra as partes novas", {l["subsistema"] for l in s.log()} >= {"templo", "mesa", "transmissao"})

print("\n== GO ao vivo / ensaio com adaptadores falsos")
for modo in ("ao_vivo", "ensaio_tecnico"):
    fk = Falso()
    s, (a, b, c) = montar_sessao(modo, fk)
    s.go("g1", a, "op", "t")
    fk.chamadas.clear()
    req = s.requisitos()
    e = erro_de(s.go, "g2", b, "op", "t")
    conferir("{}: transmissão sem confirmar é recusada (428) e nada é chamado".format(modo),
             req["confirmar_transmissao"] is True and e is not None and e.codigo == 428
             and e.extra["requisitos"].get("confirmar_transmissao") == "iniciar_transmissao" and fk.chamadas == [], e)
    conferir("{}: a cena continua como estava".format(modo), s.retrato()["atual_id"] == a)
    r = s.go("g2b", b, "op", "t", decisoes={"confirmado": True})
    res = r["resultados"]
    chamadas = [n for n, _ in fk.chamadas]
    conferir("{}: adaptadores chamados na ordem esperada".format(modo), chamadas == ["mics", "projecao", "templo", "mesa", "transmissao"], chamadas)
    conferir("{}: argumentos exatos".format(modo), dict(fk.chamadas)["templo"] == {"T1": True, "T2": False}
             and dict(fk.chamadas)["mesa"] == ["micpastor"] and dict(fk.chamadas)["transmissao"] == "iniciar_transmissao")
    conferir("{}: resultado do equipamento vai para o GO".format(modo), res["templo"]["estado"] == "enviado"
             and res["templo"]["itens"]["T1"]["ok"] and res["mesa"]["detalhe"] == "mesa ok" and res["transmissao"]["detalhe"] == "obs ok")
    conferir("{}: ordem das partes".format(modo), list(res) == ["movimento", "luz", "audio", "microfones", "projecao", "templo", "mesa", "transmissao"])
    conferir("{}: cena sem luz não chama a luz".format(modo), "luz" not in chamadas)

fk = Falso()
s, (a, b, c) = montar_sessao("ao_vivo", fk)
s.go("g1", a, "op", "t")
fk.falha = {"templo"}
r = s.go("g2", b, "op", "t", decisoes={"confirmado": True})
conferir("uma parte que falha não derruba as outras", r["resultados"]["templo"]["estado"] == "erro"
         and r["resultados"]["mesa"]["estado"] == "enviado" and r["resultados"]["transmissao"]["estado"] == "enviado"
         and r["estado"] == "erro", {k: v["estado"] for k, v in r["resultados"].items()})


class Antigo(ap.AdaptadoresSimulados):
    """Adaptador de um app antigo: sem as partes novas."""

    templo = mesa = transmissao = None


s, (a, b, c) = montar_sessao("ao_vivo", Antigo())
s.go("g1", a, "op", "t")
r = s.go("g2", b, "op", "t", decisoes={"confirmado": True})
conferir("adaptador sem as partes novas: pendente, sem exceção", [r["resultados"][k]["estado"] for k in ("templo", "mesa", "transmissao")]
         == ["pendente"] * 3 and r["estado"] == "parcial", r["estado"])
s.go("g3", c, "op", "t")
# recompor a luz numa cena sem look usa a luz de antes
rr = s.reaplicar_luz("op", "t")
conferir("recompor luz em cena sem luz usa a anterior", rr["resultado"]["estado"] in ("enviado", "simulado", "pendente"))

print("\n== compatibilidade com o pacote antigo")
sys.argv = ["x"]
ns = {"__file__": os.path.join(AQUI, "_testar_apresentacao.py"), "__name__": "pacote_antigo"}
src = open(os.path.join(AQUI, "_testar_apresentacao.py"), encoding="utf-8").read()
head = src[:src.index('print("\\n== normalizacao")')]
head = head.replace('os.environ["PONTE_DADOS"] = tempfile.mkdtemp()', "")
exec(compile(head, "pacote", "exec"), ns)
fonte = ns["pacote_sintetico"](os.path.join(tempfile.mkdtemp(), "pacote"))
pid_a, _ = repo.importar(fonte)
pa = repo.carregar(pid_a)
conferir("pacote antigo importa sem erro e sem partes novas", ap.validar(pa) == [] and len(pa["cues"]) == 7
         and all(c["templo"] is None and c["mesa"] == [] and c["transmissao"] is None for c in pa["cues"]))
sa = ap.Sessao(repo, pid_a, lambda m: ap.AdaptadoresSimulados(GRUPOS), lambda: GRUPOS)
sa.abrir(modo="simulacao", autor="t")
sa.assumir("op", "T")
r = sa.go("g0", "00", "op", "t")
conferir("GO do pacote antigo: as mesmas cinco partes", list(r["resultados"]) == ["movimento", "luz", "audio", "microfones", "projecao"]
         and r["resultados"]["luz"]["estado"] == "simulado")
conferir("pendências do pacote antigo sem avisos novos", not ({"templo", "mesa", "transmissao"} & {x["tipo"] for x in ap.pendencias(pa, GRUPOS)}))

real = os.environ.get("PONTE_PACOTE_REAL")
if not real:
    for nome in ("Especial_Natal_2026_Modo_Teatro.zip", "Especial_Natal_2026_Modo_Teatro (1).zip"):
        talvez = os.path.join(os.path.expanduser("~"), "Downloads", nome)
        if os.path.exists(talvez):
            real = talvez
            break
if real and os.path.exists(real):
    print("\n== pacote real ({})".format(os.path.basename(real)))
    rr = ap.Repositorio(tempfile.mkdtemp())
    pr, _ = rr.importar(real)
    p = rr.carregar(pr)
    conferir("42 cues, 32 looks, 9 movimentos, sem referência quebrada", (len(p["cues"]), len(p["looks"]), len(p["movimentos"])) == (42, 32, 9)
             and ap.validar(p) == [])
    conferir("nenhuma cena do pacote real ganhou parte nova", all(c["templo"] is None and c["mesa"] == [] and c["transmissao"] is None
                                                                for c in p["cues"]))
    conferir("todas as cenas do pacote real têm luz", all(c["look"] for c in p["cues"]))
    sr = ap.Sessao(rr, pr, lambda m: ap.AdaptadoresSimulados(GRUPOS), lambda: GRUPOS)
    sr.abrir(modo="simulacao", autor="t")
    sr.assumir("op", "T")
    r = sr.go("g0", p["cues"][0]["id"], "op", "t")
    conferir("GO da primeira cena real", list(r["resultados"]) == ["movimento", "luz", "audio", "microfones", "projecao"], r["estado"])
else:
    print("\n(pacote real não encontrado: pulado)")

print("\n{} falha(s)".format(len(FALHAS)) if FALHAS else "\ntodos os testes passaram")
sys.exit(1 if FALHAS else 0)
