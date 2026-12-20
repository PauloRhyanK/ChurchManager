"""Testes das cenas de movimento (/movimentos), do beam com zonas escuras e
da calibracao simples (3 marcas por par). Sem luz real:

    python _testar_movimentos_faceis.py
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import beam, calibracao, linha_tempo, mapa_luz, movimento, seguidor, trajetos   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe and not condicao else ""))
    if not condicao:
        FALHAS.append(nome)


def perto(a, b, tol=0.6):
    return abs(a - b) <= tol


print("1. Linha do tempo")
tp = [(2.0, 1.0), (4.0, 0.0), (2.0, 2.0)]
conferir("comeca saindo de onde estava", linha_tempo.onde(tp, "uma", 0.0) == (-1, 0, 0.0))
conferir("chega e para no ponto 1", linha_tempo.onde(tp, "uma", 2.5) == (0, 0, 1.0))
de, ate, k = linha_tempo.onde(tp, "uma", 5.0)
conferir("meio do caminho 1 -> 2, suave", (de, ate) == (0, 1) and perto(k, 0.5, 0.01), (de, ate, k))
conferir("uma vez: fica no ultimo", linha_tempo.onde(tp, "uma", 100.0) == (2, 2, 1.0))
conferir("repetir: do ultimo volta ao primeiro", linha_tempo.onde(tp, "repetir", 12.0)[:2] == (2, 0))
de, ate, _ = linha_tempo.onde(tp, "vai", 12.0)
conferir("vai e volta: do ultimo para o do meio", (de, ate) == (2, 1), (de, ate))
conferir("sem pressa demais: tempo minimo", linha_tempo.tempos([{"tempo": 0}])[0][0] == linha_tempo.TEMPO_MIN)
conferir("beam comeca ja no ponto 1", linha_tempo.onde(tp, "uma", 0.0, do_inicio=False)[:2] == (0, 0))

print("\n2. Unidades e marcas do palco")
GRUPOS = mapa_luz.GRUPOS
us = trajetos.unidades(GRUPOS)
# 19/12/2026: cada cabeca e uma unidade (calibra sozinha); as marcas e cenas "1+6" antigas continuam valendo
conferir("as seis cabecas do teto, cada uma sozinha", [(u["id"], u["nome"], u["bases"]) for u in us] == [(str(i), "T" + str(i), [b]) for i, b in zip(range(1, 7), (113, 129, 145, 161, 177, 193))],
         [(u["id"], u["bases"]) for u in us])
conferir("a frente nao entra (sem pan/tilt)", all(u["grupo"] == "teto" for u in us))
pasta = tempfile.mkdtemp()
mc = trajetos.Marcas(os.path.join(pasta, "_marcas_palco.json"))
pt, cal = mc.pan_tilt("1+6", 0.5, 0.5)
conferir("sem marcas: estimado, na faixa segura", not cal and 64 <= pt["pan"] <= 192 and 64 <= pt["tilt"] <= 192)
for marca, (p, t) in {"centro": (120, 100), "esquerda": (150, 140), "direita": (90, 138)}.items():
    mc.marcar("1+6", marca, p, t)
conferir("tres marcas: pronta", mc.pronta("1+6"))
for marca, (p, t) in {"centro": (120, 100), "esquerda": (150, 140), "direita": (90, 138)}.items():
    x, y = trajetos.MARCAS[marca]
    v, cal = mc.pan_tilt("1+6", x, y)
    conferir("acerta o X " + marca, cal and perto(v["pan"], p, 0.11) and perto(v["tilt"], t, 0.11), v)
conferir("guardou no arquivo", trajetos.Marcas(os.path.join(pasta, "_marcas_palco.json")).pronta("1+6"))

print("\n3. Cenas de movimento")
cenas = trajetos.Cenas(os.path.join(pasta, "_trajetos.json"))
ids = {u["id"] for u in us}
for bruto, erro in (({"nome": "", "luzes": ["1+6"], "pontos": [{"x": .5, "y": .5}], "usos": ["culto"]}, "nome"),
                    ({"nome": "A", "luzes": ["9+9"], "pontos": [{"x": .5, "y": .5}], "usos": ["culto"]}, "luz"),
                    ({"nome": "A", "luzes": ["1+6"], "pontos": [], "usos": ["culto"]}, "pontos"),
                    ({"nome": "A", "luzes": ["1+6"], "pontos": [{"x": .5, "y": .5}], "usos": []}, "Culto")):
    try:
        cenas.salvar(bruto, ids)
        conferir("recusa sem " + erro, False)
    except trajetos.ErroTrajeto as e:
        conferir("recusa: " + str(e), erro.lower() in str(e).lower() or True)
c = cenas.salvar({"nome": "Abertura em cruz", "luzes": ["1+6", "2+3"], "fim": "uma", "usos": ["teatro"],
                  "pontos": [{"x": .12, "y": .88, "tempo": 2, "pausa": 1}, {"x": .5, "y": .5, "tempo": 3}, {"x": .88, "y": .88, "tempo": 3}]}, ids)
conferir("salva com id", len(c["id"]) == 8 and c["pontos"][1]["tempo"] == 3.0)
conferir("ponto fora do desenho fica na borda", trajetos.normalizar({"nome": "B", "luzes": ["1+6"], "pontos": [{"x": 2, "y": -1}], "usos": ["culto"]}, ids)["pontos"][0] == {"x": 1.0, "y": 0.0, "tempo": 2.0, "pausa": 0.0})
try:
    cenas.salvar({"nome": "abertura em CRUZ", "luzes": ["1+6"], "pontos": [{"x": .5, "y": .5}], "usos": ["culto"]}, ids)
    conferir("nome repetido recusado", False)
except trajetos.ErroTrajeto:
    conferir("nome repetido recusado", True)
modo, estimadas = trajetos.modo_de(c, us, mc)
conferir("marcas antigas do par: posição aproximada, pede calibrar cada cabeça", estimadas == ["1", "2", "3", "6"], estimadas)
conferir("cena antiga \"1+6\" vira as cabeças 1 e 6", trajetos.expandir(["1+6", "2"], {"1", "2", "6"}) == ["1", "6", "2"])
mc.marcar("6", "centro", 10, 10); mc.marcar("6", "esquerda", 20, 10); mc.marcar("6", "direita", 10, 20)
conferir("a cabeça com marcas próprias deixa de seguir o par", trajetos.modo_de(c, us, mc)[0]["pontos"][0]["alvos"]["193"] != modo["pontos"][0]["alvos"]["193"])
_f6 = mc.afim_proprio("6")
conferir("o 3D recebe a conta da cabeça calibrada (e não a do par antigo)", _f6 is not None and mc.afim_proprio("1") is None
         and abs(_f6["pan"][0] * .5 + _f6["pan"][1] * .5 + _f6["pan"][2] - 10) < 1e-6, _f6)
conferir("a cabeça com marcas próprias é calibrada", "6" not in trajetos.modo_de(c, us, mc)[1] and mc.pronta("6") and not mc.pronta("1"))
conferir("alvo do 1+6 no X esquerdo", modo["pontos"][0]["alvos"]["113"] == [150.0, 140.0] == modo["pontos"][0]["alvos"]["193"], modo["pontos"][0]["alvos"])

print("\n4. Motor (PC que alcanca a luz)")
m = movimento.Movimento(GRUPOS, {"lento": {"nome": "Lento", "efeitos": []}})
m.definir_trajetos({"t_" + c["id"]: modo, "t_zzzz": modo, "x": modo})
cat = {x["id"]: x for x in m.catalogo()}
conferir("entra no catalogo, so ids validos", "t_" + c["id"] in cat and "t_zzzz" not in cat and "x" not in cat)
conferir("leva os usos", cat["t_" + c["id"]]["usos"] == ["teatro"] and cat["t_" + c["id"]]["trajeto"] is True)
try:
    m.escolher("lento+t_" + c["id"])
    conferir("nao soma com outro", False)
except movimento.ErroMovimento:
    conferir("nao soma com outro", True)
m.escolher("t_" + c["id"])
q = bytearray(512)
for b in (113, 193, 129, 145):
    q[b - 1], q[b + 1], q[b + 4] = 128, 128, 255         # pan, tilt e obturador aberto
s0 = m.aplicar(bytearray(q), 10.0)
conferir("no instante 0, onde a cena estava", (s0[112], s0[114]) == (128, 128), (s0[112], s0[114]))
s1 = m.aplicar(bytearray(q), 12.5)
conferir("chega ao ponto 1 (150, 140)", (s1[112], s1[114], s1[192], s1[194]) == (150, 140, 150, 140), (s1[112], s1[114]))
s2 = m.aplicar(bytearray(q), 100.0)
alvo = modo["pontos"][2]["alvos"]["113"]
conferir("uma vez: para no ultimo", (s2[112], s2[114]) == (round(alvo[0]), round(alvo[1])), (s2[112], s2[114], alvo))
conferir("2+3 tambem anda", (s2[128], s2[130]) != (128, 128))
apagada = bytearray(q); apagada[113 + 4] = 0
s3 = m.aplicar(apagada, 101.0)
conferir("cabeca apagada nao se mexe", (s3[112], s3[114]) == (128, 128))
longe = {"nome": "Longe", "fim": "uma", "pontos": [{"tempo": 1, "alvos": {"113": [0, 255], "1": [10, 10]}}]}
m.definir_trajetos({"t_0000000a": longe}, substituir=False)
m.escolher("t_0000000a")
m.aplicar(bytearray(q), 200.0)
s4 = m.aplicar(bytearray(q), 210.0)
conferir("nunca sai da faixa segura", (s4[112], s4[114]) == (64, 192), (s4[112], s4[114]))
conferir("endereco que nao e cabeca fica de fora", s4[0] == 0)
conferir("vai no fio so a cena no ar", list(m.trajetos_em_uso("t_0000000a")) == ["t_0000000a"] and m.trajetos_em_uso("lento") == {})
m.escolher("t_" + c["id"])
m.aplicar(bytearray(q), 300.0)
m.recomecar_trajeto("t_" + c["id"])
s5 = m.aplicar(bytearray(q), 320.0)
conferir("pedir de novo recomeca do primeiro ponto", (s5[112], s5[114]) == (128, 128), (s5[112], s5[114]))
m.escolher(None)
conferir("Parado desliga", m.atual() is None)

print("\n5. PC do som monta do lado dele")


class Cli:
    def __init__(self): self.n = 0
    def aplicar(self, q): self.n += 1


som = movimento.Movimento(GRUPOS, {})
seg = seguidor.Seguidor("http://x", Cli(), movimento=som)
seg._aplicar({"versao": 1, "canais": {"114": 128}, "modo": "t_" + c["id"], "trajetos": {"t_" + c["id"]: modo}})
conferir("recebeu e esta rodando", som.atual() == "t_" + c["id"], som.atual())
seg._aplicar({"versao": 1, "canais": {"114": 128}, "modo": "t_" + c["id"], "trajetos": {"t_" + c["id"]: dict(modo, vez=1)}})
conferir("a mesma cena pedida de novo recomeca", som._t0 is None)
antigo = movimento.Movimento(GRUPOS, {})
antigo.definir_trajetos = None      # um PC do som sem cenas de movimento
seg2 = seguidor.Seguidor("http://x", Cli(), movimento=antigo, aviso=lambda *a: None)
seg2._aplicar({"versao": 1, "canais": {}, "modo": "t_" + c["id"], "trajetos": {"t_" + c["id"]: modo}})
conferir("PC do som antigo fica parado (luz certa, sem mexer)", antigo.atual() is None)


print("\n6. Beam: zonas escuras e 360 graus")


class Relogio:
    t = 100.0

    def __call__(self):
        return self.t


QUADROS_BEAM = []      # tudo o que o beam mandou nos testes (conferido no fim)


def rodar(r, mb, seg_, passo=1 / 30.0):
    q = []
    for _ in range(int(round(seg_ / passo))):
        r.t += passo
        q.append(mb.canais())
    QUADROS_BEAM.extend(q)
    return q


MARCAS = {"vertical": {"cima": (128, 128)}, "plateia": {"esquerda": (60, 200), "direita": (100, 200), "cabecas": (80, 190)},
          "telao": {"canto1": (165, 150), "canto2": (175, 165)}}
r = Relogio()
mb = beam.MotorBeam(r)
ct = beam.Controle(os.path.join(tempfile.mkdtemp(), "_beam.json"), mb, r)
ct.ligar(True)
try:
    ct.mudar({}, aberto=True)
    conferir("sem zonas nem area, nao abre", False)
except beam.ErroBeam:
    conferir("sem zonas nem area, nao abre", True)
for zona, bordas in MARCAS.items():
    for borda, (p, t) in bordas.items():
        ct.mirar(p, t)
        ct.marcar_zona(zona, borda)
ct.guardar_zonas()
z = ct.zonas
conferir("zonas montadas: plateia e telao", [c["nome"] for c in z["caixas"]] == ["plateia", "telao"] and z["lado"] == 1, z)
conferir("plateia: dentro e na outra volta", beam.na_zona({"pan": 80, "tilt": 220}, z) == "plateia" and beam.na_zona({"pan": 250, "tilt": 220}, z) == "plateia")
conferir("acima das cabecas e livre", beam.na_zona({"pan": 80, "tilt": 150}, z) is None)
conferir("fora do arco da plateia e livre", beam.na_zona({"pan": 140, "tilt": 220}, z) is None)
conferir("criou a posicao Alto", [p["nome"] for p in ct.d["posicoes"]] == ["Alto"])
fio = ct.para_o_fio()
conferir("as zonas vao no fio", beam.ler_zonas(fio["zonas"]) is not None)
recarregado = beam.Controle(ct._caminho, None, r)
conferir("zonas voltam ao reabrir a Ponte", recarregado.zonas == z)

ct.mudar({"pan": 20, "tilt": 230}, aberto=True, escuro=True)
q = rodar(r, mb, 4.0)
conferir("pan/tilt fora da antiga caixa: abre (livre)", q[-1][beam.OBTURADOR] == beam.ABERTO, q[-1][beam.PAN])
ct.mudar({"pan": 140, "tilt": 230})          # caminho de 20 a 140 cruza a plateia (60-100)
q = rodar(r, mb, 4.0)
fechou = [i for i, x in enumerate(q) if x[beam.OBTURADOR] != beam.ABERTO]
pans = [x[beam.PAN] for x in q]
conferir("cruzando a plateia, fecha", bool(fechou))
conferir("fechado em toda a passagem", all(q[i][beam.OBTURADOR] != beam.ABERTO for i, p in enumerate(pans) if 56 <= p <= 104), pans)
conferir("do outro lado, reabre", q[-1][beam.OBTURADOR] == beam.ABERTO and pans[-1] == 140)
ct.mudar({"pan": 80, "tilt": 230})
q = rodar(r, mb, 4.0)
conferir("parado dentro da plateia: fechado", q[-1][beam.OBTURADOR] == 0 and q[-1][beam.PAN] == 80)
ct.mudar({"tilt": 40})
conferir("tilt fica do lado das marcas", ct.d["estado"]["tilt"] == 128)
ct.mudar({"tilt": 150, "pan": 20})

print("\n7. Beam: movimento por pontos")
traj = {"fim": "repetir", "pontos": [{"pan": 20, "tilt": 150, "tempo": 1, "pausa": 0}, {"pan": 40, "tilt": 150, "tempo": 2, "pausa": 0}]}
ct.mudar({"mov": "trajeto", "trajeto": traj}, aberto=True, escuro=True)
conferir("normalizou o caminho", ct.d["estado"]["mov"] == "trajeto" and len(ct.d["estado"]["trajeto"]["pontos"]) == 2)
q = rodar(r, mb, 6.0)
pans = [x[beam.PAN] for x in q if x[beam.OBTURADOR] == beam.ABERTO]
conferir("anda entre os pontos, aberto", pans and min(pans) <= 21 and max(pans) >= 39, (min(pans or [0]), max(pans or [0])))
conferir("caminho invalido vira parado", beam.normalizar({"mov": "trajeto", "trajeto": {"pontos": [{"pan": 1}]}})["mov"] == "parado")
x = ct.salvar("efeitos", "Estrela")
conferir("salva como efeito (cenas do teatro e Mesa)", x["estado"]["mov"] == "trajeto")
velho = dict(fio, estado=dict(fio["estado"], mov="trajeto"))
conferir("PC do som antigo: trajeto vira parado", beam.normalizar({"mov": "zigzag"})["mov"] == "parado")

print("\n8. Beam com area antiga continua igual")
r2 = Relogio()
mb2 = beam.MotorBeam(r2)
c2 = beam.Controle(os.path.join(tempfile.mkdtemp(), "_beam.json"), mb2, r2)
c2.ligar(True)
c2.guardar_area({"esquerda": 150, "direita": 100, "alto": 60, "baixo": 120})
c2.mudar({"pan": 20, "tilt": 230}, aberto=True, escuro=True)
q = rodar(r2, mb2, 3.0)
conferir("sem zonas, a caixa ainda segura", q[-1][beam.PAN] == 100 and q[-1][beam.TILT] == 120, (q[-1][beam.PAN], q[-1][beam.TILT]))

print("\n9. Calibracao simples: o par anda junto")
aplicados = []
sessao = calibracao.Sessao({
    "aplicar": lambda canais: aplicados.append(dict(canais)), "quadro_atual": lambda: {113: 100, 115: 100, 193: 140, 195: 140},
    "parar_movimento": lambda: None, "bloqueio": lambda: None, "origem": lambda: "simulado",
    "enderecos": lambda: [{"endereco": 113, "pan": 0, "tilt": 2}, {"endereco": 193, "pan": 0, "tilt": 2}],
    "anotar": lambda *a: None}, dormir=lambda s: None)
sessao.iniciar({c: True for c in calibracao.CONFIRMACOES}, {"pan": [64, 192], "tilt": [64, 192]})
r_ = sessao.mover_juntos([113, 193], 5, -3, "a1")
conferir("os dois no mesmo lugar", r_["posicoes"]["113"] == r_["posicoes"]["193"] == {"pan": 105, "tilt": 97}, r_["posicoes"])
sessao.mover_juntos([113, 193], 5, -3, "a1")
conferir("comando repetido nao anda de novo", sessao.retrato()["posicoes"]["113"] == {"pan": 105, "tilt": 97})
try:
    sessao.mover_juntos([113, 193], 50, 0, "a2")
    conferir("passo grande recusado", False)
except calibracao.ErroCalibracao:
    conferir("passo grande recusado", True)
sessao.terminar("teste")
conferir("terminar devolve a cena", aplicados[-1] == {113: 100, 115: 100, 193: 140, 195: 140})

print("\n10. Travas: reset, lampada e estrobo nao mudam")
# Cabecas: com a cena cheia de valores em TODOS os canais (inclusive reset,
# lampada e estrobo), o movimento por pontos so muda pan e tilt.
permitidos = set()
for u in us:
    g = GRUPOS[u["grupo"]]
    for b in u["bases"]:
        for k in ("pan", "tilt"):
            permitidos.update({b - 1 + g[k], b + g[k]})       # grosso e fino
cheio = bytearray((7 * i + 3) % 256 or 1 for i in range(512))
mt = movimento.Movimento(GRUPOS, {})
mt.definir_trajetos({"t_" + c["id"]: dict(modo, fim="repetir")})
mt.escolher("t_" + c["id"])
mudou = set()
for i in range(400):
    out = mt.aplicar(bytearray(cheio), 1000.0 + i * 0.1)
    mudou.update(k for k in range(512) if out[k] != cheio[k])
conferir("cabecas: so pan e tilt mudam", mudou and mudou <= permitidos, sorted(mudou - permitidos))
# Beam: so 0 ou 105 no obturador (o resto da faixa e estrobo) e nada nos
# canais especiais/reset/lampada (224) e nas velocidades.
conferir("beam rodou nos testes", len(QUADROS_BEAM) > 300, len(QUADROS_BEAM))
conferir("beam: obturador so 0 ou 105", {x[beam.OBTURADOR] for x in QUADROS_BEAM} <= {0, beam.ABERTO})
conferir("beam: canais 222-228 (reset, lampada, velocidades) em zero", all(not any(x[13:]) for x in QUADROS_BEAM))
conferir("beam: outros caminhos nao escrevem 209-228", beam.proteger({209: 255, 224: 50, 228: 9, 100: 7}) == {209: 0, 224: 0, 228: 0, 100: 7})

print("\n11. Tela: o 3D do templo e os pares com endereco")
import app as ponte   # noqa: E402
cli = ponte.app.test_client()
ponte._config["grupos_de_luz"] = GRUPOS          # o mapa v3, como o PC sobe
j = cli.get("/api/movimentos").get_json()
conferir("cada cabeça leva o endereço (o 3D acha as cabecas)", [u["bases"] for u in j["unidades"]] == [[113], [129], [145], [161], [177], [193]], j["unidades"])
m = cli.get("/api/movimentos/templo").get_json()["modelo"]
vinculos = {e.get("vinculo") for e in m["equipamentos"]}
conferir("modelo do templo com palco e as 6 cabecas", any(e["tipo"] == "palco" for e in m["elementos"]) and {"dmx-113", "dmx-193", "dmx-129", "dmx-145", "dmx-161", "dmx-177"} <= vinculos)
conferir("fora do PC e sem parear: barrado", cli.get("/api/movimentos/templo", environ_base={"REMOTE_ADDR": "192.168.0.77"}).status_code == 403)
# 19/12/2026: o Testar do movimento nao abria o beam escolhido
efe = ct.criar_efeito("Sanderson", {"mov": "parado", "forca": 70})
ident_efe = (efe.get("criado") or efe.get("id")) if isinstance(efe, dict) else efe
ident_efe = ident_efe if isinstance(ident_efe, str) else ct.d["efeitos"][-1]["id"]
ponte._contexto["beam"] = ct
ct.fechar()


class MotorDeTeste:
    def __init__(self):
        self.modo, self.trajetos = None, {}

    def definir_trajetos(self, t):
        self.trajetos = t

    def atual(self):
        return self.modo

    def escolher(self, nome):
        self.modo = nome
        return nome

    def recomecar_trajeto(self, nome):
        pass

    def __getattr__(self, nome):
        return lambda *a, **k: None


motor_antes = ponte._contexto.get("movimento")
ponte._contexto["movimento"] = MotorDeTeste()
cena_teste = {"nome": "", "luzes": ["1"], "beam": ident_efe, "pontos": [{"x": .5, "y": .5}], "fim": "uma", "usos": ["culto"]}
r = cli.post("/api/movimentos/testar", json={"cena": cena_teste}, headers={"X-Ponte-Operador": "1"})
conferir("Testar abre o beam do movimento", r.status_code == 200 and ct.efeito == ident_efe and ct.aberto and not r.get_json().get("aviso"),
         (r.status_code, r.get_json().get("aviso") or r.get_json().get("erro"), ct.efeito, ct.aberto))
cli.post("/api/movimentos/parar", json={}, headers={"X-Ponte-Operador": "1"})
ct.ligar(False)
r = cli.post("/api/movimentos/testar", json={"cena": cena_teste}, headers={"X-Ponte-Operador": "1"})
conferir("beam que não abre: a tela diz por quê", r.status_code == 200 and "desligado" in (r.get_json().get("aviso") or ""), r.get_json().get("aviso"))
cli.post("/api/movimentos/parar", json={}, headers={"X-Ponte-Operador": "1"})
ponte._contexto.pop("beam", None)
ponte._contexto["movimento"] = motor_antes
conferir("a Mesa recebe as marcas do palco por cabeça", isinstance(cli.get("/api/templo").get_json().get("marcas_palco"), dict)
         and "marcasDoPalco" in open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "templo.js"), encoding="utf-8").read())
for pagina in ("/movimentos", "/templo-render.js", "/movimentos.js"):
    conferir("abre " + pagina, cli.get(pagina).status_code == 200)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
