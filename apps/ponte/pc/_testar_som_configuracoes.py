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

print("\n4. IPs preenchidos sozinhos")
from ponte.som.x32 import descoberta, simulador   # noqa: E402
sim = simulador.SimuladorX32(porta=0)
sim.comecar()
mesas = descoberta.descobrir(destinos=("127.0.0.1",), porta=sim.porta, espera_s=1.0)
sim.parar()
conferir("descoberta acha a X32 pelo /xinfo (só leitura)", len(mesas) == 1 and mesas[0]["modelo"] == "X32", mesas)
conferir("sem mesa na rede: lista vazia, sem erro", descoberta.descobrir(destinos=("127.0.0.1",), porta=9, espera_s=0.3) == [])
ponte.SIMULAR = False
ponte._config = dict(ponte._config, obs={"ativo": True, "host": "10.0.0.50"}, som={"ativo": False})
original = descoberta.descobrir
descoberta.descobrir = lambda **k: [{"ip": "10.0.0.20", "nome": "X32-TESTE", "modelo": "X32", "firmware": "4.13"}]
ponte._som_preencher()
som = ponte._config.get("som") or {}
conferir("notebook do OBS vem do OBS da Ponte", (som.get("srt") or {}).get("destino") == "10.0.0.50", som)
conferir("X32 achada na rede", (som.get("x32") or {}).get("host") == "10.0.0.20", som)
conferir("fica gravado como ajuste (aparece em Configurações)", ponte._ajustes.atuais().get("som.x32.host") == "10.0.0.20")
ponte._ajustes.salvar({"som.x32.host": "10.0.0.99"})
ponte._config = ponte.mod_ajustes.aplicar(ponte._config_base["valor"], ponte._ajustes.atuais())
ponte._config = dict(ponte._config, obs={"ativo": True, "host": "10.0.0.50"})
ponte._som_preencher()
conferir("nunca troca o que alguém escreveu", (ponte._config.get("som") or {}).get("x32", {}).get("host") == "10.0.0.99")
descoberta.descobrir = original
ponte.SIMULAR = True

print("\nFALHAS: {}".format(len(FALHAS)))
os._exit(1 if FALHAS else 0)
