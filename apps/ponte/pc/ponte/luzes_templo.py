"""As 8 luzes do templo (liga/desliga), pelo Smart Life (Tuya). Sem Flask.

Nao sao DMX e NAO entram em mapa_luz.py: sao modulos Nova Digital MS 105 e um rele
Wi-Fi, todos no app Smart Life. So ligam e desligam.

    luzes = LuzesTemplo(pasta_dados)
    luzes.listar()                    # [{id, nome, configurada, ligada, online, erro}]
    luzes.aplicar({"T1": True})       # {"T1": {"ok": True, "detalhe": "ligada"}}
    luzes.descobrir()                 # [{device_id, nome, online}]   (dispositivos da conta)
    luzes.salvar_config(dados)        # {"ok": bool, "erro": str|None, "config": retrato}
    luzes.testar("T1", True)          # {"ok", "detalhe"}
    luzes.retrato_config()            # a config SEM o segredo (so "tem_segredo")
    luzes.ids()                       # ["T1", ..., "T7"]  (so as vagas com aparelho)
    luzes.driver_nome                 # "simulado" | "tuya_nuvem"
    luzes.retrato_grupos()            # {"grupos": [...], "cenas": [...]}
    luzes.salvar_grupos({"grupos": [...], "cenas": [...]})   # {"ok", "erro", "grupos", "cenas"}
    luzes.estado_da_cena("louvor")    # {"T1": True, ...} ou None (cena nao existe)
    luzes.aplicar_cena("louvor")      # {"ok", "erro", "nome", "luzes": {id: {"ok", "detalhe"}}}
    luzes.cena_valendo(lista)         # id da cena que bate com o estado real, ou None

Vaga vazia: luz sem device_id. Fica fora de ids(), de listar() e de "todas" (a
tela de configurar ve as 8 vagas pelo retrato_config). Excecao: driver simulado
sem NENHUMA vaga com aparelho (PC novo, treino): ai as 8 contam, para dar o que
treinar.

Grupos e cenas (no mesmo luzes_templo.json):
    "grupos": [{"id": "amarelas", "nome": "Amarelas", "luzes": ["T1", "T2", "T3"]}]
    "cenas":  [{"id": "louvor", "nome": "Louvor", "grupos": {"amarelas": true, "brancas": false}}]
true = acende, false = apaga, grupo ausente = nao mexe. Uma luz em dois grupos
da mesma cena, um acendendo e outro apagando: acende vence. Sem nada salvo,
nenhum grupo e nenhuma cena (o codigo nao inventa grupos).

Regras:
  - Nenhum metodo publico levanta excecao: o erro vira texto por luz.
  - O segredo (Access Secret) e o token da Tuya NUNCA saem daqui: nem em retrato_config,
    nem em listar, nem em mensagem de erro, nem em log.
  - 6 s de tempo limite por chamada HTTP; as luzes de um mesmo pedido vao em paralelo.
  - Config em <pasta_dados>/luzes_templo.json (fora do git), gravada de forma atomica,
    com permissao 600 quando o sistema deixa.
  - Sem dependencia nova: `requests` (ja usado pela ponte) e importado so quando o
    driver tuya_nuvem faz a primeira chamada.

`fabrica_driver(nome, config)` (opcional) devolve o driver a usar no lugar dos de
fabrica (os testes e o modo simulacao injetam o deles). Um driver tem:
    nome, exige_device_id,
    definir(device_id, ligada), ler(device_id) -> {"ligada", "online"}, dispositivos() -> [...]
e levanta ErroLuz(mensagem) quando algo da errado.
"""

import hashlib
import hmac
import json
import logging
import os
import re
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

log = logging.getLogger("ponte.luzes_templo")

