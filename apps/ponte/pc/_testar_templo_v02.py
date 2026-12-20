"""Testes do modelo do templo v0.2, do estado virtual, da geometria das
cabecas e da calibracao assistida. Sem luz real (simulacao):

    python _testar_templo_v02.py

Separa o que e SIMULADO (tudo aqui) da validacao fisica, que so acontece na
igreja (ver docs/TEMPLO-E-CALIBRACAO.md).
"""

import copy
import hashlib
import json
import os
import sys
import tempfile
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()
os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import adaptador_luz, calibracao, geometria_luz, luz_virtual, templo   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


ATUAL = json.load(open(os.path.join(AQUI, "modelos", "templo-paraiso.json"), encoding="utf-8"))

# O desenho de antes do mapa v3: sem endereco e com as cabecas em pares. O
# programa ainda aceita aparelhos que dividem um endereco, entao isto fica
# testado; o modelo que vai para a igreja e o ATUAL, conferido logo abaixo.
V02 = copy.deepcopy(ATUAL)
V02["vinculos"] = []
for _e in V02["equipamentos"]:
    _e.pop("vinculo", None)
    for _par, _lado, _ids in (("A", False, ("teto-1", "teto-6")), ("B", True, ("teto-2", "teto-3")), ("C", True, ("teto-4", "teto-5"))):
        if _e["id"] in _ids:
            _e["par"], _e["mesmo_lado_do_par"] = _par, _lado

print("\n== modelo da igreja (mapa DMX v3)")
_fim = {v["id"]: v["endereco"] for v in ATUAL["vinculos"]}
_onde = {e["nome"]: _fim.get(e.get("vinculo")) for e in ATUAL["equipamentos"] if e.get("vinculo")}
conferir("valido", templo.validar(ATUAL) == [], templo.validar(ATUAL))
conferir("cada luz com o endereco dela, nenhum repetido", len(_onde) == 19 and len(set(_onde.values())) == 19, _onde)
conferir("ninguem em par", not any(e.get("par") for e in ATUAL["equipamentos"]))
_est = luz_virtual.estado(ATUAL, {"teto-1": {"cor": "azul", "alvo": {"x": 3, "y": 2}}, "teto-6": {"cor": "vermelho"}})
conferir("T1 e T6 com cores diferentes: sem conflito", "alvo" in _est["teto-1"] and "alvo" not in _est["teto-6"], _est["teto-6"])
_q, _ = adaptador_luz.quadro(ATUAL, {118: 99, 198: 99}, {"teto-1": {"cor": "azul"}, "teto-6": {"cor": "vermelho"}})
conferir("e cada uma escreve so nos canais dela", (_q[119], _q[121], _q[199], _q[201]) == (0, 255, 255, 0), (_q[119], _q[121], _q[199], _q[201]))

print("\n== modelo com pares (antes do mapa v3)")
conferir("v0.2 passa no validar()", templo.validar(V02) == [], templo.validar(V02))
conferir("20 aparelhos (3 canhoes), nenhum vinculo inventado",
         len(V02["equipamentos"]) == 20 and V02["vinculos"] == [], len(V02["equipamentos"]))
P = {e["id"]: e for e in V02["equipamentos"]}
y_cortina = max(e["y"] for e in V02["equipamentos"] if e["id"].startswith("cortina"))
y_cab = [e["y"] for e in V02["equipamentos"] if e["id"].startswith("teto-")]
y_fix = [e["y"] for e in V02["equipamentos"] if e["id"].startswith("fixa-")]
y_can = [e["y"] for e in V02["equipamentos"] if e["id"].startswith("frente-")]
conferir("ordem do fundo para a plateia: cortina < cabecas < fixas < canhoes",
         y_cortina < min(y_cab) and max(y_cab) < min(y_fix) and max(y_fix) < min(y_can), (y_cortina, y_cab, y_fix, y_can))
conferir("3 canhoes suspensos sobre a plateia, apontados para o palco",
         len(y_can) == 3 and all(P[i]["z"] > 5 and P[i]["mira"]["y"] < 5.5 for i in ("frente-1", "frente-2", "frente-3")))
conferir("fixas miram o palco", all(P["fixa-%d" % n]["mira"]["y"] < P["fixa-%d" % n]["y"] for n in range(1, 7)))
conferir("Par A invertido, B e C no mesmo lado", P["teto-1"]["mesmo_lado_do_par"] is False and P["teto-6"]["mesmo_lado_do_par"] is False
         and all(P[i]["mesmo_lado_do_par"] for i in ("teto-2", "teto-3", "teto-4", "teto-5")))
est_a = luz_virtual.estado(V02, {"teto-1": {"alvo": {"x": P["teto-1"]["x"] + 1.5, "y": 2.0}}})
conferir("Par A: a outra cabeca vai para o lado oposto (espelho em x)",
         abs(est_a["teto-6"]["alvo"]["x"] - (P["teto-6"]["x"] - 1.5)) < 0.01 and abs(est_a["teto-6"]["alvo"]["y"] - 2.0) < 0.01, est_a["teto-6"])
