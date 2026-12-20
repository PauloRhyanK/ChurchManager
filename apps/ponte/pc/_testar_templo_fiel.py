"""Testes do templo fiel (calibracao pelo salao inteiro, medidas, formato
publicado). Sem luz real: a "cabeca de verdade" e simulada com posicao e
montagem diferentes do modelo, e pan/tilt inteiros (8 bits).

    python _testar_templo_fiel.py
"""

import json
import math
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import calibracao, geometria_luz, templo_fiel as tf, trajetos   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe and not condicao else ""))
    if not condicao:
        FALHAS.append(nome)


MODELO = json.load(open(os.path.join(AQUI, "modelos", "templo-paraiso.json"), encoding="utf-8"))
MARCAS = tf.marcas(MODELO)
POR_ID = {m["id"]: m for m in MARCAS}


class Verdade:
    """Uma cabeca como esta pendurada na igreja (o que o modelo nao sabe)."""

    def __init__(self, x, y, z, pan_zero, pan_g, tilt_zero, tilt_g):
        self.cab = {"x": x, "y": y, "z": z}
        self.cal = {"modelo": "geometrico", "pan": {"zero": pan_zero, "por_grau": pan_g},
                    "tilt": {"zero": tilt_zero, "por_grau": tilt_g}, "ramo_tilt": 1}

    def mira(self, p):
        """O pan/tilt inteiro que a pessoa acha com as setas para o X."""
        phi, theta = geometria_luz._angulos(self.cab, p["x"], p["y"], p.get("z") or 0)
        pan = self.cal["pan"]["zero"] + self.cal["pan"]["por_grau"] * phi
        tilt = self.cal["tilt"]["zero"] + self.cal["tilt"]["por_grau"] * theta
        return int(round(pan)), int(round(tilt))

    def onde(self, pan, tilt, z=0.0):
        return tf.ponto_no_plano(self.cab, self.cal, pan, tilt, z)


def pontos_de(verdade, ids, ruido=0.0):
    saida = []
    for i, mid in enumerate(ids):
        m = dict(POR_ID[mid])
        pan, tilt = verdade.mira(m)
        # o X na igreja fica uns cm de onde o modelo diz (fita no chao)
        m["x"] += ruido * (1 if i % 2 else -1)
        m["y"] += ruido * (1 if i % 3 else -1)
        saida.append(dict(m, marca=mid, pan=pan, tilt=tilt))
    return saida


print("1. Marcas no salão")
conferir("seis X: palco e corredor, e 2 de reserva no fundo do palco", [m["id"] for m in MARCAS] == ["P1", "P2", "P3", "S1", "S2", "S3", "P4", "P5"], [m["id"] for m in MARCAS])
conferir("as de reserva podem ser puladas", POR_ID["P4"].get("opcional") is True and POR_ID["P5"].get("opcional") is True)
conferir("P1 no centro do palco, na altura do palco", abs(POR_ID["P1"]["x"] - 7.0) < 0.01 and abs(POR_ID["P1"]["z"] - 0.6) < 0.01, POR_ID["P1"])
conferir("corredor entre os blocos de cadeiras", 6.2 < POR_ID["S1"]["x"] < 7.8 and POR_ID["S1"]["y"] > 7.5, POR_ID["S1"])
conferir("o do fundo pode ser pulado", POR_ID["S3"].get("opcional") is True)

print("\n2. Ajuste completo: a posição do modelo está errada")
modelo_t1 = {"x": 2.0, "y": 3.4, "z": 5.5}
# Na igreja: 0,8 m para a direita, 0,5 m para o fundo, 0,6 m mais alta, pan invertido e girado.
real = Verdade(2.8, 2.9, 6.1, 127.0, -255.0 / 540.0, 100.0, 255.0 / 270.0)
pts = pontos_de(real, ["P1", "P2", "P3", "S1", "S2"], ruido=0.04)
conferir("todos os X cabem na faixa segura", all(64 <= p["pan"] <= 192 and 64 <= p["tilt"] <= 192 for p in pts), [(p["pan"], p["tilt"]) for p in pts])
aj = tf.ajustar(modelo_t1, pts)
conferir("5 X: ajuste completo", aj["completo"] is True)
erro_pos = math.hypot(aj["x"] - 2.8, aj["y"] - 2.9)
conferir("acha onde a cabeça está (menos de 0,4 m)", erro_pos < 0.4, (aj["x"], aj["y"], aj["z"]))
conferir("acha a altura (menos de 0,7 m)", abs(aj["z"] - 6.1) < 0.7, aj["z"])
conferir("formato geométrico que o resto da Ponte já usa", aj["calibracao"]["modelo"] == "geometrico" and "pan" in aj["calibracao"])
conferir("erro em metros em cada X", len(aj["erros_m"]) == 5 and aj["erro_m"] is not None and aj["erro_m"] < 0.5, aj["erros_m"])
# O que importa: mandar a luz para pontos que NAO foram marcados, no salao inteiro.
piores = []
for x, y, z in [(4.0, 1.5, 0.6), (10.0, 3.0, 0.6), (3.0, 9.0, 0), (11.0, 10.0, 0), (7.0, 16.0, 0), (5.0, 12.0, 0)]:
    try:
        pan, tilt = tf.mirar(aj, x, y, z)
    except tf.ErroFiel:
        continue
    bate = real.onde(pan, tilt, z)
    piores.append(math.hypot(bate["x"] - x, bate["y"] - y))