ARQUIVO = "luzes_templo.json"
TEMPO_LIMITE = 6.0
DRIVERS = ("simulado", "tuya_nuvem")
HOSTS = {
    "us": "https://openapi.tuyaus.com",
    "eu": "https://openapi.tuyaeu.com",
    "cn": "https://openapi.tuyacn.com",
    "in": "https://openapi.tuyain.com",
}
ROTULO_REGIAO = {"us": "Américas (us)", "eu": "Europa (eu)", "cn": "China (cn)", "in": "Índia (in)"}
TOKEN_INVALIDO = (1010, 1011)          # "token invalid" / "token expired"
COMANDO_NAO_SUPORTADO = (2008,)
MARGEM_TOKEN = 60.0                    # renova 1 min antes de vencer
LUZES_PADRAO = 8
MAX_GRUPOS = 12
MAX_CENAS = 16
LIMITE_NOME_GRUPO = 30
_RE_SLUG = re.compile(r"^[a-z0-9_\-]{1,24}$")
_RE_ID_LUZ = re.compile(r"^T[1-9][0-9]?$")
_RE_DEVICE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
_RE_CHAVE = re.compile(r"^[A-Za-z0-9_\-]{1,128}$")


class ErroLuz(Exception):
    """Falha ao falar com uma luz. A mensagem ja e segura para mostrar (sem segredo)."""

    def __init__(self, mensagem, codigo=None):
        Exception.__init__(self, mensagem)
        self.mensagem = mensagem
        self.codigo = codigo


# ---------------------------------------------------------------- assinatura

def assinar(client_id, client_secret, access_token, t, nonce, metodo, caminho, corpo=""):
    """Assinatura "v2" da Tuya (HMAC-SHA256, em maiusculas).

    stringToSign = METODO \\n sha256(corpo) \\n (cabecalhos assinados: nenhum) \\n caminho?query
    sign = HMAC(client_secret, client_id + access_token + t + nonce + stringToSign).upper()
    Sem token (so no pedido do proprio token), access_token = "".
    """
    corpo_b = corpo.encode("utf-8") if isinstance(corpo, str) else (corpo or b"")
    texto = "\n".join([metodo.upper(), hashlib.sha256(corpo_b).hexdigest(), "", caminho])
    base = "{}{}{}{}{}".format(client_id, access_token or "", t, nonce, texto)
    return hmac.new(client_secret.encode("utf-8"), base.encode("utf-8"), hashlib.sha256).hexdigest().upper()


def _com_query(caminho, query):
    if not query:
        return caminho
    return caminho + "?" + "&".join("{}={}".format(k, query[k]) for k in sorted(query))


def _eh_tempo_esgotado(exc):
    nomes = {c.__name__ for c in type(exc).__mro__}
    return isinstance(exc, TimeoutError) or any("Timeout" in n for n in nomes)


def _erro_rede(exc):
    if _eh_tempo_esgotado(exc):
        return "sem resposta (tempo esgotado)"
    nomes = {c.__name__ for c in type(exc).__mro__}
    if isinstance(exc, OSError) or any("Connection" in n for n in nomes):
        return "sem rede"
    return "falha na comunicação"


# ---------------------------------------------------------------- drivers

class DriverSimulado:
    """Memoria. Nao precisa de device_id: serve para treino e para testes."""

    nome = "simulado"
    exige_device_id = False

    def __init__(self):
        self._estado = {}
        self._trava = threading.Lock()

    def definir(self, device_id, ligada):
        with self._trava:
            self._estado[device_id] = bool(ligada)

    def ler(self, device_id):
        with self._trava:
            return {"ligada": self._estado.get(device_id, False), "online": True}

    def dispositivos(self):
        return [{"device_id": "simulado-{}".format(i), "nome": "Luz simulada {}".format(i), "online": True}
                for i in range(1, LUZES_PADRAO + 1)]


