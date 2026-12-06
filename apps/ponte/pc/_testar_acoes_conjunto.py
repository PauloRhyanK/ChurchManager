"""Acoes dos momentos em conjunto (06/12/2026): python _testar_acoes_conjunto.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import ajustes, cues  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


PLAYLIST = "https://open.spotify.com/playlist/5QCrPwy3yw4zbJk5fOUeKq?si=g8-MaqE0T2alVze7izh6eQ"
tela = ajustes._acoes_dos_momentos({
    "abertura": [{"tipo": "agenda", "estado": "abrir"}, {"tipo": "abrir", "endereco": PLAYLIST, "tocar": True},
                 {"tipo": "cronometro", "ate": "18:00"}],
    "ofertorio": [{"tipo": "pix", "ligar": True}, {"tipo": "camera", "cena": "Ofertório", "destino": "ar"}]})
conferir("link do Spotify vira o do aplicativo", tela["abertura"][1]["endereco"] == "spotify:playlist:5QCrPwy3yw4zbJk5fOUeKq", tela["abertura"][1])
for ruim, nome in (({"tipo": "abrir", "endereco": "file:///C:/x.bat"}, "arquivo do PC e recusado"),
                   ({"tipo": "abrir", "endereco": "javascript:alert(1)"}, "javascript e recusado"),
                   ({"tipo": "cronometro", "ate": "25:00"}, "hora errada e recusada")):
    try:
        ajustes._acoes_dos_momentos({"x": [ruim]})
        conferir(nome, False)
    except ValueError:
        conferir(nome, True)

passos = ajustes.passos_da_cue(tela["abertura"])
conferir("passos da abertura", passos == [{"agenda": "abrir"}, {"abrir": {"endereco": "spotify:playlist:5QCrPwy3yw4zbJk5fOUeKq", "tocar": True}},
                                         {"holyrics": {"action": "ShowCountdown", "payload": {"time": "18:00", "exact_time": True}}}], passos)
conferir("pix vira o alerta do Holyrics", ajustes.passos_da_cue(tela["ofertorio"])[0] == {"holyrics": {"action": "SetAlert", "payload": {"show": True}}})


class Agenda:
    def __init__(self): self.aberta = False
    def abrir(self): self.aberta = True; return {"monitor": "Projetor"}
    def fechar(self): self.aberta = False


class Holy:
    def __init__(self): self.pedidos = []
    def pedir(self, acao, dados=None): self.pedidos.append((acao, dados)); return {}


abertos, agenda, holy = [], Agenda(), Holy()
ctx = {"agenda_projetor": agenda, "holyrics": holy, "abrir_no_pc": lambda e, t: (abertos.append((e, t)) or (True, "aberto"))}
r = cues.executar({"passos": passos}, ctx)
conferir("os tres passos deram certo", [x["estado"] for x in r] == ["ok", "ok", "ok"], r)
conferir("agenda aberta, Spotify aberto e tocando, cronometro pedido", agenda.aberta and abertos == [("spotify:playlist:5QCrPwy3yw4zbJk5fOUeKq", True)]
         and holy.pedidos == [("ShowCountdown", {"time": "18:00", "exact_time": True})])
r = cues.executar({"passos": passos}, {"holyrics": holy})
conferir("sem agenda e sem abrir (simulacao): pulados, o resto segue", [x["estado"] for x in r] == ["pulado", "pulado", "ok"], r)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
