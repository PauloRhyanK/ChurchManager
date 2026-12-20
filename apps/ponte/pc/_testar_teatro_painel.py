"""Teatro usando as cenas de luz do painel (look {"painel": "<cena>"}).
Sem equipamento:

    python _testar_teatro_painel.py

Cobre: GO em Treino e com adaptador real falso, Ponte sem cena_do_painel,
cena so de audio mantendo o movimento, Recompor, ajuste de luz recusado,
pendencias, telao com acao do Holyrics no Treino e o quadro "Pronto?" com a
primeira cena sem luz (antes dava 500).
"""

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


GRUPOS = {"barra": {"bases": [17, 33], "cores": [0, 1, 2, 3]},
          "cortina": {"bases": [49, 65, 81, 97], "brilho": 0, "obturador": 1}}
repo = ap.Repositorio(os.path.join(tempfile.mkdtemp(), "_apresentacoes"))


class Falso:
    """Adaptador real de mentira: anota o que foi chamado."""

    def __init__(self, com_painel=True):
        self.chamadas = []
        if com_painel:
            self.cena_do_painel = lambda nome, ctx: self._reg("painel", nome, {"estado": "enviado", "detalhe": "painel " + nome})

    def _reg(self, nome, arg, r):
        self.chamadas.append((nome, arg))
        return r

    def luz(self, plano, ctx):
        return self._reg("luz", None, {"estado": "enviado", "detalhe": "luz lógica"})

    def beam(self, pedido, ctx):
        return self._reg("beam", pedido, {"estado": "ok", "detalhe": "beam"})

    def beam_parar(self):
        pass

    def movimento(self, mov, ctx):
        return self._reg("movimento", None, {"estado": "ok"})

    def parar_movimento(self, ctx):
        return self._reg("parar_movimento", None, {"estado": "ok"})

    def parar_esmaecimento(self):
        pass

    def mics(self, desejado, mapa, ctx):
        return {"estado": "ok"}

    def projecao(self, v, acao, ctx):
        return {"estado": "ok"}

    def nomes(self):
        return [n for n, _ in self.chamadas]


def montar(modo, adaptador):
    pid, _ = repo.criar("Peça " + modo, "", "teste")
    pj = repo.carregar(pid)
    pj, logica = ap.salvar_look(pj, "", "Azul", {"palco_principal": 80})
    pj["looks"]["A"] = {"id": "A", "nome": "A - Entrada", "painel": "A - Entrada"}
    pj, c0 = ap.nova_cena(pj, None, "Abertura sem luz")
    pj, c1 = ap.nova_cena(pj, c0, "Entrada")
    pj, c2 = ap.nova_cena(pj, c1, "Só áudio")
    pj, c3 = ap.nova_cena(pj, c2, "Luz lógica")
    pj = ap.editar_cue(pj, c1, {"look": "A"})
    pj = ap.editar_cue(pj, c3, {"look": logica})
    repo.salvar_versao(pid, pj, "teste", "montada")
    s = ap.Sessao(repo, pid, lambda m: adaptador, lambda: GRUPOS)
    s.abrir(modo=modo, autor="teste")
    s.assumir("op", "Tablet")
    return pid, s, (c0, c1, c2, c3), logica


print("\n== GO no Treino")
sim = ap.AdaptadoresSimulados(GRUPOS)
pid, s, (c0, c1, c2, c3), logica = montar("simulacao", sim)
s.go("g0", c0, "op", "t")
r = s.go("g1", c1, "op", "t")["resultados"]["luz"]
conferir("cena do painel no Treino só anota", r["estado"] == "simulado" and "A - Entrada" in r["detalhe"], r)
conferir("o quadro virtual não recebe nada", sim.quadro == {}, len(sim.quadro))
ll = s.estado["luz_logica"]
conferir("luz_logica marca a cena do painel", ll.get("painel") == "A - Entrada" and ll["itens"][0]["area"] == "painel"
         and ll["itens"][0]["estado"] == "executavel", ll)
conferir("Holyrics com ação no Treino vira simulado",
         sim.projecao("slide", {"acao": "ShowSlide"}, {})["estado"] == "simulado")

print("\n== GO com adaptador real (falso)")
fk = Falso()
pid, s, (c0, c1, c2, c3), logica = montar("ensaio_tecnico", fk)
s.go("g0", c0, "op", "t")
fk.chamadas.clear()
r = s.go("g1", c1, "op", "t")["resultados"]["luz"]
conferir("aplica a cena do painel pelo adaptador", ("painel", "A - Entrada") in fk.chamadas and r["estado"] == "enviado", fk.chamadas)
conferir("o plano lógico e o beam não rodam", "luz" not in fk.nomes() and "beam" not in fk.nomes(), fk.nomes())
conferir("antes/depois anotados", r.get("depois") == "A" and "antes" in r, r)
fk.chamadas.clear()
r = s.go("g2", c2, "op", "t")["resultados"]
conferir("cena só de áudio depois do painel mantém o movimento",
         "parar_movimento" not in fk.nomes() and "mantém o movimento" in r["movimento"]["detalhe"], (fk.nomes(), r["movimento"]))
