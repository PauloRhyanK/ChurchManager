"""Estudio de som de ponta a ponta, em SIMULACAO, pelas rotas HTTP.
Captura sintetica -> mixer/analise -> medidores; X32 simulada -> observador ->
guarda; automacao do video com o player simulado; luz; assistente; historico;
gravacao e replay; governanca. Nada real.   python _testar_som_estudio.py"""
import json
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from flask import Flask, jsonify, request  # noqa: E402

from ponte import movimento  # noqa: E402
from ponte.som import rotas, servico  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:110] if detalhe else ""))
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
        time.sleep(0.1)
    return False


PASTA = tempfile.mkdtemp(prefix="som-estudio-")
RAIZ = os.path.dirname(os.path.abspath(__file__))
estado_culto = {"momento": "Louvor", "holyrics": {"vazio": False, "tipo": "song", "nome": "Música A", "slide": 1, "total": 8},
                "obs": {"no_ar": "Câmera 1", "transmitindo": False}, "musica": "Música A", "parte": "Verso"}
mov = movimento.Movimento({"teto": {"bases": [113, 129, 145], "pan": 0, "tilt": 1, "paleta": [3, 4, 5, 6]}}, {})
local = {"v": True}
est = servico.Estudio({"modo": "simulacao", "flags": {}, "forcar_simulacao": True}, PASTA, maquina={"papel": "som", "nome": "PC do som (teste)"},
                      ganchos={"leitor_contexto": lambda: dict(estado_culto), "movimento": mov})
est.comecar()


def fn():
    return est


fn.motivo = None
app = Flask(__name__)


def autorizar(escrita):
    if escrita == "sensivel":
        return None if local["v"] else (jsonify({"erro": "sem permissão"}), 403)
    if escrita and request.headers.get("X-Ponte-Operador") != "1":
        return jsonify({"erro": "sem marca"}), 403
    return None


def so_local():
    return None if local["v"] else (jsonify({"erro": "só no PC do estúdio"}), 403)


app.register_blueprint(rotas.criar(fn, RAIZ, autorizar, so_local, lambda: "teste", dono=None))
cli = app.test_client()
CAB = {"X-Ponte-Operador": "1"}


def post(rota, corpo=None):
    r = cli.post("/api/som/" + rota, json=corpo or {}, headers=CAB)
    return r.status_code, r.get_json()


def estado():
    return cli.get("/api/som/estado").get_json()


print("\n1. Subida em simulação")
conferir("página /som servida", cli.get("/som").status_code == 200 and b"som.js" in cli.get("/som").data)
conferir("página /luzes/musical servida", cli.get("/luzes/musical").status_code == 200)
conferir("captura sintética capturando", esperar(lambda: estado()["captura"]["estado"] == "capturando"))
conferir("medidores chegam (independentes do fader)", esperar(lambda: est.medidores() is not None))
s = estado()
conferir("envelope do contrato", s["contrato"] == "som/1" and s["modo"] == "simulacao" and "request_id" in s and "revisao" in s)
conferir("32 canais com identidade e DSP", len(s["canais"]) == 32 and "eq" in s["canais"][0]["dsp"])
conferir("Click e MD fora do master", not s["canais"][25]["no_master"] and not s["canais"][26]["no_master"])
conferir("flags todas desligadas de fábrica", not any(s["flags"].values()))
conferir("nenhum SRT na simulação", s["distribuicao"]["srt"]["estado"] == "parado")
conferir("X32 simulada lida (baseline)", esperar(lambda: estado()["x32"]["estado"] == "conectado", 25), estado()["x32"]["estado"])
m = est.medidores()
conferir("medidor tem pré, pós e master", len(m["pre"]) == 32 and len(m["pos"]) == 32 and len(m["master"]) == 3)

