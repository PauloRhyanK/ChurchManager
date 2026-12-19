"""Grupos e cenas das luzes do templo (19/12/2026):

    python _testar_templo_grupos.py

Vaga vazia fora da operacao, grupos/cenas no luzes_templo.json (validacao),
aplicar cena, cena_valendo, passo `templo` com cena (motor de cues e
ajustes.py) e as rotas novas com o cliente de teste do Flask. Driver SIMULADO:
nada sai para a Tuya."""

import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())

from ponte import ajustes, cues  # noqa: E402
from ponte import luzes_templo as lt  # noqa: E402

FALHAS = []
SEGREDO = "SEGREDO-QUE-NAO-PODE-VAZAR-123"


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:160] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def montar(pasta):
    """Como na igreja: T1-T3 amarelas, T4 altar, T5-T7 brancas, T8 vaga vazia."""
    x = lt.LuzesTemplo(pasta, fabrica_driver=lambda nome, cfg: lt.DriverSimulado())
    nomes = ["Amarela 1", "Amarela 2", "Amarela 3", "Altar", "Branca 1", "Branca 2", "Branca 3"]
    luzes = [{"id": "T{}".format(i + 1), "nome": n, "device_id": "dev{}".format(i + 1)} for i, n in enumerate(nomes)]
    luzes.append({"id": "T8", "nome": "Luz 8", "device_id": ""})
    s = x.salvar_config({"driver": "tuya_nuvem", "luzes": luzes,
                         "tuya": {"regiao": "us", "client_id": "abc123", "client_secret": SEGREDO, "uid": "u1"}})
    assert s["ok"], s
    return x


GRUPOS = [{"id": "amarelas", "nome": "Amarelas", "luzes": ["T1", "T2", "T3"]},
          {"id": "altar", "nome": "Altar", "luzes": ["T4"]},
          {"id": "brancas", "nome": "Brancas", "luzes": ["T5", "T6", "T7"]}]
CENAS = [{"id": "louvor", "nome": "Louvor", "grupos": {"amarelas": True, "brancas": False, "altar": False}},
         {"id": "pregacao", "nome": "Pregação", "grupos": {"brancas": True, "altar": True}},
         {"id": "tudo", "nome": "Tudo aceso", "grupos": {"amarelas": True, "altar": True, "brancas": True}}]

print("\n1. Vaga vazia fica fora da operacao")
pasta = tempfile.mkdtemp()
x = montar(pasta)
conferir("ids() sem a vaga vazia", x.ids() == ["T{}".format(i) for i in range(1, 8)], x.ids())
conferir("listar() sem a vaga vazia", [l["id"] for l in x.listar()] == x.ids())
conferir("a config ainda tem as 8 vagas", len(x.retrato_config()["luzes"]) == 8)
conferir("aplicar na vaga vazia: a configurar", x.aplicar({"T8": True})["T8"] == {"ok": False, "detalhe": "a configurar"})
r = cues.executar({"passos": [{"templo": "todas_ligadas"}]}, {"luzes_templo": x})
conferir("todas_ligadas nao manda a vaga vazia", r[0]["estado"] == "ok" and "T8" not in r[0]["detalhe"]
         and all(l["ligada"] for l in x.listar()), r)
y = lt.LuzesTemplo(tempfile.mkdtemp(), fabrica_driver=lambda nome, cfg: lt.DriverSimulado())
conferir("PC novo no simulado (nenhum aparelho): as 8 contam para treino", len(y.ids()) == 8, y.ids())

print("\n2. Padrao: nenhum grupo, nenhuma cena")
conferir("retrato_grupos vazio", x.retrato_grupos() == {"grupos": [], "cenas": []}, x.retrato_grupos())
conferir("sem cena valendo", x.cena_valendo() is None)

print("\n3. Salvar e ler grupos e cenas")
s = x.salvar_grupos({"grupos": GRUPOS, "cenas": CENAS})
conferir("salvar ok", s["ok"] is True and s["erro"] is None, s)
conferir("volta igual", s["grupos"] == GRUPOS and s["cenas"] == CENAS, s)
gravado = json.load(open(os.path.join(pasta, "luzes_templo.json"), encoding="utf-8"))
conferir("no mesmo luzes_templo.json, sem perder a ligacao",
         gravado["grupos"] == GRUPOS and gravado["cenas"] == CENAS and gravado["tuya"]["client_secret"] == SEGREDO)