class DriverTuyaNuvem:
    """Tuya Cloud API v1.0 (REST). `sessao` e injetavel: precisa de
    .request(metodo, url, headers=, data=, timeout=) -> resposta com .status_code e .json()."""

    nome = "tuya_nuvem"
    exige_device_id = True

    def __init__(self, tuya, sessao=None, agora=time.time, gerar_nonce=None, tempo_limite=TEMPO_LIMITE):
        tuya = tuya or {}
        self.regiao = str(tuya.get("regiao") or "us").lower()
        self.client_id = str(tuya.get("client_id") or "")
        self._segredo = str(tuya.get("client_secret") or "")
        self.uid = str(tuya.get("uid") or "")
        self._sessao = sessao
        self._agora = agora
        self._nonce = gerar_nonce or (lambda: uuid.uuid4().hex)
        self.tempo_limite = tempo_limite
        self._token = None
        self._token_ate = 0.0
        self._uid_do_token = ""
        self._trava_token = threading.Lock()
        self._codigos = {}          # device_id -> codigo do interruptor (switch_1, switch_led...)

    # -- util
    def _limpar(self, texto):
        texto = str(texto)
        for segredo in (self._segredo, self._token):
            if segredo:
                texto = texto.replace(segredo, "***")
        return texto

    def _host(self):
        if self.regiao not in HOSTS:
            raise ErroLuz("região inválida (use us, eu, cn ou in)")
        return HOSTS[self.regiao]

    def _faltam_chaves(self):
        if not self.client_id or not self._segredo:
            raise ErroLuz("faltam o Access ID e o Access Secret do Smart Life")

    def _sessao_http(self):
        if self._sessao is None:
            import requests  # so aqui: o resto do modulo nao depende dele
            self._sessao = requests.Session()
        return self._sessao

    # -- HTTP
    def _http(self, metodo, caminho, query=None, corpo=None, token=None):
        host = self._host()
        self._faltam_chaves()
        t = str(int(self._agora() * 1000))
        nonce = self._nonce()
        com_query = _com_query(caminho, query)
        texto = json.dumps(corpo, separators=(",", ":"), ensure_ascii=False) if corpo is not None else ""
        cab = {
            "client_id": self.client_id,
            "sign": assinar(self.client_id, self._segredo, token or "", t, nonce, metodo, com_query, texto),
            "t": t,
            "sign_method": "HMAC-SHA256",
            "nonce": nonce,
            "Content-Type": "application/json",
        }
        if token:
            cab["access_token"] = token
        try:
            resp = self._sessao_http().request(metodo, host + com_query, headers=cab,
                                               data=texto.encode("utf-8") if texto else None,
                                               timeout=self.tempo_limite)
        except Exception as exc:  # noqa: BLE001 - qualquer falha de rede vira texto seguro
            log.warning("tuya: %s %s: %s", metodo, caminho, self._limpar(_erro_rede(exc)))
            raise ErroLuz(_erro_rede(exc))
        try:
            dados = resp.json()
        except Exception:  # noqa: BLE001
            raise ErroLuz("resposta inválida da Tuya (HTTP {})".format(getattr(resp, "status_code", "?")))
        if not isinstance(dados, dict):
            raise ErroLuz("resposta inválida da Tuya")
        if not dados.get("success"):
            codigo = dados.get("code")
            raise ErroLuz(self._traduzir(codigo, dados.get("msg")), codigo)
        return dados.get("result")

    def _traduzir(self, codigo, msg):
        conhecidos = {
            1004: "assinatura recusada: confira o Access ID e o Access Secret",
            1005: "Access ID inválido",
            1010: "sessão da Tuya expirou",
            1011: "sessão da Tuya expirou",
            1106: "sem permissão: o projeto não está vinculado a este dispositivo",
            2001: "dispositivo não encontrado na conta",
            2008: "o dispositivo não aceita este comando",
            28841002: "a Tuya recusou: serviço de API não assinado no projeto",
        }
        if codigo in conhecidos:
            return conhecidos[codigo]
        return self._limpar("a Tuya recusou: {}{}".format(msg or "erro", " ({})".format(codigo) if codigo else ""))

    # -- token
    def _obter_token(self, invalido=None):
        """Token em cache. `invalido` = o token que a Tuya acabou de recusar: so renova se
        ainda for o atual (outra luz do mesmo pedido pode ja ter renovado)."""
        with self._trava_token:
            if invalido and self._token == invalido:
                self._token = None
            if self._token and self._agora() < self._token_ate:
                return self._token
            resultado = self._http("GET", "/v1.0/token", query={"grant_type": "1"}) or {}
            token = resultado.get("access_token")
            if not token:
                raise ErroLuz("a Tuya não devolveu o token")
            self._token = str(token)
            self._token_ate = self._agora() + max(float(resultado.get("expire_time") or 7200) - MARGEM_TOKEN, 0)
            self._uid_do_token = str(resultado.get("uid") or "")
            return self._token

    def _chamar(self, metodo, caminho, query=None, corpo=None):
        """Chama com token; se a Tuya disser que o token e invalido, renova UMA vez."""
        recusado = None
        while True:
            token = self._obter_token(invalido=recusado)
            try:
                return self._http(metodo, caminho, query=query, corpo=corpo, token=token)
            except ErroLuz as exc:
                if exc.codigo in TOKEN_INVALIDO and recusado is None:
                    recusado = token
                    continue
                raise

    # -- interface do driver
    @staticmethod
    def _device(device_id):
        if not _RE_DEVICE.match(str(device_id or "")):
            raise ErroLuz("device_id inválido")
        return quote(str(device_id), safe="")

    @staticmethod
    def _achar_codigo(status):
        codigos = [i.get("code") for i in (status or []) if isinstance(i, dict) and i.get("code")]
        if "switch_1" in codigos:
            return "switch_1"
        for c in codigos:
            if str(c).startswith("switch"):
                return c
        return None

    def definir(self, device_id, ligada):
        dev = self._device(device_id)
        caminho = "/v1.0/devices/{}/commands".format(dev)
        codigo = self._codigos.get(device_id) or "switch_1"
        try:
            self._chamar("POST", caminho, corpo={"commands": [{"code": codigo, "value": bool(ligada)}]})
        except ErroLuz as exc:
            if exc.codigo not in COMANDO_NAO_SUPORTADO or device_id in self._codigos:
                raise
            # switch_1 nao existe neste aparelho: descobre o primeiro "switch*" do status e tenta de novo.
            achado = self._achar_codigo(self._chamar("GET", "/v1.0/devices/{}/status".format(dev)))
            if not achado or achado == codigo:
                raise
            self._chamar("POST", caminho, corpo={"commands": [{"code": achado, "value": bool(ligada)}]})
            codigo = achado
        self._codigos[device_id] = codigo

    def ler(self, device_id):
        dev = self._device(device_id)
        status = self._chamar("GET", "/v1.0/devices/{}/status".format(dev))
        codigo = self._achar_codigo(status)
        ligada = None
        if codigo:
            self._codigos[device_id] = codigo
            for item in status:
                if isinstance(item, dict) and item.get("code") == codigo and isinstance(item.get("value"), bool):
                    ligada = item["value"]
        online = None
        try:
            info = self._chamar("GET", "/v1.0/devices/{}".format(dev))
            if isinstance(info, dict) and isinstance(info.get("online"), bool):
                online = info["online"]
        except ErroLuz:
            pass
        return {"ligada": ligada, "online": online}

    def dispositivos(self):
        uid = self.uid
        if not uid:
            self._obter_token()
            uid = self._uid_do_token
        if not uid or not _RE_CHAVE.match(uid):
            raise ErroLuz("informe o UID da conta do Smart Life")
        resultado = self._chamar("GET", "/v1.0/users/{}/devices".format(quote(uid, safe="")))
        if isinstance(resultado, dict):
            resultado = resultado.get("devices") or resultado.get("list") or []
        achados = []
        for d in resultado or []:
            if isinstance(d, dict) and d.get("id"):
                achados.append({"device_id": str(d["id"]), "nome": str(d.get("name") or d["id"]),
                                "online": bool(d["online"]) if isinstance(d.get("online"), bool) else None})
        return achados


