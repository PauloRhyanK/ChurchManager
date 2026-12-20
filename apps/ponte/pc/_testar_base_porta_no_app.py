"""A porta da Base ligada no app (Alicerce, passo B): modos, estado,
historico e desfazer. Sem equipamento:

    python _testar_base_porta_no_app.py
"""

import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())
os.environ.pop("PONTE_BASE", None)
os.environ.pop("PONTE_BASE_ARQUIVO", None)
os.environ["PONTE_BASE_VALENDO"] = "cores_salvas"

# Um config com uma senha conhecida, para provar que ela nao aparece.
with open(os.path.join(AQUI, "config.exemplo.yaml"), encoding="utf-8") as arq:
    TEXTO = arq.read()
assert 'senha: "TROQUE-PELA-SENHA-DO-OBS"' in TEXTO
CONFIG = os.path.join(tempfile.mkdtemp(), "config.yaml")
with open(CONFIG, "w", encoding="utf-8") as arq:
    arq.write(TEXTO.replace('senha: "TROQUE-PELA-SENHA-DO-OBS"', 'senha: "S3GREDO-DE-TESTE"'))
os.environ["PONTE_CONFIG"] = CONFIG

from ponte import simulados   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


import app   # noqa: E402
app._config = app.carregar_config()
app._contexto = app.montar_contexto(app._config)
app._contexto["obs"] = app._contexto["obs_saude"] = simulados.ObsSimulado()
app._contexto["holyrics"] = app._contexto["holyrics_saude"] = simulados.HolyricsSimulado()
app._cues_por_id = app.indexar_cues(app._config)
app._ordens_por_id = app.indexar_ordens(app._config)
app._carregar_maquina()
app._ligar_registro()
app._ligar_base(lacos=False)
cliente = app.app.test_client()

print("\n== porta e estado")
conferir("porta ligada", app._porta_base.modo("cores_salvas") == "base" and app._porta_base.modo("luz_nomes") == "arquivo")
estado = cliente.get("/api/base/estado").get_json()
conferir("estado mostra os modos", estado["modos"]["cores_salvas"] == "base", estado.get("modos"))

print("\n== gravar, historico e desfazer")
antes = app._porta_base.ler("cores_salvas", [])
rev = app._porta_base.gravar("cores_salvas", [{"hex": "#00ff00", "nome": "Verde"}])
conferir("fora de pedido o autor é a própria Ponte",
         app._base.revisoes()[-1]["quem"]["aparelho"] == "a própria Ponte", app._base.revisoes()[-1].get("quem"))
hist = cliente.get("/api/base/historico?n=5").get_json()
conferir("histórico traz a revisão", hist["revisoes"][-1]["rev"] == rev, (rev, [l["rev"] for l in hist["revisoes"]]))
conferir("histórico com no máximo n linhas", len(hist["revisoes"]) <= 5)
conferir("histórico sem segredo", "S3GREDO" not in json.dumps(hist))
conferir("histórico de fora sem par é barrado",
         cliente.get("/api/base/historico", environ_base={"REMOTE_ADDR": "10.0.0.9"}).status_code == 403)
fora = cliente.post("/api/base/desfazer", json={"rev": rev}, environ_base={"REMOTE_ADDR": "10.0.0.9"})
conferir("desfazer só no próprio PC", fora.status_code == 403)
r = cliente.post("/api/base/desfazer", json={"rev": rev})
conferir("desfazer devolve o valor de antes", r.status_code == 200 and app._porta_base.ler("cores_salvas", []) == antes,
         (r.status_code, r.get_json()))
conferir("desfazer de revisão que não existe é 400",
         cliente.post("/api/base/desfazer", json={"rev": 99999}).status_code == 400)
conferir("desfazer sem revisão é 400", cliente.post("/api/base/desfazer", json={}).status_code == 400)

print("\n== base_arquivo vence")
os.environ["PONTE_BASE_ARQUIVO"] = "cores_salvas"
app._carregar_maquina()
app._ligar_base(lacos=False)
conferir("PONTE_BASE_ARQUIVO vence", app._porta_base.modo("cores_salvas") == "arquivo")
os.environ.pop("PONTE_BASE_ARQUIVO", None)
os.environ.pop("PONTE_BASE_VALENDO", None)

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
