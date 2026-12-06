"""Testes dos avisos do painel do operador (texto na hora e pre-sets) e do
retrato novo (cores das cenas de luz). Sem equipamento:

    python _testar_avisos.py
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import avisos as mod_avisos   # noqa: E402
from ponte import operador as op   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("\n== pre-sets (modulo)")
caminho = os.path.join(os.environ["PONTE_DADOS"], "_avisos_modulo.json")
av = mod_avisos.Avisos(caminho)
conferir("comeca vazio", av.lista() == [])
a = av.salvar("Cinco minutos", "FALTAM 5 MINUTOS", "palco")
conferir("salva com id", a["id"] == "cinco-minutos" and a["destino"] == "palco", a)
b = av.salvar("Cinco minutos", "FALTAM 5 MIN", "palco")
conferir("mesmo nome e destino substitui", len(av.lista()) == 1 and b["texto"] == "FALTAM 5 MIN")
c = av.salvar("Cinco minutos", "Faltam 5 minutos", "telao")
conferir("mesmo nome, outro destino: outro pre-set", len(av.lista()) == 2 and c["id"] != a["id"], c)
conferir("sobrevive a reinicio", len(mod_avisos.Avisos(caminho).lista()) == 2)
for errado in (("x", "", "palco"), ("x", "texto", "tv")):
    try:
        av.salvar(*errado)
        conferir("recusa {}".format(errado), False)
    except ValueError:
        conferir("recusa {}".format(errado), True)
conferir("texto limpo e cortado", mod_avisos.limpar_texto("  oi \r\n\n\n\n tchau ") == "oi\n\ntchau"
         and len(mod_avisos.limpar_texto("x" * 999)) == mod_avisos.LIMITE_TEXTO)
conferir("apagar", av.apagar(a["id"]) and not av.apagar(a["id"]) and len(av.lista()) == 1)

print("\n== servidor (Flask, equipamentos simulados)")
import app as ponte   # noqa: E402

from ponte import simulados   # noqa: E402

PASTA = os.environ["PONTE_DADOS"]
ponte.CAMINHO_PONTEIRO = os.path.join(PASTA, "_ordem_atual.json")
ponte.CAMINHO_LOUVOR = os.path.join(PASTA, "_louvor_atual.json")
ponte._estado_do_culto = op.EstadoDoCulto(os.path.join(PASTA, "_operador.json"))
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = simulados.ObsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = simulados.HolyricsSimulado()
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
ponte._ao_vivo["valor"] = ponte._montar_ao_vivo()
cliente = ponte.app.test_client()


def _reler():
    ponte._estado["obs"] = ponte._ler_estado_obs()
    ponte._estado["holyrics"] = ponte._ler_estado_holyrics()


ponte._pedir_estado_ja = _reler
_reler()
H = {"X-Ponte-Operador": "1"}


def agir(corpo, **kw):
    r = cliente.post("/api/operador/acao", json=corpo, headers=kw.pop("headers", H), **kw)
    return r.status_code, r.get_json()



ponte._avisos = mod_avisos.Avisos(os.path.join(PASTA, "_avisos.json"))
holy = ponte._contexto["holyrics"]

print("\n== acoes de aviso")
codigo, corpo = agir({"tipo": "aviso", "texto": "  FALTAM 5 MINUTOS ", "destino": "palco"})
conferir("manual no palco", codigo == 200 and holy.historico[-1] == ("SetTextCommunicationPanel", {"text": "FALTAM 5 MINUTOS", "show": True}), corpo)
antes = len(holy.historico)
codigo, corpo = agir({"tipo": "aviso", "texto": "Culto de jovens sabado", "destino": "telao"})
conferir("manual no telao vai para a tarja", codigo == 200 and ("SetAlert", {"text": "Culto de jovens sabado", "show": True}) in holy.historico[antes:], corpo)
codigo, _ = agir({"tipo": "aviso", "texto": "   ", "destino": "palco"})
conferir("texto vazio recusado", codigo == 400)
codigo, _ = agir({"tipo": "aviso", "texto": "oi", "destino": "tv"})
conferir("destino desconhecido recusado", codigo == 400)
antes = len(holy.historico)
codigo, corpo = agir({"tipo": "aviso_salvar", "nome": "Pode encerrar", "texto": "PODE ENCERRAR", "destino": "palco"})
conferir("salvar nao mostra nada", codigo == 200 and len(holy.historico) == antes, corpo)
r = cliente.get("/api/operador")
retrato = r.get_json()["operador"]
salvos = retrato.get("avisos") or []
conferir("pre-set no retrato", len(salvos) == 1 and salvos[0]["nome"] == "Pode encerrar", salvos)
codigo, corpo = agir({"tipo": "aviso", "preset": salvos[0]["id"]})
conferir("pre-set mostra no destino dele", codigo == 200 and holy.historico[-1] == ("SetTextCommunicationPanel", {"text": "PODE ENCERRAR", "show": True}), corpo)
codigo, _ = agir({"tipo": "aviso_limpar_palco"})
conferir("limpar recado do palco", codigo == 200 and holy.historico[-1] == ("SetTextCommunicationPanel", {"text": "", "show": False}))
codigo, _ = agir({"tipo": "aviso_apagar", "preset": salvos[0]["id"]})
codigo2, _ = agir({"tipo": "aviso", "preset": salvos[0]["id"]})
conferir("apagar pre-set", codigo == 200 and codigo2 == 404 and not ponte._avisos.lista())
codigo, _ = agir({"tipo": "aviso", "texto": "oi", "destino": "palco"}, headers={})
conferir("sem o cabecalho do operador, recusa", codigo in (400, 403), codigo)

print("\n== retrato: cores das cenas de luz")
cores = retrato.get("luz_cores")
conferir("luz_cores e um dicionario por cena", isinstance(cores, dict), type(cores))
if ponte._contexto.get("looks"):
    conferir("toda cena salva tem entrada", all(str(n) in cores for n in ponte._contexto["looks"] if str(n) != "apagar"))

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
