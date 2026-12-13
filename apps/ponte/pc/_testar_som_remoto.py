"""Controle do som de longe (ponte/som/remoto.py + versao web + principal), em
SIMULACAO: pareamento com codigo do PC, pedido pela fila da web levado pelo
espelho, recusas, validade curta e autor no RT01. Nada real, nenhuma porta.
    python _testar_som_remoto.py"""
import importlib.util
import os
import sys
import tempfile
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
if not os.path.exists(os.path.join(AQUI, "..", "web", "app.py")):
    # nos PCs da igreja so vem a pasta pc/: a versao web fica na VPS
    print("PULADO: sem ../web/app.py nesta instalacao (so existe no repositorio)")
    sys.exit(0)
PASTA = tempfile.mkdtemp(prefix="som-remoto-")
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.setdefault("PONTE_ESTADO", PASTA)
os.environ["PONTE_SENHA"] = "senha-de-teste"
os.environ["PONTE_CHAVE"] = "chave-de-teste-com-mais-de-24-letras"
os.environ["PONTE_DADOS"] = PASTA
os.environ["PONTE_HTTP"] = "1"

from flask import Flask, jsonify  # noqa: E402

from ponte.som import remoto, rotas, servico  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:120] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def esperar(cond, segundos=15.0):
    fim = time.time() + segundos
    while time.time() < fim:
        try:
            if cond():
                return True
        except Exception:
            pass
        time.sleep(0.05)
    return False


est = servico.Estudio({"modo": "simulacao", "flags": {}, "forcar_simulacao": True}, os.path.join(PASTA, "som"),
                      maquina={"papel": "som", "nome": "PC do som (teste)"})
est.comecar()
est.executor_acoes._dormir = lambda s: None
conferir("X32 simulada no ar", esperar(lambda: est.x32 is not None and not est.x32.stale
                                       and est.x32.valor("ch/17/mix/on")[0] is not None, 40))

# A principal (o app.py de verdade) com o estudio neste mesmo PC.
import app as ponte  # noqa: E402
ponte._som["estudio"] = est

# O /som do PC (rotas do estudio): local, como no PC do som.
def fn():
    return est


fn.motivo = None
pc = Flask("pc")
pc.register_blueprint(rotas.criar(fn, AQUI, lambda n: None, lambda: None, lambda: "Paulo no PC"))
local = pc.test_client()
CAB = {"X-Ponte-Operador": "1"}


def no_pc(rota, corpo=None):
    r = local.post("/api/som/" + rota, json=corpo or {}, headers=CAB)
    return r.status_code, r.get_json()


# A versao web
espec = importlib.util.spec_from_file_location("ponte_web", os.path.join(AQUI, "..", "web", "app.py"))
web = importlib.util.module_from_spec(espec)
espec.loader.exec_module(web)
CHAVE = {"X-Ponte-Chave": os.environ["PONTE_CHAVE"]}


def celular():
    c = web.app.test_client()
    c.post("/entrar", data={"senha": "senha-de-teste"})
    return c


def igreja_liga():
    """Uma volta do espelho: retrato (com o som) para a web e os pedidos de volta."""
    ponte._som_web["em"] = 0
    painel = {"resultados_web": list(ponte._resultados_web)}
    r = web.app.test_client().post("/api/espelho", headers=CHAVE, json={
        "chegada": {"passos": []}, "painel": painel, "som": ponte._som_para_a_web()}).get_json()
    for comando in r["comandos"]:
        ponte._pedido_da_web(comando)
    # mais uma volta para o resultado chegar na web
    ponte._som_web["em"] = 0
    web.app.test_client().post("/api/espelho", headers=CHAVE, json={
        "chegada": {"passos": []}, "painel": {"resultados_web": list(ponte._resultados_web)},
        "som": ponte._som_para_a_web()})
    return r["comandos"]


def x32(caminho):
    return est.x32.consultar(caminho, 1.0)


def eventos(tipo):
    return [e for e in est.registro.consultar(limite=4000, tipos=[tipo])]


print("pareamento")
c, codigo = no_pc("remoto/codigo", {"nome": "Celular do Paulo", "perfil": "operador"})
conferir("PC gera código de uso único", c == 200 and len(codigo["codigo"]) == 8 and codigo["perfil"] == "operador", codigo)
tela = local.get("/api/som/remoto").get_json()
conferir("tela do PC mostra o código pendente sem hash", tela["codigos"] and "resumo" not in tela["codigos"][0]
         and tela["ativo"] is False, tela)
