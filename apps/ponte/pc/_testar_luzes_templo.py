"""As luzes do templo (Smart Life/Tuya) sem internet: python _testar_luzes_templo.py"""
import json
import os
import stat
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import luzes_templo as lt  # noqa: E402

import logging  # noqa: E402

FALHAS = []
LOGS = []


class _Captura(logging.Handler):
    def emit(self, registro):
        LOGS.append(registro.getMessage())


logging.getLogger("ponte.luzes_templo").addHandler(_Captura())
logging.getLogger("ponte.luzes_templo").propagate = False
SEGREDO = "segredo-teste"


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


class Timeout(Exception):
    """Faz o papel do requests.exceptions.Timeout (so o nome importa)."""


class ConnectionError(Exception):  # noqa: A001 - o nome e o do requests
    pass


class Resposta:
    def __init__(self, corpo, status=200):
        self._corpo, self.status_code = corpo, status

    def json(self):
        if isinstance(self._corpo, Exception):
            raise self._corpo
        return self._corpo


def ok(resultado):
    return Resposta({"success": True, "result": resultado, "t": 1})


def recusa(codigo, msg="erro"):
    return Resposta({"success": False, "code": codigo, "msg": msg, "t": 1})


class FalsaTuya:
    """Sessao falsa no lugar do requests.Session: guarda as chamadas e responde como a Tuya."""

    def __init__(self, dispositivos=None, atraso=0.0):
        self.chamadas = []
        self.trava = threading.Lock()
        self.atraso = atraso
        self.token_n = 0
        self.invalidar_proximo_comando = 0   # quantos comandos respondem "token invalido"
        self.falha = {}                      # device_id -> excecao a levantar
        self.estado = {}                     # device_id -> {codigo: valor}
        self.online = {}
        self.dispositivos = dispositivos
        self.resp_dispositivos = None
        self.codigos_aceitos = {}            # device_id -> codigo que o aparelho aceita (padrao: switch_1)
        self.max_simultaneas = 0
        self._ativas = 0

    def request(self, metodo, url, headers=None, data=None, timeout=None):
        with self.trava:
            self.chamadas.append({"metodo": metodo, "url": url, "headers": dict(headers or {}),
                                  "data": data, "timeout": timeout})
            self._ativas += 1
            self.max_simultaneas = max(self.max_simultaneas, self._ativas)
        try:
            if self.atraso and "/commands" in url:
                time.sleep(self.atraso)
            return self._responder(metodo, url, data)
        finally:
            with self.trava:
                self._ativas -= 1

    def _responder(self, metodo, url, data):
        caminho = url.split("openapi.", 1)[1].split("/", 1)[1]
        caminho = "/" + caminho
        if caminho.startswith("/v1.0/token"):
            with self.trava:
                self.token_n += 1
                n = self.token_n
            return ok({"access_token": "TOKEN-{}".format(n), "expire_time": 7200, "refresh_token": "r", "uid": "uid-do-token"})
        partes = caminho.split("?")[0].split("/")
        if "/devices" in caminho and "/users/" not in caminho:
            dev = partes[3]
            if dev in self.falha:
                raise self.falha[dev]
            if caminho.endswith("/commands"):
                with self.trava:
                    if self.invalidar_proximo_comando > 0:
                        self.invalidar_proximo_comando -= 1
                        return recusa(1010, "token invalid")
                cmd = json.loads(data.decode("utf-8"))["commands"][0]
                aceito = self.codigos_aceitos.get(dev, "switch_1")
                if cmd["code"] != aceito:
                    return recusa(2008, "command or value not support")
                self.estado.setdefault(dev, {})[cmd["code"]] = cmd["value"]
                return ok(True)
            if caminho.endswith("/status"):
                est = self.estado.get(dev, {self.codigos_aceitos.get(dev, "switch_1"): False})
                return ok([{"code": k, "value": v} for k, v in est.items()])
            return ok({"id": dev, "online": self.online.get(dev, True)})
        if "/users/" in caminho:
            if self.resp_dispositivos is not None:
                return self.resp_dispositivos
            return ok(self.dispositivos or [])
        return recusa(404, "rota desconhecida")


