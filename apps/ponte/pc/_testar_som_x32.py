"""Estudio de som: X32 (OSC, catalogo, simulador, observador, escrita protegida).

Tudo contra o simulador em 127.0.0.1. Nada aqui foi conferido na mesa real.
PONTE_SIMULAR=1 python _testar_som_x32.py
"""
import os
import random
import shutil
import struct
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte.som.tempo import Relogio, ler_iso  # noqa: E402
from ponte.som.eventos import Registro  # noqa: E402
from ponte.som.x32 import osc  # noqa: E402
from ponte.som.x32.catalogo import (Catalogo, fader_para_db, db_para_fader, quantizar_fader, fader_iguais,  # noqa: E402
                                    TOLERANCIA_FADER)
from ponte.som.x32.simulador import SimuladorX32  # noqa: E402
from ponte.som.x32.observador import ObservadorX32  # noqa: E402
from ponte.som.x32.escrita import GuardaDeEscrita, ErroEscrita, proibido  # noqa: E402

FALHAS = []
INICIO = time.monotonic()


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def esperar(cond, timeout=3.0, passo=0.02):
    fim = time.monotonic() + timeout
    while time.monotonic() < fim:
        if cond():
            return True
        time.sleep(passo)
    return bool(cond())


# ---------------------------------------------------------------------------------
print("\n1. OSC")
pac = osc.codificar("/teste/a", 7, 0.5, "Voz 1", b"\x01\x02\x03", True, False, None)
m = osc.decodificar(pac)
conferir("ida e volta i f s b T F N", m.endereco == "/teste/a" and m.tipos == "ifsbTFN"
         and m.args == (7, 0.5, "Voz 1", b"\x01\x02\x03", True, False, None), m)
conferir("alinhado em 4 bytes", len(pac) % 4 == 0)
conferir("tipo forcado (i com 1.0)", osc.decodificar(osc.codificar("/x", 1.0, tipos="i")).args == (1,))
conferir("sem argumentos", osc.decodificar(osc.codificar("/ch/01/mix/fader")).args == ())
interno = osc.codificar_bundle([osc.codificar("/c", 3)])
bundle = osc.codificar_bundle([osc.codificar("/a", 1), osc.codificar("/b", "x"), interno])
lista = osc.decodificar_pacote(bundle)
conferir("bundle (aninhado) vira lista", [x.endereco for x in lista] == ["/a", "/b", "/c"], lista)
ruins = {"vazio": b"", "truncado": pac[:-3], "sem terminador": b"/abc", "tipo sem virgula": b"/a\x00\x00ifxx",
         "int truncado": b"/a\x00\x00,i\x00\x00",
         "blob gigante": b"/a\x00\x00,b\x00\x00" + struct.pack(">i", 9999),
         "tipo desconhecido": b"/a\x00\x00,z\x00\x00", "sobra": osc.codificar("/a", 1) + b"\x00\x00\x00\x00",
         "bundle truncado": b"#bundle\x00\x00\x00", "elemento invalido": b"#bundle\x00" + b"\x00" * 8 + struct.pack(">i", 100)}
for nome, dados in ruins.items():
    try:
        osc.decodificar_pacote(dados)
        conferir("malformado ({}) levanta ErroOSC".format(nome), False)
    except osc.ErroOSC:
        conferir("malformado ({}) levanta ErroOSC".format(nome), True)
    except Exception as erro:
        conferir("malformado ({}) levanta ErroOSC".format(nome), False, repr(erro))
rng = random.Random(7)
outros = 0
for _ in range(3000):
    base = rng.choice([pac, bundle, osc.codificar("/ch/01/mix/fader", 0.75)])
    dados = bytearray(base)
    for _ in range(rng.randrange(1, 4)):
        acao = rng.randrange(3)
        if acao == 0 and dados:
            dados[rng.randrange(len(dados))] = rng.randrange(256)
        elif acao == 1:
            dados = dados[:rng.randrange(len(dados) + 1)]
        else:
            dados += bytes(rng.randrange(256) for _ in range(rng.randrange(1, 9)))
    try:
        osc.decodificar_pacote(bytes(dados))
    except osc.ErroOSC:
        pass
    except Exception:
        outros += 1
