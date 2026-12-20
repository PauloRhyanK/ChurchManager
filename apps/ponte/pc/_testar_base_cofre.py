"""Testes da Base no cofre (Alicerce, passo A). Sem a web de verdade: um
servidor HTTP falso, em 127.0.0.1, faz o papel dela.

    python _testar_base_cofre.py
"""

import base64
import contextlib
import http.server
import io
import json
import os
import sys
import tempfile
import threading

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import cofre as mod_cofre   # noqa: E402
from ponte.base import Base   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


# -- a web falsa ---------------------------------------------------------------
RECEBIDOS = []


class _Web(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        corpo = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        RECEBIDOS.append({"chave": self.headers.get("X-Ponte-Chave"), "corpo": json.loads(corpo.decode("utf-8"))})
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"ok": true}')

    def log_message(self, *args):
        pass


servidor = http.server.HTTPServer(("127.0.0.1", 0), _Web)
threading.Thread(target=servidor.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:{}".format(servidor.server_address[1])


def ultima_entrega():
    return RECEBIDOS[-1]["corpo"]["arquivos"]


def base_da_entrega():
    return json.loads(base64.b64decode(ultima_entrega()["base.json"]).decode("utf-8"))


quem = {"pessoa": "t"}

print("o pacote da Base")
raiz = tempfile.mkdtemp()
b = Base(os.path.join(raiz, "base"), sensiveis=("luzes_templo",))
b.gravar("config", {"obs": {"porta": 4455}}, quem)
b.gravar("luzes_templo", {"credencial": "TUYA-XYZ"}, quem)
c = mod_cofre.Cofre("http://127.0.0.1:1", "chave", raiz, base=b)
pacote = json.loads(c.pacote_da_base().decode("utf-8"))
conferir("pacote leva tudo, com segredos", pacote["rev"] == 2 and set(pacote["documentos"]) == {"config", "luzes_templo"}, pacote)
conferir("sem Base, sem pacote", mod_cofre.Cofre("http://127.0.0.1:1", "chave", raiz).pacote_da_base() is None)

print("a entrega")
with open(os.path.join(raiz, "config.yaml"), "w", encoding="utf-8") as arq:
    arq.write("servidor:\n  porta: 8700\n")
anotado = []
e = mod_cofre.Cofre(URL, "chave-de-teste", raiz, nome="t", base=b, registrar=lambda o, **k: anotado.append((o, k)))
conferir("primeira volta entrega", e._uma_volta() == mod_cofre.PAUSA and len(RECEBIDOS) == 1 and e.retrato()["ok"] is True, e.retrato())
conferir("entrega leva os arquivos de hoje e a Base", set(ultima_entrega()) == {"config.yaml", "base.json"}, sorted(ultima_entrega()))
conferir("base.json e o pacote da Base", base_da_entrega()["rev"] == b.rev() and "luzes_templo" in base_da_entrega()["documentos"])
conferir("registro anota a entrega com a revisao", anotado == [("Base entregue à web", {"rev": 2})], anotado)
e._uma_volta()
conferir("sem mudanca, nao entrega de novo", len(RECEBIDOS) == 1)
b.mudar("config", ["obs", "porta"], 4460, quem)
e._uma_volta()
conferir("revisao nova entrega de novo", len(RECEBIDOS) == 2 and base_da_entrega()["rev"] == b.rev())
conferir("retrato conta os arquivos como antes", e.retrato()["arquivos"] == 1, e.retrato())

print("sem Base, como antes")
s = mod_cofre.Cofre(URL, "chave-de-teste", raiz, nome="t")
s._uma_volta()
conferir("sem Base, a entrega e a de antes", len(RECEBIDOS) == 3 and set(ultima_entrega()) == {"config.yaml"})

print("a Base que nao cabe fica de fora")
mod_cofre.MAXIMO_DE_ARQUIVOS = 1
cheio = mod_cofre.Cofre(URL, "chave-de-teste", raiz, base=b, registrar=lambda o, **k: anotado.append((o, k)))
saida = io.StringIO()
with contextlib.redirect_stdout(saida):
    cheio._uma_volta()
    b.mudar("config", ["obs", "porta"], 4461, quem)
    cheio._uma_volta()
conferir("sem lugar para mais uma entrada, o resto vai", len(RECEBIDOS) == 5 and set(ultima_entrega()) == {"config.yaml"}
         and cheio.retrato()["ok"] is True)
conferir("aviso sai uma vez", saida.getvalue().count("[cofre]") == 1, saida.getvalue())
conferir("aviso tambem vai ao registro", [o for o, _ in anotado].count("Base fora do cofre") == 1, anotado)
mod_cofre.MAXIMO_DE_ARQUIVOS = 60

antes = mod_cofre.MAXIMO_NO_TOTAL
mod_cofre.MAXIMO_NO_TOTAL = os.path.getsize(os.path.join(raiz, "config.yaml")) + 5
with contextlib.redirect_stdout(io.StringIO()):
    mod_cofre.Cofre(URL, "chave-de-teste", raiz, base=b)._uma_volta()
conferir("passou do total: a Base fica de fora", len(RECEBIDOS) == 6 and set(ultima_entrega()) == {"config.yaml"})
mod_cofre.MAXIMO_NO_TOTAL = antes


class Quebrada:
    def rev(self):
        return 7

    def desde(self, *args, **kwargs):
        raise RuntimeError("TUYA-XYZ no texto do erro")


saida = io.StringIO()
with contextlib.redirect_stdout(saida):
    q = mod_cofre.Cofre(URL, "chave-de-teste", raiz, base=Quebrada())
    q._uma_volta()
conferir("Base que falha nao derruba a entrega", len(RECEBIDOS) == 7 and set(ultima_entrega()) == {"config.yaml"} and q.retrato()["ok"] is True)
conferir("aviso da falha sem o texto do erro", "TUYA-XYZ" not in saida.getvalue() and "RuntimeError" in saida.getvalue(), saida.getvalue())
conferir("a chave vai so no cabecalho", all(r["chave"] == "chave-de-teste" for r in RECEBIDOS))

print("limite por arquivo")
mod_cofre.MAXIMO_POR_ARQUIVO = 10
with contextlib.redirect_stdout(io.StringIO()):
    conferir("pacote grande demais fica de fora", c.pacote_da_base() is None)

servidor.shutdown()
if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
