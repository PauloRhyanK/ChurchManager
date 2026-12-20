"""Cadastro de aparelhos, modelo do templo e calibracao do salao pela porta da
Base (Alicerce, passo B): o que a tela publica vira revisao, o rascunho fica
de fora, a Base e a fonte e uma recusa nao grava nada. Sem equipamento:

    python _testar_base_templo.py
"""

import copy
import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ.pop("PONTE_BASE", None)
os.environ.pop("PONTE_BASE_ARQUIVO", None)
os.environ["PONTE_BASE_VALENDO"] = "aparelhos,templo,templo_calibracao"

from ponte import aparelhos as mod_aparelhos   # noqa: E402
from ponte import calibracao as mod_calibracao  # noqa: E402
from ponte import mapa_luz, simulados          # noqa: E402
from ponte.base import Base                    # noqa: E402
from ponte.base.porta import Porta             # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:300] if detalhe else ""))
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
cliente = app.app.test_client()
H = {"X-Ponte-Operador": "1"}
ATUAL = os.path.join(app.DADOS, "aparelhos", "atual.json")


def _corpo(cad):
    """O que a tela /aparelhos manda: so as quatro listas."""
    return {k: copy.deepcopy(cad[k]) for k in ("modelos", "grupos", "luzes", "cameras")}


def _movida(cad, lid, endereco):
    cad = copy.deepcopy(cad)
    for luz in cad["luzes"]:
        if luz["id"] == lid:
            luz["endereco"] = endereco
    return cad


def _publicar_cadastro_de_exemplo(cliente, endereco=281):
    """Pelo caminho que a tela /aparelhos usa: rascunho e Ativar."""
    r = cliente.put("/api/aparelhos/rascunho", json=_corpo(_movida(mod_aparelhos.semente(), "T3", endereco)), headers=H)
    if r.status_code != 200:
        return r
    return cliente.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)


def _endereco_t3(cad):
    return next((luz.get("endereco") for luz in (cad or {}).get("luzes") or [] if luz.get("id") == "T3"), None)


def _teto_do_config(config):
    return ((config.get("grupos_de_luz") or {}).get("teto") or {}).get("bases", [None] * 3)[2]


def _salvar_templo_de_exemplo(cliente):
    """Pelo caminho que a tela /templo usa: rascunho e Ativar."""
    modelo = cliente.get("/api/templo").get_json()["rascunho"]
    r = cliente.post("/api/templo/rascunho", json={"modelo": modelo}, headers=H)
    if r.status_code != 200:
        return r
    return cliente.post("/api/templo/ativar", json={"confirmado": True}, headers=H)


class _Recusa:
    """Uma alca no modo base que a Base recusa (principal fora, validacao)."""

    def __init__(self, original):
        self._original = original

    def modo(self):
        return "base"

    def ler(self, padrao=None):
        return self._original.ler(padrao)

    def gravar(self, dados, quem=None):
        raise app.mod_base.ErroDaBase("sem contato com o PC principal; nada foi gravado")


print("\n== porta")
conferir("os três valem pela Base", all(app._porta_base.modo(n) == "base" for n in ("aparelhos", "templo", "templo_calibracao")))

print("\n== cadastro de aparelhos")
r = _publicar_cadastro_de_exemplo(cliente)
ultima = app._base.revisoes()[-1]
conferir("Ativar responde", r.status_code == 200, r.status_code if r.status_code == 200 else r.get_json())
conferir("cadastro publicado vira revisão", app._base.ler("aparelhos") is not None and ultima["documento"] == "aparelhos"
         and ultima["quem"]["aparelho"] == "este PC", (ultima.get("documento"), ultima.get("quem")))
conferir("espelho no atual.json", _endereco_t3(json.load(open(ATUAL, encoding="utf-8"))) == 281)
conferir("versão de antes guardada neste PC", len(app._aparelhos.versoes()) == 1, app._aparelhos.versoes())
cliente.put("/api/aparelhos/rascunho", json=_corpo(mod_aparelhos.semente()), headers=H)
rev = app._base.rev()
app._importador.acompanhar()
conferir("rascunho nunca vai à Base", "aparelhos_rascunho" not in app._base.nomes() and app._base.rev() == rev
         and _endereco_t3(app._base.ler("aparelhos")) == 281)
conferir("_config usa o cadastro da Base", _teto_do_config(app.carregar_config()) == _endereco_t3(app._base.ler("aparelhos")) == 281,
         _teto_do_config(app.carregar_config()))
with open(ATUAL, "w", encoding="utf-8") as arq:
    arq.write("{}")     # o espelho estragado nao muda nada: a fonte e a Base
conferir("a Base é a fonte, não o espelho", _endereco_t3(app._aparelhos.ativo()) == 281
         and _teto_do_config(app.carregar_config()) == 281)
conferir("_cadastro_ativo continua igual por fora", _endereco_t3(app._cadastro_ativo()) == 281)
conferir("cópia do principal não volta ao principal", app._aparelhos.guardar_copia(app._base.ler("aparelhos")) is True
         and app._base.rev() == rev)