conferir("fuzz de 3000 pacotes: so ErroOSC", outros == 0, outros)
blob = osc.codificar_medidores([0.0, 0.5, 1.0])
conferir("blob de medidores (int32 LE + float32 LE)", osc.decodificar_medidores(blob) == [0.0, 0.5, 1.0])
try:
    osc.decodificar_medidores(blob[:-2])
    conferir("medidores truncado levanta ErroOSC", False)
except osc.ErroOSC:
    conferir("medidores truncado levanta ErroOSC", True)

# ---------------------------------------------------------------------------------
print("\n2. Fader")
conferir("0.75 = 0 dB", abs(fader_para_db(0.75)) < 1e-9)
conferir("1.0 = +10 dB", abs(fader_para_db(1.0) - 10) < 1e-9)
conferir("0.5 = -10, 0.25 = -30, 0.0625 = -60", abs(fader_para_db(0.5) + 10) < 1e-9
         and abs(fader_para_db(0.25) + 30) < 1e-9 and abs(fader_para_db(0.0625) + 60) < 1e-9)
conferir("0 = -inf", fader_para_db(0.0) == float("-inf"))
ida_volta = max(abs(db_para_fader(fader_para_db(i / 1000.0)) - i / 1000.0) for i in range(1, 1001))
conferir("ida e volta f -> dB -> f", ida_volta < 1e-9, ida_volta)
conferir("-inf e -100 dB -> 0", db_para_fader(float("-inf")) == 0.0 and db_para_fader(-100) == 0.0)
conferir("quantizacao em 1024 passos dentro da tolerancia",
         fader_iguais(0.6, quantizar_fader(0.6)) and not fader_iguais(0.6, 0.6 + 2 * TOLERANCIA_FADER))

# ---------------------------------------------------------------------------------
print("\n3. Catalogo")
cat = Catalogo()
conferir("mais de 3000 parametros", len(cat) > 3000, len(cat))
conferir("32 faders de canal", len(cat.caminhos("ch", categoria="fader")) == 32)
conferir("16 sends por canal (on e level)", len([c for c in cat.caminhos("ch/05") if "/mix/" in c
                                                 and c.split("/")[-1] in ("on", "level") and len(c.split("/")) == 5]) == 32)
conferir("headamp 000-127", len(cat.caminhos("headamp")) == 256)
conferir("100 nomes de cena", len([c for c in cat.caminhos("-show/showfile/scene")]) == 100)
p = cat.obter("/ch/01/mix/fader")
conferir("barra inicial opcional; recurso x32/...", p is not None and p.recurso == "x32/ch/01/mix/fader"
         and p.endereco == "/ch/01/mix/fader" and p.prioridade == 1 and p.exibicao == "db")
so_leitura = ["config/routing/CARD/1-8", "config/userrout/out/31", "headamp/000/gain", "ch/01/preamp/trim",
              "-show/prepos/current", "-show/showfile/scene/001/name", "ch/01/config/name", "config/chlink/1-2",
              "dca/1/config/name", "config/mute/1", "fx/1/type"]
conferir("proibidos sem escrita_possivel", all(not cat.obter(c).escrita_possivel for c in so_leitura),
         [c for c in so_leitura if cat.obter(c).escrita_possivel])
conferir("cobertura comeca toda desconhecida", cat.resumo_cobertura() == {"desconhecido": len(cat)})
n = cat.atualizar_cobertura("ch/*/mix/fader", "suportado_push", quando=time.time(), nota="teste")
conferir("atualizar cobertura por glob (teste presencial)", n == 32 and cat.obter("ch/07/mix/fader").cobertura == "suportado_push")
matriz = cat.matriz_cobertura()
conferir("matriz de cobertura exportavel", len(matriz) == len(cat) and {"caminho", "cobertura", "tipo", "unidade",
         "categoria", "prioridade", "escrita_possivel"} <= set(matriz[0]))
