"""Acoes de mesa de ponta a ponta, em SIMULACAO: executar pela guarda com
leitura de volta, desfazer seguro, mexida humana, simular na areia, RT01 e o
repasse autenticado entre PCs (chave), com apps Flask de teste.
Nada real.   python _testar_som_acoes.py"""
import os
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from flask import Flask, jsonify, request  # noqa: E402
from werkzeug.serving import make_server  # noqa: E402

from ponte.som import acoes_execucao, rotas, servico  # noqa: E402
from ponte.som.x32 import catalogo  # noqa: E402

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


PASTA = tempfile.mkdtemp(prefix="som-acoes-")
RAIZ = os.path.dirname(os.path.abspath(__file__))
est = servico.Estudio({"modo": "simulacao", "flags": {}, "forcar_simulacao": True}, PASTA,
                      maquina={"papel": "som", "nome": "PC do som (teste)"})
est.comecar()
est.executor_acoes._dormir = lambda s: None
conferir("X32 simulada no ar", esperar(lambda: est.x32 is not None and not est.x32.stale
                                       and est.x32.valor("ch/17/mix/fader")[0] is not None, 40))


def fn():
    return est


fn.motivo = None


def app_do_som(autorizar, autor, dono=None, chave=None):
    app = Flask("som-" + str(id(autorizar)))
    app.register_blueprint(rotas.criar(fn, RAIZ, autorizar, lambda: None, autor, dono=dono, chave_repasse=chave))
    return app


def autorizar_local(escrita):
    if escrita is True and request.headers.get("X-Ponte-Operador") != "1":
        return jsonify({"erro": "sem marca"}), 403
    return None


cli = app_do_som(autorizar_local, lambda: "Ana (operador)").test_client()
CAB = {"X-Ponte-Operador": "1"}


def post(rota, corpo=None, c=None):
    r = (c or cli).post("/api/som/" + rota, json=corpo or {}, headers=CAB)
    return r.status_code, r.get_json()


def x32(caminho):
    return est.x32.consultar(caminho, 1.0)


def db(caminho):
    return round(catalogo.fader_para_db(x32(caminho)), 1)


def eventos(cid):
    return [e["type"] for e in est.registro.consultar(limite=2000)
            if e.get("correlation_id") == cid]


def superficie(caminho, valor):
    est.simulador_x32.mexer_na_superficie(caminho, valor)
    esperar(lambda: abs(float(est.x32.valor(caminho)[0]) - valor) < 0.01, 5)


print("listar e prévia")
r = cli.get("/api/som/acoes").get_json()
ids = [a["id"] for a in r["acoes"]]
conferir("GET /api/som/acoes com sugestões", "micpastor" in ids and r["contrato"] == "som/1", ids)
conferir("alvos da allowlist", any(a["alvo"] == "ch/17" and a["fader"] for a in r["alvos"]), r["alvos"][:2])
conferir("escrita permitida na simulação", r["escrita_x32"] is True)
superficie("ch/17/mix/on", 0)
superficie("ch/17/mix/fader", 0.0)
c, p = post("acoes/previa", {"id": "micpastor"})
conferir("prévia pode", c == 200 and p["pode"], p)
conferir("prévia mostra agora e depois", p["itens"][0]["agora"] == "desligado" and p["itens"][0]["depois"] == "ligado"
         and p["itens"][1]["depois"] == -5.0, p["itens"])
c, p = post("acoes/previa", {"acao": {"id": "x", "nome": "X", "passos": [{"tipo": "ligar", "alvo": "ch/05"}]}})
conferir("prévia de ação em edição fora da allowlist", c == 200 and not p["pode"]
         and "permissões" in p["itens"][0]["motivo"], p)

print("executar")
c, r = post("acoes/micpastor/executar", {"idempotency_key": "k1"})
conferir("sem confirmação recusa", c == 400 and "confirma" in r["erro"], r)
c, r = post("acoes/micpastor/executar", {"idempotency_key": "k1", "confirmado": True})
conferir("executa e confirma", c == 200 and r["status"] == "confirmado", r)
conferir("canal ligado por leitura", x32("ch/17/mix/on") == 1)
conferir("fader no nível", abs(db("ch/17/mix/fader") - (-5.0)) <= 0.3, db("ch/17/mix/fader"))
p1, p2 = r["passos"]
conferir("passo mostra pedido, enviado e confirmado", p1["pedido"] == "ligado" and p1["confirmado"] == "ligado"
         and p2["pedido"] == -5.0 and abs(p2["confirmado"] - (-5.0)) <= 0.3 and p2["correlation_id"], r["passos"])
tipos = eventos(r["execucao_id"])
conferir("RT01 requested/completed", "comando.acao.requested" in tipos and "comando.acao.completed" in tipos, tipos)
ev = [e for e in est.registro.consultar(limite=2000) if e.get("correlation_id") == r["execucao_id"]]
conferir("RT01 com autor", all(e["actor_id"] == "Ana (operador)" for e in ev), [e["actor_id"] for e in ev])
fader_cmds = [e for e in est.registro.consultar(limite=4000, tipos=["comando.confirmed"])
              if e.get("resource") == "x32/ch/17/mix/fader"]