def montar(pasta, falsa, **extra):
    """LuzesTemplo com o driver Tuya apontando para a sessao falsa (sem internet)."""
    relogio = extra.pop("agora", time.time)

    def fabrica(nome, cfg):
        if nome != "tuya_nuvem":
            return None
        return lt.DriverTuyaNuvem(cfg["tuya"], sessao=falsa, agora=relogio,
                                  gerar_nonce=lambda: "nonce-fixo")
    return lt.LuzesTemplo(pasta, fabrica_driver=fabrica)


def config_tuya(luzes=None, **tuya):
    t = {"regiao": "us", "client_id": "abc123", "client_secret": SEGREDO, "uid": "uid-1"}
    t.update(tuya)
    return {"driver": "tuya_nuvem", "tuya": t,
            "luzes": luzes or [{"id": "T{}".format(i), "nome": "Luz {}".format(i), "device_id": "dev{}".format(i)}
                               for i in range(1, 9)]}


print("\n1. Driver simulado e o padrao")
with tempfile.TemporaryDirectory() as pasta:
    x = lt.LuzesTemplo(pasta)
    conferir("driver simulado por padrao", x.driver_nome == "simulado", x.driver_nome)
    conferir("8 luzes T1..T8", x.ids() == ["T{}".format(i) for i in range(1, 9)], x.ids())
    ls = x.listar()
    conferir("nomes genericos", [l["nome"] for l in ls] == ["Luz {}".format(i) for i in range(1, 9)])
    conferir("chaves de listar", set(ls[0]) == {"id", "nome", "configurada", "ligada", "online", "erro"}, sorted(ls[0]))
    conferir("simulado: tudo desligado e sem erro", all(l["ligada"] is False and l["erro"] is None for l in ls))
    r = x.aplicar({"T1": True, "T2": True, "T3": False})
    conferir("aplicar devolve ok por luz", r == {"T1": {"ok": True, "detalhe": "ligada"},
                                                 "T2": {"ok": True, "detalhe": "ligada"},
                                                 "T3": {"ok": True, "detalhe": "desligada"}}, r)
    ligadas = {l["id"]: l["ligada"] for l in x.listar()}
    conferir("o estado fica na memoria", ligadas["T1"] and ligadas["T2"] and not ligadas["T3"], ligadas)
    conferir("luz desconhecida: ok False, sem excecao", x.aplicar({"T99": True})["T99"]["ok"] is False)
    conferir("valor invalido: ok False", x.aplicar({"T1": "talvez"})["T1"]["ok"] is False)
    conferir("aplicar(None) nao levanta", x.aplicar(None) == {})
    conferir("testar", x.testar("T4", True) == {"ok": True, "detalhe": "ligada"} and x.listar()[3]["ligada"] is True)
    conferir("testar luz desconhecida", x.testar("T0", True)["ok"] is False)
    conferir("nao grava arquivo sem salvar_config", not os.path.exists(os.path.join(pasta, "luzes_templo.json")))
    conferir("descobrir no simulado", len(x.descobrir()) == 8 and x.ultimo_erro is None)