cat.atualizar_cobertura("*", "desconhecido", fonte=None)
conferir("validar_valor: fader ok", cat.validar_valor("ch/01/mix/fader", 0.5)[0])
conferir("validar_valor: fader fora da faixa", not cat.validar_valor("ch/01/mix/fader", 1.5)[0])
conferir("validar_valor: on aceita 0/1, recusa 2 e texto", cat.validar_valor("ch/01/mix/on", 1)[0]
         and not cat.validar_valor("ch/01/mix/on", 2)[0] and not cat.validar_valor("ch/01/mix/on", "1")[0])
conferir("validar_valor: NaN recusado", not cat.validar_valor("ch/01/mix/pan", float("nan"))[0])
conferir("validar_valor: nome longo recusado", not cat.validar_valor("ch/01/config/name", "x" * 13)[0])

# ---------------------------------------------------------------------------------
print("\n4. Simulador + observador")
pasta = tempfile.mkdtemp(prefix="som-x32-")
relogio = Relogio()
reg = Registro(os.path.join(pasta, "eventos.db"), "pc-som-teste", relogio, modo=lambda: "ensaio").comecar()
sim = SimuladorX32(porta=0, catalogo=cat, semente=42, validade_xremote=2.0).comecar()
obs = ObservadorX32("127.0.0.1", sim.porta, reg, cat, relogio, intervalo_xremote=1.0, heartbeat_s=0.2,
                    stale_s=1.0, taxa_polling=3000, intervalos_polling={1: 0.5, 2: 8.0, 3: 15.0},
                    espera_resposta_s=0.3, intervalo_invalidos=1.0, intervalo_reconciliacao_cena=0.5)


def ev(tipo, **kw):
    return reg.consultar(tipos=[tipo], limite=50000, **kw)


def mudancas(caminho):
    return ev("x32.parameter.changed", recurso="x32/" + caminho)


def iguais_a_mesa(prefixos=None):
    e_sim, e_obs = sim.estado(), obs.estado()
    erradas = [c for c in e_sim if (prefixos is None or any(c.startswith(p) for p in prefixos))
               and not cat.iguais(c, e_sim[c], e_obs.get(c))]
    return erradas


t0 = time.monotonic()
obs.comecar()
conferir("baseline completo", obs.aguardar_baseline(15.0), obs.status()["baseline"])
print("     (baseline de {} parametros em {:.2f} s)".format(len(cat), time.monotonic() - t0))
conferir("conectado e nao stale", obs.conectado and not obs.stale)
conferir("estado igual ao da mesa simulada", iguais_a_mesa() == [], iguais_a_mesa()[:5])
conferir("x32.connection.up", len(ev("x32.connection.up")) == 1)
bl = ev("x32.baseline.completed")
conferir("x32.baseline.completed com contagem", len(bl) == 1 and bl[0]["payload"]["parametros"] == len(cat)
         and bl[0]["payload"]["faltando"] == 0, bl[0]["payload"] if bl else None)
snaps = reg.snapshots("x32-local")
conferir("snapshot 'baseline' salvo", len(snaps) == 1 and snaps[0]["motivo"] == "baseline", snaps)
snap = reg.snapshot(snaps[0]["snapshot_id"]) if snaps else None
conferir("snapshot tem o estado inteiro", snap is not None and len(snap["estado"]) == len(cat)
         and snap["estado"]["ch/17/config/name"] == "Pastor")
conferir("baseline nao gerou x32.parameter.changed", len(ev("x32.parameter.changed")) == 0)
v, rev, idade = obs.valor("ch/01/mix/fader")
conferir("valor -> (valor, revisao, idade)", abs(v - 0.75) < 0.001 and rev == 1 and 0 <= idade < obs.stale_s + 8,
         (v, rev, idade))
conferir("estado(prefixo)", set(obs.estado("dca/1")) == {"dca/1/on", "dca/1/fader", "dca/1/config/name"})
st = obs.status()
conferir("status com campos", all(k in st for k in ("conectado", "stale", "idade_ms", "ultimo_heartbeat", "pacotes",
                                                       "invalidos", "revisao", "cobertura", "taxa")), st.keys())

