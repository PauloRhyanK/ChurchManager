"""Gravar a partir de um PC secundario (Alicerce, passo B). Sem equipamento
e sem rede:

    python _testar_base_gravar_de_fora.py

O `app` e o principal, com a Base valendo em todo documento. Uma segunda
Base, numa pasta temporaria, faz o papel do secundario, com Copia, Porta e
Encaminhador. O "fio" entre os dois PCs e o test_client do app, com o token
de um pareamento de verdade.
"""

import json
import os
import sys
import tempfile
import urllib.parse

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.pop("PONTE_BASE", None)
os.environ.pop("PONTE_BASE_ARQUIVO", None)
os.environ["PONTE_BASE_VALENDO"] = "todos"

from ponte import simulados                          # noqa: E402
from ponte.base import Base, ErroDaBase              # noqa: E402
from ponte.base.copia import Copia, Encaminhador     # noqa: E402
from ponte.base.porta import Porta                   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:200] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


import app   # noqa: E402
app._config = app.carregar_config()
app._contexto = app.montar_contexto(app._config)
app._contexto["obs"] = app._contexto["obs_saude"] = simulados.ObsSimulado()
app._contexto["holyrics"] = app._contexto["holyrics_saude"] = simulados.HolyricsSimulado()
app._cues_por_id = app.indexar_cues(app._config)
app._ordens_por_id = app.indexar_ordens(app._config)
app._carregar_maquina()
app._ligar_registro()
app._ligar_base(lacos=False)
# Sem guardar cookie: o pedido leva so o Cookie que o Encaminhador poe.
rede = app.app.test_client(use_cookies=False)


def _cookie(resposta, nome):
    for linha in resposta.headers.getlist("Set-Cookie"):
        chave, _, valor = linha.split(";", 1)[0].partition("=")
        if chave.strip() == nome:
            return valor.strip().strip('"')
    return None


def _parear(perfil, nome):
    codigo = app._acesso.gerar_codigo(perfil)
    r = rede.post("/api/parear", json={"codigo": codigo, "nome": nome})
    return _cookie(r, "ponte_aparelho")


def _erro_de(fn):
    try:
        fn()
    except ErroDaBase as erro:
        return str(erro)
    return None


def _no_registro(texto):
    try:
        with open(app._registro.caminho_de_hoje(), encoding="utf-8") as arq:
            return any(json.loads(linha).get("o_que") == texto for linha in arq if linha.strip())
    except OSError:
        return False


CHAMADAS = []


def pedir(metodo, caminho, corpo=None, timeout=None, cabecalhos=None):
    """O _pedir_ao_principal do secundario, sem rede."""
    CHAMADAS.append((metodo, caminho))
    if metodo == "POST":
        r = rede.post(caminho, json=corpo, headers=cabecalhos or {})
    else:
        r = rede.get(caminho, headers=cabecalhos or {})
    return r.get_json(), r.status_code


def buscar(rev, id_da_base, *marca):
    consulta = {"rev": int(rev or 0), "id": id_da_base or ""}
    if marca and marca[0]:
        consulta["marca"] = marca[0]
    return pedir("GET", "/api/base/desde?" + urllib.parse.urlencode(consulta),
                 cabecalhos={"Cookie": "ponte_aparelho=" + TOKEN})


def _gravar_com(token, documento="cores_salvas", mudancas=None):
    corpo = {"documento": documento, "mudancas": mudancas or [{"caminho": ["teste"], "depois": 1}],
             "rev_da_copia": 0, "quem": {"aparelho": "Celular"}}
    return rede.post("/api/base/gravar", json=corpo,
                     headers={"Cookie": "ponte_aparelho=" + token} if token else {})


print("\n== pareamento com o perfil pc")
TOKEN = _parear("pc", "PC: Transmissão")
conferir("PC pareado como pc", bool(TOKEN) and app._acesso.quem(TOKEN)["perfil"] == "pc")
conferir("perfil pc não comanda", app._acesso.pode_comandar({"perfil": "pc"}) is False)
conferir("perfil pc na lista de perfis", "pc" in app._acesso.retrato()["perfis"])

print("\n== o secundário grava pelo principal")
raiz2 = tempfile.mkdtemp()
base2 = Base(os.path.join(raiz2, "base"))
copia2 = Copia(base2, buscar)
porta2 = Porta(raiz2)
enc = Encaminhador(pedir, copia2, TOKEN)
porta2.ligar(base2, False, valendo=("todos",), encaminhar=enc)
conferir("cópia inicial", copia2.uma_vez() == app._base.rev() and base2.id() == app._base.id(), copia2.retrato())
conferir("no secundário o documento vale pela Base", porta2.modo("cores_salvas") == "base")

