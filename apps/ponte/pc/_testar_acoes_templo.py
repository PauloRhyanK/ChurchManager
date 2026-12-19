"""Luzes do templo nas acoes dos momentos e nas rotas (19/12/2026):

    python _testar_acoes_templo.py

Passo `templo` do motor de cues (adaptador falso), ida e volta em ajustes.py e
as rotas /api/luzes-templo com o cliente de teste do Flask. Nada sai para
equipamento: o adaptador das rotas e um falso."""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())

from ponte import ajustes, cues  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:160] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


class Templo:
    """Adaptador falso: T3 nunca responde."""

    def __init__(self):
        self.pedidos = []
        self.config = []
        self.driver_nome = "simulado"

    def ids(self):
        return ["T1", "T2", "T3"]

    def aplicar(self, estado):
        self.pedidos.append(dict(estado))
        return {i: {"ok": i != "T3", "detalhe": "ok" if i != "T3" else "sem resposta"} for i in estado}

    def listar(self):
        return [{"id": i, "nome": "Luz " + i, "configurada": i != "T3", "ligada": None, "online": None, "erro": None}
                for i in self.ids()]

    def testar(self, ident, ligada):
        return {"ok": ident != "T3", "detalhe": "teste " + ident}

    def descobrir(self):
        return [{"device_id": "abc", "nome": "Modulo", "online": True}]

    ultimo_erro = None

    def salvar_config(self, dados):
        if not isinstance(dados.get("luzes"), list):
            return {"ok": False, "erro": "luzes precisa ser uma lista", "config": self.retrato_config()}
        self.config.append(dados)
        return {"ok": True, "erro": None, "config": self.retrato_config()}

    def retrato_config(self):
        return {"driver": "simulado", "tuya": {"regiao": "us", "client_id": "", "tem_segredo": False, "uid": ""}, "luzes": []}


print("\n== passo `templo` do motor de cues")
fake = Templo()
ctx = {"luzes_templo": fake}
r = cues.executar({"passos": [{"templo": {"T1": True, "T2": False}}]}, ctx)
conferir("rotulo e resultado ok", r[0]["sistema"] == "Luzes do templo" and r[0]["estado"] == "ok", r)
conferir("so as luzes citadas mudam", fake.pedidos == [{"T1": True, "T2": False}], fake.pedidos)
fake.pedidos.clear()
r = cues.executar({"passos": [{"templo": "todas_ligadas"}]}, ctx)
conferir("todas_ligadas manda todas as luzes ligadas",
         fake.pedidos == [{"T1": True, "T2": True, "T3": True}], (r, fake.pedidos))
conferir("...e a que nao responde aparece como erro do passo (so ele)", r[0]["estado"] == "erro" and "T3" in r[0]["detalhe"], r)
fake.pedidos.clear()
r = cues.executar({"passos": [{"templo": "todas_desligadas"}]}, ctx)
conferir("todas_desligadas", fake.pedidos == [{"T1": False, "T2": False, "T3": False}], fake.pedidos)
r = cues.executar({"passos": [{"templo": {"T1": True}}, {"esperar": 0}]}, {})
conferir("sem adaptador: passo pulado com aviso e a cue segue", [x["estado"] for x in r] == ["pulado", "ok"] and r[0]["detalhe"], r)
for ruim, nome in (("quase", "texto desconhecido"), ({"T1": "sim"}, "valor que nao e booleano"), ({}, "sem luzes"), (5, "formato errado")):
    r = cues.executar({"passos": [{"templo": ruim}]}, ctx)
    conferir(nome + ": erro no passo, sem estourar", r[0]["estado"] == "erro", r)


class Quebra(Templo):
    def aplicar(self, estado):
        raise RuntimeError("nuvem fora")


r = cues.executar({"passos": [{"templo": {"T1": True}}, {"esperar": 0}]}, {"luzes_templo": Quebra()})
conferir("adaptador que estoura: erro no passo, a cue segue", [x["estado"] for x in r] == ["erro", "ok"], r)

print("\n== ajustes.py: ida e volta")
tela = ajustes._acoes_dos_momentos({
    "louvor": [{"tipo": "templo", "luzes": {"T1": True, "T2": False}}],
    "fim": [{"tipo": "templo", "luzes": "todas_desligadas"}]})
