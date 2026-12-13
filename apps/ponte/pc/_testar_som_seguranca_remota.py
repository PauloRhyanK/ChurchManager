"""Abuso do caminho remoto do som (SEGURANCA-DE-LONGE.md): tudo tem que ser
recusado e nada pode chegar a mesa. Em SIMULACAO, sem rede.
    python _testar_som_seguranca_remota.py"""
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
PASTA = tempfile.mkdtemp(prefix="som-seg-")
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_SENHA"] = "senha-de-teste"
os.environ["PONTE_CHAVE"] = "chave-de-teste-com-mais-de-24-letras"
os.environ["PONTE_DADOS"] = PASTA
os.environ["PONTE_HTTP"] = "1"

from flask import Flask, jsonify, request  # noqa: E402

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
esperar(lambda: est.x32 is not None and not est.x32.stale and est.x32.valor("ch/17/mix/on")[0] is not None, 40)

espec = importlib.util.spec_from_file_location("ponte_web", os.path.join(AQUI, "..", "web", "app.py"))
web = importlib.util.module_from_spec(espec)
espec.loader.exec_module(web)
CHAVE_WEB = {"X-Ponte-Chave": os.environ["PONTE_CHAVE"]}
CAB = {"X-Ponte-Operador": "1"}


def igreja_liga():
    r = web.app.test_client().post("/api/espelho", headers=CHAVE_WEB, json={
        "chegada": {"passos": []}, "painel": {"resultados_web": []}, "som": est.remoto_web()}).get_json()
    return [c for c in r["comandos"] if c["tipo"] == "som"]


def logado():
    c = web.app.test_client()
    c.post("/entrar", data={"senha": "senha-de-teste"})
    return c


def mesa():
    return {c: est.x32.consultar(c, 1.0) for c in ("ch/17/mix/on", "ch/17/mix/fader", "-show/prepos/current",
                                                   "config/userrout/in/01")}


def pedido(token, **extra):
    corpo = {"op": "executar", "acao": "micpastor", "confirmado": True, "token": token,
             "id_pedido": os.urandom(5).hex(), "em": time.time()}
    corpo.update(extra)
    return est.remoto.pedido(est, corpo)


# um aparelho operador pareado e o controle ligado: o caminho "bom" existe
cod = est.remoto.gerar_codigo("Celular", "operador", "teste")["codigo"]
token = "t" * 40
est.remoto.pedido(est, {"op": "parear", "codigo": cod, "token": token, "id_pedido": "p0", "em": time.time()})
est.flags["controle_longe"] = True
igreja_liga()
antes = mesa()

print("web: senha da equipe, CSRF e pareamento")
anonimo = web.app.test_client()
conferir("sem senha da equipe: 401", anonimo.get("/api/som-longe").status_code == 401
         and anonimo.post("/api/som-longe/executar", json={"acao": "micpastor"}, headers=CAB).status_code == 401)
cel = logado()
cel.set_cookie("ponte_som", token)
r = cel.post("/api/som-longe/executar", json={"acao": "micpastor", "confirmado": True})
conferir("CSRF: sem o cabeçalho do painel, 403", r.status_code == 403, r.get_json())
r = cel.post("/api/som-longe/parear", json={"codigo": "ABCDEFGH"})
conferir("CSRF no pareamento, 403", r.status_code == 403)
web._tentativas.clear()
for _ in range(5):
    cel.post("/api/som-longe/parear", json={"codigo": "ZZZZZZZZ"}, headers=CAB)
r = cel.post("/api/som-longe/parear", json={"codigo": "ZZZZZZZZ"}, headers=CAB)
conferir("adivinhar código trava o endereço", r.status_code == 429, r.status_code)
web._tentativas.clear()
estranho = logado()
estranho.set_cookie("ponte_som", "x" * 40)
r = estranho.post("/api/som-longe/executar", json={"acao": "micpastor", "confirmado": True}, headers=CAB)
conferir("aparelho não pareado na web, 403", r.status_code == 403 and "pareado" in r.get_json()["erro"])
r = cel.post("/api/som-longe/executar", json={"acao": "../../config", "confirmado": True}, headers=CAB)
conferir("ação fora da lista anunciada, 404", r.status_code == 404)
r = cel.post("/api/som-longe/salvar", json={"acao": {"id": "x"}}, headers=CAB)
conferir("web não cria nem edita ações", r.status_code == 400)
conferir("nada da fila até aqui", igreja_liga() == [])