FABRICAS = {"simulado": lambda tuya: DriverSimulado(), "tuya_nuvem": lambda tuya: DriverTuyaNuvem(tuya)}


# ---------------------------------------------------------------- config

def _config_padrao():
    return {
        "driver": "simulado",
        "tuya": {"regiao": "us", "client_id": "", "client_secret": "", "uid": ""},
        "luzes": [{"id": "T{}".format(i), "nome": "Luz {}".format(i), "device_id": ""}
                  for i in range(1, LUZES_PADRAO + 1)],
        "grupos": [],
        "cenas": [],
    }


def _texto(valor, limite):
    return str(valor if valor is not None else "").strip()[:limite]


def _fundir(base, dados):
    """Aplica `dados` sobre `base` (copia). Devolve (config, erro)."""
    cfg = json.loads(json.dumps(base))
    if not isinstance(dados, dict):
        return cfg, "configuração inválida"
    if "driver" in dados:
        if dados["driver"] not in DRIVERS:
            return cfg, "driver inválido (use simulado ou tuya_nuvem)"
        cfg["driver"] = dados["driver"]
    tuya = dados.get("tuya")
    if isinstance(tuya, dict):
        if "regiao" in tuya:
            regiao = _texto(tuya["regiao"], 4).lower()
            if regiao not in HOSTS:
                return cfg, "região inválida (use us, eu, cn ou in)"
            cfg["tuya"]["regiao"] = regiao
        for chave in ("client_id", "uid"):
            if chave in tuya:
                valor = _texto(tuya[chave], 128)
                if valor and not _RE_CHAVE.match(valor):
                    return cfg, "{} com caracteres inválidos".format("Access ID" if chave == "client_id" else "UID")
                cfg["tuya"][chave] = valor
        segredo = _texto(tuya.get("client_secret"), 128)
        if segredo:                       # vazio = manter o que ja esta guardado
            if not _RE_CHAVE.match(segredo):
                return cfg, "Access Secret com caracteres inválidos"
            cfg["tuya"]["client_secret"] = segredo
    luzes = dados.get("luzes")
    if luzes is not None:
        if not isinstance(luzes, list):
            return cfg, "lista de luzes inválida"
        por_id = {l["id"]: l for l in cfg["luzes"]}
        for item in luzes:
            if not isinstance(item, dict) or not _RE_ID_LUZ.match(str(item.get("id") or "")):
                return cfg, "id de luz inválido (use T1, T2...)"
            atual = por_id.setdefault(item["id"], {"id": item["id"], "nome": item["id"], "device_id": ""})
            if "nome" in item:
                atual["nome"] = _texto(item["nome"], 40) or atual["nome"]
            if "device_id" in item:
                dev = _texto(item["device_id"], 64)
                if dev and not _RE_DEVICE.match(dev):
                    return cfg, "device_id inválido na luz {}".format(item["id"])
                atual["device_id"] = dev
        cfg["luzes"] = sorted(por_id.values(), key=lambda l: int(l["id"][1:]))
    if "grupos" in dados:
        grupos, erro = _validar_grupos(dados["grupos"], {l["id"] for l in cfg["luzes"]})
        if erro:
            return cfg, erro
        cfg["grupos"] = grupos
    ids_grupos = {g["id"] for g in cfg.get("grupos") or []}
    if "cenas" in dados:
        cenas, erro = _validar_cenas(dados["cenas"], ids_grupos)
        if erro:
            return cfg, erro
        cfg["cenas"] = cenas
    else:
        # Grupo apagado sem mandar as cenas: a cena perde so aquele grupo (e some se ficar vazia).
        restantes = []
        for cena in cfg.get("cenas") or []:
            cena["grupos"] = {k: v for k, v in cena["grupos"].items() if k in ids_grupos}
            if cena["grupos"]:
                restantes.append(cena)
        cfg["cenas"] = restantes
    return cfg, None