print("\n2. Config: gravacao, permissao e o segredo nunca vaza")
with tempfile.TemporaryDirectory() as pasta:
    falsa = FalsaTuya()
    x = montar(pasta, falsa)
    s = x.salvar_config(config_tuya())
    conferir("salvar ok", s["ok"] is True and s["erro"] is None, s)
    caminho = os.path.join(pasta, "luzes_templo.json")
    conferir("arquivo criado", os.path.isfile(caminho))
    if os.name == "posix":
        conferir("permissao 600", stat.S_IMODE(os.stat(caminho).st_mode) == 0o600, oct(os.stat(caminho).st_mode))
    conferir("sem resto de gravacao temporaria", os.listdir(pasta) == ["luzes_templo.json"], os.listdir(pasta))
    gravado = json.load(open(caminho, encoding="utf-8"))
    conferir("o segredo fica so no arquivo", gravado["tuya"]["client_secret"] == SEGREDO)
    ret = x.retrato_config()
    conferir("retrato sem o segredo", SEGREDO not in json.dumps(ret) and "client_secret" not in json.dumps(ret), ret["tuya"])
    conferir("retrato diz tem_segredo", ret["tuya"]["tem_segredo"] is True and ret["tuya"]["client_id"] == "abc123")
    x.aplicar({"T1": True})
    tudo = json.dumps(x.listar()) + json.dumps(x.aplicar({"T1": False, "T2": True})) + json.dumps(x.descobrir())
    conferir("listar/aplicar/descobrir sem segredo nem token", SEGREDO not in tudo and "TOKEN-" not in tudo)
    s2 = x.salvar_config({"tuya": {"regiao": "eu", "client_secret": ""}})
    conferir("salvar sem segredo mantem o guardado", s2["ok"] and
             json.load(open(caminho, encoding="utf-8"))["tuya"]["client_secret"] == SEGREDO and
             s2["config"]["tuya"]["regiao"] == "eu")
    y = lt.LuzesTemplo(pasta)
    conferir("outra instancia le o arquivo", y.driver_nome == "tuya_nuvem" and y.retrato_config()["tuya"]["tem_segredo"])
    conferir("config nova nao tem segredo", lt.LuzesTemplo(tempfile.mkdtemp()).retrato_config()["tuya"]["tem_segredo"] is False)
    conferir("driver invalido recusado", x.salvar_config({"driver": "zigbee"})["ok"] is False)
    conferir("regiao invalida recusada", x.salvar_config({"tuya": {"regiao": "xx"}})["ok"] is False)
    conferir("device_id invalido recusado", x.salvar_config({"luzes": [{"id": "T1", "device_id": "../x"}]})["ok"] is False)
    conferir("dados que nao sao dict nao levantam", x.salvar_config("lixo")["ok"] is False)
    x.salvar_config({"luzes": [{"id": "T2", "nome": "Entrada", "device_id": "novo2"}]})
    l2 = [l for l in x.retrato_config()["luzes"] if l["id"] == "T2"][0]
    conferir("salvar so uma luz mexe so nela", l2 == {"id": "T2", "nome": "Entrada", "device_id": "novo2"}
             and len(x.ids()) == 8, l2)
    with open(caminho, "w") as f:
        f.write("{isto nao e json")
    conferir("arquivo corrompido: volta ao padrao sem excecao",
             lt.LuzesTemplo(pasta).driver_nome == "simulado" and len(lt.LuzesTemplo(pasta).ids()) == 8)

print("\n3. Assinatura HMAC-SHA256 v2 deterministica")
# Valores conferidos a parte com `openssl dgst -sha256 -hmac`.
sig_token = lt.assinar("abc123", SEGREDO, "", "1700000000000", "nonce-fixo", "GET", "/v1.0/token?grant_type=1")
conferir("pedido do token (sem access_token)",
         sig_token == "653EBDFF9AE8EE3FB48D6DD53F8705AE1DB6C78CCFC250657A06B165DA4AD2F4", sig_token)
corpo = '{"commands":[{"code":"switch_1","value":true}]}'
sig_cmd = lt.assinar("abc123", SEGREDO, "TOKEN-X", "1700000000000", "nonce-fixo", "POST",
                     "/v1.0/devices/dev1/commands", corpo)
conferir("comando com token e corpo",
         sig_cmd == "D12DE19CA3430CFD55BE140D632B0A680B89ABB96E93F1D753016FCA3A7622FF", sig_cmd)
conferir("e em maiusculas", sig_cmd == sig_cmd.upper())
falsa = FalsaTuya()
drv = lt.DriverTuyaNuvem({"regiao": "us", "client_id": "abc123", "client_secret": SEGREDO},
                         sessao=falsa, agora=lambda: 1700000000.0, gerar_nonce=lambda: "nonce-fixo")
drv.definir("dev1", True)
c_token, c_cmd = falsa.chamadas[0], falsa.chamadas[1]
conferir("1a chamada e o token, pela regiao us",
         c_token["url"] == "https://openapi.tuyaus.com/v1.0/token?grant_type=1" and c_token["metodo"] == "GET", c_token["url"])
