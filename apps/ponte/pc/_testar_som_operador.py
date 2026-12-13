"""Ações de mesa no painel do operador e nas ações dos momentos, em SIMULAÇÃO:
o passo "som" de uma cue executa a ação na X32 simulada (conferido por
leitura), no próprio PC do som e na principal pelo repasse com chave (sem
operador.permitir), e falha sem derrubar os outros passos. Nada real.
    python _testar_som_operador.py"""
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("PONTE_SIMULAR", "1")
from flask import Flask, jsonify  # noqa: E402
from werkzeug.serving import make_server  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:160] if detalhe else ""))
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


import app as ponte   # noqa: E402
from ponte import ajustes as mod_ajustes   # noqa: E402
from ponte import cues as mod_cues   # noqa: E402
from ponte.som import rotas, servico   # noqa: E402
from ponte.som.x32 import catalogo   # noqa: E402

CHAVE = "chave-longa-de-teste-0123456789abcdef"

print("\n1. Passo som nas ações dos momentos (Configurações)")
limpo = mod_ajustes._acoes_dos_momentos({"pregacao": [{"tipo": "som", "acao": "micpastor"}, {"tipo": "luz", "cena": "palavra"}]})
conferir("passo som aceito", limpo["pregacao"][0] == {"tipo": "som", "acao": "micpastor"}, limpo)
for ruim in ("", "Mic Pastor", "x" * 33, "../x"):
    try:
        mod_ajustes._acoes_dos_momentos({"pregacao": [{"tipo": "som", "acao": ruim}]})
        conferir("id inválido recusado: {!r}".format(ruim), False)
    except ValueError as erro:
        conferir("id inválido recusado: {!r}".format(ruim), "som" in str(erro), erro)
passos = mod_ajustes.passos_da_cue(limpo["pregacao"])
conferir("vira passo do motor de cues", passos[0] == {"som": {"acao": "micpastor"}}, passos)
tela, perdidos = mod_ajustes.tela_da_cue(passos + [{"som": "sompc"}])
conferir("volta para a tela (dict e texto)", tela[0] == {"tipo": "som", "acao": "micpastor"}
         and tela[2] == {"tipo": "som", "acao": "sompc"} and perdidos == 0, tela)
conferir("resumo do momento fala da ação de mesa", "ação de mesa micpastor" in ponte._resumo_do_momento({"passos": passos}).lower(),
         ponte._resumo_do_momento({"passos": passos}))

print("\n2. Estúdio do PC do som (simulação)")
PASTA = os.path.join(os.environ.get("PONTE_ESTADO") or __import__("tempfile").mkdtemp(), "_som_teste")
est = servico.Estudio({"modo": "simulacao", "flags": {}, "forcar_simulacao": True}, PASTA,
                      maquina={"papel": "som", "nome": "PC do som (teste)"})
est.comecar()
est.executor_acoes._dormir = lambda s: None
conferir("X32 simulada no ar", esperar(lambda: est.x32 is not None and not est.x32.stale
                                       and est.x32.valor("ch/17/mix/fader")[0] is not None, 40))


def x32(caminho):
    return est.x32.consultar(caminho, 1.0)


def db(caminho):
    return round(catalogo.fader_para_db(x32(caminho)), 1)


def superficie(caminho, valor):
    est.simulador_x32.mexer_na_superficie(caminho, valor)
    esperar(lambda: abs(float(est.x32.valor(caminho)[0]) - valor) < 0.01, 5)


def autores(texto):
    return [e["actor_id"] for e in est.registro.consultar(limite=4000) if texto in str(e.get("actor_id"))]


# O PC do som de verdade: rotas com a chave e SEM operador.permitir (todo
# pedido sem chave e recusado pelo "pareamento").
recusas = {"n": 0}


def autorizar_sem_pareamento(escrita):
    recusas["n"] += 1
    return jsonify({"erro": "aparelho não pareado"}), 403


def fn():
    return est


fn.motivo = None
dono_app = Flask("pc-do-som")
dono_app.register_blueprint(rotas.criar(fn, ponte.RAIZ, autorizar_sem_pareamento, lambda: None, lambda: "ninguém",
                                        chave_repasse=CHAVE))
srv = make_server("127.0.0.1", 0, dono_app, threaded=True)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:{}".format(srv.server_port)

OA = ["naoexiste", "micpastor", "micpastoroff", "sompc"]   # som.operador_acoes do teste
print("\n3. Principal (Holyrics) repassa ao PC do som com a chave")
ponte._config = dict(ponte.carregar_config(), som={"dono": URL, "chave_repasse": CHAVE, "operador_acoes": OA})
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._som_registrar_rotas()
cli = ponte.app.test_client()
CAB = {"X-Ponte-Operador": "1"}

r = cli.get("/api/operador/som")
j = r.get_json()
conferir("faixa Som lê as ações pelo repasse", r.status_code == 200 and j["disponivel"] and j["pelo_pc_do_som"]
         and any(a["id"] == "micpastor" and a["favorita"] and a["icone"] == "mic" for a in j["acoes"]), j)
r = cli.get("/api/som/acoes")
conferir("GET /api/som/acoes da principal vai com a chave", r.status_code == 200 and r.get_json()["acoes"], r.status_code)
conferir("sem depender do pareamento (operador.permitir)", recusas["n"] == 0, recusas)