igreja_liga()
cel = celular()
r = cel.get("/api/som-longe").get_json()
conferir("web vê o som da igreja, aparelho não pareado", r["viva"] and r["tem_som"] and r["pareado"] is None
         and "acoes" not in r, r)
web._tentativas.clear()
e = cel.post("/api/som-longe/parear", json={"codigo": "AAAAAAAA"}, headers=CAB)
conferir("código errado recusado na web", e.status_code == 404, e.get_json())
e = cel.post("/api/som-longe/parear", json={"codigo": codigo["codigo"].lower()}, headers=CAB)
conferir("código certo entra na fila e o aparelho ganha o segredo", e.status_code == 200
         and "ponte_som=" in (e.headers.get("Set-Cookie") or ""), e.get_json())
conferir("cookie HttpOnly e SameSite=Strict", "HttpOnly" in e.headers.get("Set-Cookie")
         and "SameSite=Strict" in e.headers.get("Set-Cookie"))
comandos = igreja_liga()
conferir("o pedido viaja pela fila (a igreja buscou)", comandos and comandos[0]["tipo"] == "som"
         and comandos[0]["corpo"]["op"] == "parear", comandos)
r = cel.get("/api/som-longe").get_json()
conferir("aparelho pareado com nome e perfil do PC", r["pareado"] == {"nome": "Celular do Paulo", "perfil": "operador",
                                                                      "pode": True}, r["pareado"])
conferir("resultado do pareamento volta para a web", any(x["ok"] and "pareado" in x["titulo"] for x in r["resultados"]),
         r["resultados"])
conferir("código não vale de novo", local.get("/api/som/remoto").get_json()["codigos"] == [])
conferir("RT01 paired", eventos("comando.remoto.paired"))
conferir("web recebe as ações", any(a["id"] == "micpastor" for a in r["acoes"]))
som = ponte._som_para_a_web()
conferir("retrato para a VPS só com resumos", all(len(a["resumo"]) == 64 and "token" not in a for a in som["aparelhos"])
         and "x32" in som["estado"], som["aparelhos"])

print("controle desligado de fábrica")
e = cel.post("/api/som-longe/executar", json={"acao": "micpastor", "confirmado": True}, headers=CAB)
conferir("web recusa com o controle desligado", e.status_code == 403 and "desligado" in e.get_json()["erro"], e.get_json())
cookie = cel.get_cookie("ponte_som")
token = cookie.value if cookie is not None else None
conferir("o aparelho guarda o segredo", token and len(token) >= 32)
r = est.remoto.pedido(est, {"op": "executar", "acao": "micpastor", "token": token, "confirmado": True,
                            "id_pedido": "direto1", "em": time.time()})
conferir("PC do som recusa com o controle desligado (mesmo se a web deixasse)", not r["ok"] and "desligado" in r["detalhe"], r)
conferir("RT01 denied com o aparelho", any("Celular do Paulo" in (x.get("actor_id") or "")
                                            for x in eventos("comando.remoto.denied")))

print("controle ligado no PC do som")
c, f = no_pc("config/flag", {"flag": "controle_longe", "valor": True})
conferir("flag ligada no PC", c == 200 and est.flags["controle_longe"], f)
igreja_liga()
est.simulador_x32.mexer_na_superficie("ch/17/mix/on", 0)
esperar(lambda: est.x32.valor("ch/17/mix/on")[0] == 0, 5)
e = cel.post("/api/som-longe/executar", json={"acao": "micpastor", "confirmado": True}, headers=CAB)
conferir("pedido entra na fila", e.status_code == 200, e.get_json())
igreja_liga()
conferir("a ação aconteceu na mesa (leitura)", x32("ch/17/mix/on") == 1)
r = cel.get("/api/som-longe").get_json()
conferir("resultado 'feito' volta para o celular", any(x["ok"] and "feito" in x["titulo"] for x in r["resultados"]),
         r["resultados"])
req = [x for x in eventos("comando.acao.requested") if x["resource"] == "acao/micpastor"][-1]
conferir("autor no RT01 = aparelho pareado", req["actor_id"] == "Celular do Paulo (operador, de longe)", req["actor_id"])
conferir("RT01 accepted", any(x["payload"].get("acao") == "micpastor" for x in eventos("comando.remoto.accepted")))
conferir("desfazer aparece para o celular", [a for a in r["acoes"] if a["id"] == "micpastor"][0]["ultima"]["desfazer"])
e = cel.post("/api/som-longe/desfazer", json={"acao": "micpastor"}, headers=CAB)
igreja_liga()
conferir("desfazer de longe", e.status_code == 200 and x32("ch/17/mix/on") == 0)

