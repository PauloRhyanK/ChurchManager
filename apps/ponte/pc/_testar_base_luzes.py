"""Luzes gravadas direto no app pela porta da Base (Alicerce, passo B, Task 7):
luz_nomes, luz_ocultas, luz_suave, luz_teatro, cores_salvas, cenas_meta, beam
e camera_posicoes. Sem equipamento:

    python _testar_base_luzes.py
"""

import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.pop("PONTE_BASE", None)
os.environ.pop("PONTE_BASE_ARQUIVO", None)
os.environ["PONTE_BASE_VALENDO"] = "todos"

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
H = {"X-Ponte-Operador": "1"}


def agir(corpo):
    return cliente.post("/api/operador/acao", json=corpo, headers=H)


def arquivo(nome):
    with open(os.path.join(app.DADOS, nome), encoding="utf-8") as arq:
        return arq.read()


CENA = next(str(n) for n in app._contexto["looks"] if str(n) != "apagar")
MOV = next(m["id"] for m in app._contexto["movimento"].catalogo() if not m["perigoso"])
ITEM = app.mod_beam.CONFERENCIA[0]

# (documento, gravar pela rota, ler como a tela le, mudanca de fora, o que a leitura mostra depois)
CASOS = [
    ("luz_nomes", lambda: agir({"tipo": "luz_renomear", "qual": "cena", "id": CENA, "nome": "Nome novo"}),
     app._luz_nomes_proprios, {"cenas": {"x": "Nome de fora"}, "modos": {}}, {"cenas": {"x": "Nome de fora"}, "modos": {}}),
    ("luz_ocultas", lambda: agir({"tipo": "luz_esconder", "qual": "cena", "id": CENA, "esconder": True}),
     app._luz_ocultas, {"cenas": ["de-fora"], "modos": []}, {"cenas": ["de-fora"], "modos": []}),
    ("luz_teatro", lambda: agir({"tipo": "luz_teatro", "id": CENA, "teatro": True}),
     lambda: sorted(app._luz_teatro()), {"cenas": ["de-fora"]}, ["de-fora"]),
    ("luz_suave", lambda: agir({"tipo": "luz_suave", "ligar": False}),
     lambda: app._contexto["movimento"].suave(), {"ligada": True}, True),
    ("cores_salvas", lambda: cliente.post("/api/templo/cores", json={"hex": "#112233", "acao": "salvar", "nome": "Azul"}, headers=H),
     app._cores_salvas, [{"hex": "#445566", "nome": "De fora"}], [{"hex": "#445566", "nome": "De fora"}]),
    ("cenas_meta", lambda: cliente.post("/api/templo/estudio/salvar-cena", json={"nome": "teste-base", "do_zero": True, "movimento": MOV},
                                        headers=H),
     app._cenas_meta, {"outra": {"movimento": MOV}}, {"outra": {"movimento": MOV}}),
    ("beam", lambda: cliente.post("/api/beam/conferir", json={"item": ITEM, "certo": True}, headers=H),
     lambda: app._contexto["beam"].d["conferencia"], {"conferencia": {ITEM: "errado"}}, {ITEM: "errado"}),
    ("camera_posicoes", lambda: cliente.post("/api/camera/nome", json={"numero": 1, "nome": "Altar"}),
     app._nomes_da_camera, {"2": "Coro"}, {"2": "Coro"}),
]

print("\n== modo base: a rota grava pela Base e a mudança de fora aparece")
conferir("os oito no modo base", all(app._porta_base.modo(c[0]) == "base" for c in CASOS),
         {c[0]: app._porta_base.modo(c[0]) for c in CASOS})
for nome, gravar, ler, mudado, esperado in CASOS:
    antes = app._base.rev()
    r = gravar()
    conferir(nome + ": rota grava pela Base", r.status_code < 400 and app._base.rev() > antes
             and app._base.revisoes()[-1].get("documento") == nome, (r.status_code, r.get_json()))
    app._base.gravar(nome, mudado, {"aparelho": "de fora"})
    conferir(nome + ": mudança de fora aparece", ler() == esperado, ler())