est_b = luz_virtual.estado(V02, {"teto-2": {"alvo": {"x": P["teto-2"]["x"] + 1.5, "y": 2.0}}})
conferir("Par B: a outra cabeca vai para o mesmo lado", abs(est_b["teto-3"]["alvo"]["x"] - (P["teto-3"]["x"] + 1.5)) < 0.01)
conferir("pares preservados", {e["id"]: e["par"] for e in V02["equipamentos"] if e.get("par")} ==
         {"teto-1": "A", "teto-6": "A", "teto-2": "B", "teto-3": "B", "teto-4": "C", "teto-5": "C"})
av = templo.avisos(V02)
conferir("avisos: posicao estimada, sem endereco, sem calibracao validada",
         any("estimada" in a for a in av) and any("sem endereço" in a for a in av) and any("validada" in a for a in av), av)
seis = copy.deepcopy(V02)
for n in (4, 5, 6):
    seis["equipamentos"].append(dict(seis["equipamentos"][-1], id="frente-{}".format(n), nome="Canhão frontal {}".format(n), x=1.0 + n))
    next(g for g in seis["grupos"] if g["id"] == "frente")["membros"].append("frente-{}".format(n))
conferir("3 -> 6 canhoes continua valido (quantidade e dado, nao codigo)", templo.validar(seis) == [], templo.validar(seis))
quatro_dois = {g["id"]: len(g["membros"]) for g in V02["grupos"]}
conferir("fixas em grupos de 4 e 2", quatro_dois["fixas-a"] == 4 and quatro_dois["fixas-b"] == 2)
ruim = copy.deepcopy(V02)
ruim["vinculos"] = [{"id": "dmx-113", "adaptador": "dmx", "universo": 1, "endereco": 113}]
next(e for e in ruim["equipamentos"] if e["id"] == "teto-1")["vinculo"] = "dmx-113"
conferir("par com uma cabeca vinculada e a outra nao: problema", any("par A" in p for p in templo.validar(ruim)), templo.validar(ruim))
ruim["vistas"].append({"id": "x", "tipo": "3d-pesado"})
conferir("vista desconhecida apontada", any("vista x" in p for p in templo.validar(ruim)))
mov = copy.deepcopy(V02)
mov["movimentos"] = [{"id": "circ", "nome": "Círculo", "tipo": "circulo", "alvos": ["teto-par-a"], "centro": {"x": 7, "y": 2.5},
                      "raio_m": 1.5, "segundos": 8}]
conferir("movimento do modelo valida", templo.validar(mov) == [], templo.validar(mov))
mov["movimentos"][0]["alvos"] = ["fantasma"]
conferir("movimento com alvo que nao existe", any("movimento circ" in p for p in templo.validar(mov)))
conferir("limpar() preserva movimentos e campos extras", "movimentos" in templo.limpar(mov)
         and templo.limpar(mov)["equipamentos"][0].get("par") == "A")

print("\n== importar sem perder o que a igreja ja sabe")
pasta = tempfile.mkdtemp()
repo = templo.Repositorio(pasta, lambda: {"grupos_de_luz": {"teto": {"bases": [113, 129, 145], "pan": 0, "tilt": 1}}})
problemas, levados = repo.importar_mesclando(V02)
conferir("com o ativo provisorio, importa sem levar nada (ids diferentes, nada a casar)", problemas == [] and levados == [], levados)
atual = copy.deepcopy(V02)
atual["provisorio"] = False
atual["vinculos"] = [{"id": "dmx-129", "adaptador": "dmx", "universo": 1, "endereco": 129}]
for e in atual["equipamentos"]:
    if e["id"] in ("teto-2", "teto-3"):
        e["vinculo"] = "dmx-129"
        e["calibracao"] = {"modelo": "geometrico", "pan": {"zero": 100, "por_grau": 1}, "tilt": {"zero": 100, "por_grau": 1}, "estado": "medido"}
repo.salvar_rascunho(atual)
repo.ativar()
problemas, levados = repo.importar_mesclando(V02)
rasc = repo.rascunho()
t2 = next(e for e in rasc["equipamentos"] if e["id"] == "teto-2")
conferir("reimportar o desenho preserva vinculo e calibracao do ativo", t2.get("vinculo") == "dmx-129" and t2.get("calibracao")
         and any(v["id"] == "dmx-129" for v in rasc["vinculos"]) and problemas == [], (levados, problemas))