# alteracao externa
alvo = "ch/05/mix/03/level"
sim.mexer_na_superficie(alvo, 0.4)
esperar(lambda: mudancas(alvo), 2.0)
mm = mudancas(alvo)
conferir("alteracao externa vira x32.parameter.changed", len(mm) == 1, len(mm))
if mm:
    e = mm[0]
    conferir("origem externa_origem_indeterminada, observed, sem actor_id",
             e["origin"] == "externa_origem_indeterminada" and e["quality"] == "observed" and e["actor_id"] is None, e)
    conferir("old/new/unit", abs(e["old"] - quantizar_fader(0.6 if e["old"] > 0.3 else 0.0)) < 0.01
             and abs(e["new"] - quantizar_fader(0.4)) < 1e-6 and e["unit"] == "osc_normalized", (e["old"], e["new"]))
conferir("revisao do parametro subiu", obs.valor(alvo)[1] == 2)
antes = obs.snapshot_atual()

# troca de cena com notificacao perdida
r = sim.trocar_cena(3)
esperar(lambda: all(cat.iguais(c, sim.valor(c), obs.valor(c)[0]) for c in r["silenciosos"]), 4.0)
cena = ev("x32.scene.changed")
conferir("x32.scene.changed", len(cena) == 1 and cena[0]["new"] == 3, [x.get("new") for x in cena])
conferir("parametros silenciosos achados pela reconciliacao",
         all(cat.iguais(c, sim.valor(c), obs.valor(c)[0]) for c in r["silenciosos"]), r["silenciosos"])
ok_inferida, ok_intervalo = True, True
for c in r["silenciosos"]:
    mm = mudancas(c)
    if not mm or mm[-1]["origin"] != "inferida_reconciliacao" or mm[-1]["quality"] != "reconciled":
        ok_inferida = False
        continue
    iv = mm[-1]["payload"].get("intervalo")
    if not iv or len(iv) != 2 or ler_iso(iv[0]) > ler_iso(iv[1]):
        ok_intervalo = False
conferir("silenciosos: inferida_reconciliacao / reconciled", ok_inferida)
conferir("silenciosos: payload intervalo [ultima confirmacao, observado]", ok_intervalo)
notif = [mudancas(c)[-1]["origin"] for c in r["notificados"] if mudancas(c)]
conferir("notificados: chegaram como externa", notif.count("externa_origem_indeterminada") >= len(r["notificados"]) - 1,
         notif)
depois = obs.snapshot_atual()
d = obs.diff(antes, depois)
conferir("diff entre snapshots lista as mudancas da cena", {x["caminho"] for x in d} >=
         set(r["silenciosos"]) | {"-show/prepos/current"}, len(d))

# /node (texto)
import socket  # noqa: E402
_s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
_s.settimeout(2.0)
_s.sendto(osc.codificar("/node", "ch/01/mix"), ("127.0.0.1", sim.porta))
try:
    _r = osc.decodificar(_s.recvfrom(8192)[0])
except (OSError, osc.ErroOSC):
    _r = None
_s.close()
conferir("/node devolve o bloco em texto", _r is not None and _r.endereco == "node"
         and _r.args[0].startswith("/ch/01/mix ON"), _r)

# medidores
n_ev = len(ev("x32.parameter.changed"))
sim.enviar_medidores()
esperar(lambda: obs.status()["medidores"] > 0, 1.0)
conferir("medidores recebidos e decodificados", obs.status()["medidores"] > 0
         and len(obs.ultimos_medidores.get("/meters/1", [])) == 32)
time.sleep(0.1)
conferir("medidores nao viram evento de edicao", len(ev("x32.parameter.changed")) == n_ev
         and not reg.consultar(recurso="x32/meters*"))

# falhas: perda, duplicacao, reordenacao, lixo
print("     (injetando falhas por 1,5 s)")
sim.perda, sim.duplicar, sim.reordenar, sim.malformado = 0.15, 0.2, 0.2, 0.1
for i in range(10):
    sim.mexer_na_superficie("auxin/0{}/mix/pan".format(1 + i % 8), (i + 1) / 12.0)
    time.sleep(0.1)
