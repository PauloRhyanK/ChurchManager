"""Estúdio de som ligado e desligado pela tela Configurações (sem reabrir a
Ponte). Simulação, nada real.   python _testar_som_configuracoes.py"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("PONTE_SIMULAR", "1")
FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:120] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


import app as ponte   # noqa: E402
from ponte import ajustes as mod_ajustes   # noqa: E402

ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._som_registrar_rotas()
ponte._som_ligar()
cli = ponte.app.test_client()
CAB = {"X-Ponte-Operador": "1"}

print("\n1. Campos na tela")
campos = {c: v for c, v in mod_ajustes.CAMPOS.items() if c.startswith("som.")}
conferir("grupo Estúdio de som com ligar, modo, X32 e OBS", set(campos) == {"som.ativo", "som.modo", "som.x32.host", "som.srt.destino"})
conferir("ao vivo não é escolha da tela", bool(ponte._ajustes.validar({"som.modo": "ao_vivo"})[1]))
conferir("estúdio começa desligado", cli.get("/api/som/estado").status_code == 503)

print("\n2. Ligar pela tela")
r = cli.post("/api/configuracoes", json={"mudancas": {"som.ativo": True, "som.modo": "ensaio"}}, headers=CAB)
conferir("salvar aceito", r.status_code == 200, r.get_json())
est = ponte._som["estudio"]
conferir("estúdio subiu na hora, sem reabrir a Ponte", est is not None, ponte._som_estudio.motivo)
conferir("treino/simulação força simulação mesmo pedindo ensaio", est is not None and est.modo == "simulacao")
fim = time.time() + 15
while time.time() < fim and (cli.get("/api/som/estado").get_json() or {}).get("captura", {}).get("estado") != "capturando":
    time.sleep(0.3)
conferir("/som respondendo com captura sintética", cli.get("/api/som/estado").get_json()["captura"]["estado"] == "capturando")

print("\n3. Desligar pela tela")
r = cli.post("/api/configuracoes", json={"mudancas": {"som.ativo": False}}, headers=CAB)
conferir("estúdio parou", r.status_code == 200 and ponte._som["estudio"] is None)
conferir("/som volta a dizer desligado", cli.get("/api/som/estado").status_code == 503)

print("\nFALHAS: {}".format(len(FALHAS)))
os._exit(1 if FALHAS else 0)