conferir("no salão inteiro a luz cai perto do pedido (< 0,6 m)", piores and max(piores) < 0.6, [round(v, 2) for v in piores])

print("\n3. Poucos X")
aj3 = tf.ajustar(modelo_t1, pts[:3])
conferir("3 X: só ângulos, posição do modelo (para levar perto)", aj3["completo"] is False and aj3["x"] == 2.0, aj3)
falhou = False
try:
    tf.ajustar(modelo_t1, pts[:1])
except tf.ErroFiel:
    falhou = True
conferir("1 X não deixa calcular", falhou)
pan, tilt = tf.mirar(aj3, POR_ID["S1"]["x"], POR_ID["S1"]["y"])
bate = real.onde(pan, tilt)
conferir("levar perto com 3 X chega a menos de 2,5 m do X seguinte", math.hypot(bate["x"] - POR_ID["S1"]["x"], bate["y"] - POR_ID["S1"]["y"]) < 2.5,
         (bate, POR_ID["S1"]))

print("\n4. Situação de cada cabeça")
conferir("sem X: falta", tf.situacao({})["estado"] == "falta")
conferir("3 X: parcial", tf.situacao({"pontos": pts[:3], "ajuste": aj3})["estado"] == "parcial")
s = tf.situacao({"pontos": pts, "ajuste": aj})
conferir("5 X espalhados: bate", s["estado"] == "bate" and not s["validada"], s)
conferir("marcada como fora: longe", tf.situacao({"pontos": pts, "ajuste": aj, "fora": True})["estado"] == "longe")

print("\n5. O arquivo, a conferência e o modelo por cima")
pasta = tempfile.mkdtemp()
fiel = tf.Fiel(os.path.join(pasta, "templo", "fiel.json"))
for p in pts:
    fiel.marcar("1", POR_ID[p["marca"]] | {"x": p["x"], "y": p["y"]}, p["pan"], p["tilt"], modelo_t1)
c = fiel.cabeca("1")
conferir("grava 5 X e o ajuste", len(c["pontos"]) == 5 and c["ajuste"]["completo"])
fiel.marcar("1", POR_ID["P1"], pts[0]["pan"], pts[0]["tilt"], modelo_t1)
conferir("o mesmo X de novo troca, não duplica", len(fiel.cabeca("1")["pontos"]) == 5)
unidades = trajetos.unidades(__import__("ponte.mapa_luz", fromlist=["GRUPOS"]).GRUPOS)
luzes = [{"id": "T{}".format(i), "nome": "Luz {}".format(i)} for i in range(1, 9)]
m = tf.sobrepor(MODELO, fiel.d, unidades, luzes)
t1 = next(e for e in m["equipamentos"] if e["id"] == "teto-1")
conferir("a cabeça vai para onde a conta achou", abs(t1["x"] - fiel.cabeca("1")["ajuste"]["x"]) < 1e-6 and t1["posicao_estimada"] is False)
conferir("medida mas não conferida", t1["calibracao"]["estado"] == "medido")
conferir("o modelo original não muda", next(e for e in MODELO["equipamentos"] if e["id"] == "teto-1")["x"] == 2.0)
t2 = next(e for e in m["equipamentos"] if e["id"] == "teto-2")
conferir("a cabeça sem X continua estimada", "calibracao" not in t2 or geometria_luz.estado(t2.get("calibracao")) == "estimado")
fiel.conferir(fora=[])
m = tf.sobrepor(MODELO, fiel.d, unidades, luzes)
conferir("conferida: validada (pode mandar a luz real)", next(e for e in m["equipamentos"] if e["id"] == "teto-1")["calibracao"]["estado"] == "validado")
fiel.marcar("1", POR_ID["S3"], *real.mira(POR_ID["S3"]), modelo_t1)
conferir("um X novo pede conferir de novo", tf._estado(fiel.cabeca("1")) == "medido")
fiel.conferir(fora=["1"])
conferir("ficou fora: volta para refazer", tf.situacao(fiel.cabeca("1"))["estado"] == "longe" and tf._estado(fiel.cabeca("1")) == "medido")
releu = tf.Fiel(os.path.join(pasta, "templo", "fiel.json"))
conferir("o arquivo relê igual", releu.cabeca("1") == fiel.cabeca("1"))
lamp = [e for e in m["equipamentos"] if e.get("tipo") == tf.TIPO_LUZ_TEMPLO]
conferir("as 8 luzes do templo entram no modelo", sorted(e["luz_templo"] for e in lamp) == sorted(l["id"] for l in luzes), [e.get("luz_templo") for e in lamp])
conferir("no forro, dentro do salão", all(0 < e["x"] < 14 and 7 < e["y"] < 22 and e["z"] > 6 for e in lamp))
m2 = tf.sobrepor(m, fiel.d, unidades, luzes)
conferir("sem duplicar quando o modelo já tem", len([e for e in m2["equipamentos"] if e.get("tipo") == tf.TIPO_LUZ_TEMPLO]) == 8)
from ponte import templo as mod_templo   # noqa: E402
conferir("o modelo por cima continua válido", mod_templo.validar(m) == [], mod_templo.validar(m)[:3])
# /movimentos: o ponto do palco (0..1) vira metros e a conta geometrica
ger = tf.mirar(fiel.cabeca("1")["ajuste"], 7.0, 2.75, 0.6)
mar = trajetos.Marcas(os.path.join(pasta, "_marcas.json"))
mar.geometria = lambda u, x, y: {"pan": ger[0], "tilt": ger[1]} if u == "1" else None
pt, ok = mar.pan_tilt("1", 0.5, 0.5)
conferir("movimentos usam a conta do salão quando há", ok and pt == {"pan": float(ger[0]), "tilt": float(ger[1])} and mar.pronta("1"))
conferir("sem conta, continua a estimativa", mar.pan_tilt("2", 0.5, 0.5)[1] is False and not mar.pronta("2"))

