"""Horarios do culto (06/12/2026): python _testar_horarios.py"""
import os
import sys
import tempfile
import time

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()   # nunca a pasta comum: a hora gravada vazaria
os.environ["PONTE_DADOS"] = os.environ["PONTE_ESTADO"]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import app as ponte  # noqa: E402
from ponte import ajustes, simulados  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("\n1. Configuracao: antes do culto e desfazer")
v = ajustes._acoes_dos_momentos({
    "abertura": {"antes_min": 20, "passos": [{"tipo": "agenda", "estado": "abrir", "desfazer_min": 25},
                                              {"tipo": "camera", "cena": "Abertura", "destino": "ar"}]},
    "ofertorio": [{"tipo": "pix", "ligar": True, "desfazer_min": 4}]})
conferir("abertura guarda antes_min", v["abertura"]["antes_min"] == 20 and len(v["abertura"]["passos"]) == 2)
conferir("ofertorio sem horario continua lista", isinstance(v["ofertorio"], list) and v["ofertorio"][0]["desfazer_min"] == 4)
for ruim, nome in (({"x": {"antes_min": 500, "passos": []}}, "antes de 500 min recusado"),
                   ({"x": [{"tipo": "pix", "desfazer_min": 999}]}, "desfazer de 999 min recusado")):
    try:
        ajustes._acoes_dos_momentos(ruim)
        conferir(nome, False)
    except ValueError:
        conferir(nome, True)
conf = ajustes.aplicar({"cues": [{"id": "abertura", "nome": "Abertura", "passos": []},
                                 {"id": "ofertorio", "nome": "Ofertório", "passos": []}]},
                       {"operador.acoes_dos_momentos": v})
cues = {c["id"]: c for c in conf["cues"]}
conferir("cue ganha antes_min", cues["abertura"]["antes_min"] == 20)
conferir("desfazer do Pix tira o Pix", cues["ofertorio"]["desfazer"] == [{"min": 4, "passo": {"holyrics": {"action": "SetAlert", "payload": {"show": False}}}}])
conferir("desfazer da camera volta a cena de antes", {"min": 25, "passo": {"agenda": "fechar"}} in cues["abertura"]["desfazer"])

print("\n2. Hora do culto")
ponte._guardar_hora_do_culto("18:00")
conferir("hora informada no painel vale hoje", ponte._hora_do_culto_hoje() == ("18:00", "painel"))

print("\n3. Agendador")
ponte._estado_do_culto = __import__("ponte.operador", fromlist=["x"]).EstadoDoCulto(os.path.join(os.environ["PONTE_DADOS"], "_op.json"))
rodados = []
RODAR_DE_VERDADE = ponte._rodar_automatico
ponte._rodar_automatico = lambda cue: rodados.append(cue["id"])
import threading  # noqa: E402
_Thread = threading.Thread


class ThreadNaHora(_Thread):
    def start(self):
        self.run()


threading.Thread = ThreadNaHora
ponte._cues_por_id = {"abertura": {"id": "abertura", "nome": "Abertura", "antes_min": 20, "passos": [{"agenda": "abrir"}]},
                      "louvor": {"id": "louvor", "nome": "Louvor", "passos": []}}
inicio = ponte._inicio_do_culto_ts()
conferir("nada antes da hora", ponte._olhar_horarios(inicio - 25 * 60) == [] and rodados == [])
ponte._estado["obs"] = {"transmitindo": False}
_t = time.time
time.time = lambda: inicio - 20 * 60 - 30
emb = ponte._retrato_automatico()["em_breve"]
time.time = _t
conferir("1 minuto antes avisa com cancelar", [x["id"] for x in emb] == ["abertura"] and 0 < emb[0]["em_s"] <= 60, emb)
conferir("na hora roda", ponte._olhar_horarios(inicio - 20 * 60 + 5) == ["abertura"] and rodados == ["abertura"])
conferir("nao roda de novo", ponte._olhar_horarios(inicio - 19 * 60) == [] and rodados == ["abertura"])
ponte._automatico["feitos"].clear()
ponte._automatico["cancelados"].add(ponte._chave_auto("abertura"))
conferir("cancelado nao roda", ponte._olhar_horarios(inicio - 20 * 60 + 5) == [])
ponte._automatico["cancelados"].clear()
conferir("Ponte aberta muito tarde nao roda o que ja passou", ponte._olhar_horarios(inicio - 20 * 60 + 16 * 60) == [])
threading.Thread = _Thread

print("\n4. Passos criticos nunca rodam sozinhos")
feitos = []
original = ponte.executar
ponte.executar = lambda cue, ctx: (feitos.append(cue["passos"]) or [{"estado": "ok"} for _ in cue["passos"]])
RODAR_DE_VERDADE({"id": "x", "nome": "X", "passos": [{"obs": {"requestType": "StartStream"}}, {"agenda": "abrir"}]})
conferir("iniciar transmissao ficou de fora", feitos and feitos[-1] == [{"agenda": "abrir"}], feitos)
ponte.executar = original

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
