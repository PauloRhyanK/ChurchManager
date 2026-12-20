"""Som do painel do operador, em SIMULACAO: cada canal liberado vira uma linha
com estado lido da mesa; ligar/desligar e -/+ passam pela mesma guarda das
acoes de mesa (allowlist, maximo, leitura de volta, desfazer) e o que esta
fora da lista e recusado. Nada real.   python _testar_som_canais_operador.py"""
import os
import sys
import tempfile
import time
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte.som import servico  # noqa: E402
from ponte.som.x32 import catalogo  # noqa: E402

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


def novo(conf_extra=None):
    conf = {"modo": "simulacao", "flags": {}, "forcar_simulacao": True}
    conf.update(conf_extra or {})
    e = servico.Estudio(conf, tempfile.mkdtemp(prefix="som-canais-"), maquina={"papel": "som", "nome": "teste"})
    e.comecar()
    e.executor_acoes._dormir = lambda s: None
    conferir("X32 simulada no ar", esperar(lambda: e.x32 is not None and not e.x32.stale
                                           and e.x32.valor("ch/17/mix/fader")[0] is not None, 40))
    return e


def pedir(e, ident, verbo):
    return e.acao("canal", {"id": ident, "verbo": verbo, "idempotency_key": uuid.uuid4().hex}, "Ana (operador)")


def linha(e, ident):
    return next((x for x in e.canais_operador() if x["id"] == ident), None)


print("\n1. Linhas padrão: canais liberados e transmissão")
est = novo()
canais = est.canais_operador()
ids = [c["id"] for c in canais]
conferir("ch/17 aparece", "opch17" in ids, ids)
conferir("transmissão no fim", ids and ids[-1] == "optx", ids)
conferir("acoes_tela leva os canais", [c["id"] for c in est.acoes_tela()["canais"]] == ids)
ch = linha(est, "opch17")
conferir("estado lido da mesa", ch["ligado"] in (True, False) and ch["pode_ligar"] and ch["pode_volume"], ch)

print("\n2. Ligar e desligar pela guarda, com leitura de volta e desfazer")
r, cod = pedir(est, "opch17", "desligar")
conferir("desligar confirmado", cod == 200 and r.get("status") == "confirmado", r)
conferir("mesa desligada de verdade", est.x32.consultar("ch/17/mix/on", 1.0) == 0)
conferir("linha mostra desligado", r["canal"]["ligado"] is False, r.get("canal"))
r, cod = pedir(est, "opch17", "ligar")
conferir("ligar confirmado", cod == 200 and r["canal"]["ligado"] is True, r)
conferir("tem desfazer", r.get("desfazer") is True and r.get("execucao_id"), r)
d, cod = est.acao("acoes/opch17/desfazer", {"execucao_id": r["execucao_id"]}, "Ana (operador)")
conferir("desfazer volta a desligado", cod == 200 and est.x32.consultar("ch/17/mix/on", 1.0) == 0, d)

print("\n3. Volume em passos de 2 dB, nunca acima do máximo")
pedir(est, "opch17", "ligar")
antes = linha(est, "opch17")["db"]
r, cod = pedir(est, "opch17", "menos")
depois = round(catalogo.fader_para_db(est.x32.consultar("ch/17/mix/fader", 1.0)), 1)
conferir("menos baixa ~2 dB", cod == 200 and antes is not None and abs((antes - 2) - depois) < 0.6, (antes, depois, r))
for _ in range(30):
    r, cod = pedir(est, "opch17", "mais")
    if r.get("status") == "sem_mudanca":
        break
topo = linha(est, "opch17")
conferir("para no máximo combinado", r.get("status") == "sem_mudanca" and topo["db"] <= topo["max_db"] + 0.3,
         (r, topo))
conferir("nunca acima de 0 dB", topo["db"] <= 0.3, topo)

print("\n4. Transmissão: mix digital ±2 dB")
tx0 = linha(est, "optx")["db"]
r, cod = pedir(est, "optx", "menos")
conferir("transmissão baixa", cod == 200 and abs(linha(est, "optx")["db"] - (tx0 - 2)) < 0.05, r)
r, cod = pedir(est, "optx", "ligar")
conferir("transmissão não liga/desliga", cod == 409, r)

print("\n5. Fora da lista é recusado")
r, cod = pedir(est, "opch01", "desligar")
conferir("canal fora da allowlist: 404", cod == 404 and "fora" in r.get("erro", ""), r)
r, cod = pedir(est, "opch17", "apagar")
conferir("verbo desconhecido: 400", cod == 400, r)
est.fechar() if hasattr(est, "fechar") else None

print("\n6. som.operador_canais dá nome e junta canais")
est2 = novo({"operador_canais": [{"nome": "Pastor", "alvos": ["ch/17"]},
                                 {"nome": "Fora", "alvos": ["ch/01"]}]})
ids2 = [(c["id"], c["nome"]) for c in est2.canais_operador()]
conferir("só o configurado e liberado", ids2[0] == ("opch17", "Pastor") and not any(n == "Fora" for _, n in ids2),
         ids2)

print("FALHAS: {}".format(len(FALHAS)) + (" — " + ", ".join(FALHAS) if FALHAS else ""))
sys.stdout.flush()
os._exit(1 if FALHAS else 0)