time.sleep(0.5)
conferir("observador vivo durante as falhas", all(t.is_alive() for t in obs._threads))
sim.perda = sim.duplicar = sim.reordenar = sim.malformado = 0.0
time.sleep(0.3)
obs.reconciliar()
conferir("releitura completa respondida", obs.aguardar_reconciliacao(15.0))
conferir("depois das falhas o cache converge para a mesa", esperar(lambda: iguais_a_mesa() == [], 3.0),
         iguais_a_mesa()[:5])
conferir("pacotes invalidos contados", obs.status()["invalidos"] > 0, obs.status()["invalidos"])
esperar(lambda: ev("telemetry.packet.invalid"), 2.0)
inval = ev("telemetry.packet.invalid")
conferir("telemetry.packet.invalid agregado (poucos eventos)", 1 <= len(inval) <= 4, len(inval))
conferir("conectado apos as falhas", obs.conectado)

# desconexao -> stale -> gap -> reconexao -> snapshot
sim.mudo = True
t_mudo = time.time()
conferir("sem resposta vira stale", esperar(lambda: obs.stale and not obs.conectado, 4.0))
conferir("x32.connection.down", esperar(lambda: ev("x32.connection.down"), 1.0))
sim.definir("ch/20/mix/fader", 0.2)       # mexeram enquanto a Ponte estava cega
sim.mudo = False
conferir("reconectou e refez o baseline", obs.aguardar_baseline(15.0, minimo=2), obs.status()["baseline"])
gaps = [g for g in ev("telemetry.gap") if g["payload"].get("motivo") == "x32_sem_resposta"]
conferir("telemetry.gap com inicio = ultima resposta", len(gaps) == 1 and gaps[0]["payload"]["inicio"]
         and ler_iso(gaps[0]["payload"]["inicio"]) <= t_mudo + 0.3 and gaps[0]["payload"]["fim"], gaps)
conferir("snapshot de 'reconexao'", any(s["motivo"] == "reconexao" for s in reg.snapshots("x32-local")))
mm = mudancas("ch/20/mix/fader")
conferir("mudanca durante a queda vem como inferida_reconciliacao", mm and mm[-1]["origin"] == "inferida_reconciliacao"
         and len(mm[-1]["payload"]["intervalo"]) == 2, mm[-1]["origin"] if mm else None)
conferir("x32.connection.up de novo", len(ev("x32.connection.up")) == 2)

# roteamento mudou (alerta)
sim.mexer_na_superficie("config/routing/CARD/25-32", 7)
conferir("x32.routing.changed (alerta)", esperar(lambda: ev("x32.routing.changed"), 2.0))

# ---------------------------------------------------------------------------------
print("\n5. Guarda de escrita")
modo_atual = ["ensaio"]
guarda = GuardaDeEscrita(obs, cat, reg, allowlist=[], modo=lambda: modo_atual[0], relogio=relogio)
try:
    GuardaDeEscrita(obs, cat, reg)
    conferir("so uma guarda recebe a chave de escrita", False)
except PermissionError:
    conferir("so uma guarda recebe a chave de escrita", True)
try:
    obs.enviar("auxin/01/mix/on", 1)
    conferir("observador.enviar sem chave recusado", False)
except PermissionError:
    conferir("observador.enviar sem chave recusado", True)
_seq = [0]


def chave():
    _seq[0] += 1
    return "k{}".format(_seq[0])


def escritas(caminho=None):
    return [w for w in sim.escritas_recebidas if caminho is None or w["caminho"] == caminho]


r = guarda.comandar("auxin/01/mix/on", 1, "operador", "teste", chave())
conferir("allowlist vazia nega tudo", r["status"] == "negado" and escritas() == [], r)

for ruim in ("-show/*", "config/routing/*", "headamp/*", "ch/*/preamp/trim", "ch/*/config/name", "load", "*",
             "ch/01/mix/01/level", "ch/01/grp/dca"):
    try:
        guarda.definir_allowlist([{"caminho": ruim}])
        conferir("allowlist recusa " + ruim, False)
    except ErroEscrita:
        conferir("allowlist recusa " + ruim, True)
