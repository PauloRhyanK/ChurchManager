"""Testes da copia da Base nos PCs secundarios (passo A do Alicerce):

    python _testar_base_copia.py

Duas Bases em pastas temporarias fazem o papel do principal e do secundario;
`buscar(rev, id, marca)` chama a Base do principal direto, sem rede. No fim, a rota
/api/base/desde do app em simulacao.
"""

import glob
import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())

from ponte.base import Base           # noqa: E402
from ponte.base import copia as cp    # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:160] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


raiz = tempfile.mkdtemp()
quem = {"pessoa": "teste"}

print("copia entre duas Bases")
principal = Base(os.path.join(raiz, "p"), sensiveis=("luzes_templo",))
principal.gravar("config", {"obs": {"porta": 4455}}, quem)
principal.gravar("luzes_templo", {"credencial": "TUYA-XYZ"}, quem)
daqui = Base(os.path.join(raiz, "s"))
anotado = []
c = cp.Copia(daqui, lambda rev, i, m: (principal.desde(rev, de_id=i), 200), registrar=lambda o, **k: anotado.append(o))
conferir("primeira busca traz tudo", c.uma_vez() == principal.rev() and daqui.ler("config") == principal.ler("config"))
conferir("segredo nao viaja", daqui.ler("luzes_templo") is None and "TUYA-XYZ" not in json.dumps(principal.desde(0)))
principal.mudar("config", ["obs", "porta"], 4460, quem)
conferir("busca seguinte traz so a mudanca", c.uma_vez() == principal.rev() and daqui.ler("config")["obs"]["porta"] == 4460)
conferir("registro anota a copia", anotado.count("cópia da Base") == 2, anotado)
conferir("retrato da copia boa", c.retrato()["ok"] is True and c.retrato()["rev"] == principal.rev() and c.retrato()["erro"] is None, c.retrato())

print("falhas")
nao = cp.Copia(Base(os.path.join(raiz, "n")), lambda rev, i, m: ({"erro": "x", "nao_autorizado": True}, 403), registrar=lambda o, **k: anotado.append(o))
conferir("403 vira aviso de pareamento", nao.uma_vez() is None and "pareado" in nao.retrato()["erro"])
desligada = cp.Copia(Base(os.path.join(raiz, "d")), lambda rev, i, m: ({"erro": "x"}, 404))
conferir("404 diz que a Base do principal esta desligada", desligada.uma_vez() is None and "desligada" in desligada.retrato()["erro"])


def caiu(rev, i, m):
    raise OSError("sem rede")


fora = cp.Copia(Base(os.path.join(raiz, "f")), caiu, registrar=lambda o, **k: anotado.append(o))
conferir("rede fora nao levanta", fora.uma_vez() is None and fora.uma_vez() is None)
conferir("falha repetida sai uma vez por hora", anotado.count("cópia da Base falhou") == 2, anotado)   # uma de `nao`, uma de `fora`

print("principal recriado")
novo = Base(os.path.join(raiz, "p2")); novo.gravar("config", {"obs": {"porta": 1}}, quem)
c2 = cp.Copia(daqui, lambda rev, i, m: (novo.desde(rev, de_id=i), 200))
conferir("principal recriado: a copia recomeca dele", c2.uma_vez() == 1 and daqui.id() == novo.id() and daqui.ler("config")["obs"]["porta"] == 1)
conferir("a copia antiga fica guardada", len(glob.glob(os.path.join(raiz, "antes-da-base", "copia-*"))) == 1)

print("token do pareamento")
dados = tempfile.mkdtemp()
conferir("sem par.json, sem token", cp.ler_token(dados) is None)
cp.gravar_token(dados, "TOKEN-DE-TESTE")
conferir("token gravado e lido", cp.ler_token(dados) == "TOKEN-DE-TESTE")
conferir("par.json mora em este-pc", os.path.isfile(os.path.join(dados, "este-pc", "par.json")))
if os.name != "nt":
    conferir("par.json so do dono", (os.stat(os.path.join(dados, "este-pc", "par.json")).st_mode & 0o077) == 0)
with open(os.path.join(dados, "este-pc", "par.json"), "w", encoding="utf-8") as arq:
    arq.write("{quebrado")
conferir("par.json quebrado vira sem token", cp.ler_token(dados) is None)

print("rota no app")
import app   # noqa: E402
app._carregar_maquina()
app._ligar_base(lacos=False)
cliente = app.app.test_client()
conferir("rota local responde sem segredos", "config_segredos" not in cliente.get("/api/base/desde?rev=0").get_json()["documentos"])
conferir("rota de fora sem pareamento e 403", cliente.get("/api/base/desde?rev=0", environ_base={"REMOTE_ADDR": "10.0.0.9"}).status_code == 403)

print()
if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