repo.descartar_rascunho()
conferir("importar nunca troca o ativo", repo.ativo()["versao"] == 1)
versao = repo.versoes()
repo.salvar_rascunho(V02)
repo.ativar()
conferir("ativar guarda a versao anterior (rollback possivel)", len(repo.versoes()) == len(versao) + 1)
repo.versao_para_rascunho(repo.versoes()[0])
conferir("versao anterior volta como rascunho", any(e.get("vinculo") == "dmx-129" for e in repo.rascunho()["equipamentos"]))

print("\n== pares e conflitos (estado virtual e quadro)")
m = copy.deepcopy(V02)
m["vinculos"] = [{"id": "dmx-113", "adaptador": "dmx", "universo": 1, "endereco": 113}]
for e in m["equipamentos"]:
    if e["par"] == "A" if "par" in e else False:
        e["vinculo"] = "dmx-113"
est = luz_virtual.estado(m, {"teto-1": {"alvo": {"x": 3, "y": 2}}})
conferir("mirar uma cabeca do par mostra os dois fachos", "alvo" in est["teto-1"] and "alvo" in est["teto-6"])
t1, t6 = next(e for e in m["equipamentos"] if e["id"] == "teto-1"), next(e for e in m["equipamentos"] if e["id"] == "teto-6")
conferir("o outro facho nao vai ao mesmo ponto (Par A invertido: lado oposto)", est["teto-6"]["alvo"] != est["teto-1"]["alvo"]
         and abs(est["teto-6"]["alvo"]["x"] - (t6["x"] - (3 - t1["x"]))) < 0.01, est["teto-6"])
conferir("e a tela avisa que nao converge", any("oposto" in a for a in est["teto-6"]["avisos"]))
try:
    luz_virtual.estado(m, {"teto-1": {"cor": "azul"}, "teto-6": {"cor": "vermelho"}})
    conferir("cores diferentes para o mesmo vinculo: recusado", False)
except luz_virtual.ErroConflito as erro:
    conferir("cores diferentes para o mesmo vinculo: recusado", "mesmo controle" in str(erro), erro)
try:
    luz_virtual.estado(V02, {"teto-2": {"pan": 100}, "teto-3": {"pan": 140}})
    conferir("par sem endereco (so o campo par) tambem nao aceita contradicao", False)
except luz_virtual.ErroConflito:
    conferir("par sem endereco (so o campo par) tambem nao aceita contradicao", True)
est = luz_virtual.estado(m, {"teto": {"pan": 120, "tilt": 110}})
conferir("o grupo inteiro com o mesmo valor nao e conflito", est["teto-1"]["pan"] == 120 and est["teto-6"]["pan"] == 120)
est = luz_virtual.estado(V02, {"fixas-a": {"pan": 120}})
conferir("fixa nao recebe pan/tilt", "pan" not in est["fixa-1"] and est["fixa-1"]["avisos"])
try:
    adaptador_luz.quadro(m, {}, {"teto-1": {"pan": 90}, "teto-6": {"pan": 150}})
    conferir("o quadro DMX tambem recusa contradicao", False)
except adaptador_luz.ErroAdaptador:
    conferir("o quadro DMX tambem recusa contradicao", True)
q, avisos = adaptador_luz.quadro(m, {113: 128, 115: 128, 118: 255}, {"teto-par-a": {"pan": 140, "tilt": 120}})
conferir("o par escreve UMA vez nos canais do vinculo", q[113] == 140 and q[115] == 120 and q[118] == 255
         and any("segue" in a for a in avisos), (q[113], q[115], avisos))
q, avisos = adaptador_luz.quadro(V02, {1: 77}, {"cortina": {"intensidade": 50}, "teto-par-b": {"pan": 100}})
conferir("sem vinculo nada e enviado (o quadro fica igual) e a tela sabe por que",
         q[1] == 77 and sum(q.values()) == 77 and any("sem endereço" in a for a in avisos), avisos[:2])
q, avisos = adaptador_luz.quadro(m, {}, {"teto-1": {"alvo": {"x": 6, "y": 2}}}, exigir_validada=True)
conferir("mira real sem calibracao validada fica no desenho", q[113] == 0 and any("validada" in a for a in avisos), avisos)

print("\n== cena salva lida pelo modelo (so desenho)")
m2 = copy.deepcopy(m)
m2["tipos_de_equipamento"].append({"id": "barra", "nome": "Barra", "categoria": "luz", "capacidades": ["rgb", "branco"], "canais": {"r": 0, "g": 1, "b": 2, "w": 3}})
m2["equipamentos"].append({"id": "barra-1", "tipo": "barra", "nome": "Barra 1", "x": 4, "y": 0.2, "z": 3, "vinculo": "dmx-17"})
m2["vinculos"].append({"id": "dmx-17", "adaptador": "dmx", "universo": 1, "endereco": 17})
conferir("modelo com barra e valido", templo.validar(m2) == [], templo.validar(m2))
lido = luz_virtual.estado_do_quadro(m2, {"17": 0, "18": 0, "19": 255, "20": 0, "113": 150, "115": 90})
conferir("barra azul lida como azul", lido["barra-1"].get("cor") == "#0000ff", lido["barra-1"])
conferir("cabeca le pan/tilt", lido["teto-1"].get("pan") == 150 and lido["teto-6"].get("tilt") == 90)
conferir("aparelho sem vinculo fica desconhecido (nada inventado)", lido["fixa-1"] == {"desconhecido": True})