conferir("validacao aceita as duas formas", tela["louvor"][0]["luzes"] == {"T1": True, "T2": False} and tela["fim"][0]["luzes"] == "todas_desligadas", tela)
motor = ajustes.passos_da_cue(tela["louvor"] + tela["fim"])
conferir("passos_da_cue", motor == [{"templo": {"T1": True, "T2": False}}, {"templo": "todas_desligadas"}], motor)
volta, perdidos = ajustes.tela_da_cue(motor)
conferir("tela_da_cue devolve o mesmo", volta == tela["louvor"] + tela["fim"] and perdidos == 0, (volta, perdidos))
volta, perdidos = ajustes.tela_da_cue([{"templo": {"T1": "sim"}}])
conferir("passo mal escrito conta como perdido", volta == [] and perdidos == 1, (volta, perdidos))
for ruim, nome in (({"tipo": "templo"}, "sem luzes"), ({"tipo": "templo", "luzes": {}}, "luzes vazias"),
                   ({"tipo": "templo", "luzes": {"T1": "sim"}}, "valor nao booleano"),
                   ({"tipo": "templo", "luzes": {"T 1; rm": True}}, "id estranho"),
                   ({"tipo": "templo", "luzes": "todas"}, "texto desconhecido")):
    try:
        ajustes._acoes_dos_momentos({"x": [ruim]})
        conferir(nome + " e recusado", False)
    except ValueError:
        conferir(nome + " e recusado", True)
conferir("o passo entra na lista de tipos", "templo" in ajustes.TIPOS_DE_PASSO)

print("\n== rotas /api/luzes-templo")
import app as ponte  # noqa: E402
from ponte import acesso  # noqa: E402

ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
conferir("o app monta o adaptador (simulacao)", ponte._contexto.get("luzes_templo") is not None)
real = ponte._contexto.get("luzes_templo")
conferir("o adaptador tem aplicar() e ids()", hasattr(real, "aplicar") and hasattr(real, "ids"))
fake = Templo()
ponte._contexto["luzes_templo"] = fake
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
FORA = {"REMOTE_ADDR": "192.168.0.77"}

conferir("a pagina abre", cli.get("/luzes-templo").status_code in (200, 404) and cli.get("/luzes-templo").status_code != 500)
r = cli.get("/api/luzes-templo")
j = r.get_json() or {}
conferir("GET devolve driver, configurado, luzes e config",
         r.status_code == 200 and j.get("driver") == "simulado" and j.get("configurado") is True and len(j.get("luzes")) == 3 and "config" in j and j.get("local") is True
         and "tem_segredo" in j["config"] and "tuya" in j["config"], j)
r = cli.post("/api/luzes-templo/aplicar", json={"luzes": {"T1": True}}, headers=H)
conferir("aplicar no PC da projecao", r.status_code == 200 and r.get_json()["T1"]["ok"] is True and fake.pedidos[-1] == {"T1": True}, r.get_json())
r = cli.post("/api/luzes-templo/aplicar", json={"luzes": {"T1": True, "T3": False}}, headers=H)
conferir("uma luz sem resposta: so ela vem com ok falso", r.status_code == 200 and r.get_json()["T1"]["ok"] is True and r.get_json()["T3"]["ok"] is False, r.get_json())
conferir("o pedido fica no historico", any(h["titulo"].startswith("Luzes do templo") for h in ponte._historico))
for corpo, nome in (({"luzes": {"T9": True}}, "luz que nao existe"), ({"luzes": {"T1": "sim"}}, "valor nao booleano"), ({"luzes": {}}, "vazio"), ({}, "sem luzes")):
    r = cli.post("/api/luzes-templo/aplicar", json=corpo, headers=H)
    conferir(nome + ": 400", r.status_code == 400, r.get_json())
