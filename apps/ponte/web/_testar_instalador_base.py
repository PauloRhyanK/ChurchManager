"""A Base no pacote do instalador (Alicerce, passo B): cada papel recebe a
Base que pode ter, e segredo so vai ao principal (holyrics). Sem rede: o
cliente de teste do Flask, com os dados numa pasta temporaria.

    python _testar_instalador_base.py
"""

import base64
import importlib.util
import io
import json
import logging
import os
import re
import sys
import tempfile
import zipfile

AQUI = os.path.dirname(os.path.abspath(__file__))

dados = tempfile.mkdtemp()
# A web nao sobe sem PONTE_SENHA (8+) e PONTE_CHAVE (24+ caracteres).
CHAVE = "chave-de-teste-" + "x" * 16
os.environ.update(PONTE_DADOS=dados, PONTE_CHAVE=CHAVE, PONTE_SENHA="senha-de-teste", PONTE_HTTP="1")
os.environ.pop("SENTRY_DSN", None)

_espec = importlib.util.spec_from_file_location("web", os.path.join(AQUI, "app.py"))
web = importlib.util.module_from_spec(_espec)
_espec.loader.exec_module(web)
cliente = web.app.test_client()
# Baixar o instalador e de quem entrou com a senha.
with cliente.session_transaction() as _sessao:
    _sessao["ok"] = True

# A Base de verdade (a do PC), para o pacote ter a forma que o cofre manda.
sys.path.insert(0, web.PASTA_PC)
from ponte.base import Base, formas   # noqa: E402

LOG = []


class _Guarda(logging.Handler):
    def emit(self, registro):
        LOG.append(registro.getMessage())


web.app.logger.addHandler(_Guarda())

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def b64(bruto):
    return base64.b64encode(bruto).decode()


def _baixar_pacote(cliente, papel):
    """O zip do instalador do papel, com um codigo novo."""
    bat = cliente.get("/baixar/instalador").get_data(as_text=True)
    codigo = re.search(r'PONTE_CODIGO=([^"]+)"', bat).group(1)
    resposta = cliente.get("/api/instalar/pacote?papel=" + papel, headers={"X-Ponte-Codigo": codigo})
    assert resposta.status_code == 200, resposta.status_code
    return zipfile.ZipFile(io.BytesIO(resposta.get_data()))


def _tem(zip_, nome):
    return "ponte-do-culto/" + nome in zip_.namelist()


def _ler(zip_, nome):
    return zip_.read("ponte-do-culto/" + nome)


def _entregar(pacote):
    """O PC principal entrega o cofre com a Base, como o ponte/cofre.py."""
    return cliente.post("/api/cofre", headers={"X-Ponte-Chave": CHAVE}, json={"maquina": "t", "arquivos": {
        "config.yaml": b64(b"obs:\n  senha: S3GREDO-DE-TESTE\n"),
        "base.json": b64(json.dumps(pacote).encode("utf-8"))}})


SEGREDO = "S3GREDO-DE-TESTE"
QUEM = {"pessoa": "teste"}
origem = Base(os.path.join(tempfile.mkdtemp(), "base"))
# Como o importador grava: os segredos a parte. A chave so de digitos, sem
# aspas no YAML, chega como numero e tambem e segredo.
NUMERO = 987654321
LIMPO, SEGREDOS = formas.separar_segredos({"obs": {"host": "127.0.0.1", "porta": 4455, "senha": SEGREDO},
                                           "web": {"chave": NUMERO}})
origem.gravar("config", LIMPO, QUEM)
origem.declarar_sensivel("config_segredos")
origem.gravar("config_segredos", SEGREDOS, QUEM)
origem.declarar_sensivel("luzes_templo")
origem.gravar("luzes_templo", {"credencial": "TUYA-" + SEGREDO}, QUEM)
origem.gravar("looks_salvas", {"looks": {"Cena da Base": {"1": 255}}}, QUEM)
origem.gravar("pessoas", {"pessoas": [], "aparelhos": [{"id": "a1", "nome": "Celular", "perfil": "operador",
                                                       "hash": "0" * 64, "criado": 1, "de": None, "posto": None}]}, QUEM)