z = lt.LuzesTemplo(pasta, fabrica_driver=lambda nome, cfg: lt.DriverSimulado())
conferir("outra instancia le grupos e cenas", z.retrato_grupos() == {"grupos": GRUPOS, "cenas": CENAS})
s = x.salvar_grupos({"grupos": [{"id": "x", "nome": "  X  ", "luzes": ["T3", "T1", "T1"]}] + GRUPOS, "cenas": CENAS})
conferir("luzes repetidas somem e ficam em ordem; nome aparado",
         s["ok"] and s["grupos"][0] == {"id": "x", "nome": "X", "luzes": ["T1", "T3"]}, s["grupos"][:1])
s = x.salvar_grupos({"grupos": GRUPOS, "cenas": [{"id": "c", "nome": "C", "grupos": {"amarelas": True, "altar": None}}]})
conferir("grupo com null = nao mexe (fica de fora)", s["ok"] and s["cenas"][0]["grupos"] == {"amarelas": True}, s["cenas"])
x.salvar_grupos({"grupos": GRUPOS, "cenas": CENAS})

print("\n4. Validacao recusa o que nao presta (e nao grava)")
antes = json.dumps(x.retrato_grupos())
ruins = [
    ({"grupos": [{"id": "a", "nome": "A", "luzes": ["T9"]}]}, "luz desconhecida"),
    ({"grupos": [{"id": "a", "nome": "A", "luzes": ["T1; rm"]}]}, "luz com id estranho"),
    ({"grupos": [{"id": "Amarelas!", "nome": "A", "luzes": ["T1"]}]}, "id de grupo ruim"),
    ({"grupos": [{"id": "x" * 25, "nome": "A", "luzes": ["T1"]}]}, "id de grupo comprido"),
    ({"grupos": [{"id": "a", "nome": "A", "luzes": ["T1"]}, {"id": "a", "nome": "B", "luzes": ["T2"]}]}, "id repetido"),
    ({"grupos": [{"id": "a", "nome": "  ", "luzes": ["T1"]}]}, "grupo sem nome"),
    ({"grupos": [{"id": "a", "nome": "A", "luzes": []}]}, "grupo sem luzes"),
    ({"grupos": [{"id": "g{}".format(i), "nome": "G", "luzes": ["T1"]} for i in range(13)]}, "13 grupos"),
    ({"grupos": "amarelas"}, "grupos que nao e lista"),
    ({"grupos": GRUPOS, "cenas": [{"id": "c", "nome": "C", "grupos": {"verdes": True}}]}, "cena com grupo desconhecido"),
    ({"grupos": GRUPOS, "cenas": [{"id": "c", "nome": "C", "grupos": {"amarelas": "sim"}}]}, "cena com valor nao booleano"),
    ({"grupos": GRUPOS, "cenas": [{"id": "c", "nome": "C", "grupos": {}}]}, "cena que nao mexe em nada"),
    ({"grupos": GRUPOS, "cenas": [{"id": "C C", "nome": "C", "grupos": {"amarelas": True}}]}, "id de cena ruim"),
    ({"grupos": GRUPOS, "cenas": [{"id": "c{}".format(i), "nome": "C", "grupos": {"amarelas": True}} for i in range(17)]}, "17 cenas"),
    ({"cenas": [{"id": "c", "nome": "", "grupos": {"amarelas": True}}]}, "cena sem nome"),
    ({}, "sem grupos nem cenas"),
    ("lixo", "dados que nao sao dict"),
]
for dados, nome in ruins:
    s = x.salvar_grupos(dados)
    conferir(nome + ": recusado com motivo", s["ok"] is False and isinstance(s["erro"], str) and s["erro"], s.get("erro"))