print("\n2. Mix digital (nunca OSC)")
escritas_antes = len(est.simulador_x32.escritas_recebidas)
cod, r = post("mix/ajuste", {"alvo": "canal:17", "parametro": "fader_db", "valor": -3, "expected_revision": estado()["revisao"]})
conferir("fader digital ajustado", cod == 200 and r["depois"] == -3.0, r)
cod, r = post("mix/ajuste", {"alvo": "canal:18", "parametro": "dsp.eq.2.ganho", "valor": 4})
conferir("EQ pela tela (dsp.eq.2.ganho)", cod == 200 and estado()["canais"][17]["dsp"]["eq"][2]["ganho"] == 4.0, r)
cod, r = post("mix/ajuste", {"alvo": "canal:18", "parametro": "dsp.comp.on", "valor": True})
conferir("compressor pela tela", cod == 200 and estado()["canais"][17]["dsp"]["comp"]["on"])
cod, r = post("mix/ajuste", {"alvo": "canal:1", "parametro": "fader_db", "valor": -3, "expected_revision": 1})
conferir("revisão divergente recusada", cod == 409, r.get("erro"))
cod, r = post("mix/ajuste", {"alvo": "canal:1", "parametro": "dsp.eq.0.ganho", "valor": 40})
conferir("fora do limite recusado", cod == 400, r.get("erro"))
cod, r = post("mix/ajuste", {"alvo": "canal:18", "parametro": "solo", "valor": True})
conferir("solo só no monitor", cod == 200 and estado()["monitor"]["solo"] == [18])
post("mix/ajuste", {"alvo": "canal:18", "parametro": "solo", "valor": False})
cod, r = post("mix/desfazer")
conferir("desfazer", cod == 200)
time.sleep(0.5)
conferir("mix digital não gerou nenhuma escrita na X32", len(est.simulador_x32.escritas_recebidas) == escritas_antes)
cod, r = post("presets", {"nome": "Louvor"})
cod2, r2 = post("presets", {"nome": "Louvor"})
lista = estado()["presets"]
conferir("preset salvo com versões", cod == 200 and any(p["nome"] == "Louvor" and p["versao"] == 2 for p in lista), lista)
cod, r = post("presets/restaurar", {"nome": "Louvor", "versao": 1})
conferir("preset restaurado (digital)", cod == 200, r)

print("\n3. X32: externa, comando protegido, governança")
conferir("baseline completo", esperar(lambda: est.x32.status().get("conectado") and not est.x32.stale, 40))
est.simulador_x32.mexer_na_superficie("ch/17/mix/fader", 0.6)
conferir("mudança externa observada sem autor", esperar(lambda: any(
    e["resource"] == "x32/ch/17/mix/fader" and e["origin"] in ("externa_origem_indeterminada", "inferida_reconciliacao") and e["actor_id"] is None
    for e in est.registro.consultar(tipos=["x32.parameter.changed"])), 15))
cod, r = post("x32/comando", {"caminho": "auxin/01/mix/on", "valor": "ON"})
conferir("comando permitido confirmado por leitura (mesa simulada)", r.get("status") == "confirmado", {k: r.get(k) for k in ("status", "erro", "valor_lido")})
cod, r = post("x32/comando", {"caminho": "config/routing/CARD/25-32", "valor": "AN1-8"})
conferir("roteamento sempre negado", r.get("status") == "negado", r.get("erro"))
cod, r = post("x32/comando", {"caminho": "ch/01/mix/fader", "valor": 0.5})
conferir("fora da allowlist negado", r.get("status") == "negado")
cod, r = post("x32/comando", {"caminho": "auxin/01/mix/fader", "valor": 0.95})
conferir("acima do teto da allowlist negado", r.get("status") == "negado", r.get("erro"))
# sem homologacao (decisao da igreja, 13/12/2026): ao vivo e autonomia nao esperam gate
modo_antes = est.modo
cod, r = post("modo", {"modo": "ao_vivo"})
conferir("ao vivo sem G7 (só a simulação forçada segura)", cod == 200 or "simula" in str(r.get("erro")).lower(), (cod, r.get("erro")))
if cod == 200:
    post("modo", {"modo": modo_antes})
cod, r = post("config/flag", {"flag": "ia_autonomo", "valor": True})
conferir("autonomia sem G6", cod == 200, (cod, r.get("erro")))
post("config/flag", {"flag": "ia_autonomo", "valor": False})
local["v"] = False
cod, r = post("config/flag", {"flag": "srt", "valor": True})
conferir("flags só no PC do estúdio", cod == 403)
local["v"] = True
cod, r = post("homologacao", {"gate": "G1", "estado": "homologado", "tecnico": ""})
conferir("gate sem técnico/evidência recusado", cod == 400)