superficie("ch/17/mix/on", 0)
superficie("ch/17/mix/fader", 0.0)
cue = {"id": "pregacao", "nome": "Pregação", "passos": [
    {"som": "naoexiste"},
    {"som": {"acao": "micpastor"}},
    {"esperar": 0},
]}
res = mod_cues.executar(cue, ponte._contexto)
conferir("ação inexistente: só este passo falha", res[0]["estado"] == "erro" and "naoexiste" in res[0]["detalhe"], res[0])
conferir("passo som executa na principal", res[1]["estado"] == "ok" and res[1]["sistema"] == "Som (mesa)", res[1])
conferir("o passo seguinte roda", res[2]["estado"] == "ok", res[2])
conferir("canal ligado por leitura", x32("ch/17/mix/on") == 1)
conferir("fader no nível por leitura", abs(db("ch/17/mix/fader") - (-5.0)) <= 0.3, db("ch/17/mix/fader"))
conferir("RT01 com o momento e o PC", any(a.startswith("momento Pregação (pelo PC") for a in autores("momento Pregação")),
         autores("momento Pregação")[:1])
conferir("repasse sem operador.permitir", recusas["n"] == 0, recusas)

print("\n4. Sem a chave na principal: recusado, e a cue segue")
ponte._config = dict(ponte._config, som={"dono": URL, "operador_acoes": OA})
res = mod_cues.executar({"nome": "Louvor", "passos": [{"som": "micpastoroff"}, {"esperar": 0}]}, ponte._contexto)
conferir("sem chave cai no pareamento e é recusado", res[0]["estado"] == "erro" and recusas["n"] == 1, res[0])
conferir("canal continua ligado", x32("ch/17/mix/on") == 1)
conferir("os outros passos não caem", res[1]["estado"] == "ok", res[1])
ponte._config = dict(ponte._config, som={"dono": URL, "chave_repasse": "outra-chave", "operador_acoes": OA})
res = mod_cues.executar({"nome": "Louvor", "passos": [{"som": "micpastoroff"}]}, ponte._contexto)
conferir("chave errada recusada", res[0]["estado"] == "erro" and "chave" in res[0]["detalhe"], res[0])

print("\n5. PC do som fora do ar")
ponte._config = dict(ponte._config, som={"dono": "http://127.0.0.1:9", "chave_repasse": CHAVE, "operador_acoes": OA})
r = cli.get("/api/operador/som")
j = r.get_json()
conferir("faixa: 200 com motivo, sem erro", r.status_code == 200 and j["disponivel"] is False
         and "não respondeu" in j["motivo"], j)
res = mod_cues.executar({"nome": "Louvor", "passos": [{"som": "micpastoroff"}, {"esperar": 0}]}, ponte._contexto)
conferir("passo som erro, cue segue", res[0]["estado"] == "erro" and res[1]["estado"] == "ok", res)

print("\n6. No próprio PC do som: chama o estúdio direto")
ponte._config = dict(ponte._config, som={"ativo": True})
ponte._som["estudio"] = est
j = cli.get("/api/operador/som").get_json()
conferir("padrão: no /operador só o Som do PC", [a["id"] for a in j["acoes"]] == ["sompc"], [a["id"] for a in j["acoes"]])
res = mod_cues.executar({"nome": "Louvor", "passos": [{"som": "micpastoroff"}]}, ponte._contexto)
conferir("padrão: momento com outra ação é pulado, sem mexer", res[0]["estado"] == "pulado" and x32("ch/17/mix/on") == 1, res[0])
ponte._config = dict(ponte._config, som={"ativo": True, "operador_acoes": OA})
r = cli.get("/api/operador/som")
conferir("faixa lê o estúdio local", r.get_json()["disponivel"] and not r.get_json()["pelo_pc_do_som"], r.get_json())
res = mod_cues.executar({"nome": "Louvor", "passos": [{"som": "micpastoroff"}]}, ponte._contexto)
conferir("passo som executa no PC do som", res[0]["estado"] == "ok", res[0])
conferir("canal desligado por leitura", x32("ch/17/mix/on") == 0)
conferir("RT01: momento Louvor", "momento Louvor" in autores("momento Louvor"), autores("momento Louvor")[:2])

print("\n7. Sem estúdio em lugar nenhum")
ponte._som["estudio"] = None
ponte._config = dict(ponte._config, som={})
r = cli.get("/api/operador/som")
conferir("faixa: 200, indisponível", r.status_code == 200 and r.get_json()["disponivel"] is False, r.get_json())
res = mod_cues.executar({"nome": "Louvor", "passos": [{"som": "micpastor"}, {"esperar": 0}]}, ponte._contexto)
conferir("passo som pulado", res[0]["estado"] == "pulado" and res[1]["estado"] == "ok", res)
ctx = dict(ponte._contexto)
ctx.pop("som_acao")
conferir("sem o gancho: pulado", mod_cues.executar({"passos": [{"som": "micpastor"}]}, ctx)[0]["estado"] == "pulado")

srv.shutdown()
est.parar()
print("\nFALHAS: {}".format(len(FALHAS)))
sys.stdout.flush()
os._exit(1 if FALHAS else 0)