conferir("sign do token confere", c_token["headers"]["sign"] == sig_token and "access_token" not in c_token["headers"])
conferir("t e nonce injetados", c_token["headers"]["t"] == "1700000000000" and c_token["headers"]["nonce"] == "nonce-fixo"
         and c_token["headers"]["sign_method"] == "HMAC-SHA256" and c_token["headers"]["client_id"] == "abc123")
conferir("comando: POST em /commands com o corpo certo",
         c_cmd["metodo"] == "POST" and c_cmd["url"].endswith("/v1.0/devices/dev1/commands")
         and c_cmd["data"].decode() == corpo, c_cmd["data"])
conferir("sign do comando usa o token recebido",
         c_cmd["headers"]["sign"] == lt.assinar("abc123", SEGREDO, "TOKEN-1", "1700000000000", "nonce-fixo", "POST",
                                                "/v1.0/devices/dev1/commands", corpo)
         and c_cmd["headers"]["access_token"] == "TOKEN-1")
conferir("tempo limite de 6 s em cada chamada", all(c["timeout"] == 6.0 for c in falsa.chamadas))
for regiao, host in (("eu", "tuyaeu"), ("cn", "tuyacn"), ("in", "tuyain")):
    f = FalsaTuya()
    lt.DriverTuyaNuvem({"regiao": regiao, "client_id": "a", "client_secret": "b"}, sessao=f).definir("d", True)
    conferir("regiao {}".format(regiao), f.chamadas[0]["url"].startswith("https://openapi.{}.com/".format(host)), f.chamadas[0]["url"])

print("\n4. Falha de rede vira erro da luz e nao derruba as outras")
with tempfile.TemporaryDirectory() as pasta:
    falsa = FalsaTuya()
    x = montar(pasta, falsa)
    x.salvar_config(config_tuya())
    falsa.falha["dev2"] = Timeout("Read timed out. (read timeout=6) senha {}".format(SEGREDO))
    falsa.falha["dev3"] = ConnectionError("Max retries exceeded {}".format(SEGREDO))
    falsa.falha["dev4"] = ValueError("estourou " + SEGREDO)
    r = x.aplicar({"T{}".format(i): True for i in range(1, 9)})
    conferir("5 luzes ok", sum(1 for v in r.values() if v["ok"]) == 5, r)
    conferir("T2 = tempo esgotado", r["T2"] == {"ok": False, "detalhe": "sem resposta (tempo esgotado)"}, r["T2"])
    conferir("T3 = sem rede", r["T3"] == {"ok": False, "detalhe": "sem rede"}, r["T3"])
    conferir("T4 = falha de comunicacao", r["T4"]["ok"] is False and SEGREDO not in r["T4"]["detalhe"], r["T4"])
    conferir("o segredo nao aparece em nenhuma mensagem", SEGREDO not in json.dumps(r))
    ls = {l["id"]: l for l in x.listar()}
    conferir("listar: luz com falha traz erro e as outras seguem",
             ls["T2"]["erro"] == "sem resposta (tempo esgotado)" and ls["T1"]["erro"] is None
             and ls["T1"]["ligada"] is True and ls["T1"]["online"] is True, ls["T2"])
    conferir("testar com falha nao levanta", x.testar("T2", True)["ok"] is False)
    falsa.falha.clear()
    falsa.online["dev5"] = False
    conferir("online False aparece", {l["id"]: l for l in x.listar()}["T5"]["online"] is False)

print("\n5. Luz sem device_id: vaga vazia (fora da lista de operar), a configurar")
with tempfile.TemporaryDirectory() as pasta:
    falsa = FalsaTuya()
    x = montar(pasta, falsa)
    x.salvar_config({"driver": "tuya_nuvem", "tuya": {"client_id": "abc123", "client_secret": SEGREDO}})
    ls = x.listar()
    conferir("vagas vazias ficam fora de listar() e de ids()", ls == [] and x.ids() == [], ls)
    conferir("...mas a config ainda mostra as 8 vagas", len(x.retrato_config()["luzes"]) == 8)
    r = x.aplicar({"T1": True})
    conferir("aplicar: ok False 'a configurar'", r == {"T1": {"ok": False, "detalhe": "a configurar"}}, r)
    conferir("sem device_id nao chama a Tuya", falsa.chamadas == [], len(falsa.chamadas))
    x.salvar_config({"luzes": [{"id": "T1", "device_id": "dev1"}]})
    conferir("depois de configurar, funciona", x.aplicar({"T1": True})["T1"]["ok"] is True and
             [l["id"] for l in x.listar()] == ["T1"] and x.listar()[0]["configurada"] is True and x.ids() == ["T1"])
    x2 = lt.LuzesTemplo(tempfile.mkdtemp(), fabrica_driver=lambda nome, cfg: lt.DriverTuyaNuvem(
        cfg["tuya"], sessao=FalsaTuya()))
    x2.salvar_config({"driver": "tuya_nuvem", "luzes": [{"id": "T1", "device_id": "d1"}]})
    r = x2.aplicar({"T1": True})
    conferir("sem Access ID/Secret: mensagem clara", r["T1"]["ok"] is False and "Access" in r["T1"]["detalhe"], r)