print("\n== geometria das cabecas")
cab = {"x": 4.0, "y": 3.8, "z": 5.55}
real = {"modelo": "geometrico", "pan": {"zero": 128.0, "por_grau": 255 / 540.0}, "tilt": {"zero": 128.0, "por_grau": 255 / 270.0},
        "ramo_tilt": 1, "referencia": {"pan": 128, "tilt": 150}}
marcas = [(2.0, 1.0), (7.0, 2.5), (5.0, 4.5), (9.0, 1.5), (3.0, 3.0)]
pontos = []
for x, y in marcas:
    pan, tilt = geometria_luz.alvo_para_pan_tilt(cab, real, x, y)
    pontos.append({"x": x, "y": y, "pan": pan, "tilt": tilt})
cal = geometria_luz.ajustar(cab, pontos[:4])
conferir("ajuste recupera a escala dos pontos", abs(cal["pan"]["por_grau"] - real["pan"]["por_grau"]) < 0.02
         and abs(cal["tilt"]["por_grau"] - real["tilt"]["por_grau"]) < 0.03, cal)
pan, tilt = geometria_luz.alvo_para_pan_tilt(cab, cal, 3.0, 3.0)
conferir("ponto que nao foi usado no ajuste cai certo (+-1 unidade)", abs(pan - pontos[4]["pan"]) <= 1 and abs(tilt - pontos[4]["tilt"]) <= 1)
volta = geometria_luz.pan_tilt_para_alvo(cab, cal, pontos[1]["pan"], pontos[1]["tilt"])
conferir("ida e volta: pan/tilt -> ponto no chao", abs(volta["x"] - 7.0) < 0.15 and abs(volta["y"] - 2.5) < 0.15, volta)
conferir("com 2 pontos e escala livre: 'sem conferencia'", geometria_luz.ajustar(cab, pontos[:2])["sem_conferencia"])
fixa = geometria_luz.ajustar(cab, pontos[:2], {"pan": 540 * 255 / 540.0 * 360 / 540, "tilt": 255 * 360 / 270.0})
conferir("com a volta medida, 2 pontos ja tem conferencia", not fixa["sem_conferencia"], fixa["erro_max"])
try:
    geometria_luz.alvo_para_pan_tilt(cab, cal, 3.0, 3.0, {"pan": [0, 10], "tilt": [0, 10]})
    conferir("fora da faixa segura: erro, nao valor cortado", False)
except geometria_luz.ErroGeometria:
    conferir("fora da faixa segura: erro, nao valor cortado", True)
cem = dict(cal, pan={"zero": cal["pan"]["zero"], "por_grau": 100 / 360.0})
p1, _ = geometria_luz.alvo_para_pan_tilt(cab, cem, 3.0, 3.0, {"pan": [64, 192], "tilt": [0, 255]})
conferir("com ~100 unidades por volta escolhe a volta do ramo medido, nunca atravessa", 64 <= p1 <= 192 and abs(p1 - cal["referencia"]["pan"]) <= 50, p1)
val = geometria_luz.validar_pontos(cab, cal, [pontos[4], pontos[2]])
conferir("validacao em pontos distintos passa dentro da tolerancia", val["ok"], val)
torto = [dict(p, x=p["x"] + 2) for p in (pontos[4], pontos[2])]
conferir("validacao com o facho longe da marca falha", not geometria_luz.validar_pontos(cab, cal, torto)["ok"])
conferir("estados de confianca", geometria_luz.estado(None) == "estimado" and geometria_luz.estado({"pan": [1, 2, 3]}) == "medido"
         and geometria_luz.estado({"estado": "validado"}) == "validado")
avis = calibracao.avisos_dos_pontos([{"pan": 204, "tilt": 150}, {"pan": 60, "tilt": 151}])
conferir("pans muito distantes: 'provavelmente voltas diferentes'", avis and "voltas" in avis[0], avis)

print("\n== sessao de calibracao (simulada, sem rede)")
relogio = {"t": 1000.0}
escritos = []
estado_culto = {"bloqueio": None}
quadro_cena = {113: 128, 114: 128, 115: 255, 116: 110, 49: 92, 1: 230}
dependencias = {
    "aplicar": lambda c: escritos.append(dict(c)),
    "quadro_atual": lambda: dict(quadro_cena),
    "parar_movimento": lambda: escritos.append("parou-movimento"),
    "bloqueio": lambda: estado_culto["bloqueio"],
    "origem": lambda: "simulado",
    "enderecos": lambda: [{"endereco": 113, "pan": 0, "tilt": 1}, {"endereco": 129, "pan": 0, "tilt": 1}],
    "anotar": lambda *a: None,
}
s = calibracao.Sessao(dependencias, agora=lambda: relogio["t"], dormir=lambda x: time.sleep(10))
try:
    s.iniciar({"salao_vazio": True})
    conferir("abrir sem as tres confirmacoes: recusado", False)
