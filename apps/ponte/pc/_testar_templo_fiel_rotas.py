"""Rotas do templo fiel (/api/templo-fiel, /api/templo/publicado) com o app
inteiro em simulacao e uma luz falsa. A "cabeca de verdade" responde as setas
como uma pendurada em outro lugar do que o modelo diz.

    python _testar_templo_fiel_rotas.py
"""

import math
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import geometria_luz, mapa_luz, templo_fiel as tf   # noqa: E402
import app as ponte   # noqa: E402

FALHAS = []
H = {"X-Ponte-Operador": "1"}


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe and not condicao else ""))
    if not condicao:
        FALHAS.append(nome)


class LuzFalsa:
    def __init__(self):
        self.canais = {}

    def aplicar(self, canais):
        self.canais.update({int(c): int(v) for c, v in canais.items()})

    def retrato(self):
        return {"canais": dict(self.canais)}

    def __getattr__(self, nome):
        return lambda *a, **k: None


ponte._config["grupos_de_luz"] = mapa_luz.GRUPOS
ponte._contexto["luzes"] = LuzFalsa()
cli = ponte.app.test_client()
VERDADE = {"x": 2.8, "y": 2.9, "z": 6.1}
CAL = {"modelo": "geometrico", "pan": {"zero": 127.0, "por_grau": -255.0 / 540.0}, "tilt": {"zero": 100.0, "por_grau": 255.0 / 270.0}, "ramo_tilt": 1}


def alvo_real(m):
    phi, theta = geometria_luz._angulos(VERDADE, m["x"], m["y"], m.get("z") or 0)
    return int(round(CAL["pan"]["zero"] + CAL["pan"]["por_grau"] * phi)), int(round(CAL["tilt"]["zero"] + CAL["tilt"]["por_grau"] * theta))


def posicao():
    return cli.get("/api/templo-fiel").get_json()["sessao"]["posicoes"]["113"]


def mirar_com_setas(m):
    """O que a pessoa faz: setas ate o facho cair no X."""
    pan, tilt = alvo_real(m)
    for i in range(80):
        p = posicao()
        dp, dt = max(-10, min(10, pan - p["pan"])), max(-10, min(10, tilt - p["tilt"]))
        if not dp and not dt:
            return True
        cli.post("/api/templo-fiel/mover", json={"unidade": "1", "dpan": dp, "dtilt": dt, "id_comando": "s{}-{}".format(m["id"], i)}, headers=H)
    return False


print("1. Ler")
cli.get("/api/templo")          # semeia o modelo da igreja como rascunho, como no PC
j = cli.get("/api/templo-fiel").get_json()
conferir("seis cabeças, seis X e 2 de reserva", len(j["cabecas"]) == 6 and [m["id"] for m in j["marcas"]] == ["P1", "P2", "P3", "S1", "S2", "S3", "P4", "P5"], (len(j["cabecas"]), j["marcas"]))
conferir("todas faltam", {c["situacao"] for c in j["cabecas"]} == {"falta"})
conferir("cada cabeça sabe onde o modelo a põe", j["cabecas"][0]["no_modelo"]["x"] == 2.0, j["cabecas"][0]["no_modelo"])
conferir("fora do PC e sem parear: barrado", cli.get("/api/templo-fiel", environ_base={"REMOTE_ADDR": "192.168.0.77"}).status_code == 403)
conferir("sem a marca do operador: barrado", cli.post("/api/templo-fiel/iniciar", json={"confirmado": True}).status_code == 403)
conferir("a página nova responde em /calibrar", cli.get("/calibrar").status_code == 200 and cli.get("/calibrar-salao.js").status_code == 200)
conferir("a antiga continua em /calibrar/palco", cli.get("/calibrar/palco").status_code == 200)

print("\n2. Mirar os X")
conferir("sem confirmar não abre", cli.post("/api/templo-fiel/iniciar", json={}, headers=H).status_code == 409)
r = cli.post("/api/templo-fiel/iniciar", json={"confirmado": True}, headers=H)
conferir("abre a sessão", r.status_code == 200 and r.get_json()["sessao"]["ativa"], r.get_json())
conferir("levar perto sem X: pede para mirar antes", cli.post("/api/templo-fiel/perto", json={"unidade": "1", "marca": "S1"}, headers=H).status_code == 409)
marcas = {m["id"]: m for m in j["marcas"]}
for i, mid in enumerate(["P1", "P2", "P3", "S1", "S2"]):
    if i == 2:
        r = cli.post("/api/templo-fiel/perto", json={"unidade": "1", "marca": mid, "id_comando": "p" + mid}, headers=H)
        ponte._sessao_calibracao().esperar()
        p, a = posicao(), alvo_real(marcas[mid])
        conferir("com 2 X, levar perto chega perto do X seguinte", r.status_code == 200 and abs(p["pan"] - a[0]) + abs(p["tilt"] - a[1]) < 30, (p, a))
    conferir("setas até o " + mid, mirar_com_setas(marcas[mid]))
    r = cli.post("/api/templo-fiel/marcar", json={"unidade": "1", "marca": mid}, headers=H)
    conferir("marca o " + mid, r.status_code == 200, r.get_json())