print("\n6. Paralelismo: 8 luzes nao demoram 8x")
with tempfile.TemporaryDirectory() as pasta:
    falsa = FalsaTuya(atraso=0.3)
    x = montar(pasta, falsa)
    x.salvar_config(config_tuya())
    t0 = time.time()
    r = x.aplicar({"T{}".format(i): True for i in range(1, 9)})
    dt = time.time() - t0
    conferir("as 8 deram ok", all(v["ok"] for v in r.values()), r)
    conferir("tempo perto de 1 atraso, nao de 8 (<1.2 s de 2.4 s)", dt < 1.2, "{:.2f}s".format(dt))
    conferir("varias chamadas ao mesmo tempo", falsa.max_simultaneas >= 4, falsa.max_simultaneas)
    conferir("um token so para as 8 luzes", falsa.token_n == 1, falsa.token_n)
    x.aplicar({"T1": False})
    conferir("token em cache no pedido seguinte", falsa.token_n == 1, falsa.token_n)

print("\n7. Token: cache ate expirar e uma renovacao se for invalido")
with tempfile.TemporaryDirectory() as pasta:
    falsa = FalsaTuya()
    agora = [1000.0]
    x = montar(pasta, falsa, agora=lambda: agora[0])
    x.salvar_config(config_tuya())
    x.aplicar({"T1": True})
    agora[0] += 3000
    x.aplicar({"T1": False})
    conferir("dentro da validade: reaproveita", falsa.token_n == 1, falsa.token_n)
    agora[0] += 5000          # passou das 2 h (menos a margem)
    x.aplicar({"T1": True})
    conferir("vencido: pede outro", falsa.token_n == 2, falsa.token_n)
    falsa.invalidar_proximo_comando = 1
    r = x.aplicar({"T1": False})
    conferir("token invalido: renova uma vez e o comando passa", r["T1"]["ok"] is True and falsa.token_n == 3, (r, falsa.token_n))
    falsa.invalidar_proximo_comando = 5
    r = x.aplicar({"T1": True})
    conferir("insistindo em invalido: desiste com erro (so 1 renovacao)",
             r["T1"]["ok"] is False and falsa.token_n == 4, (r, falsa.token_n))
    falsa.invalidar_proximo_comando = 0
    falsa2 = FalsaTuya()
    falsa2.invalidar_proximo_comando = 1
    y = montar(tempfile.mkdtemp(), falsa2)
    y.salvar_config(config_tuya())
    r = y.aplicar({"T{}".format(i): True for i in range(1, 9)})
    conferir("8 luzes com 1 token invalido: todas passam", all(v["ok"] for v in r.values()), r)