guarda.definir_allowlist([
    {"caminho": "auxin/0[1-4]/mix/on"},
    {"caminho": "auxin/0[1-4]/mix/fader", "min": 0.0, "max": 0.8, "passo_max": 0.3},
    {"caminho": "ch/0[1-8]/mix/fader", "min": 0.0, "max": 0.9, "passo_max": 0.1},
    {"caminho": "auxin/05/mix/on", "modos": ["ensaio", "ao_vivo"]},
    {"caminho": "auxin/06/mix/on", "modos": ["ensaio", "ao_vivo"], "homologado": True},
    {"caminho": "auxin/07/mix/on", "modos": ["manutencao"]},
])
for c, v in (("-show/prepos/current", 1), ("config/routing/CARD/1-8", 0), ("headamp/000/gain", 0.5),
             ("ch/01/preamp/trim", 0.5), ("ch/01/config/name", "X"), ("/load", 1)):
    r = guarda.comandar(c, v, "operador", "teste", chave())
    conferir("proibido mesmo na allowlist: " + c, r["status"] == "negado" and r["codigo"] == "proibido", r)
conferir("nada proibido chegou a mesa", escritas() == [], escritas())
conferir("proibido(): -action e userrout", proibido("/-action/goscene") and proibido("config/userrout/in/01"))

atual = obs.valor("ch/01/mix/fader")[0]
r = guarda.comandar("ch/01/mix/fader", 0.95, "operador", "teste", chave())
conferir("fora da faixa da regra negado", r["status"] == "negado" and r["codigo"] == "fora_da_faixa", r)
r = guarda.comandar("ch/01/mix/fader", min(0.9, atual + 0.2), "operador", "teste", chave())
conferir("passo maximo negado", r["status"] == "negado" and r["codigo"] == "passo_grande", r)
r = guarda.comandar("auxin/01/mix/on", "sim", "operador", "teste", chave())
conferir("tipo errado negado", r["status"] == "negado" and r["codigo"] == "valor_invalido", r)
r = guarda.comandar("auxin/01/mix/on", 1, "operador", "teste", None)
conferir("sem idempotency_key negado", r["status"] == "negado")
modo_atual[0] = "ao_vivo"
# sem homologacao (decisao da igreja, 13/12/2026): ao vivo vale o mesmo que o ensaio
r = guarda.comandar("auxin/05/mix/on", 1, "operador", "teste", chave())
conferir("ao_vivo sem homologado confirma", r["status"] == "confirmado", r)
r = guarda.comandar("auxin/07/mix/on", 1, "operador", "teste", chave())
conferir("ao_vivo fora dos modos da regra negado", r["status"] == "negado" and r["codigo"] == "modo", r)
r = guarda.comandar("auxin/06/mix/on", 1, "operador", "teste", chave())
conferir("ao_vivo com regra so de ensaio tambem confirma", r["status"] == "confirmado", r)
modo_atual[0] = "ensaio"
conferir("nenhum negado chegou a mesa", [w["caminho"] for w in escritas()] == ["auxin/05/mix/on", "auxin/06/mix/on"],
         [w["caminho"] for w in escritas()])

# ok com readback
k_ok = chave()
r = guarda.comandar("auxin/01/mix/on", 1, "operador", "desmutar o PC", k_ok)
conferir("comando confirmado com readback", r["status"] == "confirmado" and r["valor_lido"] == 1, r)
cid = r["correlation_id"]
ciclo = [e["type"] for e in reg.consultar(correlacao=cid, familias=["comando"])]
conferir("ciclo requested->authorized->sent->confirmed", ciclo == ["comando.requested", "comando.authorized",
                                                                    "comando.sent", "comando.confirmed"], ciclo)
mm = mudancas("auxin/01/mix/on")
conferir("x32.parameter.changed ponte_confirmada com correlation_id", mm and mm[-1]["origin"] == "ponte_confirmada"
         and mm[-1]["correlation_id"] == cid, mm[-1] if mm else None)