r = cli.post("/api/luzes-templo/aplicar", json={"luzes": {"T1": True}})
conferir("sem a marca do painel: recusado", r.status_code == 403)
r = cli.post("/api/luzes-templo/T1/testar", json={"ligada": True}, headers=H)
conferir("testar uma luz", r.status_code == 200 and r.get_json()["ok"] is True, r.get_json())
conferir("testar luz que nao existe: 404", cli.post("/api/luzes-templo/T9/testar", json={"ligada": True}, headers=H).status_code == 404)
conferir("testar sem dizer ligar/desligar: 400", cli.post("/api/luzes-templo/T1/testar", json={}, headers=H).status_code == 400)
r = cli.post("/api/luzes-templo/config", json={"driver": "simulado", "luzes": []}, headers=H)
conferir("config no PC da projecao", r.status_code == 200 and fake.config, r.get_json())
r = cli.post("/api/luzes-templo/config", json={"luzes": "x"}, headers=H)
conferir("config invalida: 400 com o motivo", r.status_code == 400 and "luzes" in r.get_json()["erro"], r.get_json())
conferir("descobrir no PC da projecao", cli.post("/api/luzes-templo/descobrir", json={}, headers=H).get_json().get("dispositivos")[0]["device_id"] == "abc")
fake.descobrir, fake.ultimo_erro = (lambda: []), "credenciais recusadas"
r = cli.post("/api/luzes-templo/descobrir", json={}, headers=H)
conferir("descobrir sem achar nada e com motivo: 400 com o erro", r.status_code == 400 and r.get_json()["erro"] == "credenciais recusadas", r.get_json())


def parear(perfil, nome):
    token, _ = ponte._acesso.parear(ponte._acesso.gerar_codigo(perfil), nome, "teste-" + perfil)
    return token


celular, supervisor, olhar = parear("operador", "Celular"), parear("supervisor", "Supervisor"), parear("acompanhar", "Tela")
cli.set_cookie(acesso.COOKIE, celular)
fake.pedidos.clear()
conferir("operador pareado ve as luzes", cli.get("/api/luzes-templo", environ_base=FORA).status_code == 200)
r = cli.post("/api/luzes-templo/aplicar", json={"luzes": {"T2": False}}, headers=H, environ_base=FORA)
conferir("operador pareado aplica", r.status_code == 200 and fake.pedidos == [{"T2": False}], r.get_json())
conferir("operador pareado testa", cli.post("/api/luzes-templo/T1/testar", json={"ligada": False}, headers=H, environ_base=FORA).status_code == 200)
conferir("operador pareado NAO grava a config (so o PC da projecao)",
         cli.post("/api/luzes-templo/config", json={"luzes": []}, headers=H, environ_base=FORA).status_code == 403)
conferir("operador pareado NAO procura dispositivos",
         cli.post("/api/luzes-templo/descobrir", json={}, headers=H, environ_base=FORA).status_code == 403)
for nome, token in (("quem so acompanha", olhar), ("supervisor sem intervencao", supervisor), ("sem parear", None)):
    if token:
        cli.set_cookie(acesso.COOKIE, token)
    else:
        cli.delete_cookie(acesso.COOKIE)
    fake.pedidos.clear()
    r = cli.post("/api/luzes-templo/aplicar", json={"luzes": {"T1": True}}, headers=H, environ_base=FORA)
    conferir(nome + ": nao aplica", r.status_code == 403 and not fake.pedidos, r.status_code)
cli.delete_cookie(acesso.COOKIE)
conferir("sem parear nem a leitura", cli.get("/api/luzes-templo", environ_base=FORA).status_code == 403)

# O adaptador de verdade, em simulacao: driver simulado, sem ler credenciais nem falar com a nuvem.
ponte._contexto["luzes_templo"] = real
conferir("simulacao usa o driver simulado", real.driver_nome == "simulado", real.driver_nome)
cli.delete_cookie(acesso.COOKIE)
r = cli.post("/api/luzes-templo/config", json={"luzes": [{"id": "T1", "nome": "Entrada", "device_id": "sim-1"}]}, headers=H)
conferir("config no adaptador real grava", r.status_code == 200, r.get_json())
r = cli.post("/api/luzes-templo/aplicar", json={"luzes": {"T1": True}}, headers=H)
conferir("aplicar no adaptador real (simulado)", r.status_code == 200 and r.get_json()["T1"]["ok"] is True, r.get_json())
j = cli.get("/api/luzes-templo").get_json()
conferir("e a luz fica ligada", [l for l in j["luzes"] if l["id"] == "T1"][0]["ligada"] is True, j)
r = cli.post("/api/luzes-templo/config", json={"driver": "inventado"}, headers=H)
conferir("config invalida no adaptador real: 400", r.status_code == 400 and r.get_json().get("erro"), r.get_json())

ponte._contexto["luzes_templo"] = None
conferir("sem adaptador as rotas respondem 409", cli.get("/api/luzes-templo").status_code == 409
         and cli.post("/api/luzes-templo/aplicar", json={"luzes": {"T1": True}}, headers=H).status_code == 409)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
