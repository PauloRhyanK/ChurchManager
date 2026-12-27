"""Ajustes da tela de Configuracoes pela porta da Base (Alicerce, passo B):
revisao com o autor, segredo a parte, desfazer e edicao a mao valendo sem
reiniciar, conferencia zerada e o modo arquivo como hoje. Sem equipamento:

    python _testar_base_ajustes.py
"""

import glob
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
os.environ["PONTE_BASE_VALENDO"] = "ajustes"

from ponte import ajustes as mod_ajustes      # noqa: E402
from ponte import simulados                   # noqa: E402
from ponte.base import Base                   # noqa: E402
from ponte.base import conferir as conferir_mod   # noqa: E402
from ponte.base.porta import Porta            # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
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
CAMPO = "operador.versiculo.formato"


def _no_config(caminho):
    return mod_ajustes.ler_caminho(app._config, caminho)


def _texto_do_diario():
    texto = ""
    for caminho in glob.glob(os.path.join(app.DADOS, "base", "revisoes", "*.jsonl")):
        with open(caminho, encoding="utf-8") as arq:
            texto += arq.read()
    return texto


def _json(caminho):
    try:
        with open(caminho, encoding="utf-8") as arq:
            return json.load(arq)
    except (OSError, ValueError):
        return None


def _com_arquivo_grava_ajustes_json():
    """Sem documento e com a alca no modo arquivo: o mesmo _ajustes.json de
    hoje, e a Base nao muda."""
    pastas = [tempfile.mkdtemp(), tempfile.mkdtemp()]
    base = Base(os.path.join(pastas[1], "base"))
    porta = Porta(pastas[1])
    porta.ligar(base, principal=True)          # nada valendo: ajustes no arquivo
    gravados = []
    for pasta, documento in ((pastas[0], None), (pastas[1], porta.documento("ajustes"))):
        aj = mod_ajustes.Ajustes(pasta, documento)
        aj.salvar({CAMPO: "texto", "obs.senha": "OUTRO-S3GREDO"})
        aj.salvar({"obs.senha": None})
        with open(os.path.join(pasta, "_ajustes.json"), encoding="utf-8") as arq:
            gravados.append(arq.read())
        if aj.atuais() != {CAMPO: "texto"} or len(aj.versoes()) != 2:
            return False
    return gravados[0] == gravados[1] and base.rev() == 0 and porta.modo("ajustes") == "arquivo"


print("\n== porta")
conferir("ajustes vale pela Base", app._porta_base.modo("ajustes") == "base")
antes = _no_config(CAMPO)
novo = "texto" if antes != "texto" else "ids"

print("\n== salvar pela tela")
r = cliente.post("/api/configuracoes", json={"mudancas": {CAMPO: novo}}, headers=H)
ultima = app._base.revisoes()[-1]
conferir("ajuste vira revisão com autor exato",
         r.status_code == 200 and ultima["documento"] == "ajustes" and ultima["quem"]["aparelho"] == "este PC",
         (r.status_code, ultima.get("documento"), ultima.get("quem")))
conferir("_config usa o ajuste", _no_config(CAMPO) == novo, (antes, _no_config(CAMPO)))
conferir("espelho no _ajustes.json", (_json(os.path.join(app.DADOS, "_ajustes.json")) or {}).get(CAMPO) == novo)
conferir("versão de antes guardada neste PC", len(app._ajustes.versoes()) >= 1)
r = cliente.post("/api/configuracoes", json={"mudancas": {"obs.senha": "S3GREDO-AJUSTE"}, "confirmado": True}, headers=H)
conferir("segredo salvo", r.status_code == 200, r.status_code if r.status_code == 200 else r.get_json())
conferir("segredo do ajuste fica à parte",
         "S3GREDO" not in json.dumps(app._base.ler("ajustes")) and "S3GREDO" not in _texto_do_diario())
conferir("segredo vale no _config", _no_config("obs.senha") == "S3GREDO-AJUSTE")

print("\n== desfazer e edição à mão")
r = cliente.post("/api/base/desfazer", json={"rev": ultima["rev"]})
conferir("desfazer responde", r.status_code == 200, r.get_json())
conferir("desfazer volta o _config sem reiniciar", _no_config(CAMPO) == antes, (antes, _no_config(CAMPO)))
conferir("desfazer não leva o segredo", _no_config("obs.senha") == "S3GREDO-AJUSTE")
conferir("tela mostra o valor desfeito", CAMPO not in app._ajustes.atuais())
diferencas = conferir_mod.comparar(conferir_mod.como_config(app._base, app._derivar_config), app._config)
conferir("conferência continua zerada", diferencas == [], diferencas[:10])
mao = dict(app._ajustes.atuais(), **{CAMPO: novo})
with open(os.path.join(app.DADOS, "_ajustes.json"), "w", encoding="utf-8") as arq:
    json.dump(mao, arq, ensure_ascii=False)
app._importador.acompanhar()
conferir("edição à mão vale sem reiniciar", _no_config(CAMPO) == novo, _no_config(CAMPO))

print("\n== recusa")
original = app._ajustes._documento


class _Recusa:
    def modo(self):
        return "base"

    def ler(self, padrao=None):
        return original.ler(padrao)

    def gravar(self, dados, quem=None):
        raise app.mod_base.ErroDaBase("a Base recusou: nada foi gravado")


app._ajustes._documento = _Recusa()
rev = app._base.rev()
r = cliente.post("/api/configuracoes", json={"mudancas": {CAMPO: antes}}, headers=H)
conferir("gravação recusada responde erro", r.status_code == 400 and "recusou" in (r.get_json() or {}).get("erro", ""),
         (r.status_code, r.get_json()))
conferir("recusa não grava nada", app._base.rev() == rev and _no_config(CAMPO) == novo)
app._ajustes._documento = original

print("\n== modo arquivo")
conferir("modo arquivo grava o _ajustes.json como hoje", _com_arquivo_grava_ajustes_json())

os.environ.pop("PONTE_BASE_VALENDO", None)
print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
