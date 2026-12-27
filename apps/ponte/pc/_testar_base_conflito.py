"""Volta do principal com divergencia (Alicerce, passo B). Sem equipamento e
sem rede:

    python _testar_base_conflito.py

Duas Bases do mesmo id: A e o principal, B a copia. `buscar` liga B a A sem
rede, pelo mesmo `pacote_desde` que a rota /api/base/desde usa. B assume
enquanto A esta fora e grava sozinha; quando A volta, o que so B tinha vai
para base/conflito/ e B passa a ser igual a A. No fim, a rota no app.
"""

import json
import os
import re
import sys
import tempfile
import urllib.parse

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())
os.environ.pop("PONTE_BASE", None)

from ponte.base import Base, formas      # noqa: E402
from ponte.base import copia as cp       # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:200] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


raiz = tempfile.mkdtemp()
quem = {"pessoa": "teste"}
A = Base(os.path.join(raiz, "a", "base"))
B = Base(os.path.join(raiz, "b", "base"))
PEDIDOS = []
ANOTADO = []
OUVIDO_EM_B = []
CONTA = [0]


def buscar(rev, id_da_base, marca):
    pacote = cp.pacote_desde(A, rev, de_id=id_da_base, marca=marca)
    PEDIDOS.append({"rev": rev, "marca": marca, "divergiu": pacote.get("divergiu") is True,
                    "documentos": sorted(pacote["documentos"])})
    return json.loads(json.dumps(pacote)), 200      # como chega pela rede


def _gravar(base, n, documento="luz_nomes"):
    for _ in range(n):
        CONTA[0] += 1
        base.gravar(documento, {"n": CONTA[0]}, quem)


def _no_registro(texto):
    return any(o_que == texto for o_que, _campos in ANOTADO)


def _ultimo_pedido_sem_divergiu():
    return bool(PEDIDOS) and not PEDIDOS[-1]["divergiu"]


copia_b = cp.Copia(B, buscar, registrar=lambda o_que, **campos: ANOTADO.append((o_que, campos)))
B.ao_mudar(lambda nomes, rev: OUVIDO_EM_B.append((sorted(nomes), rev)))

print("marca da linha")
_gravar(A, 5)
conferir("marca tem 16 hexadecimais", re.fullmatch(r"[0-9a-f]{16}", A.marca() or "") is not None, A.marca())
conferir("marca de revisão que não existe é None", A.marca(0) is None and A.marca(10 ** 6) is None)
conferir("marca de uma revisão anterior", A.marca(3) == formas.marca_da_linha(A.revisoes()[2]))
conferir("marca não depende de quem nem das mudanças",
         formas.marca_da_linha({"rev": 1, "quando": "x", "documento": "d", "quem": {"pessoa": "a"}})
         == formas.marca_da_linha({"rev": 1, "quando": "x", "documento": "d", "mudancas": []}))

print("cópia em dia")
copia_b.uma_vez()
conferir("B em dia com A", B.rev() == A.rev() == 5 and B.marca() == A.marca(), (B.rev(), A.rev()))
conferir("cópia vazia não manda marca", PEDIDOS[-1]["marca"] is None and _ultimo_pedido_sem_divergiu())
copia_b.uma_vez()
conferir("com a mesma história não diverge", PEDIDOS[-1]["marca"] == A.marca() and _ultimo_pedido_sem_divergiu())
conferir("sem conflito no retrato", copia_b.retrato()["conflito"] is None)

print("A caiu, B assumiu e gravou; A voltou com outra mudança")
B.gravar("cores_salvas", [{"hex": "#ff0000", "nome": "Vermelho"}], {"pessoa": "B"})
B.gravar("luz_nomes", {"n": "só de B"}, {"pessoa": "B"})
_gravar(A, 1, documento="luz_suave")
copia_b.uma_vez()
conflito = copia_b.retrato()["conflito"] or {}
conferir("pedido divergiu", PEDIDOS[-1]["divergiu"])
conferir("as duas mudanças só de B vão para conflito",
         conflito.get("revisoes") == 2 and os.path.isfile(os.path.join(conflito.get("pasta") or "", "revisoes.jsonl")),
         conflito)
pasta = conflito.get("pasta") or raiz
conferir("documentos tocados guardados", {"cores_salvas.json", "luz_nomes.json"} <= set(os.listdir(pasta)),
         os.listdir(pasta))
with open(os.path.join(pasta, "luz_nomes.json"), encoding="utf-8") as arq:
    conferir("com a versão de B", json.load(arq) == {"n": "só de B"})
conferir("B fica igual a A", B.rev() == A.rev() and B.ler("luz_suave") == A.ler("luz_suave") and B.marca() == A.marca(),
         (B.rev(), A.rev()))
conferir("a mudança só de B sai da cópia", B.ler("luz_nomes") == A.ler("luz_nomes") and B.ler("cores_salvas") is None)
conferir("registro avisa", _no_registro("a Base deste PC tinha mudanças que o principal não tem"), ANOTADO)
conferir("o conflito fica na pasta da Base de B",
         os.path.dirname(pasta) == os.path.join(raiz, "b", "base", "conflito") and os.path.isdir(pasta), pasta)