print("validade curta e repetição")
r = est.remoto.pedido(est, {"op": "executar", "acao": "micpastor", "token": token, "confirmado": True,
                            "id_pedido": "velho1", "em": time.time() - 120})
conferir("pedido vencido recusado", not r["ok"] and "vencido" in r["detalhe"], r)
p = {"op": "executar", "acao": "micpastoroff", "token": token, "confirmado": True, "id_pedido": "rep1",
     "em": time.time()}
r1, r2 = est.remoto.pedido(est, p), est.remoto.pedido(est, p)
conferir("mesmo pedido não roda duas vezes", r1["ok"] and not r2["ok"] and "repetido" in r2["detalhe"], (r1, r2))

print("perfis")
_, cod2 = no_pc("remoto/codigo", {"nome": "Tablet da recepção", "perfil": "acompanhar"})
_, cod3 = no_pc("remoto/codigo", {"nome": "Celular do pastor", "perfil": "supervisor"})
igreja_liga()
olho, sup = celular(), celular()
olho.post("/api/som-longe/parear", json={"codigo": cod2["codigo"]}, headers=CAB)
sup.post("/api/som-longe/parear", json={"codigo": cod3["codigo"]}, headers=CAB)
igreja_liga()
e = olho.post("/api/som-longe/executar", json={"acao": "micpastor", "confirmado": True}, headers=CAB)
conferir("acompanhar não comanda (web)", e.status_code == 403, e.get_json())
r = est.remoto.pedido(est, {"op": "executar", "acao": "micpastor", "confirmado": True, "id_pedido": "olho1",
                            "em": time.time(), "token": olho.get_cookie("ponte_som").value})
conferir("acompanhar não comanda (PC)", not r["ok"] and "só olha" in r["detalhe"], r)
r = est.remoto.pedido(est, {"op": "executar", "acao": "micpastor", "confirmado": True, "id_pedido": "sup1",
                            "em": time.time(), "token": sup.get_cookie("ponte_som").value})
conferir("supervisor sem intervenção não comanda", not r["ok"] and "intervenção" in r["detalhe"], r)
no_pc("remoto/intervencao", {"minutos": 5})
r = est.remoto.pedido(est, {"op": "executar", "acao": "micpastor", "confirmado": True, "id_pedido": "sup2",
                            "em": time.time(), "token": sup.get_cookie("ponte_som").value})
conferir("supervisor com intervenção liberada comanda", r["ok"], r)

print("esquecer")
ap = [a for a in local.get("/api/som/remoto").get_json()["aparelhos"] if a["nome"] == "Celular do Paulo"][0]
c, _ = no_pc("remoto/esquecer", {"id": ap["id"]})
r = est.remoto.pedido(est, {"op": "executar", "acao": "micpastor", "token": token, "confirmado": True,
                            "id_pedido": "esq1", "em": time.time()})
conferir("aparelho esquecido não comanda mais", c == 200 and not r["ok"] and "não pareado" in r["detalhe"], r)
igreja_liga()
conferir("web deixa de reconhecer o aparelho", cel.get("/api/som-longe").get_json()["pareado"] is None)

print("PC do som em outra máquina (repasse com chave)")
recusou = {"n": 0}


def nao_local():
    recusou["n"] += 1
    return jsonify({"erro": "só no PC"}), 403


dono = Flask("dono")
dono.register_blueprint(rotas.criar(fn, AQUI, lambda n: (jsonify({"erro": "não pareado"}), 403), nao_local,
                                    lambda: "?", chave_repasse="segredo"))
d = dono.test_client()
r = d.get("/api/som/remoto/web")
conferir("retrato para a web sem chave recusado", r.status_code == 403)
r = d.get("/api/som/remoto/web", headers={rotas.CAB_CHAVE: "segredo"})
conferir("retrato para a web com a chave", r.status_code == 200 and "aparelhos" in r.get_json())
r = d.post("/api/som/remoto/pedido", json={"op": "executar"}, headers=dict(CAB, **{rotas.CAB_CHAVE: "errada"}))
conferir("pedido com chave errada recusado", r.status_code == 403)
r = d.post("/api/som/remoto/codigo", json={"nome": "X", "perfil": "operador"}, headers=CAB)
conferir("gerar código por aparelho da rede (sem chave) recusado", r.status_code == 403)

est.parar()
print("\nFALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