conferir("o espelho sai no formato de antes (ocultas com ensure_ascii)",
         arquivo("_luz_ocultas.json") == json.dumps({"cenas": ["de-fora"], "modos": []}), arquivo("_luz_ocultas.json"))
conferir("cena salva no estúdio tem o meta na Base", "teste-base" not in app._cenas_meta()
         and app._base.ler("cenas_meta") == {"outra": {"movimento": MOV}})

print("\n== modo base: gravação recusada não grava nada")
original = app.mod_base_porta.importar.gravar_com_segredos


def recusar(*_a, **_k):
    raise app.mod_base_porta.ErroDaBase("recusado no teste")


app.mod_base_porta.importar.gravar_com_segredos = recusar
try:
    rev = app._base.rev()
    nomes_antes = app._luz_nomes_proprios()
    r = agir({"tipo": "luz_renomear", "qual": "cena", "id": CENA, "nome": "Não grava"})
    conferir("nomes: a tela recebe o erro", r.status_code >= 400 and "recusado no teste" in (r.get_json() or {}).get("erro", ""),
             (r.status_code, r.get_json()))
    conferir("nomes: nada muda", app._luz_nomes_proprios() == nomes_antes and app._base.rev() == rev)
    conf_antes = dict(app._contexto["beam"].d["conferencia"])
    r = cliente.post("/api/beam/conferir", json={"item": ITEM, "certo": True}, headers=H)
    conferir("beam: a tela recebe o erro", r.status_code == 500 and "recusado no teste" in r.get_json()["erro"], r.get_json())
    conferir("beam: a memória volta ao que a Base tem", app._contexto["beam"].d["conferencia"] == conf_antes,
             app._contexto["beam"].d["conferencia"])
    cores_antes = app._cores_salvas()
    r = cliente.post("/api/templo/cores", json={"hex": "#778899", "acao": "salvar", "nome": "Não"}, headers=H)
    conferir("cores: erro e nada muda", r.status_code == 500 and app._cores_salvas() == cores_antes and app._base.rev() == rev)
    r = agir({"tipo": "luz_suave", "ligar": False})
    conferir("suave: erro e o motor fica como estava", r.status_code >= 400 and app._contexto["movimento"].suave() is True,
             (r.status_code, r.get_json()))
    r = cliente.post("/api/camera/nome", json={"numero": 3, "nome": "Nada"})
    conferir("câmera: erro e nada muda", r.status_code == 500 and app._nomes_da_camera() == {"2": "Coro"})
finally:
    app.mod_base_porta.importar.gravar_com_segredos = original

print("\n== modo arquivo: grava o arquivo como hoje")
os.environ["PONTE_BASE_ARQUIVO"] = "todos"
app._carregar_maquina()
app._ligar_base(lacos=False)
conferir("os oito no modo arquivo", all(app._porta_base.modo(c[0]) == "arquivo" for c in CASOS))
rev = app._base.rev()
r = CASOS[0][1]()
conferir("modo arquivo grava o arquivo como hoje", r.status_code < 400 and os.path.isfile(os.path.join(app.DADOS, "_luz_nomes.json")))
conferir("nomes: mesmo texto de antes (ensure_ascii=False)",
         arquivo("_luz_nomes.json") == json.dumps(app._luz_nomes_proprios(), ensure_ascii=False), arquivo("_luz_nomes.json"))
r = agir({"tipo": "luz_esconder", "qual": "cena", "id": "coração", "esconder": True})
conferir("ocultas: mesmo texto de antes (json.dump de fábrica)",
         r.status_code == 200 and arquivo("_luz_ocultas.json") == json.dumps(app._luz_ocultas())
         and "\\u00e7" in arquivo("_luz_ocultas.json"), arquivo("_luz_ocultas.json"))
r = cliente.post("/api/beam/conferir", json={"item": ITEM, "certo": False}, headers=H)
conferir("beam: mesmo texto de antes", r.status_code == 200
         and arquivo("_beam.json") == json.dumps(app._contexto["beam"].d, ensure_ascii=False))
conferir("modo arquivo não mexe na Base", app._base.rev() == rev, (rev, app._base.rev()))
os.environ.pop("PONTE_BASE_ARQUIVO", None)
os.environ.pop("PONTE_BASE_VALENDO", None)

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