except calibracao.ErroCalibracao as erro:
    conferir("abrir sem as tres confirmacoes: recusado", "emissor" in str(erro), erro)
OK3 = {"salao_vazio": True, "emissor_unico": True, "fora_do_culto": True}
estado_culto["bloqueio"] = "o culto está em andamento"
try:
    s.iniciar(OK3)
    conferir("com culto em andamento: recusado, sem passar por cima", False)
except calibracao.ErroCalibracao:
    conferir("com culto em andamento: recusado, sem passar por cima", True)
estado_culto["bloqueio"] = None
r = s.iniciar(OK3)
conferir("abre, para o movimento automatico e le a posicao da cena", r["ativa"] and "parou-movimento" in escritos
         and r["posicoes"]["113"] == {"pan": 128, "tilt": 128})
escritos.clear()
s.mover(113, 5, -3, id_comando="c1")
s.mover(113, 5, -3, id_comando="c1")
conferir("mesmo id de comando nao repete", len(escritos) == 1 and s.retrato()["posicoes"]["113"] == {"pan": 133, "tilt": 125})
conferir("escreve SO pan e tilt do endereco (obturador e cor intocados)", set(escritos[0]) == {113, 114}, escritos[0])
try:
    s.mover(113, 40, 0)
    conferir("passo grande recusado", False)
except calibracao.ErroCalibracao:
    conferir("passo grande recusado", True)
for n in range(10):
    s.mover(113, 10, 0, id_comando="x{}".format(n))
conferir("nao passa da cerca conservadora", s.retrato()["posicoes"]["113"]["pan"] == calibracao.CERCA_PADRAO["pan"][1])
s.ir_para(129, 140, 120, id_comando="r1")
s.esperar()
conferir("ir para: rampa ate o ponto", s.retrato()["posicoes"]["129"] == {"pan": 140, "tilt": 120}, s.retrato()["posicoes"]["129"])
passos = [e for e in escritos if isinstance(e, dict) and 129 in e]
conferir("rampa em passos pequenos", len(passos) >= 3 and all(abs(a[129] - b[129]) <= 2 for a, b in zip(passos, passos[1:])))
s.balancar(113)
s.esperar()
conferir("balancar volta ao centro", s.retrato()["posicoes"]["113"]["tilt"] == 125)
escritos.clear()
s.terminar("teste")
# 19/12: pan/tilt mexidos que nao estavam na cena voltam a 0 (canal fora do quadro = 0)
conferir("terminar devolve o quadro de antes", escritos and {k: v for k, v in escritos[-1].items() if k in quadro_cena} == quadro_cena
         and all(v == 0 for k, v in escritos[-1].items() if k not in quadro_cena), escritos[-1:])
conferir("fechada nao aceita comando", not s.ativa())
s.iniciar(OK3)
escritos.clear()
relogio["t"] += calibracao.SEM_BATIMENTO_S + 1
s.vigiar()
conferir("sem batimento da tela: fecha sozinha e devolve a cena", not s.ativa() and escritos[-1] == quadro_cena
         and "responder" in s.ultimo_motivo)
s.iniciar(OK3)
for _ in range(int(calibracao.PRAZO_S / 10) + 2):
    relogio["t"] += 10
    s.batimento()
s.vigiar()
conferir("fim do prazo: fecha e devolve", not s.ativa() and "prazo" in s.ultimo_motivo)
s.iniciar(OK3)
estado_culto["bloqueio"] = "há gravação ou transmissão no ar"
s.vigiar()
conferir("comecou a gravar/culto: fecha e devolve", not s.ativa())
estado_culto["bloqueio"] = None
falhar = {"sim": False}


def aplicar_com_falha(c):
    if falhar["sim"] and len(c) == 2:
        raise OSError("rede caiu")
    escritos.append(dict(c))


dependencias["aplicar"] = aplicar_com_falha
s2 = calibracao.Sessao(dependencias, agora=lambda: relogio["t"], dormir=lambda x: time.sleep(10))
s2.iniciar(OK3)
falhar["sim"] = True
try:
    s2.mover(113, 1, 0)
    conferir("erro de envio fecha e tenta devolver", False)
except calibracao.ErroCalibracao:
    conferir("erro de envio fecha e tenta devolver", not s2.ativa() and escritos[-1] == quadro_cena)