c1 = next(c for c in r.get_json()["cabecas"] if c["id"] == "1")
conferir("5 X: a conta acha a cabeça", c1["posicao"] and math.hypot(c1["posicao"]["x"] - 2.8, c1["posicao"]["y"] - 2.9) < 0.5, c1["posicao"])
conferir("e diz que bate", c1["situacao"] == "bate" and c1["erro_m"] < 0.5, c1)
conferir("X digitado não existe: só a posição da luz", cli.post("/api/templo-fiel/marcar", json={"unidade": "1", "marca": "Z9"}, headers=H).status_code == 400)

print("\n3. O desenho e os movimentos usam a conta")
m = cli.get("/api/templo").get_json()["rascunho"]
t1 = next(e for e in m["equipamentos"] if e["id"] == "teto-1")
conferir("Mesa: a T1 onde a conta achou, medida", abs(t1["x"] - c1["posicao"]["x"]) < 1e-6 and t1["calibracao"]["estado"] == "medido", t1)
u1 = next(u for u in cli.get("/api/movimentos").get_json()["unidades"] if u["id"] == "1")
conferir("Movimentos: a T1 conta como calibrada", u1["calibrada"] is True)
pt, ok = ponte._marcas_palco().pan_tilt("1", 0.5, 0.5)
conferir("o centro do palco dos movimentos é o P1 de verdade", ok and abs(pt["pan"] - alvo_real(marcas["P1"])[0]) <= 2 and abs(pt["tilt"] - alvo_real(marcas["P1"])[1]) <= 2, (pt, alvo_real(marcas["P1"])))

print("\n4. O desenho bate?")
r = cli.post("/api/templo-fiel/conferir_ir", json={"marca": "S2", "id_comando": "c1"}, headers=H)
ponte._sessao_calibracao().esperar()
conferir("manda as calibradas para o X", r.status_code == 200 and posicao() == {"pan": tf.mirar(ponte._fiel.cabeca("1")["ajuste"], marcas["S2"]["x"], marcas["S2"]["y"])[0],
                                                                                  "tilt": tf.mirar(ponte._fiel.cabeca("1")["ajuste"], marcas["S2"]["x"], marcas["S2"]["y"])[1]}, posicao())
r = cli.post("/api/templo-fiel/conferir_guardar", json={"fora": []}, headers=H)
conferir("guardado: validada", next(c for c in r.get_json()["cabecas"] if c["id"] == "1")["validada"])
ativo = ponte._templo.ativo()
conferir("o envio real vê a T1 validada", next(e for e in ativo["equipamentos"] if e["id"] == "teto-1")["calibracao"]["estado"] == "validado")
cli.post("/api/templo-fiel/terminar", json={}, headers=H)

print("\n5. Medidas e o modelo guardado")
r = cli.post("/api/templo-fiel/medidas", json={"valores": {"salao_largura": "13,2"}}, headers=H)
j = r.get_json()
conferir("medida salva", r.status_code == 200 and {x["id"]: x for x in j["medidas"]}["salao_largura"]["medido"] and j["dimensoes"]["largura"] == 13.2, j.get("dimensoes"))
conferir("com rascunho do modelo pendente, fica nele (não ativa sozinho)", j["ativou"] is False and ponte._templo.base.rascunho()["dimensoes"]["largura"] == 13.2
         and ponte._templo.base.ativo()["dimensoes"]["largura"] != 13.2)
conferir("medida impossível: recusada", cli.post("/api/templo-fiel/medidas", json={"valores": {"salao_largura": "0,5"}}, headers=H).status_code == 409)
m = cli.get("/api/templo").get_json()["rascunho"]
r = cli.post("/api/templo/rascunho", json={"modelo": m}, headers=H)
cru = ponte._templo.base.rascunho()
t1 = next(e for e in cru["equipamentos"] if e["id"] == "teto-1")
conferir("salvar o modelo não grava a calibração por cima", r.status_code == 200 and "sobreposto" not in t1 and t1.get("posicao_estimada") is True
         and (t1.get("calibracao") or {}).get("estado") != "validado", t1)
conferir("nem as luzes do templo postas por cima", not any(e.get("tipo") == tf.TIPO_LUZ_TEMPLO for e in cru["equipamentos"]))

print("\n6. Publicado")
pub = cli.get("/api/templo/publicado").get_json()
conferir("formato ponte-templo/1", pub["formato"] == "ponte-templo/1" and pub["calibracao"]["cabecas"][0]["estado"] == "validado", pub["calibracao"]["cabecas"][0])
conferir("modelo com a T1 ajustada", next(e for e in pub["modelo"]["equipamentos"] if e["id"] == "teto-1")["posicao_estimada"] is False)

print("\n{} falha(s)".format(len(FALHAS)) if FALHAS else "\nTudo certo")
sys.stdout.flush()
os._exit(1 if FALHAS else 0)
