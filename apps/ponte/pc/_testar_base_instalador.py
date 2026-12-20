"""PC novo recebe a Base inteira pelo instalador (Alicerce, passo B): numa
pasta de dados nova, com os looks_salvas.yaml e patch.yaml de exemplo do
pacote, a Base do instalador vence o exemplo, e o importador nao leva o
exemplo de volta. Sem equipamento:

    python _testar_base_instalador.py
"""

import hashlib
import json
import os
import sys
import tempfile

import yaml

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
# Pasta de dados NOVA, so deste teste (o rodar_testes_offline ja da uma).
DADOS_DO_TESTE = os.environ.get("PONTE_ESTADO") or tempfile.mkdtemp()
os.environ["PONTE_ESTADO"] = DADOS_DO_TESTE
for _nome in ("PONTE_BASE", "PONTE_BASE_VALENDO", "PONTE_BASE_ARQUIVO", "PONTE_PAPEL", "PONTE_PRINCIPAL"):
    os.environ.pop(_nome, None)

# O config.yaml que o cofre entregou ao principal, com um segredo conhecido.
with open(os.path.join(AQUI, "config.exemplo.yaml"), encoding="utf-8") as arq:
    TEXTO = arq.read()
assert 'senha: "TROQUE-PELA-SENHA-DO-OBS"' in TEXTO
CONFIG_DO_COFRE = TEXTO.replace('senha: "TROQUE-PELA-SENHA-DO-OBS"', 'senha: "S3GREDO-DE-TESTE"')
with open(os.path.join(DADOS_DO_TESTE, "config.yaml"), "w", encoding="utf-8") as arq:
    arq.write(CONFIG_DO_COFRE)
os.environ["PONTE_CONFIG"] = os.path.join(DADOS_DO_TESTE, "config.yaml")

from ponte.base import Base, catalogo                       # noqa: E402
from ponte.base import importar as mod_importar             # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def _yaml(nome):
    with open(os.path.join(AQUI, nome), encoding="utf-8") as arq:
        return yaml.safe_load(arq)


# A Base da igreja, como o cofre do principal a entrega: config (os segredos a
# parte), cenas e patch diferentes do exemplo, cadastro, templo e luzes.
QUEM = {"pessoa": "teste"}
origem = Base(os.path.join(tempfile.mkdtemp(), "base"))
mod_importar.gravar_com_segredos(origem, catalogo.documento("config"), "config", yaml.safe_load(CONFIG_DO_COFRE), QUEM)
LOOKS = _yaml("looks_salvas.yaml")
LOOKS["looks"]["Cena da Base"] = {1: 255, 2: 128}
origem.gravar("looks_salvas", LOOKS, QUEM)
PATCH = _yaml("patch.yaml") or {}
PATCH["canais"] = {1: "Frente da Base"}
origem.gravar("patch", PATCH, QUEM)
origem.gravar("aparelhos", {"versao": 1, "aparelhos": []}, QUEM)
origem.gravar("templo", {"versao": 1, "nome": "Templo da Base"}, QUEM)
origem.gravar("luz_nomes", {"1": "Frente da Base"}, QUEM)
# O guia da chegada e escrito a mao, com comentarios: nunca sai da Base.
origem.gravar("chegada", {"passos": ["Passo da Base"]}, QUEM)
# Um aparelho pareado no principal antigo.
TOKEN = "token-de-teste-do-principal-antigo"
origem.gravar("pessoas", {"pessoas": [], "aparelhos": [{"id": "c0ffee01", "nome": "Celular da Base", "perfil": "operador",
                         "hash": hashlib.sha256(TOKEN.encode()).hexdigest(), "criado": 1, "de": None, "posto": None}]}, QUEM)
PACOTE = origem.desde(0, com_segredos=True)
REV_DO_PACOTE = PACOTE["rev"]
os.makedirs(os.path.join(DADOS_DO_TESTE, "_do_instalador"))
with open(os.path.join(DADOS_DO_TESTE, "_do_instalador", "base.json"), "w", encoding="utf-8") as arq:
    json.dump(PACOTE, arq)

import app   # noqa: E402  (copia os looks_salvas.yaml e patch.yaml de exemplo para a pasta nova)


def _texto(nome):
    with open(os.path.join(app.DADOS, nome), encoding="utf-8") as arq:
        return arq.read()


def _tem_em_antes_da_base(nome):
    pasta = os.path.join(app.DADOS, "antes-da-base")
    for dia in os.listdir(pasta) if os.path.isdir(pasta) else []:
        caminho = os.path.join(pasta, dia, nome)
        if os.path.isfile(caminho):
            with open(caminho, encoding="utf-8") as arq:
                return "Cena da Base" not in arq.read()
    return False


def _registro():
    try:
        with open(app._registro.caminho_de_hoje(), encoding="utf-8") as arq:
            return [json.loads(linha) for linha in arq]
    except OSError:
        return []


conferir("pasta nova com o exemplo do pacote", "Cena da Base" not in _texto("looks_salvas.yaml")
         and app.DADOS == DADOS_DO_TESTE)
CHEGADA_ANTES = os.path.exists(os.path.join(app.DADOS, "chegada.yaml"))

app._carregar_maquina()
app._ligar_base(lacos=False)
conferir("Base recebida", app._base.rev() == REV_DO_PACOTE and app._base.id() == PACOTE["id"],
         (app._base.rev(), REV_DO_PACOTE))
conferir("cadastro, templo e luzes chegaram", all(os.path.isfile(os.path.join(app.DADOS, f))
                                                   for f in ("aparelhos/atual.json", "templo/atual.json", "_luz_nomes.json")))
conferir("Base vence o exemplo do pacote", "Cena da Base" in _texto("looks_salvas.yaml")
         and "Frente da Base" in _texto("patch.yaml"))