rev = porta2.gravar("cores_salvas", [{"hex": "#0000ff", "nome": "Azul"}], {"aparelho": "Celular"})
conferir("secundário grava pelo principal",
         app._porta_base.ler("cores_salvas") == [{"hex": "#0000ff", "nome": "Azul"}], app._porta_base.ler("cores_salvas"))
conferir("devolve a revisão do principal", rev == app._base.rev(), (rev, app._base.rev()))
conferir("cópia voltou ao secundário", porta2.ler("cores_salvas") == app._porta_base.ler("cores_salvas")
         and base2.rev() == app._base.rev())
conferir("espelho gravado no secundário", os.path.isfile(os.path.join(raiz2, "_cores_salvas.json")))
ultima = app._base.revisoes()[-1]
conferir("autor com o PC que encaminhou",
         ultima["quem"].get("via") == "PC: Transmissão" and ultima["quem"].get("aparelho") == "Celular", ultima.get("quem"))
conferir("registro anota a gravação de outro PC", _no_registro("gravação de outro PC"))

print("\n== duas pessoas no mesmo documento (Review Focus 1)")
app._porta_base.gravar("luz_nomes", {"1": "Frente"})
copia2.uma_vez()
app._porta_base.gravar("luz_nomes", {"1": "Frente", "2": "Fundo"})     # o secundário ainda não copiou
porta2.gravar("luz_nomes", {"1": "Palco"})
conferir("as duas mudanças ficam", app._porta_base.ler("luz_nomes") == {"1": "Palco", "2": "Fundo"},
         app._porta_base.ler("luz_nomes"))
conferir("e a cópia volta com as duas", porta2.ler("luz_nomes") == {"1": "Palco", "2": "Fundo"}, porta2.ler("luz_nomes"))

print("\n== principal fora (Review Focus 2)")
antes = base2.rev()


def _recusado(*_a, **_k):
    raise OSError("recusado")


porta2.ligar(base2, False, valendo=("todos",), encaminhar=Encaminhador(_recusado, copia2, TOKEN))
erro = _erro_de(lambda: porta2.gravar("luz_nomes", {"1": "Altar"}))
conferir("principal fora: erro claro", erro == "sem contato com o PC principal; nada foi gravado", erro)
conferir("principal fora: nada muda aqui",
         base2.rev() == antes and porta2.ler("luz_nomes") == {"1": "Palco", "2": "Fundo"}, (base2.rev(), antes))
conferir("principal fora: nada muda lá", app._porta_base.ler("luz_nomes") == {"1": "Palco", "2": "Fundo"})

porta2.ligar(base2, False, valendo=("todos",), encaminhar=Encaminhador(pedir, copia2, lambda: None))
erro = _erro_de(lambda: porta2.gravar("luz_nomes", {"1": "Altar"}))
conferir("sem pareamento: erro claro", erro is not None and "pareado" in erro, erro)

porta2.ligar(base2, False, valendo=("todos",), encaminhar=enc)
quantas = len(CHAMADAS)
porta2.gravar("luz_nomes", porta2.ler("luz_nomes"))
conferir("sem mudança não vai à rede", len(CHAMADAS) == quantas, CHAMADAS[quantas:])

print("\n== quem pode gravar")
token_operador = _parear("operador", "Celular do teste")
conferir("aparelho comum não grava", _gravar_com(token_operador).status_code == 403)
conferir("sem pareamento não grava", _gravar_com(None).status_code == 403)
r = _gravar_com(TOKEN, documento="config")
conferir("config fica no arquivo: 409", r.status_code == 409, r.get_json())
r = _gravar_com(TOKEN, documento="ajustes")
conferir("documento do posto principal: 409", r.status_code == 409, r.get_json())
r = _gravar_com(TOKEN, documento="nao_existe")
conferir("documento desconhecido: 400", r.status_code == 400, r.get_json())
r = _gravar_com(TOKEN, mudancas="nada")
conferir("mudanças inválidas: 400", r.status_code == 400, r.get_json())
app._maquina["principal"] = "http://principal.exemplo:8700"
r = _gravar_com(TOKEN)
app._maquina["principal"] = None
conferir("num secundário a rota é 409", r.status_code == 409, r.get_json())

print("\n== documento em arquivo no principal")
os.environ["PONTE_BASE_ARQUIVO"] = "luz_suave"
app._carregar_maquina()
app._ligar_base(lacos=False)
r = _gravar_com(TOKEN, documento="luz_suave")
conferir("documento em arquivo no principal: 409", r.status_code == 409 and
         r.get_json().get("erro") == "esse documento ainda vale pelo arquivo no PC principal", r.get_json())
os.environ.pop("PONTE_BASE_ARQUIVO", None)
os.environ.pop("PONTE_BASE_VALENDO", None)

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