print("\n4. Vídeo do Holyrics (regra + player simulado)")
cod, r = post("automacoes/simular", {"id": "video-holyrics"})
conferir("simulação da regra na areia: restaura", cod == 200 and any("restaurado" in str(p) for p in r["passos"]), r.get("passos"))
cod, r = post("automacoes/simular", {"id": "video-holyrics", "cenario": "manual"})
conferir("simulação com ajuste manual: não sobrescreve humano", cod == 200 and any("pulada" in str(p) or "alteração humana" in str(p) for p in r["passos"]), r.get("passos"))
cod, r = post("automacoes/ativar", {"id": "video-holyrics"})
conferir("regra ativada (simulação permite)", cod == 200)
est.flags["automacoes"] = True
est.modo = "ensaio"         # a regra pede ensaio; a guarda segue contra a mesa SIMULADA
est.simulador_x32.definir("auxin/01/mix/on", 0)
est.simulador_x32.definir("auxin/02/mix/on", 0)
est.x32.reconciliar()
time.sleep(1.5)
post("simulacao/video", {"acao": "tocar", "nome": "aviso.mp4", "duracao_ms": 8000}) if False else est.player.tocar("aviso.mp4", 8000)
conferir("play observado → regra dispara e desmuta o Aux", esperar(lambda: est.simulador_x32.valor("auxin/01/mix/on") == 1 and
                                                                     est.simulador_x32.valor("auxin/02/mix/on") == 1, 15),
         [(e["type"], (e.get("payload") or {}).get("passos") or (e.get("payload") or {}).get("motivo")) for e in est.registro.consultar(familias=["automacao"])][-3:])
est.player.terminar()
conferir("fim do vídeo → restaura o mute", esperar(lambda: est.simulador_x32.valor("auxin/01/mix/on") == 0, 15),
         [(e["type"], (e.get("payload") or {}).get("passos") or (e.get("payload") or {}).get("motivo")) for e in est.registro.consultar(familias=["automacao", "projecao"])][-3:])
est.modo = "simulacao"
cod, r = post("automacoes/suspender", {"id": "*"})
conferir("kill switch", cod == 200 and estado()["automacoes"]["kill"])

print("\n5. Luz musical (motor DMX existente)")
cod, r = post("luz/animacao", {"animacao": "pulsacao-bumbo", "grupos": ["1+6"], "ativo": True})
conferir("luz configurada (simulação)", cod == 200 and estado()["luz"]["ativo"])
conferir("overlay chega ao Movimento", esperar(lambda: mov.ativo(), 5))
q = bytearray(512)
q[129 + 3 - 1] = 200
conferir("overlay só atenua a cena", mov.aplicar(bytearray(q), 1.0)[129 + 3 - 1] <= 200)
cod, r = post("luz/animacao", {"estrobo": True})
conferir("estrobo recusado", cod == 400)

print("\n6. Assistente")
cod, r = post("ia/modo", {"modo": "autonomo"})
conferir("autônomo indisponível sem gate", cod == 400 or cod == 409)
cod, r = post("ia/modo", {"modo": "copiloto"})
conferir("copiloto", cod == 200 and estado()["ia"]["modo"] == "copiloto")

print("\n7. Gravação, replay e linha do tempo")
cod, r = post("gravacoes/iniciar", {"consentimento": {"autor": "", "proposito": "ensaio"}})
conferir("sem consentimento não grava", cod == 400, r.get("erro"))
cod, r = post("gravacoes/iniciar", {"consentimento": {"autor": "Técnico (teste)", "proposito": "ensaio", "escopo": "ensaio", "aviso_exibido": True},
                                     "canais": [1, 2, 17, 26]})
conferir("grava com consentimento", cod == 200, r)
time.sleep(2.0)
cod, r = post("gravacoes/parar")
conferir("encerra com manifesto", cod == 200, r)
sessoes = estado()["gravacao"]["sessoes"]
conferir("gravação listada", len(sessoes) == 1, sessoes)
cod, r = post("replay/abrir", {"id": sessoes[0]["id"]})
conferir("replay abre (mix separado)", cod == 200, r)
escritas_antes = len(est.simulador_x32.escritas_recebidas)
post("replay/transporte", {"tocando": True})
conferir("replay produz medidores próprios", esperar(lambda: (est.medidores() or {}).get("replay"), 8))
post("replay/transporte", {"posicao_s": 0.5})
conferir("seek no replay", estado()["replay"]["aberto"]["posicao_s"] <= 1.5)
time.sleep(0.5)
conferir("replay não escreve em hardware", len(est.simulador_x32.escritas_recebidas) == escritas_antes)
post("replay/fechar")
h = cli.get("/api/som/historico?familia=x32").get_json()
conferir("histórico filtrado por X32", h["eventos"] and all(e["resource"] and e["resource"].startswith("x32") for e in h["eventos"]))
exp = cli.get("/api/som/historico/exportar?formato=ndjson")
linhas = [json.loads(l) for l in exp.data.decode().strip().splitlines()]
conferir("export NDJSON baixa", exp.status_code == 200 and len(linhas) > 20 and "attachment" in exp.headers["Content-Disposition"])
tipos = {e["type"].split(".")[0] for e in est.registro.consultar(limite=50000)}
conferir("linha do tempo cobre x32, mixer, projeção, luz, automação, comando, sistema",
         {"x32", "mixer", "projecao", "luz", "automacao", "comando", "sistema"} <= tipos, sorted(tipos))
