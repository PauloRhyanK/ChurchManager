"""Ao vivo do estudio e teste de cabecas num aparelho pareado (17/12/2026):

    python _testar_aovivo_pareado.py

Operador pode, com a mesma confirmacao e o mesmo prazo do PC da projecao.
Supervisor, quem so acompanha e quem nao pareou, nao. Salvar cena segue so
no PC da projecao. Simulacao: nada sai para a luz."""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())

import app as ponte  # noqa: E402
from ponte import acesso  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:160] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
FORA = {"REMOTE_ADDR": "192.168.0.77"}


def aparelho(perfil, nome):
    token, _ = ponte._acesso.parear(ponte._acesso.gerar_codigo(perfil), nome, "teste-" + perfil)
    return token


def pedir(token, oque, corpo):
    if token:
        cli.set_cookie(acesso.COOKIE, token)
    else:
        cli.delete_cookie(acesso.COOKIE)
    return cli.post("/api/templo/estudio/" + oque, json=corpo, headers=H, environ_base=FORA)


celular = aparelho("operador", "Celular")
supervisor = aparelho("supervisor", "Supervisor")
olhar = aparelho("acompanhar", "Tela da recepção")

print("\n== operador pareado")
cli.set_cookie(acesso.COOKIE, celular)
conferir("a tela libera o botão", cli.get("/api/templo", environ_base=FORA).get_json().get("pode_ao_vivo") is True)
r = pedir(celular, "real", {"ligar": True})
conferir("pede confirmação, como no PC", r.status_code == 409 and r.get_json().get("confirmar"), r.get_json())
r = pedir(celular, "real", {"ligar": True, "confirmado": True})
conferir("confirmado: liga", r.status_code == 200 and r.get_json().get("real") is True, r.get_json())
ate = r.get_json().get("ate") or 0
conferir("com o mesmo prazo (30 min)", abs(ate - (ponte.time.time() + ponte.ESTUDIO_REAL_MINUTOS * 60)) < 5)
r = pedir(celular, "real", {"ligar": False})
conferir("e desliga", r.status_code == 200 and r.get_json().get("real") is False)
r = pedir(celular, "salvar-cena", {"nome": "cena-do-celular", "base": "louvor"})
conferir("salvar cena nova pelo celular do operador", r.status_code == 200 and "cena-do-celular" in (ponte._contexto.get("looks") or {}),
         (r.status_code, r.get_json()))
r = pedir(celular, "salvar-cena", {"nome": "cena-do-celular", "base": "louvor"})
conferir("por cima pede confirmação", r.status_code == 409 and r.get_json().get("confirmar"), r.status_code)
r = pedir(celular, "salvar-cena", {"nome": "cena-do-celular", "base": "louvor", "confirmado": True})
conferir("confirmado: salva por cima", r.status_code == 200, r.status_code)
r = pedir(celular, "calibrar", {"id": "x"})
conferir("calibrar pelo estúdio continua só no PC da projeção", r.status_code == 403, r.status_code)
r = cli.post("/api/templo/estudio/real", json={"ligar": True, "confirmado": True}, environ_base=FORA)
conferir("sem a marca do painel: recusado", r.status_code == 403)

print("\n== outros aparelhos")
for nome, token in (("supervisor", supervisor), ("só acompanha", olhar), ("sem parear", None)):
    r = pedir(token, "real", {"ligar": True, "confirmado": True})
    conferir(nome + ": recusado", r.status_code == 403 and not ponte._estudio_real(), r.status_code)
    r = pedir(token, "salvar-cena", {"nome": "nao-pode", "base": "louvor"})
    conferir(nome + ": não salva cena", r.status_code == 403 and "nao-pode" not in (ponte._contexto.get("looks") or {}), r.status_code)
cli.set_cookie(acesso.COOKIE, olhar)
conferir("e a tela deixa o botão cinza", cli.get("/api/templo", environ_base=FORA).get_json().get("pode_ao_vivo") is False)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
