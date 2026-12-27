"""Testes da Base no cofre da web (Alicerce, passo A). Sem rede: o cliente de
teste do Flask, com os dados numa pasta temporaria.

    python _testar_cofre_base.py
"""

import base64
import importlib.util
import io
import json
import logging
import os
import re
import stat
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


def entregar(rev, documentos=None):
    base = b64(json.dumps({"id": "abc", "rev": rev, "documentos": documentos or {}, "revisoes": []}).encode())
    return cliente.post("/api/cofre", json={"maquina": "t", "arquivos": {"config.yaml": b64(b"a: 1"), "base.json": base}},
                        headers={"X-Ponte-Chave": CHAVE})


def guardadas():
    return sorted(os.listdir(os.path.join(dados, "base")))


print("guardar a Base")
conferir("cofre com a Base e aceito", entregar(1).status_code == 200)
conferir("a Base e guardada pela revisao", os.listdir(os.path.join(dados, "base")) == ["00000001.json"])
modo = stat.S_IMODE(os.stat(os.path.join(dados, "base", "00000001.json")).st_mode)
conferir("arquivo da Base so do dono", modo == 0o600, oct(modo))
conferir("o cofre de sempre continua guardado", sorted(web._ler_cofre()["arquivos"]) == ["base.json", "config.yaml"])
for rev in range(2, 27):
    entregar(rev)
conferir("ficam as 21 mais novas", len(guardadas()) == 21 and guardadas()[0] == "00000006.json" and guardadas()[-1] == "00000026.json", guardadas())
entregar(26)
conferir("a mesma revisao de novo nao duplica", len(guardadas()) == 21)
conferir("o instalador nao entrega a Base no passo A", not any(web._do_papel("base.json", p) for p in ("holyrics", "transmissao", "som")))

print("Base ruim")
ruim = cliente.post("/api/cofre", json={"maquina": "t", "arquivos": {"base.json": b64(b"nao e json")}}, headers={"X-Ponte-Chave": CHAVE})
conferir("Base ilegivel nao derruba o cofre", ruim.status_code == 200 and len(os.listdir(os.path.join(dados, "base"))) == 21)
for torta in ({"id": "abc", "rev": "27"}, {"id": "abc", "rev": True}, {"id": "abc"}, [1, 2]):
    r = cliente.post("/api/cofre", json={"maquina": "t", "arquivos": {"base.json": b64(json.dumps(torta).encode())}},
                     headers={"X-Ponte-Chave": CHAVE})
    conferir("sem rev inteiro, so o cofre: " + json.dumps(torta), r.status_code == 200 and len(guardadas()) == 21 and "00000027.json" not in guardadas())
conferir("sem a chave, nada e guardado", cliente.post("/api/cofre", json={"maquina": "t", "arquivos": {"base.json": b64(b"{}")}}).status_code == 403)

print("segredos")
SEGREDO = "TUYA-XYZ-DE-TESTE"
conferir("Base com segredo e aceita", entregar(27, {"luzes_templo": {"credencial": SEGREDO}}).status_code == 200
         and "00000027.json" in guardadas() and len(guardadas()) == 21)
with cliente.session_transaction() as sessao:
    sessao["ok"] = True
estado = cliente.get("/api/cofre")
corpo = estado.get_json()
conferir("GET /api/cofre tem a forma de sempre", set(corpo) == {"tem", "em", "maquina", "arquivos"} and corpo["tem"] is True, corpo)
conferir("base.json aparece na lista como qualquer outro", corpo["arquivos"] == ["base.json", "config.yaml"], corpo["arquivos"])
conferir("o segredo nao sai no estado do cofre", SEGREDO not in estado.get_data(as_text=True))
conferir("nem na pagina de instalar", SEGREDO not in cliente.get("/instalar").get_data(as_text=True))
bat = cliente.get("/baixar/instalador").get_data(as_text=True)
codigo = re.search(r'PONTE_CODIGO=([^"]+)"', bat).group(1)
for papel in ("holyrics", "transmissao", "som"):
    pacote = cliente.get("/api/instalar/pacote?papel=" + papel, headers={"X-Ponte-Codigo": codigo})
    nomes = zipfile.ZipFile(io.BytesIO(pacote.get_data())).namelist() if pacote.status_code == 200 else None
    # Passo B: o instalador entrega a Base em _do_instalador/base.json; o
    # base.json cru do cofre continua fora (_testar_instalador_base.py).
    conferir("o pacote de " + papel + " nao leva o base.json cru", nomes is not None and not any(
        n in ("ponte-do-culto/base.json", "ponte-do-culto/_do_cofre/base.json") for n in nomes), pacote.status_code)
    if papel != "holyrics":
        conferir("Base sem a lista de sensiveis nao vai ao " + papel,
                 nomes is not None and "ponte-do-culto/_do_instalador/base.json" not in nomes)
conferir("nada da Base no log", not any(SEGREDO in linha or "nao e json" in linha for linha in LOG), LOG)
conferir("a Base ruim deixou aviso no log", any("base.json" in linha for linha in LOG), LOG)

if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