conferir("mesa simulada mudou", sim.valor("auxin/01/mix/on") == 1)
n_antes = len(escritas())
r2 = guarda.comandar("auxin/01/mix/on", 1, "operador", "desmutar o PC", k_ok)
conferir("idempotency_key repetida devolve o anterior sem reenviar", r2["status"] == "duplicado"
         and r2["original"] == "confirmado" and r2["correlation_id"] == cid and len(escritas()) == n_antes, r2)
r = guarda.comandar("auxin/01/mix/fader", quantizar_fader(0.5), "operador", "subir", chave())
conferir("fader confirma dentro da tolerancia de quantizacao", r["status"] == "confirmado", r)

# expected_revision
v, rev, _ = obs.valor("auxin/02/mix/on")
r = guarda.comandar("auxin/02/mix/on", 1, "operador", "teste", chave(), expected_revision=rev + 5)
conferir("expected_revision divergente: conflito sem enviar", r["status"] == "conflito"
         and r["codigo"] == "revisao_divergente" and not escritas("auxin/02/mix/on"), r)
r = guarda.comandar("auxin/02/mix/on", 1, "operador", "teste", chave(), expected_revision=rev)
conferir("expected_revision certa confirma", r["status"] == "confirmado", r)

# timeout sem retry
obs.consultar("auxin/02/mix/fader")
sim.descartar_respostas.add("auxin/02/mix/fader")
r = guarda.comandar("auxin/02/mix/fader", quantizar_fader(0.5), "operador", "teste", chave(), timeout_readback=0.3)
conferir("sem readback -> timeout", r["status"] == "timeout", r)
conferir("comando.timeout registrado", any(e["type"] == "comando.timeout"
                                           for e in reg.consultar(correlacao=r["correlation_id"])))
time.sleep(0.4)
conferir("sem retry cego (1 escrita so)", len(escritas("auxin/02/mix/fader")) == 1, len(escritas("auxin/02/mix/fader")))
sim.descartar_respostas.discard("auxin/02/mix/fader")
obs.reconciliar(1)
obs.aguardar_reconciliacao(3.0)

# conflito: alguem mexe logo depois do nosso SET
sim.gancho_set = lambda c, v: sim.mexer_na_superficie(c, 0) if c == "auxin/03/mix/on" else None
r = guarda.comandar("auxin/03/mix/on", 1, "operador", "teste", chave())
sim.gancho_set = None
conferir("outro valor na leitura -> conflito", r["status"] == "conflito" and r["valor_lido"] == 0, r)
conferir("comando.conflict registrado", any(e["type"] == "comando.conflict"
                                            for e in reg.consultar(correlacao=r["correlation_id"])))

# par estereo parcial
sim.descartar_respostas.add("auxin/04/mix/fader")
r = guarda.comandar_par([("auxin/03/mix/fader", quantizar_fader(0.55)), ("auxin/04/mix/fader", quantizar_fader(0.55))],
                        "operador", "par", chave(), timeout_readback=0.3)
sim.descartar_respostas.discard("auxin/04/mix/fader")
conferir("par estereo: so um confirmou -> parcial", r["status"] == "parcial"
         and r["itens"]["auxin/03/mix/fader"]["status"] == "confirmado", r)
conferir("comando.partial registrado", any(e["type"] == "comando.partial"
                                           for e in reg.consultar(correlacao=r["correlation_id"])))
obs.reconciliar(1)
obs.aguardar_reconciliacao(3.0)
r = guarda.comandar_par([("auxin/03/mix/fader", quantizar_fader(0.6)), ("auxin/04/mix/fader", quantizar_fader(0.6))],
                        "operador", "par", chave())
conferir("par estereo: os dois confirmam", r["status"] == "confirmado", r)

# lease: restaura quando intacto
base2 = sim.valor("ch/02/mix/fader")
l1 = guarda.adquirir_lease(["ch/02/mix/fader"], "auto1", ttl_s=60)
r = guarda.comandar("ch/02/mix/fader", quantizar_fader(base2 - 0.05), "auto1", "abaixar", chave())
conferir("lease: comando do dono confirma", r["status"] == "confirmado", r)
r = guarda.comandar("ch/02/mix/fader", quantizar_fader(base2 - 0.02), "outro", "teste", chave())
conferir("lease: outro dono negado", r["status"] == "negado" and r["codigo"] == "lease", r)
res = guarda.liberar_lease(l1)
conferir("liberar com valor intacto restaura", res["itens"]["ch/02/mix/fader"]["status"] == "restaurado"
         and cat.iguais("ch/02/mix/fader", sim.valor("ch/02/mix/fader"), base2), res)