conferir("nada mudou depois das recusas", json.dumps(x.retrato_grupos()) == antes)
conferir("motivo legivel (luz desconhecida)", "T9" in x.salvar_grupos(ruins[0][0])["erro"])
conferir("motivo legivel (grupo desconhecido)", "verdes" in x.salvar_grupos(ruins[9][0])["erro"])
s = x.salvar_grupos({"grupos": [g for g in GRUPOS if g["id"] != "altar"]})
conferir("apagar um grupo sem mandar cenas: as cenas perdem so aquele grupo",
         s["ok"] and [c for c in s["cenas"] if c["id"] == "louvor"][0]["grupos"] == {"amarelas": True, "brancas": False}, s)
x.salvar_grupos({"grupos": GRUPOS, "cenas": CENAS})
with open(os.path.join(pasta, "luzes_templo.json"), "r", encoding="utf-8") as f:
    estragado = json.load(f)
estragado["cenas"] = [{"id": "ruim", "nome": "R", "grupos": {"nao-existe": True}}]
outra = tempfile.mkdtemp()
with open(os.path.join(outra, "luzes_templo.json"), "w", encoding="utf-8") as f:
    json.dump(estragado, f)
w = lt.LuzesTemplo(outra)
conferir("cena estragada no arquivo nao derruba a ligacao", w.driver_nome == "tuya_nuvem" and w.retrato_config()["tuya"]["tem_segredo"]
         and w.retrato_grupos()["cenas"] == [], (w.driver_nome, w.retrato_grupos()))

print("\n5. Aplicar cena e cena_valendo")
x.aplicar({i: False for i in x.ids()})
x.aplicar({"T4": True})
conferir("estado_da_cena", x.estado_da_cena("louvor") == {"T1": True, "T2": True, "T3": True, "T4": False,
                                                          "T5": False, "T6": False, "T7": False}, x.estado_da_cena("louvor"))
conferir("estado_da_cena de cena desconhecida = None", x.estado_da_cena("nada") is None)
r = x.aplicar_cena("pregacao")
conferir("aplicar_cena ok com o nome", r["ok"] is True and r["nome"] == "Pregação" and set(r["luzes"]) == {"T4", "T5", "T6", "T7"}, r)
ligadas = {l["id"]: l["ligada"] for l in x.listar()}
conferir("a cena muda so os grupos citados (amarelas ficam como estavam)",
         ligadas == {"T1": False, "T2": False, "T3": False, "T4": True, "T5": True, "T6": True, "T7": True}, ligadas)
conferir("cena_valendo = pregacao", x.cena_valendo() == "pregacao", x.cena_valendo())
x.aplicar({"T1": True})
conferir("mexer numa luz fora da cena nao tira a cena (so olha os grupos dela)", x.cena_valendo() == "pregacao")
x.aplicar({"T2": True, "T3": True})
conferir("bate com duas cenas: vale a que mexe em mais luzes", x.cena_valendo() == "tudo", x.cena_valendo())
x.aplicar({"T5": False})
conferir("ninguem bate: None", x.cena_valendo() is None, x.cena_valendo())
x.aplicar_cena("louvor")
conferir("louvor valendo", x.cena_valendo() == "louvor", {l["id"]: l["ligada"] for l in x.listar()})
conferir("aplicar_cena desconhecida: erro claro", x.aplicar_cena("nada") == {"ok": False, "erro": "cena nada não existe", "nome": "", "luzes": {}})
x.salvar_grupos({"grupos": GRUPOS + [{"id": "mista", "nome": "Mista", "luzes": ["T1", "T5"]}],
                 "cenas": CENAS + [{"id": "briga", "nome": "Briga", "grupos": {"amarelas": False, "mista": True}}]})
conferir("luz em dois grupos, um acende e outro apaga: acende vence",
         x.estado_da_cena("briga") == {"T1": True, "T2": False, "T3": False, "T5": True}, x.estado_da_cena("briga"))
x.salvar_grupos({"grupos": GRUPOS + [{"id": "vaga", "nome": "Vaga", "luzes": ["T8"]}],
                 "cenas": CENAS + [{"id": "so-vaga", "nome": "Só vaga", "grupos": {"vaga": True}}]})
conferir("grupo so com vaga vazia: a cena nao manda nada para a vaga", x.estado_da_cena("so-vaga") == {})
conferir("...e aplicar avisa", x.aplicar_cena("so-vaga")["ok"] is False)
x.salvar_grupos({"grupos": GRUPOS, "cenas": CENAS})