PACOTE = origem.desde(0, com_segredos=True)
conferir("o pacote de teste tem o segredo e a lista de sensíveis",
         SEGREDO in json.dumps(PACOTE) and "config_segredos" in PACOTE["sensiveis"])

print("sem Base guardada")
conferir("sem Base guardada, sem arquivo", not _tem(_baixar_pacote(cliente, "som"), "_do_instalador/base.json"))
conferir("a mais nova sem Base é None", web._base_mais_nova() is None)

print("com a Base guardada")
conferir("cofre com a Base aceito", _entregar(PACOTE).status_code == 200
         and os.listdir(os.path.join(dados, "base")) == ["{:08d}.json".format(PACOTE["rev"])])
zip_t = _baixar_pacote(cliente, "transmissao")
conferir("secundário recebe a Base", _tem(zip_t, "_do_instalador/base.json"))
base_t = json.loads(_ler(zip_t, "_do_instalador/base.json"))
conferir("secundário sem segredo", "S3GREDO" not in json.dumps(base_t)
         and not any(n.endswith("_segredos") for n in base_t["documentos"])
         and "luzes_templo" not in base_t["documentos"], sorted(base_t["documentos"]))
conferir("senha numérica também fica de fora", str(NUMERO) not in json.dumps(base_t))
conferir("secundário sabe quais são sensíveis", set(base_t["sensiveis"]) == set(PACOTE["sensiveis"]))
conferir("secundário recebe o resto, na mesma revisão", base_t["rev"] == PACOTE["rev"] and base_t["id"] == PACOTE["id"]
         and {"config", "looks_salvas", "pessoas"} <= set(base_t["documentos"]))
zip_s = _baixar_pacote(cliente, "som")
conferir("PC do som também sem segredo", _tem(zip_s, "_do_instalador/base.json")
         and "S3GREDO" not in _ler(zip_s, "_do_instalador/base.json").decode("utf-8"))
zip_h = _baixar_pacote(cliente, "holyrics")
base_h = json.loads(_ler(zip_h, "_do_instalador/base.json"))
conferir("principal recebe os segredos", SEGREDO in _ler(zip_h, "_do_instalador/base.json").decode("utf-8"))
conferir("principal recebe a Base inteira", base_h == PACOTE)
for nome, zip_ in (("holyrics", zip_h), ("transmissao", zip_t), ("som", zip_s)):
    conferir("cofre cru continua fora: " + nome,
             not _tem(zip_, "base.json") and not _tem(zip_, "_do_cofre/base.json"))
conferir("_do_papel igual: base.json cru não vai a ninguém",
         not any(web._do_papel("base.json", p) for p in ("holyrics", "transmissao", "som")))

print("qual Base")
origem.gravar("looks_salvas", {"looks": {"Cena nova": {"1": 128}}}, QUEM)
NOVO = origem.desde(0, com_segredos=True)
_entregar(NOVO)
conferir("vai a de maior revisão", web._base_mais_nova()["rev"] == NOVO["rev"])
with open(os.path.join(dados, "base", "99999999.json"), "w", encoding="utf-8") as arq:
    arq.write("nao e json " + SEGREDO)
conferir("arquivo que não abre: vai a anterior", web._base_mais_nova()["rev"] == NOVO["rev"])
sem_lista = dict(NOVO)
sem_lista.pop("sensiveis")
conferir("sem a lista de sensíveis, só o principal recebe",
         web._base_do_papel(sem_lista, "transmissao") is None and web._base_do_papel(sem_lista, "holyrics") == sem_lista)
conferir("a Base guardada não muda", json.load(open(os.path.join(dados, "base", "{:08d}.json".format(NOVO["rev"])),
                                                   encoding="utf-8")) == NOVO)
conferir("nada da Base no log", not any(SEGREDO in linha for linha in LOG), LOG)

if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
sys.exit(0)