conferir("fade em degraus (passo máximo)", len(fader_cmds) >= 4, len(fader_cmds))
c, r2 = post("acoes/micpastor/executar", {"idempotency_key": "k1", "confirmado": True})
conferir("mesma chave não repete", r2["status"] == "duplicado" and r2["execucao_id"] == r["execucao_id"], r2)
lista = cli.get("/api/som/acoes").get_json()
ult = [a for a in lista["acoes"] if a["id"] == "micpastor"][0]["ultima"]
conferir("tela vê o desfazer", ult["desfazer"] and ult["execucao_id"] == r["execucao_id"], ult)

print("desfazer")
c, d = post("acoes/micpastor/desfazer", {})
conferir("desfaz", c == 200 and d["restaurados"] == 2, d)
conferir("canal voltou a desligado", x32("ch/17/mix/on") == 0)
conferir("fader voltou ao fim", x32("ch/17/mix/fader") == 0.0, x32("ch/17/mix/fader"))
conferir("RT01 undone", "comando.acao.undone" in eventos(r["execucao_id"]))
c, d = post("acoes/micpastor/desfazer", {})
conferir("desfazer duas vezes recusa", c == 409 and "já foi desfeita" in d["erro"], d)

print("mexida humana durante a ação")
superficie("auxin/01/mix/fader", 0.0)
superficie("auxin/02/mix/fader", 0.0)
superficie("auxin/01/mix/on", 0)
superficie("auxin/02/mix/on", 0)
mexeu = {"n": 0}


def dormir_com_mao(s):
    mexeu["n"] += 1
    if mexeu["n"] == 2:
        est.simulador_x32.mexer_na_superficie("auxin/01/mix/fader", 0.65)
        esperar(lambda: abs(float(est.x32.valor("auxin/01/mix/fader")[0]) - 0.65) < 0.01, 5)


est.executor_acoes._dormir = dormir_com_mao
c, r = post("acoes/sompc/executar", {"idempotency_key": "k2", "confirmado": True})
est.executor_acoes._dormir = lambda s: None
conferir("ação parcial com motivo", r["status"] == "parcial" and "revogado" in (r["erro"] or "").lower(), r)
conferir("passos seguintes não executados", r["passos"][-1]["status"] == "nao_executado", [p["status"] for p in r["passos"]])
conferir("Ponte não mexe mais no fader tocado", abs(x32("auxin/01/mix/fader") - 0.65) < 0.01, x32("auxin/01/mix/fader"))
c, d = post("acoes/sompc/desfazer", {})
st = {i["caminho"]: i["status"] for i in d["itens"]}
conferir("desfazer pula o que a pessoa tocou", st.get("auxin/01/mix/fader") == "pulado", st)
conferir("desfazer volta o resto", st.get("auxin/01/mix/on") == "restaurado" and x32("auxin/01/mix/on") == 0
         and x32("auxin/02/mix/on") == 0, st)
conferir("fader tocado continua como a pessoa deixou", abs(x32("auxin/01/mix/fader") - 0.65) < 0.01)

print("painel humano assume (prioridade humana)")
c, r = post("acoes/micpastor/executar", {"idempotency_key": "k3", "confirmado": True})
c2, h = post("x32/comando", {"caminho": "ch/17/mix/fader", "valor": -10, "unidade": "db", "idempotency_key": "h1"})
conferir("operador no painel não fica preso", c2 == 200 and h["status"] == "confirmado", h)
c, d = post("acoes/micpastor/desfazer", {})
st = {i["caminho"]: i["status"] for i in d["itens"]}
conferir("desfazer não briga com o operador", st.get("ch/17/mix/fader") == "pulado"
         and abs(db("ch/17/mix/fader") - (-10)) <= 0.3, st)

print("nova ação nos mesmos canais substitui")
c, a1 = post("acoes/micpastor/executar", {"idempotency_key": "k4", "confirmado": True})
c, a2 = post("acoes/micpastoroff/executar", {"idempotency_key": "k5", "confirmado": True})
conferir("desligar confirma", a2["status"] == "confirmado" and x32("ch/17/mix/on") == 0, a2)
c, d = post("acoes/micpastor/desfazer", {"execucao_id": a1["execucao_id"]})
conferir("desfazer da anterior não vale mais", c == 409 and "Outra ação" in d["erro"], d)

print("negações")
c, s = post("acoes", {"acao": {"id": "canal5", "nome": "Canal 5", "passos": [
    {"tipo": "ligar", "alvo": "ch/18"}, {"tipo": "ligar", "alvo": "ch/05"}]}})