def _nome_curto(valor):
    return _texto(valor, LIMITE_NOME_GRUPO)


def _validar_grupos(valor, luzes_conhecidas):
    """[{id, nome, luzes}] -> (lista limpa, erro)."""
    if not isinstance(valor, list):
        return None, "grupos: lista inválida"
    if len(valor) > MAX_GRUPOS:
        return None, "até {} grupos".format(MAX_GRUPOS)
    limpos, vistos = [], set()
    for item in valor:
        if not isinstance(item, dict):
            return None, "grupo inválido"
        ident = str(item.get("id") or "")
        if not _RE_SLUG.match(ident):
            return None, "id de grupo inválido (letras minúsculas, números, - ou _, até 24)"
        if ident in vistos:
            return None, "grupo repetido: {}".format(ident)
        vistos.add(ident)
        nome = _nome_curto(item.get("nome"))
        if not nome:
            return None, "dê um nome a cada grupo"
        luzes = item.get("luzes")
        if not isinstance(luzes, list):
            return None, "luzes do grupo “{}” inválidas".format(nome)
        escolhidas = []
        for luz in luzes:
            luz = str(luz)
            if luz not in luzes_conhecidas:
                return None, "luz desconhecida no grupo “{}”: {}".format(nome, luz[:12])
            if luz not in escolhidas:
                escolhidas.append(luz)
        if not escolhidas:
            return None, "o grupo “{}” não tem nenhuma luz".format(nome)
        escolhidas.sort(key=lambda i: int(i[1:]))
        limpos.append({"id": ident, "nome": nome, "luzes": escolhidas})
    return limpos, None