print("\n== medicoes -> rascunho")
med = calibracao.Medicoes(os.path.join(tempfile.mkdtemp(), "calibracao.json"))
med.registrar("par", {"endereco": 113, "cabecas": ["teto-1", "teto-6"], "mesmo_lado": True}, "real")
try:
    med.registrar("par", {"endereco": 129, "cabecas": ["teto-6", "teto-2"]}, "real")
    conferir("cabeca ja usada em outro endereco: recusado", False)
except calibracao.ErroCalibracao:
    conferir("cabeca ja usada em outro endereco: recusado", True)
med.registrar("volta", {"endereco": 113, "eixo": "pan", "sem_volta_ate": 192}, "real")
c1 = next(e for e in V02["equipamentos"] if e["id"] == "teto-1")
for x, y in marcas[:4]:
    pan, tilt = geometria_luz.alvo_para_pan_tilt(c1, dict(real, referencia={"pan": 128, "tilt": 150}), x, y)
    med.registrar("ponto", {"cabeca": "teto-1", "endereco": 113, "x": x, "y": y, "pan": pan, "tilt": tilt, "marca": "m{}{}".format(x, y)}, "real")
med.registrar("marca", {"id": "centro", "nome": "Centro", "x": 7, "y": 2.5, "medida": False}, "manual")
cfg = [{"endereco": 113, "pan": 0, "tilt": 1}, {"endereco": 129, "pan": 0, "tilt": 1}, {"endereco": 145, "pan": 0, "tilt": 1}]
novo, rel = calibracao.aplicar_no_modelo(V02, med.ler(), cfg)
t1 = next(e for e in novo["equipamentos"] if e["id"] == "teto-1")
t6 = next(e for e in novo["equipamentos"] if e["id"] == "teto-6")
conferir("par vira UM vinculo para as duas cabecas", t1["vinculo"] == t6["vinculo"] == "dmx-113"
         and [v["endereco"] for v in novo["vinculos"]] == [113], novo["vinculos"])
conferir("enderecos nao associados ficam sem vinculo", all(not e.get("vinculo") for e in novo["equipamentos"] if e["id"] not in ("teto-1", "teto-6")))
conferir("calibracao com 4 pontos reais: 'medido' (ainda nao validado)", t1["calibracao"]["estado"] == "medido", t1["calibracao"].get("estado"))
conferir("posicao estimada vira aviso na calibracao", any("estimada" in a for a in t1["calibracao"].get("avisos", [])))
conferir("rascunho com a calibracao continua valido", templo.validar(novo) == [], templo.validar(novo))
conferir("marca vira elemento no chao", any(el["id"] == "marca-centro" for el in novo["elementos"]))
for x, y in marcas[4:] + [(6.0, 1.0)]:
    pan, tilt = geometria_luz.alvo_para_pan_tilt(c1, real, x, y)
    med.registrar("validacao", {"cabeca": "teto-1", "endereco": 113, "x": x, "y": y, "pan": pan, "tilt": tilt, "marca": "v{}{}".format(x, y)}, "real")
novo, _ = calibracao.aplicar_no_modelo(V02, med.ler(), cfg)
t1 = next(e for e in novo["equipamentos"] if e["id"] == "teto-1")
conferir("2 pontos de validacao reais dentro da tolerancia: 'validado'", t1["calibracao"]["estado"] == "validado", t1["calibracao"].get("validacao"))
med2 = calibracao.Medicoes(os.path.join(tempfile.mkdtemp(), "c.json"))
med2.importar(med.ler())
for p in med2.ler()["pontos"]["teto-1"]:
    p["origem"] = "simulado"
med2.importar(dict(med2.ler(), pontos={"teto-1": [dict(p, origem="simulado") for p in med.ler()["pontos"]["teto-1"]]}))
novo, _ = calibracao.aplicar_no_modelo(V02, med2.ler(), cfg)
conferir("dado simulado nunca vira 'validado'", next(e for e in novo["equipamentos"] if e["id"] == "teto-1")["calibracao"]["estado"] == "simulado")
novo, rel = calibracao.aplicar_no_modelo(V02, dict(med.ler(), pares={"999": {"cabecas": ["teto-2"]}}), cfg)
conferir("endereco fora do config nunca vira vinculo", not any(v["endereco"] == 999 for v in novo["vinculos"]) and any("999" in r for r in rel))

print("\n== rotas (Flask, luz simulada)")
import app as ponte   # noqa: E402
from ponte import simulados   # noqa: E402

ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = simulados.ObsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = simulados.HolyricsSimulado()
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
ponte._templo = templo.Repositorio(tempfile.mkdtemp(), lambda: ponte._config)
ponte.CAMINHO_MEDICOES = os.path.join(tempfile.mkdtemp(), "calibracao.json")
ponte._calibracao["sessao"] = None
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
looks = os.path.join(ponte.RAIZ, "looks_salvas.yaml")
hash_antes = hashlib.sha256(open(looks, "rb").read()).hexdigest() if os.path.exists(looks) else None