conferir("comando.restored registrado", len(ev("comando.restored")) == 1)

# lease: humano mexe -> revoga -> nao restaura
base3 = sim.valor("ch/03/mix/fader")
l2 = guarda.adquirir_lease(["ch/03/mix/fader", "ch/04/mix/fader"], "auto2", ttl_s=60)
r = guarda.comandar("ch/03/mix/fader", quantizar_fader(base3 - 0.05), "auto2", "abaixar", chave())
conferir("lease 2: comando confirma", r["status"] == "confirmado", r)
sim.mexer_na_superficie("ch/03/mix/fader", 0.3)
conferir("alteracao externa revoga o lease", esperar(lambda: ev("comando.lease_revoked"), 2.0)
         and guarda.lease(l2)["revogado"])
r = guarda.comandar("ch/04/mix/fader", obs.valor("ch/04/mix/fader")[0], "auto2", "teste", chave())
conferir("dono com lease revogado fica bloqueado", r["status"] == "negado" and r["codigo"] == "lease", r)
res = guarda.liberar_lease(l2)
conferir("nao restaura o que o humano mexeu", res["itens"]["ch/03/mix/fader"]["status"] == "pulado"
         and cat.iguais("ch/03/mix/fader", sim.valor("ch/03/mix/fader"), 0.3), res)
conferir("parametro intocado do lease: sem_mudanca", res["itens"]["ch/04/mix/fader"]["status"] == "sem_mudanca", res)
conferir("comando.restore_skipped registrado", len(ev("comando.restore_skipped")) >= 1)

# stale: nega comando e nunca restaura as cegas
base5 = sim.valor("ch/05/mix/fader")
l3 = guarda.adquirir_lease(["ch/05/mix/fader"], "auto3", ttl_s=60)
r = guarda.comandar("ch/05/mix/fader", quantizar_fader(base5 - 0.05), "auto3", "abaixar", chave())
conferir("lease 3: comando confirma", r["status"] == "confirmado", r)
sim.mudo = True
esperar(lambda: obs.stale, 4.0)
n_esc = len(escritas())
r = guarda.comandar("auxin/01/mix/on", 0, "operador", "teste", chave())
conferir("observador stale nega", r["status"] == "negado" and r["codigo"] == "stale", r)
res = guarda.liberar_lease(l3)
conferir("stale: nao restaura as cegas", res["itens"]["ch/05/mix/fader"]["status"] == "pulado"
         and len(escritas()) == n_esc, res)
try:
    guarda.adquirir_lease(["ch/06/mix/fader"], "auto4")
    conferir("stale: lease recusado", False)
except ErroEscrita:
    conferir("stale: lease recusado", True)
sim.mudo = False
obs.aguardar_baseline(15.0, minimo=3)

# eventos de comando gravados
tipos = {e["type"] for e in reg.consultar(familias=["comando"], limite=50000)}
conferir("ciclo de vida completo na linha do tempo", {"comando.requested", "comando.denied", "comando.authorized",
         "comando.sent", "comando.confirmed", "comando.timeout", "comando.conflict", "comando.partial",
         "comando.lease_revoked", "comando.restored", "comando.restore_skipped"} <= tipos, sorted(tipos))
ext = [e for e in ev("x32.parameter.changed") if e["origin"] in ("externa_origem_indeterminada",
                                                                  "inferida_reconciliacao")]
conferir("nunca inventa actor_id em mudanca externa", all(e["actor_id"] is None for e in ext))

obs.parar()
sim.parar()
reg.parar()
shutil.rmtree(pasta, ignore_errors=True)
print("\n     tempo total: {:.1f} s".format(time.monotonic() - INICIO))
print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