print("\n6. Medidas")
med, chaves = tf.aplicar_medidas(MODELO, {"salao_largura": "12,80", "palco_largura": 11.6, "palco_altura": 0.6})
conferir("medidas novas no modelo", med["dimensoes"]["largura"] == 12.8 and chaves == ["palco_altura", "palco_largura", "salao_largura"], (med["dimensoes"], chaves))
palco = next(e for e in med["elementos"] if e["tipo"] == "palco")
conferir("palco com a largura medida, no mesmo centro relativo", palco["largura"] == 11.6 and abs(palco["x"] + 5.8 - 7.0 * 12.8 / 14) < 0.01, palco)
t6 = next(e for e in med["equipamentos"] if e["id"] == "teto-6")
conferir("o que é estimado acompanha na proporção", abs(t6["x"] - 12.0 * 12.8 / 14) < 0.01, t6["x"])
conferir("o modelo continua válido", mod_templo.validar(med) == [], mod_templo.validar(med)[:3])
falhou = False
try:
    tf.aplicar_medidas(MODELO, {"salao_largura": "1"})
except tf.ErroFiel:
    falhou = True
conferir("medida impossível é recusada", falhou)
fiel.marcar_medidas(chaves)
lista = tf.medidas_do_modelo(med, fiel.d)
conferir("a tela sabe o que foi medido", {x["id"]: x["medido"] for x in lista}["salao_largura"] and not {x["id"]: x["medido"] for x in lista}["salao_comprimento"])

print("\n7. Formato publicado (entrega 3)")
pub = tf.publicado(tf.sobrepor(MODELO, fiel.d, unidades, luzes), fiel.d, unidades)
conferir("formato, modelo e calibração", pub["formato"] == "ponte-templo/1" and set(pub) == {"formato", "modelo", "calibracao"})
conferir("cada cabeça com estado e erro", len(pub["calibracao"]["cabecas"]) == 6 and pub["calibracao"]["cabecas"][0]["marcas"] == 6, pub["calibracao"]["cabecas"][0])
conferir("é JSON simples", json.loads(json.dumps(pub)) == pub)

print("\n8. Sessão: conferir leva várias cabeças juntas")
canais = {}
s = calibracao.Sessao({"aplicar": canais.update, "quadro_atual": lambda: {}, "parar_movimento": lambda: None, "bloqueio": lambda: None,
                       "origem": lambda: "simulado", "enderecos": lambda: [{"endereco": 113, "pan": 0, "tilt": 2}, {"endereco": 129, "pan": 0, "tilt": 2}],
                       "anotar": lambda *a: None})
s.iniciar({c: True for c in calibracao.CONFIRMACOES}, tf.FAIXA)
s.ir_juntos({113: (140, 150), "129": (100, 200)})
s.esperar()
pos = s.retrato()["posicoes"]
conferir("as duas chegam (dentro da cerca)", pos["113"] == {"pan": 140, "tilt": 150} and pos["129"] == {"pan": 100, "tilt": 192}, pos)
s.terminar("teste")

print("\n{} falha(s)".format(len(FALHAS)) if FALHAS else "\nTudo certo")
sys.exit(1 if FALHAS else 0)