def _validar_cenas(valor, grupos_conhecidos):
    """[{id, nome, grupos: {grupo: bool}}] -> (lista limpa, erro). null = nao mexe."""
    if not isinstance(valor, list):
        return None, "cenas: lista inválida"
    if len(valor) > MAX_CENAS:
        return None, "até {} cenas".format(MAX_CENAS)
    limpas, vistos = [], set()
    for item in valor:
        if not isinstance(item, dict):
            return None, "cena inválida"
        ident = str(item.get("id") or "")
        if not _RE_SLUG.match(ident):
            return None, "id de cena inválido (letras minúsculas, números, - ou _, até 24)"
        if ident in vistos:
            return None, "cena repetida: {}".format(ident)
        vistos.add(ident)
        nome = _nome_curto(item.get("nome"))
        if not nome:
            return None, "dê um nome a cada cena"
        grupos = item.get("grupos")
        if not isinstance(grupos, dict):
            return None, "grupos da cena “{}” inválidos".format(nome)
        escolha = {}
        for gid, ligar in grupos.items():
            gid = str(gid)
            if gid not in grupos_conhecidos:
                return None, "a cena “{}” usa um grupo que não existe: {}".format(nome, gid[:24])
            if ligar is None:
                continue
            if not isinstance(ligar, bool):
                return None, "na cena “{}”, cada grupo acende, apaga ou não mexe".format(nome)
            escolha[gid] = ligar
        if not escolha:
            return None, "a cena “{}” não mexe em nenhum grupo".format(nome)
        limpas.append({"id": ident, "nome": nome, "grupos": escolha})
    return limpas, None