print("\n== recusa do cadastro")
original = app._aparelhos._documento
app._aparelhos._documento = _Recusa(original)
rev, versoes = app._base.rev(), app._aparelhos.versoes()
r = cliente.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)
conferir("Ativar recusado responde erro", r.status_code == 409 and "nada foi gravado" in (r.get_json() or {}).get("erro", ""),
         (r.status_code, r.get_json()))
conferir("recusa não grava nada", app._base.rev() == rev and app._aparelhos.versoes() == versoes
         and app._aparelhos.tem_rascunho() and _endereco_t3(app._aparelhos.ativo()) == 281)
app._aparelhos._documento = original

print("\n== templo")
r = _salvar_templo_de_exemplo(cliente)
conferir("Ativar do templo responde", r.status_code == 200, (r.status_code, r.get_json()))
conferir("templo salvo vira revisão", app._base.ler("templo") is not None and app._base.revisoes()[-1]["documento"] == "templo")
conferir("rascunho do templo nunca vai à Base", "templo_rascunho" not in app._base.nomes())
mudado = app._base.ler("templo")
mudado.update(versao=99, atualizado_em="2026-12-20T10:00:00")
app._base.gravar("templo", mudado, {"aparelho": "de fora"})
ativo = cliente.get("/api/templo").get_json()["ativo"]
conferir("templo vindo da cópia aparece na tela", ativo.get("versao") == 99 and ativo.get("atualizado_em") == "2026-12-20T10:00:00",
         (ativo.get("versao"), ativo.get("atualizado_em")))
repo = app._templo.base
original = repo._documento
repo._documento = _Recusa(original)
rev = app._base.rev()
cliente.post("/api/templo/rascunho", json={"modelo": cliente.get("/api/templo").get_json()["rascunho"]}, headers=H)
r = cliente.post("/api/templo/ativar", json={"confirmado": True}, headers=H)
conferir("Ativar do templo recusado responde erro", r.status_code == 400 and "nada foi gravado" in (r.get_json() or {}).get("erro", ""),
         (r.status_code, r.get_json()))
conferir("recusa do templo não grava nada", app._base.rev() == rev and repo.tem_rascunho() and repo.ativo().get("versao") == 99)
repo._documento = original

print("\n== calibração do salão")
medidas = dict(mod_calibracao.vazio(), pares={"281": {"cabecas": ["1"], "mesmo_lado": True, "origem": "manual", "em": 1}})
medidas = mapa_luz.carimbar(medidas)
app._medicoes().importar(medidas)
conferir("calibração vira revisão", (app._base.ler("templo_calibracao") or {}).get("pares", {}).get("281") is not None)
conferir("calibração lida pela Base", "281" in app._medicoes().ler()["pares"])
de_fora = app._base.ler("templo_calibracao")
de_fora["pares"]["282"] = {"cabecas": ["2"], "mesmo_lado": True, "origem": "manual", "em": 2}
app._base.gravar("templo_calibracao", de_fora, {"aparelho": "de fora"})
conferir("calibração vinda da cópia vale", "282" in app._medicoes().ler()["pares"])
recusada = mod_calibracao.Medicoes(app.CAMINHO_MEDICOES, documento=_Recusa(app._doc("templo_calibracao")))
rev = app._base.rev()
try:
    recusada.registrar("zerar", {}, "manual")
    erro = None
except mod_calibracao.ErroCalibracao as e:
    erro = str(e)
conferir("calibração recusada vira ErroCalibracao", erro is not None and "nada foi gravado" in erro, erro)
conferir("recusa da calibração não grava nada", app._base.rev() == rev and "282" in app._medicoes().ler()["pares"])

print("\n== modo arquivo como hoje")
pastas = [tempfile.mkdtemp(), tempfile.mkdtemp()]
base = Base(os.path.join(pastas[1], "base"))
porta = Porta(pastas[1])
porta.ligar(base, principal=True)            # nada valendo: tudo no arquivo
gravados = []
for pasta, documento in ((pastas[0], None), (pastas[1], porta.documento("aparelhos"))):
    rep = mod_aparelhos.Repositorio(os.path.join(pasta, "aparelhos"), documento)
    rep.salvar_rascunho(_movida(mod_aparelhos.semente(), "T3", 281))
    rep.ativar()
    with open(os.path.join(pasta, "aparelhos", "atual.json"), encoding="utf-8") as arq:
        lido = json.load(arq)
    lido.pop("atualizado_em", None)
    gravados.append((lido, len(rep.versoes()), rep.tem_rascunho()))
conferir("cadastro no modo arquivo grava o atual.json como hoje", gravados[0] == gravados[1] and base.rev() == 0,
         [g[1:] for g in gravados])
med = [mod_calibracao.Medicoes(os.path.join(p, "calibracao.json"), documento=d)
       for p, d in ((pastas[0], None), (pastas[1], porta.documento("templo_calibracao")))]
for m in med:
    m.importar(medidas)
conferir("calibração no modo arquivo grava o arquivo como hoje",
         open(os.path.join(pastas[0], "calibracao.json"), encoding="utf-8").read()
         == open(os.path.join(pastas[1], "calibracao.json"), encoding="utf-8").read() and base.rev() == 0)

os.environ.pop("PONTE_BASE_VALENDO", None)
print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