print("\n6. Passo `templo` com cena (motor de cues)")
x.aplicar({i: False for i in x.ids()})
r = cues.executar({"passos": [{"templo": {"cena": "louvor"}}]}, {"luzes_templo": x})
conferir("passo com cena roda e diz o nome", r[0]["estado"] == "ok" and "Louvor" in r[0]["detalhe"], r)
conferir("...e acende as amarelas", x.cena_valendo() == "louvor")
r = cues.executar({"passos": [{"templo": {"cena": "fantasma"}}, {"esperar": 0}]}, {"luzes_templo": x})
conferir("cena desconhecida: erro claro e a cue segue",
         [p["estado"] for p in r] == ["erro", "ok"] and r[0]["detalhe"] == "cena fantasma não existe", r)


class SemCenas:
    def ids(self):
        return ["T1"]

    def aplicar(self, estado):
        return {i: {"ok": True} for i in estado}


r = cues.executar({"passos": [{"templo": {"cena": "louvor"}}]}, {"luzes_templo": SemCenas()})
conferir("adaptador sem cenas: erro, sem estourar", r[0]["estado"] == "erro", r)
r = cues.executar({"passos": [{"templo": {"T1": True}}]}, {"luzes_templo": x})
conferir("o formato antigo continua valendo", r[0]["estado"] == "ok", r)

print("\n7. ajustes.py: passo com cena")
tela = ajustes._acoes_dos_momentos({"louvor": [{"tipo": "templo", "cena": "louvor"}],
                                     "fim": [{"tipo": "templo", "luzes": "todas_desligadas"}]})
conferir("validacao aceita cena (mesmo sem existir agora)", tela["louvor"] == [{"tipo": "templo", "cena": "louvor"}], tela)
motor = ajustes.passos_da_cue(tela["louvor"])
conferir("passos_da_cue", motor == [{"templo": {"cena": "louvor"}}], motor)
volta, perdidos = ajustes.tela_da_cue(motor)
conferir("tela_da_cue devolve o mesmo", volta == tela["louvor"] and perdidos == 0, (volta, perdidos))
for ruim, nome in (({"tipo": "templo", "cena": ""}, "cena vazia"), ({"tipo": "templo", "cena": "Louvor 1!"}, "cena com id estranho"),
                   ({"tipo": "templo", "cena": None}, "cena nula")):
    try:
        ajustes._acoes_dos_momentos({"x": [ruim]})
        conferir(nome + " e recusada", False)
    except ValueError:
        conferir(nome + " e recusada", True)

print("\n8. Rotas")
import app as ponte  # noqa: E402
from ponte import acesso  # noqa: E402

ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["luzes_templo"] = x
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
FORA = {"REMOTE_ADDR": "192.168.0.77"}
x.salvar_grupos({"grupos": [], "cenas": []})

j = cli.get("/api/luzes-templo").get_json()
conferir("GET traz grupos, cenas e cena_valendo (vazios no comeco)", j["grupos"] == [] and j["cenas"] == [] and j["cena_valendo"] is None, j)
conferir("GET sem a vaga vazia", [l["id"] for l in j["luzes"]] == x.ids())
r = cli.post("/api/luzes-templo/grupos", json={"grupos": GRUPOS, "cenas": CENAS}, headers=H)
conferir("POST /grupos grava e devolve o retrato", r.status_code == 200 and r.get_json()["grupos"] == GRUPOS
         and r.get_json()["cenas"] == CENAS, r.get_json())