conferir("medições de 1 s persistidas", len(est.registro.consultar(medicoes=True)) >= 2)
conferir("contexto do culto nos eventos", any((e.get("context") or {}).get("momento") == "Louvor" for e in est.registro.consultar(limite=500)))
conferir("POST sem marca do painel recusado", cli.post("/api/som/mix/desfazer", json={}).status_code == 403)

print("\n7b. Achados da revisão independente")
local["v"] = False
for apelido in ("config-flag", "config_flag", "historico-apagar", "gravacoes_apagar"):
    cod, r = post(apelido, {"flag": "x32_escrita", "valor": True})
    conferir("apelido de rota não escapa da trava local: " + apelido, cod in (403, 404) and not est.flags["x32_escrita"], cod)
local["v"] = True
cod, r = post("automacoes", {"nome": "Minha regra", "homologado": True, "gatilho": {"tipos": ["culto.moment.changed"]},
                             "acoes": [{"tipo": "alerta", "texto": "oi"}]})
regra_nova = [x for x in estado()["automacoes"]["regras"] if x["nome"] == "Minha regra"]
conferir("regra vinda do aparelho nunca nasce homologada", regra_nova and not regra_nova[0]["homologado"], r)
cod, r = post("luz/animacao", {"ativo": False})
mov2 = movimento.Movimento({"teto": {"bases": [129], "paleta": [3]}}, {})
est2 = servico.Estudio({"modo": "simulacao"}, tempfile.mkdtemp(), ganchos={"movimento": mov2})
est2.luz.configurar({"ativo": True})
conferir("simulação NÃO isolada não mexe na luz real sem a flag", est2._overlay_luz() is None)
# kill switch no meio do fade: o fade para e o que a Ponte mudou volta
est.modo = "ensaio"
est.flags["automacoes"] = True
est.motor.kill = False
est.simulador_x32.definir("auxin/01/mix/fader", 0.2)
est.simulador_x32.definir("auxin/02/mix/fader", 0.2)
est.simulador_x32.definir("auxin/01/mix/on", 0)
est.simulador_x32.definir("auxin/02/mix/on", 0)
est.x32.reconciliar()
time.sleep(1.5)
r_vid = dict(est.motor._regras["video-holyrics"])
est.motor._regras["video-holyrics"]["acoes"] = [dict(r_vid["acoes"][0], fade_s=6.0, nivel_db=0.0)]
est.motor.ativar("video-holyrics")
est.player.tocar("longo.mp4", 60000)
esperar(lambda: est.simulador_x32.valor("auxin/01/mix/fader") > 0.25, 10)
cod, r = post("automacoes/suspender", {"id": "*"})
time.sleep(2.0)
f1 = est.simulador_x32.valor("auxin/01/mix/fader")
conferir("pausar no meio do fade: o Aux não termina de subir nem é desmutado",
         f1 < 0.7 and est.simulador_x32.valor("auxin/01/mix/on") == 0, f1)
conferir("e volta ao valor de antes (restauração)", esperar(lambda: abs(est.simulador_x32.valor("auxin/01/mix/fader") - 0.2) < 0.01, 10),
         est.simulador_x32.valor("auxin/01/mix/fader"))
est.player.terminar()
est.motor._regras["video-holyrics"]["acoes"] = r_vid["acoes"]
est.modo = "simulacao"

print("\n8. Falha da captura não derruba o resto")
est.captura.falhar_usb(1.5)
conferir("USB some: estado sem dispositivo", esperar(lambda: estado()["captura"]["estado"] in ("sem_dispositivo", "iniciando"), 5), estado()["captura"]["estado"])
conferir("X32 continua lendo", estado()["x32"]["estado"] == "conectado")
conferir("captura volta sozinha", esperar(lambda: estado()["captura"]["estado"] == "capturando", 10))
est.registro.descarregar()
conferir("lacuna da captura registrada", esperar(lambda: any("captura" in (g.get("resource") or "") or "usb" in json.dumps(g.get("payload")).lower()
                                             for g in (est.registro.descarregar() or est.registro.lacunas())), 10),
         [(g.get("resource"), g.get("payload")) for g in est.registro.lacunas()][-3:])

est.parar()
print("\nFALHAS: {}".format(len(FALHAS)))
os._exit(1 if FALHAS else 0)
