"""Testes do registro em arquivo (Alicerce, passo A). Sem equipamento:

    python _testar_registro.py
"""

import json
import os
import sys
import tempfile
import threading
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import historico   # noqa: E402
from ponte import registro as reg   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("limpar")
conferir("limpar continua cortando em 300", len(historico.limpar("a" * 20 + " b" * 400)) == 300)
conferir("limpar com outro limite", len(historico.limpar("a" * 20 + " b" * 400, limite=50)) == 50)

print("uma linha por acontecimento")
pasta = tempfile.mkdtemp()
relogio = {"t": time.mktime((2026, 12, 27, 18, 0, 0, 0, 0, -1))}
r = reg.Registro(pasta, agora=lambda: relogio["t"])
r.anotar("comando", origem="rota", quem="Celular da Ana", rota="/api/operador/acao", resultado=200, ms=12)
linhas = [json.loads(l) for l in open(r.caminho_de_hoje(), encoding="utf-8")]
conferir("uma linha por acontecimento", len(linhas) == 1 and linhas[0]["o_que"] == "comando" and linhas[0]["rota"] == "/api/operador/acao", linhas)
conferir("linha tem os campos fixos", all(k in linhas[0] for k in ("quando", "nivel", "origem", "o_que", "quem"))
         and linhas[0]["nivel"] == "info" and linhas[0]["origem"] == "rota" and linhas[0]["quem"] == "Celular da Ana", linhas[0])
conferir("numeros ficam numeros", linhas[0]["resultado"] == 200 and linhas[0]["ms"] == 12)
conferir("arquivo leva a data", os.path.basename(r.caminho_de_hoje()) == "2026-12-27.log")

print("sem segredos")
r.anotar("config", detalhe="senha=abc123 token: zzz")
conferir("segredo nao entra", "abc123" not in open(r.caminho_de_hoje(), encoding="utf-8").read())
r.anotar("revisão da Base", quem={"pessoa": None, "aparelho": "chave=XYZ987", "posto": "Projeção"},
         diferencas=["obs.porta", "senha: QWE555"])
texto = open(r.caminho_de_hoje(), encoding="utf-8").read()
conferir("segredo aninhado tambem nao entra", "XYZ987" not in texto and "QWE555" not in texto)
conferir("acento fica legivel", "Projeção" in texto and "revisão da Base" in texto)

print("erro com rastro")
try:
    raise RuntimeError("quebrou")
except RuntimeError as e:
    r.erro("falha no laco", e, origem="importador")
ultima = json.loads(open(r.caminho_de_hoje(), encoding="utf-8").read().splitlines()[-1])
conferir("erro leva o rastro", ultima["nivel"] == "erro" and "RuntimeError" in ultima["rastro"], ultima)
conferir("erro leva a origem", ultima["origem"] == "importador" and ultima["o_que"] == "falha no laco")
try:
    raise ValueError("x" * 10 + "\n" * 5000 + "o fim importa")
except ValueError as e:
    r.erro("rastro comprido", e)
ultima = json.loads(open(r.caminho_de_hoje(), encoding="utf-8").read().splitlines()[-1])
conferir("rastro cortado em 4000, guardando o fim", len(ultima["rastro"]) <= 4000 and "o fim importa" in ultima["rastro"])

print("varias linhas de execucao")
antes = len(open(r.caminho_de_hoje(), encoding="utf-8").read().splitlines())
fios = [threading.Thread(target=lambda n=n: [r.anotar("fio", n=n, i=i) for i in range(50)]) for n in range(8)]
for f in fios:
    f.start()
for f in fios:
    f.join()
todas = open(r.caminho_de_hoje(), encoding="utf-8").read().splitlines()
conferir("nenhuma linha se perde nem se mistura", len(todas) == antes + 400 and all(json.loads(l) for l in todas))

print("rodizio de 30 dias")
relogio["t"] += 31 * 86400
r.anotar("outro dia")
conferir("arquivo de mais de 30 dias sai", sorted(os.listdir(pasta)) == ["2027-01-27.log"], os.listdir(pasta))
outra = tempfile.mkdtemp()
for dia in ("2026-11-01", "2026-12-20"):
    open(os.path.join(outra, dia + ".log"), "w").close()
open(os.path.join(outra, "nao-e-dia.txt"), "w").close()
reg.Registro(outra, agora=lambda: time.mktime((2026, 12, 27, 18, 0, 0, 0, 0, -1)))
conferir("a criacao tambem apaga os velhos e so eles", sorted(os.listdir(outra)) == ["2026-12-20.log", "nao-e-dia.txt"], os.listdir(outra))

print("nunca levanta")
ruim = reg.Registro(os.path.join(pasta, "2027-01-27.log", "nao-e-pasta"))
ruim.anotar("nao pode levantar"); ruim.erro("nem isto", RuntimeError("x"))
conferir("pasta impossivel nao levanta excecao", True)
r.anotar("valor estranho", objeto=object(), conjunto={1, 2}, fundo={"a": {"b": {"c": {"d": {"e": {"f": {"g": 1}}}}}}})
conferir("valor estranho vira texto", json.loads(open(r.caminho_de_hoje(), encoding="utf-8").read().splitlines()[-1])["o_que"] == "valor estranho")
quebrado = reg.Registro(tempfile.mkdtemp(), agora=lambda: 1 / 0)
quebrado.anotar("relogio quebrado")
conferir("relogio quebrado nao levanta", True)

if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