conferir("importador não leva o exemplo de volta", app._base.rev() == REV_DO_PACOTE
         and "Cena da Base" in json.dumps(app._base.ler("looks_salvas")),
         [l.get("documento") for l in app._base.revisoes()[-3:]])
conferir("exemplo guardado em antes-da-base", _tem_em_antes_da_base("looks_salvas.yaml"))
conferir("config.yaml não foi tocado", _texto("config.yaml") == CONFIG_DO_COFRE)
conferir("chegada.yaml não foi tocado", os.path.exists(os.path.join(app.DADOS, "chegada.yaml")) == CHEGADA_ANTES)
conferir("aparelho do principal antigo vale no novo", (app._acesso.quem(TOKEN) or {}).get("nome") == "Celular da Base")
conferir("principal com os segredos do pacote",
         app._base.ler("config_segredos") == origem.ler("config_segredos"))
conferir("arquivo do instalador apagado", not os.path.exists(os.path.join(app.DADOS, "_do_instalador", "base.json")))
conferir("registro diz de onde veio", any(l.get("o_que") == "Base recebida do instalador" and l.get("rev") == REV_DO_PACOTE
                                          for l in _registro()))

print("de novo, com a Base já valendo")
outro = Base(os.path.join(tempfile.mkdtemp(), "base"))
outro.gravar("looks_salvas", {"looks": {"Velha": {1: 1}}}, QUEM)
with open(os.path.join(app.DADOS, "_do_instalador", "base.json"), "w", encoding="utf-8") as arq:
    json.dump(outro.desde(0, com_segredos=True), arq)
rev = app._base.rev()
app._receber_base_do_instalador()
conferir("PC que já tem Base não troca pela do instalador", app._base.rev() == rev
         and "Cena da Base" in _texto("looks_salvas.yaml"))
conferir("e o arquivo velho sai", not os.path.exists(os.path.join(app.DADOS, "_do_instalador", "base.json")))

print("arquivo estragado")
with open(os.path.join(app.DADOS, "_do_instalador", "base.json"), "w", encoding="utf-8") as arq:
    arq.write("{ não é json")
app._receber_base_do_instalador()
conferir("arquivo que não abre fica para a próxima partida e nada muda",
         os.path.exists(os.path.join(app.DADOS, "_do_instalador", "base.json")) and app._base.rev() == rev)
conferir("e vai ao registro", any(l.get("o_que") == "Base do instalador não abre" for l in _registro()))

def _instalador(pacote):
    with open(os.path.join(app.DADOS, "_do_instalador", "base.json"), "w", encoding="utf-8") as arq:
        json.dump(pacote, arq)


def _guardado_antes(nome, trecho):
    pasta = os.path.join(app.DADOS, "antes-da-base")
    for sub in sorted(os.listdir(pasta)):
        caminho = os.path.join(pasta, sub, nome)
        if sub.startswith("instalador-") and os.path.isfile(caminho):
            with open(caminho, encoding="utf-8") as arq:
                if trecho in arq.read():
                    return True
    return False


print("falha no meio, e de novo na partida seguinte")
outra = Base(os.path.join(tempfile.mkdtemp(), "base"))
outra.gravar("looks_salvas", {"looks": {"Cena 2": {1: 2}}}, QUEM)
PACOTE2 = outra.desde(0, com_segredos=True)
app._base = Base(os.path.join(tempfile.mkdtemp(), "base"))
app._porta_base.ligar(app._base, True)
_instalador(PACOTE2)


def _preso(*_a, **_k):
    raise OSError("arquivo preso pelo antivírus")


app._porta_base.materializar = _preso
try:
    app._receber_base_do_instalador()
    subiu = False
except OSError:
    subiu = True
del app._porta_base.materializar
conferir("falha depois de aplicar sobe (o importador não roda)", subiu)
conferir("arquivo fica para a próxima partida", os.path.exists(os.path.join(app.DADOS, "_do_instalador", "base.json"))
         and app._base.rev() == PACOTE2["rev"] and "Cena da Base" in _texto("looks_salvas.yaml"))
app._receber_base_do_instalador()
conferir("na partida seguinte a mesma revisão termina", "Cena 2" in _texto("looks_salvas.yaml")
         and not os.path.exists(os.path.join(app.DADOS, "_do_instalador", "base.json")))
conferir("o que estava no arquivo foi guardado antes", _guardado_antes("looks_salvas.yaml", "Cena da Base"))

print("PC secundário")
APARELHOS_ANTES = _texto("_aparelhos.json")
terceira = Base(os.path.join(tempfile.mkdtemp(), "base"))
terceira.gravar("looks_salvas", {"looks": {"Cena 3": {1: 3}}}, QUEM)
terceira.gravar("pessoas", {"pessoas": [], "aparelhos": []}, QUEM)
terceira.declarar_sensivel("luzes_templo")
terceira.gravar("luzes_templo", {"credencial": "S3GREDO-DE-TESTE"}, QUEM)
app._maquina["principal"] = "http://127.0.0.1:9"
app._base = Base(os.path.join(tempfile.mkdtemp(), "base"))
app._porta_base.ligar(app._base, False)
_instalador(terceira.desde(0))
app._receber_base_do_instalador()
app._maquina["principal"] = None
conferir("secundário recebe as cenas", "Cena 3" in _texto("looks_salvas.yaml")
         and _guardado_antes("looks_salvas.yaml", "Cena 2"))
conferir("secundário no modo arquivo fica com os aparelhos dele", _texto("_aparelhos.json") == APARELHOS_ANTES)
conferir("segredo não vai ao arquivo do secundário", not os.path.exists(os.path.join(app.DADOS, "luzes_templo.json")))

if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
sys.exit(0)