conferir("...e anota no historico", any("grupos e cenas" in h["titulo"] for h in ponte._historico))
r = cli.post("/api/luzes-templo/grupos", json={"grupos": [{"id": "a", "nome": "A", "luzes": ["T99"]}]}, headers=H)
conferir("POST /grupos invalido: 400 com o motivo", r.status_code == 400 and "T99" in r.get_json()["erro"], r.get_json())
conferir("POST /grupos sem nada: 400", cli.post("/api/luzes-templo/grupos", json={"outra": 1}, headers=H).status_code == 400)
conferir("POST /grupos sem a marca do painel: 403", cli.post("/api/luzes-templo/grupos", json={"grupos": GRUPOS}).status_code == 403)
x.aplicar({i: False for i in x.ids()})
r = cli.post("/api/luzes-templo/cena", json={"cena": "pregacao"}, headers=H)
conferir("POST /cena aplica", r.status_code == 200 and r.get_json()["ok"] is True and r.get_json()["nome"] == "Pregação", r.get_json())
conferir("...cena_valendo no GET", cli.get("/api/luzes-templo").get_json()["cena_valendo"] == "pregacao")
conferir("...historico pelo nome da cena", any(h["titulo"] == "Luzes do templo: cena “Pregação”" for h in ponte._historico))
r = cli.post("/api/luzes-templo/cena", json={"cena": "fantasma"}, headers=H)
conferir("POST /cena desconhecida: 404 com o motivo", r.status_code == 404 and "fantasma" in r.get_json()["erro"], r.get_json())
conferir("POST /cena sem cena: 400", cli.post("/api/luzes-templo/cena", json={}, headers=H).status_code == 400)
conferir("POST /cena sem a marca: 403", cli.post("/api/luzes-templo/cena", json={"cena": "louvor"}).status_code == 403)
conferir("aplicar na vaga vazia pela rota: 400", cli.post("/api/luzes-templo/aplicar", json={"luzes": {"T8": True}}, headers=H).status_code == 400)


def parear(perfil, nome):
    token, _ = ponte._acesso.parear(ponte._acesso.gerar_codigo(perfil), nome, "teste-" + perfil)
    return token


cli.set_cookie(acesso.COOKIE, parear("operador", "Celular"))
r = cli.post("/api/luzes-templo/cena", json={"cena": "louvor"}, headers=H, environ_base=FORA)
conferir("operador pareado aplica cena", r.status_code == 200 and r.get_json()["ok"], r.get_json())
r = cli.post("/api/luzes-templo/grupos", json={"grupos": GRUPOS, "cenas": []}, headers=H, environ_base=FORA)
conferir("operador pareado NAO grava grupos (so o PC da projecao)", r.status_code == 403 and r.get_json()["erro"], r.get_json())
conferir("...e as cenas continuam", len(x.retrato_grupos()["cenas"]) == len(CENAS))
cli.set_cookie(acesso.COOKIE, parear("acompanhar", "Tela"))
conferir("quem so acompanha nao aplica cena",
         cli.post("/api/luzes-templo/cena", json={"cena": "louvor"}, headers=H, environ_base=FORA).status_code == 403)
cli.delete_cookie(acesso.COOKIE)
conferir("sem parear nao aplica cena",
         cli.post("/api/luzes-templo/cena", json={"cena": "louvor"}, headers=H, environ_base=FORA).status_code == 403)

for pagina in ("/luzes-templo", "/luzes-templo/configurar", "/luzes-templo.js", "/luzes-templo-configurar.js", "/luzes-templo.css"):
    resp = cli.get(pagina)
    conferir("abre " + pagina, resp.status_code == 200)
    resp.close()
for nome in ("luzes-templo.html", "luzes-templo.js", "luzes-templo.css", "luzes-templo-configurar.html", "luzes-templo-configurar.js"):
    conferir("'{}' esta no pacote e existe".format(nome), nome in ponte.PACOTE and os.path.exists(os.path.join(AQUI, nome)))

print("\n9. O Secret nunca sai")
respostas = [cli.get("/api/luzes-templo").get_data(as_text=True),
             cli.post("/api/luzes-templo/grupos", json={"grupos": GRUPOS, "cenas": CENAS}, headers=H).get_data(as_text=True),
             cli.post("/api/luzes-templo/cena", json={"cena": "louvor"}, headers=H).get_data(as_text=True),
             cli.post("/api/luzes-templo/grupos", json={"grupos": "x"}, headers=H).get_data(as_text=True),
             json.dumps(x.retrato_grupos()), json.dumps(x.listar()), json.dumps(x.aplicar_cena("louvor"))]
conferir("nem nas respostas nem no retrato", all(SEGREDO not in t for t in respostas))
conferir("nem no historico", SEGREDO not in json.dumps(ponte._historico, ensure_ascii=False, default=str))

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