def _ler_arquivo(caminho):
    try:
        with open(caminho, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _gravar_atomico(caminho, config):
    pasta = os.path.dirname(caminho)
    os.makedirs(pasta, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".luzes_templo-", suffix=".tmp", dir=pasta)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(config, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, caminho)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


# ---------------------------------------------------------------- fachada

class LuzesTemplo:
    def __init__(self, pasta_dados, fabrica_driver=None):
        self._caminho = os.path.join(str(pasta_dados), ARQUIVO)
        self._fabrica = fabrica_driver
        self._trava = threading.RLock()
        self._ultimo_erro = None
        self._config = _config_padrao()
        try:
            salvo = _ler_arquivo(self._caminho)
            if salvo is not None:
                cfg, erro = _fundir(_config_padrao(), salvo)
                if erro and isinstance(salvo, dict) and ("grupos" in salvo or "cenas" in salvo):
                    # Grupo/cena estragado nao pode levar junto a ligacao ao Smart Life.
                    log.warning("grupos/cenas de luzes_templo.json ignorados: %s", erro)
                    sem = {k: v for k, v in salvo.items() if k not in ("grupos", "cenas")}
                    cfg, erro = _fundir(_config_padrao(), sem)
                if not erro:
                    self._config = cfg
                else:
                    log.warning("luzes_templo.json ignorado: %s", erro)
        except Exception:  # noqa: BLE001 - nunca derruba quem chama
            log.warning("luzes_templo.json ilegivel; usando o padrao")
        self._driver = self._criar_driver()

    # -- driver
    def _criar_driver(self):
        nome = self._config["driver"]
        try:
            if self._fabrica is not None:
                driver = self._fabrica(nome, json.loads(json.dumps(self._config)))
                if driver is not None:
                    return driver
            return FABRICAS[nome](self._config["tuya"])
        except Exception:  # noqa: BLE001
            log.warning("nao foi possivel criar o driver %s; usando o simulado", nome)
            return DriverSimulado()

    @property
    def driver_nome(self):
        return str(getattr(self._driver, "nome", self._config["driver"]))

    @property
    def ultimo_erro(self):
        """Motivo da ultima falha de descobrir()/salvar_config() (texto seguro), ou None."""
        return self._ultimo_erro

    def ids(self):
        """As luzes de operar: so as vagas com aparelho (ver _vazia)."""
        with self._trava:
            return [l["id"] for l in self._operaveis()]

    def _operaveis(self):
        """Copias das vagas que nao estao vazias, na ordem T1, T2..."""
        with self._trava:
            luzes = [dict(l) for l in self._config["luzes"]]
        alguma = any(l["device_id"] for l in luzes)
        return [l for l in luzes if not self._vazia(l, alguma)]

    def _vazia(self, luz, alguma_com_device=None):
        """Vaga sem aparelho. No simulado sem nenhum aparelho (PC novo, treino), nenhuma e vazia."""
        if luz.get("device_id"):
            return False
        if self._exige_device():
            return True
        if alguma_com_device is None:
            with self._trava:
                alguma_com_device = any(l["device_id"] for l in self._config["luzes"])
        return bool(alguma_com_device)

    def _luz(self, id_luz):
        with self._trava:
            for l in self._config["luzes"]:
                if l["id"] == id_luz:
                    return dict(l)
        return None

    def _exige_device(self):
        return bool(getattr(self._driver, "exige_device_id", True))

    def _ref(self, luz):
        """O que o driver recebe: o device_id, ou (simulado) um nome proprio da luz."""
        return luz["device_id"] or "sim-" + luz["id"]

    def _configurada(self, luz):
        return not self._vazia(luz)

    def _msg(self, exc):
        """Texto seguro de uma falha. ErroLuz ja vem limpo; o resto vira generico."""
        if isinstance(exc, ErroLuz):
            return exc.mensagem
        return "falha inesperada"

    def _em_paralelo(self, funcao, itens):
        itens = list(itens)
        if not itens:
            return []
        with ThreadPoolExecutor(max_workers=min(len(itens), 16)) as pool:
            return list(pool.map(funcao, itens))

    # -- API publica
    def retrato_config(self):
        try:
            with self._trava:
                c = self._config
                return {
                    "driver": c["driver"],
                    "tuya": {"regiao": c["tuya"]["regiao"], "client_id": c["tuya"]["client_id"],
                             "uid": c["tuya"]["uid"], "tem_segredo": bool(c["tuya"]["client_secret"])},
                    "regioes": [{"id": k, "nome": ROTULO_REGIAO[k]} for k in HOSTS],
                    "luzes": [dict(l) for l in c["luzes"]],
                }
        except Exception:  # noqa: BLE001
            return {"driver": "simulado", "tuya": {"regiao": "us", "client_id": "", "uid": "", "tem_segredo": False},
                    "regioes": [], "luzes": []}

    def listar(self):
        def uma(luz):
            saida = {"id": luz["id"], "nome": luz["nome"], "configurada": self._configurada(luz),
                     "ligada": None, "online": None, "erro": None}
            if not saida["configurada"]:
                return saida
            try:
                lido = self._driver.ler(self._ref(luz)) or {}
                saida["ligada"] = lido.get("ligada")
                saida["online"] = lido.get("online")
            except Exception as exc:  # noqa: BLE001
                saida["erro"] = self._msg(exc)
            return saida
        try:
            return self._em_paralelo(uma, self._operaveis())
        except Exception:  # noqa: BLE001
            return []

    def _aplicar_uma(self, par):
        id_luz, valor = par
        luz = self._luz(id_luz)
        if luz is None:
            return id_luz, {"ok": False, "detalhe": "luz desconhecida"}
        if not isinstance(valor, bool) and valor not in (0, 1):
            return id_luz, {"ok": False, "detalhe": "valor inválido (use ligada ou desligada)"}
        if not self._configurada(luz):
            return id_luz, {"ok": False, "detalhe": "a configurar"}
        try:
            self._driver.definir(self._ref(luz), bool(valor))
            return id_luz, {"ok": True, "detalhe": "ligada" if valor else "desligada"}
        except Exception as exc:  # noqa: BLE001
            return id_luz, {"ok": False, "detalhe": self._msg(exc)}

    def aplicar(self, estado):
        try:
            pares = list((estado or {}).items())
        except Exception:  # noqa: BLE001
            return {}
        try:
            return dict(self._em_paralelo(self._aplicar_uma, pares))
        except Exception:  # noqa: BLE001
            return {str(i): {"ok": False, "detalhe": "falha inesperada"} for i, _ in pares}

    def testar(self, id_luz, ligada):
        try:
            return self._aplicar_uma((id_luz, bool(ligada)))[1]
        except Exception:  # noqa: BLE001
            return {"ok": False, "detalhe": "falha inesperada"}

    def descobrir(self):
        self._ultimo_erro = None
        try:
            achados = self._driver.dispositivos() or []
            return [{"device_id": str(d.get("device_id", "")), "nome": str(d.get("nome", "")),
                     "online": d.get("online")} for d in achados if isinstance(d, dict)]
        except Exception as exc:  # noqa: BLE001
            self._ultimo_erro = self._msg(exc)
            return []

    def _gravar(self, dados):
        """Funde e grava (atomico). Devolve o erro (texto) ou None."""
        try:
            with self._trava:
                novo, erro = _fundir(self._config, dados)
                if erro:
                    self._ultimo_erro = erro
                    return erro
                _gravar_atomico(self._caminho, novo)
                trocou = (novo["driver"] != self._config["driver"] or novo["tuya"] != self._config["tuya"])
                self._config = novo
                if trocou:
                    self._driver = self._criar_driver()
                self._ultimo_erro = None
                return None
        except Exception:  # noqa: BLE001
            self._ultimo_erro = "não foi possível salvar a configuração"
            return self._ultimo_erro

    def salvar_config(self, dados):
        erro = self._gravar(dados)
        return {"ok": erro is None, "erro": erro, "config": self.retrato_config()}

    # -- grupos e cenas
    def retrato_grupos(self):
        try:
            with self._trava:
                return json.loads(json.dumps({"grupos": self._config.get("grupos") or [],
                                              "cenas": self._config.get("cenas") or []}))
        except Exception:  # noqa: BLE001
            return {"grupos": [], "cenas": []}

    def salvar_grupos(self, dados):
        """So "grupos" e "cenas" (o resto da config nao muda por aqui)."""
        if not isinstance(dados, dict) or not ("grupos" in dados or "cenas" in dados):
            erro = "mande os grupos e as cenas"
        else:
            erro = self._gravar({k: dados[k] for k in ("grupos", "cenas") if k in dados})
        saida = self.retrato_grupos()
        saida.update({"ok": erro is None, "erro": erro})
        return saida

    def _cena(self, id_cena):
        with self._trava:
            for c in self._config.get("cenas") or []:
                if c["id"] == str(id_cena):
                    return json.loads(json.dumps(c))
        return None

    def estado_da_cena(self, id_cena):
        """{luz: bool} que a cena pede (so luzes de operar), ou None se a cena nao existe."""
        try:
            cena = self._cena(id_cena)
            if cena is None:
                return None
            with self._trava:
                grupos = {g["id"]: list(g["luzes"]) for g in self._config.get("grupos") or []}
            operaveis = self.ids()
            estado = {}
            for gid, ligar in cena["grupos"].items():
                for luz in grupos.get(gid, []):
                    if luz in operaveis:
                        estado[luz] = estado.get(luz, False) or bool(ligar)   # acende vence
            return {i: estado[i] for i in operaveis if i in estado}
        except Exception:  # noqa: BLE001
            return None

    def cena_valendo(self, luzes=None):
        """Id da cena cujo pedido bate com o estado real (a que mexe em mais luzes), ou None."""
        try:
            luzes = self.listar() if luzes is None else luzes
            real = {str(l.get("id")): l.get("ligada") for l in luzes if isinstance(l, dict)}
            melhor, tamanho = None, 0
            for cena in self.retrato_grupos()["cenas"]:
                estado = self.estado_da_cena(cena["id"]) or {}
                if estado and len(estado) > tamanho and all(real.get(i) is v for i, v in estado.items()):
                    melhor, tamanho = cena["id"], len(estado)
            return melhor
        except Exception:  # noqa: BLE001
            return None

    def aplicar_cena(self, id_cena):
        cena = self._cena(id_cena)
        if cena is None:
            return {"ok": False, "erro": "cena {} não existe".format(str(id_cena)[:24]), "nome": "", "luzes": {}}
        estado = self.estado_da_cena(id_cena) or {}
        if not estado:
            return {"ok": False, "erro": "a cena “{}” não tem luzes para mexer".format(cena["nome"]),
                    "nome": cena["nome"], "luzes": {}}
        resultado = self.aplicar(estado)
        ruins = [i for i in estado if not (resultado.get(i) or {}).get("ok")]
        return {"ok": not ruins, "erro": None if not ruins else "não respondeu: " + ", ".join(ruins),
                "nome": cena["nome"], "luzes": resultado}