antes18, antes5 = x32("ch/18/mix/on"), x32("ch/05/mix/on")
c, r = post("acoes/canal5/executar", {"idempotency_key": "k6", "confirmado": True})
conferir("fora da allowlist nega tudo antes", r["status"] == "negado" and "permissões" in r["erro"], r)
conferir("nada foi enviado", x32("ch/18/mix/on") == antes18 and x32("ch/05/mix/on") == antes5)
conferir("RT01 denied", "comando.acao.denied" in eventos(r["execucao_id"]))
original = est.guarda._autorizado
est.guarda._autorizado = lambda ator, c, v: False
c, r = post("acoes/micpastor/executar", {"idempotency_key": "k7", "confirmado": True})
est.guarda._autorizado = original
conferir("flag de escrita desligada nega com motivo", r["status"] == "negado" and "Escrita na X32 desligada" in r["erro"], r)
modo = est.guarda._modo
est.guarda._modo = lambda: "ao_vivo"
c, r = post("acoes/micpastor/executar", {"idempotency_key": "k8", "confirmado": True})
est.guarda._modo = modo
conferir("ao vivo sem homologação executa (decisão da igreja)", r["status"] in ("confirmado", "sem_mudanca") or r.get("erro") is None, r)
c, r = post("acoes", {"acao": {"id": "cena", "nome": "Cena", "passos": [{"tipo": "cena", "numero": 2}]}})
conferir("salvar ação com cena recusa", c == 400 and "cena" in r["erro"], r)
c, r = post("acoes/naoexiste/executar", {"idempotency_key": "k9", "confirmado": True})
conferir("ação inexistente 404", c == 404, r)

print("digital")
antes = est.mixer.estado()["master"]["fader_db"] or 0.0
c, r = post("acoes/transmais/executar", {"idempotency_key": "k10"})
depois = est.mixer.estado()["master"]["fader_db"]
conferir("transmissão +3 dB sem confirmação", r["status"] == "confirmado" and abs(depois - (antes + 3)) < 0.01, r)
c, d = post("acoes/transmais/desfazer", {})
conferir("desfazer digital", d.get("restaurados") == 1 and abs((est.mixer.estado()["master"]["fader_db"] or 0) - antes) < 0.01, d)

print("simular")
superficie("ch/20/mix/on", 0)
c, r = post("acoes/vozes/simular", {})
conferir("simula na areia", c == 200 and r["simulado"] and r["status"] == "confirmado", r)
conferir("mesa do estúdio intocada", x32("ch/20/mix/on") == 0)
sim = [e for e in est.registro.consultar(limite=500, tipos=["comando.acao.simulated"])]
conferir("RT01 simulated", sim and sim[-1]["origin"] == "simulacao" and sim[-1]["actor_id"] == "Ana (operador)")

print("repasse autenticado entre PCs")
recusas = {"n": 0}


def autorizar_sem_pareamento(escrita):
    """O PC do som sem operador.permitir: qualquer pedido sem chave e recusado."""
    recusas["n"] += 1
    return jsonify({"erro": "aparelho não pareado"}), 403


dono_app = app_do_som(autorizar_sem_pareamento, lambda: "ninguém", chave="segredo-da-igreja")
srv = make_server("127.0.0.1", 0, dono_app, threaded=True)
threading.Thread(target=srv.serve_forever, daemon=True).start()
url = "http://127.0.0.1:{}".format(srv.server_port)
com_chave = app_do_som(autorizar_local, lambda: "Bia (operador)", dono=url, chave="segredo-da-igreja").test_client()
sem_chave = app_do_som(autorizar_local, lambda: "Bia (operador)", dono=url).test_client()
errada = app_do_som(autorizar_local, lambda: "Bia (operador)", dono=url, chave="outra").test_client()
superficie("ch/17/mix/on", 1)
c, r = post("acoes/micpastoroff/executar", {"idempotency_key": "r1", "confirmado": True}, c=com_chave)
conferir("com a chave certa o dono executa", c == 200 and r["status"] == "confirmado" and x32("ch/17/mix/on") == 0, r)
ev = [e for e in est.registro.consultar(limite=4000) if e.get("correlation_id") == r.get("execucao_id")]
conferir("autor original no RT01", ev and all(e["actor_id"].startswith("Bia (operador) (pelo PC") for e in ev),
         [e["actor_id"] for e in ev][:1])
conferir("sem depender do pareamento", recusas["n"] == 0, recusas)
g = com_chave.get("/api/som/acoes", headers=CAB)
conferir("leitura repassada com a chave", g.status_code == 200 and g.get_json()["acoes"])
c, r = post("acoes/micpastoroff/executar", {"idempotency_key": "r2", "confirmado": True}, c=sem_chave)
conferir("sem chave cai no pareamento e é recusado", c == 403 and recusas["n"] == 1, r)
c, r = post("acoes/micpastoroff/executar", {"idempotency_key": "r3", "confirmado": True}, c=errada)
conferir("chave errada recusada", c == 403 and "chave" in r["erro"], r)
conferir("chave errada não cai no pareamento", recusas["n"] == 1)
srv.shutdown()

est.parar()
print("\nFALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