conferir("e a luz fica como está", r["luz"]["detalhe"].startswith("manter") and "painel" not in fk.nomes())
fk.chamadas.clear()
s.reaplicar_luz("op", "t", "teste")
conferir("Recompor reaplica a cena do painel", fk.chamadas == [("painel", "A - Entrada")], fk.chamadas)
fk.chamadas.clear()
r = s.go("g3", c3, "op", "t")["resultados"]
conferir("depois, a luz lógica volta pelo caminho de sempre", "luz" in fk.nomes() and "painel" not in fk.nomes()
         and not s.estado["luz_logica"].get("painel"), fk.nomes())
conferir("e a luz lógica para o movimento", "parar_movimento" in fk.nomes())

print("\n== Ponte sem cena_do_painel")
velho = Falso(com_painel=False)
pid, s, (c0, c1, c2, c3), _ = montar("ensaio_tecnico", velho)
s.go("g0", c0, "op", "t")
r = s.go("g1", c1, "op", "t")["resultados"]["luz"]
conferir("fica pendente, sem aplicar nada", r["estado"] == "pendente" and "luz" not in velho.nomes(), r)
conferir("o item diz o motivo", s.estado["luz_logica"]["itens"][0].get("motivo"), s.estado["luz_logica"])

print("\n== ajustes e pendências")
try:
    ap._aplicar_mudancas_de_look({"id": "A", "painel": "A - Entrada"}, {"cortina": 50})
    recusou = None
except ap.ErroApresentacao as e:
    recusou = str(e)
conferir("ajustar a cortina de uma cena do painel é recusado com explicação", recusou and "aba Luz do painel" in recusou, recusou)
look = {"id": "A", "painel": "A - Entrada"}
ap._aplicar_mudancas_de_look(look, {"fade_s": 2})
conferir("mudar só o tempo é aceito", look.get("painel") == "A - Entrada")
so_painel = repo.carregar(pid)
so_painel["cues"] = [dict(c, look="A") if c.get("look") else c for c in so_painel["cues"]]
tipos = {p["tipo"] for p in ap.pendencias(so_painel)}
conferir("roteiro só de cenas do painel: sem avisos de cortina e teto", not tipos & {"cortina", "teto", "zonas"}, tipos)
tipos = {p["tipo"] for p in ap.pendencias(repo.carregar(pid))}
conferir("com luz lógica no roteiro: os avisos continuam", {"cortina", "teto"} <= tipos, tipos)

print("\n== quadro Pronto? (app)")
import app as ponte   # noqa: E402

pj = ponte._apres["repo"]
pid_app, _ = pj.criar("Pronto painel", "", "teste")
p = pj.carregar(pid_app)
p["looks"]["A"] = {"id": "A", "nome": "A", "painel": "Cena que existe"}
p["looks"]["B"] = {"id": "B", "nome": "B", "painel": "Cena que sumiu"}
p, k0 = ap.nova_cena(p, None, "Sem luz")
p, k1 = ap.nova_cena(p, k0, "A")
p = ap.editar_cue(p, k1, {"look": "A"})
pj.salvar_versao(pid_app, p, "teste", "montada")


class ClienteFalso:
    pass


guardado = (ponte.SIMULAR, ponte._config.get("_isolado"), ponte._contexto.get("luzes"), ponte._contexto.get("looks"))
try:
    ponte.SIMULAR = False
    ponte._config["_isolado"] = False
    ponte._contexto["luzes"] = ClienteFalso()
    ponte._contexto["looks"] = {"Cena que existe": {1: 255}}
    with ponte.app.test_request_context("/"):
        luz_linha = next(l for l in ponte._apres_pronto(pid_app)["linhas"] if l["area"] == "luz")
    conferir("primeira cena sem luz não quebra; cena do painel conta como luz pronta",
             luz_linha["estado"] == "ok" and "1 cenas do painel" in luz_linha["texto"], luz_linha)
    p = pj.carregar(pid_app)
    p = ap.editar_cue(p, k0, {"look": "B"})
    pj.salvar_versao(pid_app, p, "teste", "cena sumida")
    with ponte.app.test_request_context("/"):
        luz_linha = next(l for l in ponte._apres_pronto(pid_app)["linhas"] if l["area"] == "luz")
    conferir("cena que sumiu do painel vira erro", luz_linha["estado"] == "erro" and "Cena que sumiu" in luz_linha["texto"], luz_linha)
    ad = ponte._AdaptadoresReais()
    r = ad.cena_do_painel("Cena que sumiu", {})
    conferir("adaptador real: cena que não existe não mexe na luz", r["estado"] == "erro" and "não existe mais" in r["detalhe"], r)
    ponte._contexto["luzes"] = None
    conferir("adaptador real: luz desligada fica pendente", ad.cena_do_painel("Cena que existe", {})["estado"] == "pendente")
finally:
    ponte.SIMULAR, iso, ponte._contexto["luzes"], ponte._contexto["looks"] = guardado
    ponte._config["_isolado"] = iso

print("\nFALHAS:", len(FALHAS))
sys.exit(1 if FALHAS else 0)