print("PC do som: o que a web deixasse passar")
r = pedido("y" * 40)
conferir("token não pareado recusado", not r["ok"] and "não pareado" in r["detalhe"], r)
r = pedido("curto")
conferir("token curto recusado", not r["ok"], r)
r = pedido(token, em=time.time() - 300)
conferir("pedido vencido recusado", not r["ok"] and "vencido" in r["detalhe"], r)
r = pedido(token, em=time.time() + 300)
conferir("pedido do futuro recusado", not r["ok"] and "vencido" in r["detalhe"], r)
r = pedido(token, em="agora")
conferir("pedido sem hora válida recusado", not r["ok"], r)
r = pedido(token, id_pedido="")
conferir("pedido sem id recusado", not r["ok"], r)
r = pedido(token, op="apagar")
conferir("operação desconhecida recusada", not r["ok"], r)
r = pedido(token, acao="naoexiste")
conferir("ação inexistente não faz nada", not r["ok"], r)
r = pedido(token, acao="micpastor", caminho="-show/prepos/current", valor=3)
conferir("campos extras (caminho cru) ignorados: só a ação salva roda", mesa()["-show/prepos/current"]
         == antes["-show/prepos/current"])
p = {"op": "executar", "acao": "micpastoroff", "confirmado": True, "token": token, "id_pedido": "repete",
     "em": time.time()}
est.remoto.pedido(est, p)
r = est.remoto.pedido(est, p)
conferir("repetição do mesmo pedido recusada", not r["ok"] and "repetido" in r["detalhe"], r)
r = est.remoto.pedido(est, {"op": "parear", "codigo": cod, "token": "z" * 40, "id_pedido": "p1", "em": time.time()})
conferir("código de pareamento não vale duas vezes", not r["ok"], r)
r = est.remoto.pedido(est, "lixo")
conferir("corpo estranho não derruba", r["ok"] is False)

print("perfil e flag")
cod2 = est.remoto.gerar_codigo("Tablet", "acompanhar", "teste")["codigo"]
est.remoto.pedido(est, {"op": "parear", "codigo": cod2, "token": "a" * 40, "id_pedido": "p2", "em": time.time()})
r = pedido("a" * 40)
conferir("perfil acompanhar recusado", not r["ok"] and "só olha" in r["detalhe"], r)
est.flags["controle_longe"] = False
r = pedido(token)
conferir("controle desligado recusa tudo", not r["ok"] and "desligado" in r["detalhe"], r)
est.flags["controle_longe"] = True

print("caminhos proibidos")
for passo in ({"tipo": "cena", "numero": 1}, {"tipo": "roteamento", "alvo": "ch/17"},
              {"tipo": "ligar", "alvo": "config/routing"}, {"tipo": "fader", "alvo": "ch/17", "db": 6}):
    r, c = est.acao("acoes", {"acao": {"id": "mal", "nome": "Mal", "passos": [passo]}}, "teste")
    conferir("ação com {} não é salva".format(passo["tipo"] + " " + str(passo.get("alvo", ""))), c == 400, r)
try:
    est.guarda.definir_allowlist([{"caminho": "-show/prepos/current"}])
    conferir("allowlist não aceita cena", False)
except Exception:
    conferir("allowlist não aceita cena", True)
r = est.guarda.comandar("config/userrout/in/01", 5, "teste", "abuso", "abuso1")
conferir("guarda nega roteamento mesmo pedido direto", r["status"] == "negado" and r["codigo"] == "proibido", r)

print("repasse entre PCs")
recusas = {"n": 0}


def nao_pareado(n):
    recusas["n"] += 1
    return jsonify({"erro": "não pareado"}), 403


def fn():
    return est


fn.motivo = None
dono = Flask("dono")
dono.register_blueprint(rotas.criar(fn, AQUI, nao_pareado, lambda: (jsonify({"erro": "só no PC"}), 403),
                                    lambda: "?", chave_repasse="segredo-longo"))
d = dono.test_client()
r = d.post("/api/som/remoto/pedido", json={}, headers=dict(CAB, **{rotas.CAB_AUTOR: "Pastor"}))
conferir("autor forjado sem chave não passa", r.status_code == 403 and recusas["n"] == 1)
r = d.post("/api/som/config/flag", json={"flag": "controle_longe", "valor": True},
           headers=dict(CAB, **{rotas.CAB_CHAVE: "segredo-longo"}))
conferir("chave não liga a flag (governança só no PC)", r.status_code == 403)
r = d.post("/api/som/remoto/pedido", json={}, headers=dict(CAB, **{rotas.CAB_CHAVE: ""}))
conferir("chave vazia recusada", r.status_code == 403)

conferir("a mesa não mudou em nada proibido", mesa()["-show/prepos/current"] == antes["-show/prepos/current"]
         and mesa()["config/userrout/in/01"] == antes["config/userrout/in/01"])
est.parar()
print("\nFALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