r = cli.post("/api/templo/importar", json={"modelo": V02}, headers=H).get_json()
conferir("importar o v0.2 pela rota: rascunho valido", r.get("ok") and r["problemas"] == [], r)
conferir("o ativo continua o de antes", ponte._templo.ativo().get("id") != "templo-paraiso")
r = cli.get("/api/templo").get_json()
conferir("GET /api/templo traz avisos e o estado da calibracao", r.get("avisos") and r.get("calibrando") is False)
r = cli.post("/api/templo/virtual", json={"intencoes": {"teto-2": {"cor": "azul"}, "teto-3": {"cor": "verde"}}}, headers=H)
conferir("rota virtual recusa contradicao com 409", r.status_code == 409 and r.get_json().get("conflito"))
r = cli.post("/api/templo/virtual", json={"intencoes": {"teto-par-b": {"alvo": {"x": 5, "y": 2}}}}, headers=H).get_json()
conferir("rota virtual devolve os dois fachos do par", "alvo" in r["estado"]["teto-2"] and "alvo" in r["estado"]["teto-3"])
ponte._acao_do_painel({"tipo": "cena_luz", "cena": "louvor"}, "local")
r = cli.get("/api/templo/cena/louvor").get_json()
conferir("cena salva lida pelo modelo (so leitura)", r.get("cena") == "louvor" and isinstance(r.get("estado"), dict))
ponte._estado_do_culto.ir("culto")
r = cli.post("/api/calibracao/iniciar", json={"confirmacoes": OK3}, headers=H)
conferir("calibracao recusada com culto em andamento (sem opcao de passar por cima)", r.status_code == 409 and "culto" in r.get_json()["erro"])
ponte._estado_do_culto.ir("preparacao")
antes = dict(ponte._contexto["luzes"].retrato()["canais"])
r = cli.post("/api/calibracao/iniciar", json={"confirmacoes": OK3}, headers=H).get_json()
conferir("abre em simulacao, marcada como simulado", r.get("ativa") and r.get("origem") == "simulado", r)
base = ponte._enderecos_moveis()[0]["endereco"]
r = cli.post("/api/templo/estudio/real", json={"ligar": True, "confirmado": True}, headers=H)
conferir("com a calibracao aberta, o estudio nao manda nada (um emissor)", r.status_code == 409)
cli.post("/api/calibracao/mover", json={"endereco": base, "dpan": 4, "dtilt": 0, "id_comando": "a"}, headers=H)
agora = ponte._contexto["luzes"].retrato()["canais"]
_acende = {str(base + r) for r in (5, 6, 7, 8, 9)}      # 19/12: a cabeca em uso acende (obturador aberto, branco)
conferir("mexeu so no pan daquele endereco e acendeu so ela", int(agora.get(str(base), 0)) == int(antes.get(str(base), 128)) + 4
         and all(agora.get(k) == v for k, v in antes.items() if k not in {str(base), str(base + 1)} | _acende)
         and int(agora.get(str(base + 5), 0)) == 255 and not any(135 <= int(v) <= 239 for k, v in agora.items() if k in _acende), agora)
r = cli.post("/api/calibracao/registrar", json={"tipo": "ponto", "medida": {"cabeca": "teto-2", "endereco": base, "x": 6, "y": 2, "marca": "a",
                                                                            "pan": 1, "tilt": 1}}, headers=H).get_json()
p = r["medicoes"]["pontos"]["teto-2"][0]
conferir("ponto grava a posicao REAL da sessao (nao o numero mandado pela tela)", p["pan"] == int(antes.get(str(base), 128)) + 4
         and p["origem"] == "simulado", p)
cli.post("/api/calibracao/terminar", json={}, headers=H)
conferir("terminar pela rota devolve o quadro de antes", ponte._contexto["luzes"].retrato()["canais"] == antes)
r = cli.post("/api/calibracao/registrar", json={"tipo": "ponto", "medida": {"cabeca": "teto-2", "endereco": base, "x": 6, "y": 2}}, headers=H)
conferir("gravar ponto sem a calibracao aberta: recusado", r.status_code == 409)
r = cli.post("/api/calibracao/aplicar_rascunho", json={}, headers=H).get_json()
conferir("levar ao rascunho mantem o rascunho valido", r.get("ok") and r["problemas"] == [], r)
LONGE = {"REMOTE_ADDR": "192.168.0.50"}
r = cli.post("/api/calibracao/iniciar", json={"confirmacoes": OK3}, headers=H, environ_base=LONGE)
conferir("aparelho nao pareado nao calibra", r.status_code in (401, 403))
from ponte import acesso as _acesso_mod   # noqa: E402
for _perfil, _pode in (("acompanhar", False), ("supervisor", False), ("operador", True)):
    _token, _ = ponte._acesso.parear(ponte._acesso.gerar_codigo(_perfil), "Cel " + _perfil, "teste-cal-" + _perfil)
    cli.set_cookie(_acesso_mod.COOKIE, _token)
    r = cli.post("/api/calibracao/iniciar", json={"confirmacoes": OK3}, headers=H, environ_base=LONGE)
    conferir("celular " + _perfil + (" calibra" if _pode else " nao calibra"), (r.status_code == 200) == _pode, r.status_code)
    g = cli.get("/api/calibracao", environ_base=LONGE).get_json()
    conferir("celular " + _perfil + ": pode_mudar " + str(_pode), g.get("pode_mudar") is _pode)
    r = cli.post("/api/marcas-palco/batimento", json={}, headers=H, environ_base=LONGE)
    conferir("celular " + _perfil + ": calibracao simples " + ("liberada" if _pode else "barrada"), (r.status_code == 200) == _pode, r.status_code)
    r = cli.post("/api/calibracao/importar", json={"dados": {}}, headers=H, environ_base=LONGE)
    conferir("celular " + _perfil + ": importar continua so no PC", r.status_code == 403)
    cli.post("/api/calibracao/terminar", json={}, headers=H)
    cli.delete_cookie(_acesso_mod.COOKIE)
