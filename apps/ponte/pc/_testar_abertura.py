"""Ao ligar a ponte: so retoma o culto se ele estava EM ANDAMENTO e e recente."""
import json
import os
import sys
import tempfile
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()
falhas = []


def conferir(nome, ok, extra=""):
    print(("  ok   " if ok else "  FALHOU ") + nome + ("" if ok else "  " + str(extra)))
    if not ok:
        falhas.append(nome)


import app as ponte   # noqa: E402

ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ids = list(ponte._ordens_por_id)
alvo = next((i for i in ids if len(ponte._ordens_por_id[i]["momentos"]) > 2), None)
if alvo is None:
    print("config sem ordem com 3 momentos: nada a testar"); sys.exit(0)

ponte.CAMINHO_PONTEIRO = os.path.join(tempfile.mkdtemp(), "_ordem_atual.json")


def gravar(atual, idade_s):
    with open(ponte.CAMINHO_PONTEIRO, "w", encoding="utf-8") as a:
        json.dump({"ordem": alvo, "atual": atual}, a)
    t = time.time() - idade_s
    os.utime(ponte.CAMINHO_PONTEIRO, (t, t))


gravar(2, 600)
conferir("culto em andamento e recente: retoma", ponte._retomar_ordem(ponte._config) is True and ponte._ordem["atual"] == 2)
gravar(2, 8 * 3600)
conferir("ponteiro de ontem: culto novo", ponte._retomar_ordem(ponte._config) is False and ponte._ordem["atual"] is None)
gravar(None, 600)
conferir("recente mas sem momento em andamento: culto novo", ponte._retomar_ordem(ponte._config) is False)
os.remove(ponte.CAMINHO_PONTEIRO)
conferir("sem ponteiro: culto novo", ponte._retomar_ordem(ponte._config) is False)
print("\n%s" % ("TUDO CERTO" if not falhas else "FALHAS: %s" % falhas))
sys.exit(1 if falhas else 0)