print("\n8. Codigo do interruptor: switch_1 ou o primeiro 'switch*'")
with tempfile.TemporaryDirectory() as pasta:
    falsa = FalsaTuya()
    falsa.codigos_aceitos["dev1"] = "switch_led"
    falsa.estado["dev1"] = {"switch_led": True, "bright_value": 80}
    x = montar(pasta, falsa)
    x.salvar_config(config_tuya())
    conferir("leitura acha o switch_led", x.listar()[0]["ligada"] is True, x.listar()[0])
    r = x.aplicar({"T1": False})
    comandos = [json.loads(c["data"])["commands"][0]["code"] for c in falsa.chamadas if c["url"].endswith("/commands")]
    conferir("comando usa switch_led", r["T1"]["ok"] and comandos[-1] == "switch_led" and falsa.estado["dev1"]["switch_led"] is False, comandos)
    f2 = FalsaTuya()
    f2.codigos_aceitos["dev1"] = "switch_led"
    f2.estado["dev1"] = {"switch_led": False}
    y = montar(tempfile.mkdtemp(), f2)
    y.salvar_config(config_tuya())
    r = y.aplicar({"T1": True})      # sem ler antes: tenta switch_1, a Tuya recusa, acha o switch_led
    conferir("sem leitura previa: tenta switch_1 e cai no switch_led", r["T1"]["ok"] and f2.estado["dev1"]["switch_led"] is True, r)
    f3 = FalsaTuya()
    f3.codigos_aceitos["dev1"] = "led_x"
    f3.estado["dev1"] = {"led_x": False}
    z = montar(tempfile.mkdtemp(), f3)
    z.salvar_config(config_tuya())
    conferir("aparelho sem nenhum switch: erro claro", z.aplicar({"T1": True})["T1"]["ok"] is False
             and z.listar()[0]["ligada"] is None)

print("\n9. Descobrir os dispositivos da conta, com resposta falsa")
with tempfile.TemporaryDirectory() as pasta:
    falsa = FalsaTuya(dispositivos=[
        {"id": "bf01", "name": "Módulo altar", "online": True, "category": "kg"},
        {"id": "bf02", "name": "Relé fundos", "online": False},
        {"name": "sem id"},
    ])
    x = montar(pasta, falsa)
    x.salvar_config(config_tuya())
    d = x.descobrir()
    conferir("lista device_id, nome e online", d == [{"device_id": "bf01", "nome": "Módulo altar", "online": True},
                                                      {"device_id": "bf02", "nome": "Relé fundos", "online": False}], d)
    conferir("GET /v1.0/users/{uid}/devices", falsa.chamadas[-1]["url"].endswith("/v1.0/users/uid-1/devices")
             and falsa.chamadas[-1]["metodo"] == "GET", falsa.chamadas[-1]["url"])
    falsa.resp_dispositivos = ok({"devices": [{"id": "bf09", "name": "Outra"}]})
    conferir("resposta em {devices: [...]}", x.descobrir() == [{"device_id": "bf09", "nome": "Outra", "online": None}])
    falsa.resp_dispositivos = recusa(1106, "permission deny")
    conferir("recusa da Tuya: lista vazia e motivo", x.descobrir() == [] and "permissão" in (x.ultimo_erro or ""), x.ultimo_erro)
    falsa.resp_dispositivos = Resposta(ValueError("nao e json"))
    conferir("resposta que nao e JSON nao levanta", x.descobrir() == [] and x.ultimo_erro)
    falsa.resp_dispositivos = None
    x.salvar_config({"tuya": {"uid": ""}})
    x.salvar_config({"tuya": {"uid": ""}})
    conferir("sem uid na config usa o uid do token", x.descobrir() != [] or "uid-do-token" in falsa.chamadas[-1]["url"], falsa.chamadas[-1]["url"])
    f2 = FalsaTuya()
    f2.falha = {}
    y = lt.LuzesTemplo(tempfile.mkdtemp(), fabrica_driver=lambda n, c: lt.DriverTuyaNuvem(c["tuya"], sessao=f2))
    y.salvar_config({"driver": "tuya_nuvem"})
    conferir("descobrir sem chaves: lista vazia, sem excecao", y.descobrir() == [])

print("\n10. Falha ao criar o driver nao derruba")
with tempfile.TemporaryDirectory() as pasta:
    def quebra(nome, cfg):
        raise RuntimeError("boom " + SEGREDO)
    x = lt.LuzesTemplo(pasta, fabrica_driver=quebra)
    conferir("cai no simulado", x.driver_nome == "simulado" and x.aplicar({"T1": True})["T1"]["ok"])

print("\n11. Log")
conferir("houve log de falhas, e nenhum com segredo ou token", len(LOGS) > 0 and not any(
    SEGREDO in m or "TOKEN-" in m for m in LOGS), len(LOGS))

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