conferir("a Base antiga de B fica guardada",
         any(n.startswith("copia-") for n in os.listdir(os.path.join(raiz, "b", "antes-da-base"))))
conferir("quem lê B ouve a troca, até do documento que sumiu",
         bool(OUVIDO_EM_B) and {"cores_salvas", "luz_suave"} <= set(OUVIDO_EM_B[-1][0]), OUVIDO_EM_B[-1:])

print("depois, incremental")
_gravar(A, 1)
copia_b.uma_vez()
conferir("sem divergência segue incremental",
         copia_b.retrato()["ok"] and _ultimo_pedido_sem_divergiu() and PEDIDOS[-1]["documentos"] == ["luz_nomes"],
         PEDIDOS[-1:])
conferir("o conflito continua no retrato", (copia_b.retrato()["conflito"] or {}).get("pasta") == pasta)

print("mesma revisão, outra história")
B.gravar("cores_salvas", [{"hex": "#00ff00", "nome": "Verde"}], {"pessoa": "B"})
_gravar(A, 1, documento="luz_suave")
conferir("as duas no mesmo número", B.rev() == A.rev() and B.marca() != A.marca())
copia_b.uma_vez()
conferir("também diverge e fica igual a A",
         B.marca() == A.marca() and B.ler("cores_salvas") is None and copia_b.retrato()["conflito"]["revisoes"] == 1,
         copia_b.retrato()["conflito"])
conferir("quem lê B ouve a troca no mesmo número", OUVIDO_EM_B[-1][1] == A.rev() and "cores_salvas" in OUVIDO_EM_B[-1][0])
quantos = len(PEDIDOS)
copia_b.esperar(B.rev(), ate=0)
conferir("esperar busca pelo menos uma vez", len(PEDIDOS) == quantos + 1)

print("guardar_conflito")
X = Base(os.path.join(raiz, "x", "base"), sensiveis=("google_oauth",))
X.gravar("google_oauth", {"token": "SEGREDO-DE-TESTE"}, quem)
X.gravar("luz_nomes", {"1": "Frente"}, quem)
conferir("nada só daqui: None", X.guardar_conflito(X.desde(0)) is None)
curto = X.desde(0)
curto["revisoes"] = curto["revisoes"][-1:]
conferir("linha mais velha que o pacote conta como comum", X.guardar_conflito(curto) is None)
pasta_x = X.guardar_conflito({"id": X.id(), "rev": 0, "documentos": {}, "revisoes": []})
conferir("documento sensível fica fora do conflito",
         sorted(os.listdir(pasta_x)) == ["luz_nomes.json", "revisoes.jsonl"], os.listdir(pasta_x))
textos = []
for nome in os.listdir(pasta_x):
    with open(os.path.join(pasta_x, nome), encoding="utf-8") as arq:
        textos.append(arq.read())
conferir("segredo não vai para o conflito", all("SEGREDO-DE-TESTE" not in t for t in textos))
conferir("duas vezes no mesmo segundo: outra pasta",
         X.guardar_conflito({"id": X.id(), "rev": 0, "documentos": {}, "revisoes": []}) != pasta_x)

print("rota no app")
import app   # noqa: E402
app._carregar_maquina()
app._ligar_base(lacos=False)
app._base.gravar("luz_nomes", {"1": "Frente"}, quem)
cliente = app.app.test_client()
rev, id_ = app._base.rev(), app._base.id()


def _desde(**consulta):
    return cliente.get("/api/base/desde?" + urllib.parse.urlencode(consulta)).get_json()


certo = _desde(rev=rev, id=id_, marca=app._base.marca())
conferir("rota: mesma história não diverge", "divergiu" not in certo and certo["documentos"] == {}, certo)
errado = _desde(rev=rev, id=id_, marca="0123456789abcdef")
conferir("rota: outra marca diverge e manda tudo",
         errado.get("divergiu") is True and "luz_nomes" in errado["documentos"], sorted(errado))
conferir("rota: divergiu sem segredos", not any(n.endswith("_segredos") for n in errado["documentos"]),
         sorted(errado["documentos"]))
conferir("rota: revisão que o principal não tem diverge",
         _desde(rev=rev + 5, id=id_, marca=app._base.marca()).get("divergiu") is True)
conferir("rota: outro id segue o caminho de antes", "divergiu" not in _desde(rev=rev, id="outro", marca="0123456789abcdef"))
conferir("rota: sem marca, como antes", "divergiu" not in _desde(rev=rev + 5, id=id_))
app._copia = copia_b
estado = cliente.get("/api/base/estado").get_json()
app._copia = None
conferir("estado mostra o conflito", (estado.get("copia") or {}).get("conflito", {}).get("revisoes") == 1,
         estado.get("copia"))

print()
if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
