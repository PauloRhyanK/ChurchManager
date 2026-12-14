"""Testes da etapa 5 (sem equipamento):

    python _testar_etapa5.py

Faixa de momentos a partir do roteiro do ChurchManager (identidade estavel,
tipo vindo do item), e o que vier depois.
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()

from ponte import repertorio, roteiro, simulados   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


import app as ponte   # noqa: E402
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = obs = simulados.ObsSimulado()
holy = simulados.HolyricsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = holy
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
ponte._estado["obs"] = ponte._ler_estado_obs()

CULTO = {"version": "v1", "service": {"id": "c1", "date": "2099-01-01", "startTime": "19:30", "name": "Culto"}, "sermon": None,
         "songs": [{"id": "s1", "title": "Aleluia", "holyricsId": "101", "parts": [], "slides": []}],
         "roteiro": [
             {"ordem": 1, "tipo": "momento", "id": "i-pre", "nome": "Recepção", "inicio": "19:15", "momento": {"kind": "PRE_SERVICE"}},
             {"ordem": 2, "tipo": "momento", "id": "i-louvor", "nome": "Adoração", "inicio": "19:30", "momento": {"kind": "WORSHIP"}},
             {"ordem": 3, "tipo": "musica", "id": "i-s1", "nome": "Aleluia", "musica": {"id": "s1", "titulo": "Aleluia", "holyricsId": "101"}},
             {"ordem": 4, "tipo": "momento", "id": "i-avisos", "nome": "Avisos", "momento": {"kind": "GENERIC"}},
             {"ordem": 5, "tipo": "momento", "id": "i-oracao", "nome": "Oração pelos enfermos", "momento": {"kind": "GENERIC"}},
             {"ordem": 6, "tipo": "momento", "id": "i-palavra", "nome": "Mensagem", "momento": {"kind": "SERMON"}},
         ]}
fonte = repertorio.FonteCultos("arquivo", "local", None, os.path.join(tempfile.mkdtemp(), "c.json"), lambda: {},
                               lambda titulo: None, buscar=lambda: CULTO)
fonte.atualizar()
ponte._ao_vivo["valor"] = ponte._montar_ao_vivo()
ponte._pecas["repertorio"] = fonte          # depois: o _montar_ao_vivo poe a fonte local do config
ponte._pecas["roteiro"] = roteiro.Roteiro()
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}

print("\n== programacao pelo roteiro do ChurchManager")
op = cli.get("/api/operador").get_json()["operador"]
prog = op["programacao"]
conferir("a faixa vem do roteiro (so os momentos)", prog and [i["id"] for i in prog["itens"]] == ["i-pre", "i-louvor", "i-avisos", "i-oracao", "i-palavra"], prog)
tipos = {i["id"]: i["tipo"] for i in prog["itens"]}
conferir("tipo vem do item (kind), nao do nome", tipos["i-pre"] == "preparacao" and tipos["i-louvor"] == "louvor" and tipos["i-palavra"] == "palavra", tipos)
conferir("momento generico casa pela cue local quando existe", tipos["i-avisos"] == "avisos")
conferir("sem par: geral, sem acoes", tipos["i-oracao"] == "geral" and not [i for i in prog["itens"] if i["id"] == "i-oracao"][0]["cue"])
conferir("louvor e palavra ligados as cues locais", [i["cue"] for i in prog["itens"] if i["id"] in ("i-louvor", "i-palavra")] == ["louvor", "pregacao"])

antes_holy, antes_obs = len(holy.historico), (obs.pedidos[:] if hasattr(obs, "pedidos") else None)
r = cli.post("/api/operador/acao", json={"tipo": "momento", "item": "i-louvor"}, headers=H)
conferir("marcar pelo item do roteiro", r.status_code == 200, r.get_json())
# Desde os momentos automaticos (13/12/2026): item do roteiro ligado a uma
# cue executa o momento (sem passos criticos), como tocar no momento.
conferir("item ligado a cue executa o momento", (r.get_json() or {}).get("momento") == "louvor", r.get_json())
conferir("sem transmitir/gravar sozinho", not [p for p in (obs.pedidos[len(antes_obs):] if antes_obs is not None else [])
                                                if str(p[0]) in ("StartStream", "StartRecord", "StopStream", "StopRecord")])
op = cli.get("/api/operador").get_json()["operador"]
conferir("o contexto vira louvor", op["contexto"] == "louvor" and op["programacao"]["atual"] == 1)
conferir("a ordem local acompanha (paineis antigos)", ponte._ordem_agora().get("atual_id") == "louvor")
cli.post("/api/operador/acao", json={"tipo": "momento", "item": "i-oracao"}, headers=H)
op = cli.get("/api/operador").get_json()["operador"]
conferir("item sem cue tambem vira o atual", op["programacao"]["atual"] == 3 and op["contexto"] == "geral")
ponte._pecas["roteiro"].ir(2)     # a musica do louvor
op = cli.get("/api/operador").get_json()["operador"]
conferir("musica atual: vale o momento de antes", op["programacao"]["atual"] in (1, 3))
conferir("item que sumiu: 404", cli.post("/api/operador/acao", json={"tipo": "momento", "item": "nao-existe"}, headers=H).status_code == 404)

print("\n== mapa por link do Drive/Docs e links protegidos")
from ponte import midia   # noqa: E402
pedidos = []
def _falso(endereco):
    pedidos.append(endereco)
    return b"%PDF-1.4 ..." if "drive.google.com" in endereco else "Verso 1\nTe amo".encode()
dados, tipo = midia.baixar_do_drive("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing", _falso)
conferir("Drive vira download direto do PDF", tipo == "pdf" and "uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz" in pedidos[-1])
dados, tipo = midia.baixar_do_drive("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit", _falso)
conferir("Docs vira texto exportado", tipo == "texto" and pedidos[-1].endswith("/export?format=txt"))
for ruim in ("http://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz", "https://malicioso.com/d/1AbCdEfGhIjKlMnOpQrStUvWxYz",
             "https://drive.google.com.evil.com/d/1AbCdEfGhIjKlMnOpQrStUvWxYz", "https://drive.google.com/semid"):
    try:
        midia.baixar_do_drive(ruim, _falso)
        conferir("recusa " + ruim, False)
    except midia.ErroMidia:
        conferir("recusa " + ruim, True)
try:
    midia.baixar_do_drive("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz", lambda e: b"<html>login</html>")
    conferir("pagina de login do Google nao passa como PDF", False)
except midia.ErroMidia:
    conferir("pagina de login do Google nao passa como PDF", True)
FORA = {"REMOTE_ADDR": "192.168.0.88"}
conferir("protecao desligada: link do pregador como antes", cli.get("/api/painel/pregador", environ_base=FORA).status_code == 200)
ponte._config.setdefault("operador", {})["proteger_rotas_antigas"] = True
conferir("protecao ligada: aparelho sem parear nao ve o link", cli.get("/api/painel/pregador", environ_base=FORA).status_code == 403)
conferir("protecao ligada: o PC ve", cli.get("/api/painel/pregador").status_code == 200)
ponte._config["operador"]["proteger_rotas_antigas"] = False

print("\n== resultado dos pedidos feitos pela web")
ponte._remoto.update({"aceita": True, "ate": None})
ponte._pedido_da_web({"tipo": "painel", "corpo": {"tipo": "tela_preta", "ligar": True, "id_pedido": "p123"}})
res = cli.get("/api/painel").get_json().get("resultados_web") or []
conferir("o resultado do pedido volta no retrato", res and res[0]["id"] == "p123" and res[0]["ok"], res[:1])
ponte._remoto.update({"aceita": False, "ate": None})
ponte._pedido_da_web({"tipo": "painel", "corpo": {"tipo": "tela_preta", "ligar": False, "id_pedido": "p124"}})
res = cli.get("/api/painel").get_json()["resultados_web"]
conferir("recusa tambem volta, como falha", res[0]["id"] == "p124" and not res[0]["ok"], res[0])

print("\n== percurso no palco (modo real, so calibrado)")
import copy as _copy   # noqa: E402
import time as _time   # noqa: E402
from ponte import adaptador_luz   # noqa: E402
modelo = _copy.deepcopy(ponte._templo.ativo())
teto = next(e for e in modelo["equipamentos"] if e["tipo"].startswith("teto"))
modelo["percursos"] = [{"id": "p1", "nome": "Vai e volta", "equipamentos": [teto["id"]], "segundos": 1,
                        "pontos": [{"x": 0, "y": 0}, {"x": 10, "y": 0}]}]
ponte._templo.salvar_rascunho(modelo)
ponte._templo.ativar()
ponte._acao_do_painel({"tipo": "cena_luz", "cena": "louvor"}, "local")
r = cli.post("/api/templo/estudio/percurso", json={"id": "p1"}, headers=H)
conferir("percurso sem modo real: so no desenho", r.status_code == 409)
cli.post("/api/templo/estudio/real", json={"ligar": True, "confirmado": True}, headers=H)
r = cli.post("/api/templo/estudio/percurso", json={"id": "p1"}, headers=H)
conferir("refletor sem calibracao: recusa", r.status_code == 409 and "calibra" in r.get_json()["erro"], r.get_json())
teto["calibracao"] = adaptador_luz.calibrar([{"x": 0, "y": 0, "pan": 10, "tilt": 20}, {"x": 10, "y": 0, "pan": 110, "tilt": 20},
                                             {"x": 0, "y": 5, "pan": 10, "tilt": 70}])
ponte._templo.salvar_rascunho(modelo)
ponte._templo.ativar()
r = cli.post("/api/templo/estudio/percurso", json={"id": "p1"}, headers=H)
conferir("calibracao medida mas nao validada: movimento real recusado (v0.2)", r.status_code == 409 and "validada" in r.get_json()["erro"], r.get_json())
teto["calibracao"]["estado"] = "validado"   # como se tivesse sido conferida na igreja
ponte._templo.salvar_rascunho(modelo)
ponte._templo.ativar()
r = cli.post("/api/templo/estudio/percurso", json={"id": "p1"}, headers=H)
conferir("percurso calibrado anda no palco", r.status_code == 200, r.get_json())
base_teto = next(v["endereco"] for v in modelo["vinculos"] if v["id"] == teto["vinculo"])
vistos = set()
for _ in range(6):
    _time.sleep(0.12)
    vistos.add(ponte._contexto["luzes"].retrato()["canais"].get(str(base_teto)))
conferir("o pan muda ao longo do percurso", len(vistos) >= 3, vistos)
ponte._acao_do_painel({"tipo": "cena_luz", "cena": "pregacao"}, "local")
_time.sleep(0.25)
conferir("trocar a cena para o percurso", ponte._percurso["id"] is None)
esperado = {int(c): int(v) for c, v in (ponte._contexto["looks"].get("pregacao") or {}).items()}
agora = {int(c): v for c, v in ponte._contexto["luzes"].retrato()["canais"].items()}
conferir("depois de trocar a cena, fica a cena nova (o percurso nao grava por cima)",
         all(agora.get(c, 0) == v for c, v in esperado.items()) and all(c in esperado or v == 0 for c, v in agora.items()),
         {c: (agora.get(c), v) for c, v in esperado.items() if agora.get(c, 0) != v})

# Tocar duas vezes e depois Parar: nenhuma thread fica viva.
import threading as _th   # noqa: E402
cli.post("/api/templo/estudio/percurso", json={"id": "p1"}, headers=H)
cli.post("/api/templo/estudio/percurso", json={"id": "p1"}, headers=H)
_time.sleep(0.25)
cli.post("/api/templo/estudio/percurso", json={"acao": "parar"}, headers=H)
_time.sleep(0.3)
vivas = [t for t in _th.enumerate() if t.name != "MainThread" and getattr(t, "_target", None) is ponte._tocar_percurso]
conferir("tocar duas vezes e parar: nenhuma thread de percurso viva", not vivas and ponte._percurso["id"] is None, vivas)

# Apagao durante o percurso: a luz fica apagada.
cli.post("/api/templo/estudio/percurso", json={"id": "p1"}, headers=H)
_time.sleep(0.2)
r = cli.post("/api/luz/apagar")
_time.sleep(0.35)
conferir("apagao para o percurso e a luz fica apagada", r.status_code == 200 and ponte._percurso["id"] is None
         and not ponte._contexto["luzes"].retrato()["canais"], ponte._contexto["luzes"].retrato()["canais"])

# O percurso so escreve pan/tilt: o resto da cena fica.
ponte._acao_do_painel({"tipo": "cena_luz", "cena": "louvor"}, "local")
cena = dict(ponte._contexto["luzes"].retrato()["canais"])
cli.post("/api/templo/estudio/percurso", json={"id": "p1"}, headers=H)
_time.sleep(0.3)
depois = ponte._contexto["luzes"].retrato()["canais"]
pos = {str(c) for c in adaptador_luz.canais_de_posicao(modelo, [teto["id"]])}
conferir("o percurso so mexe na posicao", all(depois.get(c) == v for c, v in cena.items() if c not in pos), pos)
cli.post("/api/templo/estudio/percurso", json={"acao": "parar"}, headers=H)

# USB-DMX: aplicar parcial mantem o resto (como os outros drivers).
from ponte import dmx_usb   # noqa: E402
u = dmx_usb.ClienteUsbDmx("arquivo", reenvio_segundos=5)
u.aplicar({1: 200, 2: 100})
u.aplicar({2: 50})
conferir("USB-DMX: canal nao enviado fica como estava", u._quadro[0] == 200 and u._quadro[1] == 50)
u.parar()
cli.post("/api/templo/estudio/percurso", json={"id": "p1"}, headers=H)
cli.post("/api/templo/estudio/real", json={"ligar": False}, headers=H)
_time.sleep(0.25)
conferir("sair do modo real para o percurso", ponte._percurso["id"] is None)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