conferir("terminar a sessao do celular devolve o quadro de antes", ponte._contexto["luzes"].retrato()["canais"] == antes)
hash_depois = hashlib.sha256(open(looks, "rb").read()).hexdigest() if os.path.exists(looks) else None
conferir("cenas salvas intactas (mesmo hash)", hash_antes == hash_depois)

print("\n== ao vivo: a cena aberta na mesa vai para o palco")
corpo_mesa = {"base": "louvor", "ajustes": {"barra": {"cor": "#00ff00", "intensidade": 100}}, "intencoes": {}}
r = cli.post("/api/templo/estudio/ao-vivo", json=corpo_mesa, headers=H)
conferir("sem ligar o ao vivo: recusado", r.status_code == 409)
cli.post("/api/templo/estudio/real", json={"ligar": True, "confirmado": True}, headers=H)
r = cli.post("/api/templo/estudio/ao-vivo", json=corpo_mesa, headers=H)
no_palco = {int(c): int(v) for c, v in ponte._contexto["luzes"].retrato()["canais"].items()}
esperado, _, _ = ponte._quadro_da_mesa(corpo_mesa)
conferir("ligado: o palco recebe exatamente o quadro que o Salvar gravaria", r.status_code == 200
         and all(no_palco.get(c, 0) == v for c, v in esperado.items()), r.get_json())
conferir("a barra ficou verde no palco", all(not no_palco.get(b) and no_palco.get(b + 1) == 255 and not no_palco.get(b + 2) for b in (49, 59, 69, 79, 89, 99)), (no_palco.get(49), no_palco.get(50), no_palco.get(51)))
cli.post("/api/calibracao/iniciar", json={"confirmacoes": OK3}, headers=H)
r = cli.post("/api/templo/estudio/ao-vivo", json=corpo_mesa, headers=H)
conferir("com a calibracao aberta, o ao vivo nao manda (um emissor)", r.status_code == 409)
cli.post("/api/calibracao/terminar", json={}, headers=H)
cli.post("/api/templo/estudio/real", json={"ligar": False}, headers=H)

print("\n== o modelo da igreja chega sozinho como rascunho")
ponte._templo = templo.Repositorio(tempfile.mkdtemp(), lambda: ponte._config)
marca = os.path.join(ponte.DADOS, "templo", "_modelo_da_igreja.txt")
if os.path.exists(marca):
    os.remove(marca)
r = cli.get("/api/templo").get_json()
conferir("PC com o provisorio: o desenho da igreja aparece no rascunho", r["rascunho"].get("id") == "templo-paraiso" and r["tem_rascunho"], r["rascunho"].get("id"))
conferir("e nao vira ativo sozinho", r["ativo"].get("provisorio") and r["ativo"].get("id") == "templo")
cli.post("/api/templo/descartar", json={}, headers=H)
r = cli.get("/api/templo").get_json()
conferir("descartado, nao volta (a mesma versao do modelo)", not r["tem_rascunho"])
os.remove(marca)
outro = copy.deepcopy(V02)
outro["provisorio"] = False
ponte._templo.salvar_rascunho(outro)
ponte._templo.ativar()
r = cli.get("/api/templo").get_json()
conferir("com um modelo proprio ativo, nada e semeado", not r["tem_rascunho"])

r = cli.get("/api/templo/modelo-da-igreja")
conferir("o modelo da igreja vem com a Ponte (e entra na atualizacao)", r.status_code == 200 and r.get_json().get("id") == "templo-paraiso")
from ponte import versao as _versao   # noqa: E402
conferir("o arquivo do modelo esta na lista que os PCs baixam", _versao.e_do_projeto("modelos/templo-paraiso.json"))

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.stdout.flush()
os._exit(1 if FALHAS else 0)
