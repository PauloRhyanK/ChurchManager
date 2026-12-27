"""Palco, movimentos e culto gravados no app pela porta da Base (Alicerce,
passo B, Task 8): marcas_palco, movimentos_criados, trajetos,
seguir_calibracao, avisos, hora_do_culto, marcas_louvor e musicas_preparadas.
Sem equipamento:

    python _testar_base_palco_culto.py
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
from ponte import avisos as mod_avisos   # noqa: E402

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


class Feito:
    """O resultado de uma gravacao feita por funcao (sem rota no teste)."""
    status_code = 200

    def get_json(self):
        return None


def agir(corpo):
    return cliente.post("/api/operador/acao", json=corpo, headers=H)


def arquivo(nome):
    with open(os.path.join(app.DADOS, nome), encoding="utf-8") as arq:
        return arq.read()


def ultima():
    return app._base.revisoes()[-1]


# O Seguir de verdade precisa de camera e do OpenCV: a calibracao vai direto no objeto.
CAL = app.mod_rastreio.Calibracao(app.CAMINHO_SEGUIR, documento=app._doc("seguir_calibracao"))
UNIDADE = app._unidades_moveis()[0]["id"]
GRUPO = app._contexto["movimento"].grupos_para_pecas()[0]["id"]
app._marcas_palco().marcar(UNIDADE, "centro", 100, 100)
PREPARADA = app._preparadas.guardar({"titulo": "Hino de teste", "artista": "", "tom": "G"},
                                    [{"text": "Primeira linha", "slide_description": ""}], "Primeira linha")
MAPA = app.mod_mapa_luz.carimbar({"fonte": None, "luzes": {"2": [{"x": 0.1, "y": 0.2, "pan": 10, "tilt": 20}]}})
TRAJETO = {"id": "abcdef12", "nome": "De fora", "luzes": [UNIDADE], "beam": None,
           "pontos": [{"x": 0.5, "y": 0.5, "tempo": 1.0, "pausa": 0.0}], "fim": "uma", "usos": ["culto"]}
PRESET = {"id": "de-fora", "nome": "De fora", "texto": "Texto de fora", "destino": "palco"}
ITEM = {"id": "x1", "titulo": "De fora", "artista": "", "tom": "", "slides": [], "texto": "", "criada": 1,
        "estado": "aguardando", "substitui": None}

# (documento, gravar pela rota, ler como a tela le, mudanca de fora, o que a leitura mostra depois)
CASOS = [
    ("marcas_palco", lambda: cliente.post("/api/marcas-palco/desmarcar", json={"unidade": UNIDADE, "marca": "centro"}, headers=H),
     lambda: app._marcas_palco().retrato(), {UNIDADE: {"esquerda": {"pan": 1, "tilt": 2}}}, {UNIDADE: {"esquerda": {"pan": 1, "tilt": 2}}}),
    ("movimentos_criados", lambda: agir({"tipo": "movimento_salvar", "nome": "Giro de teste",
                                         "pecas": [{"peca": "onda", "grupo": GRUPO, "velocidade": "lento", "forca": "forte"}]}),
     lambda: sorted(m["id"] for m in app._contexto["movimento"].catalogo() if m.get("criado")),
     {"c_de_fora": {"nome": "De fora", "pecas": [{"peca": "onda", "grupo": GRUPO, "velocidade": "lento", "forca": "forte"}]}},
     ["c_de_fora"]),
    ("trajetos", lambda: cliente.post("/api/movimentos/salvar", json={"cena": {
        "nome": "Ida", "luzes": [UNIDADE], "pontos": [{"x": 0.2, "y": 0.3, "tempo": 2}], "usos": ["culto"]}}, headers=H),
     lambda: ([c["nome"] for c in app._cenas_mov().todas()], "t_abcdef12" in app._trajetos_para_motor()),
     [TRAJETO], (["De fora"], True)),
    ("seguir_calibracao", lambda: CAL.acrescentar(1, 0.5, 0.5, 100, 120) or Feito(),
     lambda: (CAL.pontos(1), CAL.pontos(2)), MAPA, ([], [{"x": 0.1, "y": 0.2, "pan": 10, "tilt": 20}])),
    ("avisos", lambda: agir({"tipo": "aviso_salvar", "nome": "Boas-vindas", "texto": "Sejam bem-vindos", "destino": "telao"}),
     app._avisos.lista, {"presets": [PRESET], "em": 1}, [PRESET]),
    ("hora_do_culto", lambda: agir({"tipo": "hora_culto", "hora": "18:30"}),
     app._ler_hora_guardada, {"dia": "2026-01-01", "hora": "19:00", "ultima": "19:00"},
     {"dia": "2026-01-01", "hora": "19:00", "ultima": "19:00"}),
    ("marcas_louvor", lambda: cliente.post("/api/louvor/marcas/teste-1", json={"marcas": [{"nome": "verso", "segundo": 1.5}]}),
     lambda: cliente.get("/api/louvor/marcas/teste-1").get_json()["marcas"],
     {"teste-1": [{"nome": "refrão", "segundo": 3.0}]}, [{"nome": "refrão", "segundo": 3.0}]),
    ("musicas_preparadas", lambda: cliente.post("/api/conteudo/preparadas", json={"id": PREPARADA["id"], "estado": "descartada"},
                                                headers=H),
     lambda: [(i["titulo"], i["estado"]) for i in app._preparadas.listar()], [ITEM], [("De fora", "aguardando")]),
]

print("\n== modo base: a rota grava pela Base e a mudança de fora aparece")
conferir("os oito no modo base", all(app._porta_base.modo(c[0]) == "base" for c in CASOS),
         {c[0]: app._porta_base.modo(c[0]) for c in CASOS})
for nome, gravar, ler, mudado, esperado in CASOS:
    antes = app._base.rev()
    r = gravar()
    conferir(nome + ": rota grava pela Base", r.status_code < 400 and app._base.rev() > antes and ultima().get("documento") == nome,
             (r.status_code, r.get_json(), ultima().get("documento")))
    app._base.gravar(nome, mudado, {"aparelho": "de fora"})
    conferir(nome + ": mudança de fora aparece", ler() == esperado, ler())

print("\n== quem gravou e os outros objetos")
app._gravar_marcas(dict(app._ler_marcas(), **{"teste-2": [{"nome": "fim", "segundo": 9.0}]}))
conferir("laço que grava leva a própria Ponte", ultima()["documento"] == "marcas_louvor"
         and ultima()["quem"]["aparelho"] == "a própria Ponte", ultima().get("quem"))
r = agir({"tipo": "aviso_salvar", "nome": "Encerrar", "texto": "Pode encerrar", "destino": "palco"})
conferir("pedido da tela não é a própria Ponte", r.status_code == 200 and ultima()["quem"]["aparelho"] != "a própria Ponte",
         ultima().get("quem"))
outro = mod_avisos.Avisos(os.path.join(app.DADOS, "_avisos.json"), documento=app._porta_base.documento("avisos"))
conferir("aviso salvo aparece no outro objeto", outro.lista() == app._avisos.lista(), outro.lista())
outro.salvar("Pelo outro", "Gravado por outro objeto", "telao")
conferir("e o do outro aparece no do app", any(p["nome"] == "Pelo outro" for p in app._avisos.lista()), app._avisos.lista())
conferir("o espelho dos avisos sai com recuo 1, como antes",
         arquivo("_avisos.json") == json.dumps(json.loads(arquivo("_avisos.json")), ensure_ascii=False, indent=1))

print("\n== modo base: gravação recusada não grava nada")
original = app.mod_base_porta.importar.gravar_com_segredos


def recusar(*_a, **_k):
    raise app.mod_base_porta.ErroDaBase("recusado no teste")


app.mod_base_porta.importar.gravar_com_segredos = recusar
try:
    rev = app._base.rev()
    avisos_antes = app._avisos.lista()
    r = agir({"tipo": "aviso_salvar", "nome": "Não grava", "texto": "Nada", "destino": "palco"})
    conferir("avisos: a tela recebe o erro", r.status_code >= 400 and "recusado no teste" in r.get_json()["erro"], r.get_json())
    conferir("avisos: a memória volta ao que a Base tem", app._avisos.lista() == avisos_antes)
    cenas_antes = app._cenas_mov().todas()
    r = cliente.post("/api/movimentos/salvar", json={"cena": {"nome": "Volta", "luzes": [UNIDADE],
                                                              "pontos": [{"x": 0.6, "y": 0.6, "tempo": 1}], "usos": ["culto"]}}, headers=H)
    conferir("trajetos: erro e nada muda", r.status_code == 500 and app._cenas_mov().todas() == cenas_antes, r.get_json())
    marcas_antes = app._marcas_palco().retrato()
    r = cliente.post("/api/marcas-palco/apagar", json={"unidade": UNIDADE}, headers=H)
    conferir("marcas do palco: erro e nada muda", r.status_code == 500 and app._marcas_palco().retrato() == marcas_antes, r.get_json())
    criados_antes = app._movimentos_criados_gravados()
    r = agir({"tipo": "movimento_salvar", "nome": "Outro giro",
              "pecas": [{"peca": "onda", "grupo": GRUPO, "velocidade": "rapido", "forca": "forte"}]})
    conferir("movimentos: erro e nada muda", r.status_code >= 400 and "recusado no teste" in r.get_json()["erro"]
             and app._movimentos_criados_gravados() == criados_antes, r.get_json())
    r = agir({"tipo": "hora_culto", "hora": "20:00"})
    conferir("hora do culto: erro e nada muda", r.status_code >= 400 and app._ler_hora_guardada().get("hora") != "20:00",
             (r.status_code, r.get_json()))
    r = cliente.post("/api/louvor/marcas/teste-1", json={"marcas": [{"nome": "x", "segundo": 0}]})
    conferir("marcas do louvor: erro e nada muda", r.status_code == 500
             and cliente.get("/api/louvor/marcas/teste-1").get_json()["marcas"] == [{"nome": "refrão", "segundo": 3.0}])
    r = cliente.post("/api/conteudo/preparadas", json={"id": "x1", "estado": "importada"}, headers=H)
    conferir("preparadas: erro e nada muda", r.status_code == 400 and app._preparadas.item("x1")["estado"] == "aguardando",
             r.get_json())
    try:
        CAL.limpar(2)
        conferir("calibração: a gravação recusada sobe", False)
    except app.mod_base_porta.ErroDaBase:
        conferir("calibração: a gravação recusada sobe e nada muda", CAL.pontos(2) == [{"x": 0.1, "y": 0.2, "pan": 10, "tilt": 20}])
    conferir("nada entrou na Base", app._base.rev() == rev, (rev, app._base.rev()))
finally:
    app.mod_base_porta.importar.gravar_com_segredos = original

print("\n== modo arquivo: grava o arquivo como hoje")
os.environ["PONTE_BASE_ARQUIVO"] = "todos"
app._carregar_maquina()
app._ligar_base(lacos=False)
conferir("os oito no modo arquivo", all(app._porta_base.modo(c[0]) == "arquivo" for c in CASOS))
rev = app._base.rev()
r = CASOS[0][1]()
conferir("modo arquivo grava o arquivo como hoje", r.status_code < 400 and os.path.isfile(os.path.join(app.DADOS, "_marcas_palco.json")))
r = agir({"tipo": "aviso_salvar", "nome": "Atenção", "texto": "Atenção, irmãos", "destino": "palco"})
texto = arquivo("_avisos.json")
conferir("avisos: recuo 1 e acento como antes", r.status_code == 200 and "Atenção" in texto
         and texto == json.dumps(json.loads(texto), ensure_ascii=False, indent=1))
r = cliente.post("/api/louvor/marcas/teste-3", json={"marcas": [{"nome": "refrão", "segundo": 2}]})
texto = arquivo("_marcas_louvor.json")
conferir("marcas do louvor: recuo 2 como antes", r.status_code == 200 and "refrão" in texto
         and texto == json.dumps(json.loads(texto), ensure_ascii=False, indent=2))
CAL.acrescentar(3, 0.4, 0.4, 50, 60)
texto = arquivo("_seguir_calibracao.json")
conferir("calibração: recuo 1 como antes", texto == json.dumps(json.loads(texto), ensure_ascii=False, indent=1))
r = agir({"tipo": "hora_culto", "hora": "07:30"})
conferir("hora do culto: como antes", r.status_code == 200
         and arquivo("_hora_do_culto.json") == json.dumps({"dia": app._hoje_str(), "hora": "07:30", "ultima": "07:30"}))
conferir("modo arquivo não mexe na Base", app._base.rev() == rev, (rev, app._base.rev()))
os.environ.pop("PONTE_BASE_ARQUIVO", None)
os.environ.pop("PONTE_BASE_VALENDO", None)

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
