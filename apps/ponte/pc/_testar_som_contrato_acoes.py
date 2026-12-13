"""Contrato da acao de mesa (ponte/som/acoes.py): validacao, recusas e
versoes. Sem mesa, sem rede.   python _testar_som_contrato_acoes.py"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte.som import acoes  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:110] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def recusa(acao, trecho=""):
    try:
        acoes.validar(acao)
    except acoes.ErroAcao as erro:
        return trecho.lower() in str(erro).lower(), str(erro)
    return False, "aceitou"


BOA = {"id": "micpastor", "nome": "Microfone do pastor", "icone": "mic",
       "passos": [{"tipo": "ligar", "alvo": "ch/17"}, {"tipo": "fader", "alvo": "/CH/17/", "db": -5, "fade_s": 2}]}

print("validação")
a = acoes.validar(BOA)
conferir("ação válida limpa", a["passos"][1] == {"tipo": "fader", "alvo": "ch/17", "db": -5.0, "fade_s": 2.0}, a)
conferir("física pede confirmação por padrão", a["confirmar"] is True and a["desfazer"] is True)
conferir("digital não pede confirmação por padrão",
         acoes.validar({"id": "t", "nome": "T", "passos": [{"tipo": "transmissao", "delta_db": 3}]})["confirmar"] is False)
conferir("caminhos do alvo", acoes.caminhos_do_alvo("ch/17") == ("ch/17/mix/on", "ch/17/mix/fader")
         and acoes.caminhos_do_alvo("dca/2") == ("dca/2/on", "dca/2/fader")
         and acoes.caminhos_do_alvo("main/st") == ("main/st/mix/on", "main/st/mix/fader"))
conferir("preset digital aceito", acoes.validar({"id": "p", "nome": "Louvor", "passos": [{"tipo": "preset", "nome": "Louvor"}]}))

print("recusas (pt-BR)")
for nome, passo, trecho in [
        ("cena", {"tipo": "cena", "numero": 3}, "cena"),
        ("roteamento", {"tipo": "roteamento", "alvo": "ch/17"}, "roteamento"),
        ("ganho", {"tipo": "ganho", "alvo": "ch/17", "db": 3}, "ganho"),
        ("nome do canal", {"tipo": "nome", "alvo": "ch/17", "texto": "x"}, "nomes"),
        ("link", {"tipo": "link", "alvo": "ch/17"}, "links"),
        ("load de cena", {"tipo": "load", "alvo": "scene/1"}, "cena"),
        ("alvo config", {"tipo": "ligar", "alvo": "ch/17/config/name"}, "cena"),
        ("alvo headamp", {"tipo": "ligar", "alvo": "headamp/017"}, "cena"),
        ("caminho OSC cru", {"tipo": "ligar", "caminho": "/ch/17/mix/on"}, "alvo"),
        ("canal 33", {"tipo": "ligar", "alvo": "ch/33"}, "alvo desconhecido"),
        ("fader acima de 0 dB", {"tipo": "fader", "alvo": "ch/17", "db": 3}, "nunca acima de 0"),
        ("fader sem dB", {"tipo": "fader", "alvo": "ch/17"}, "db"),
        ("fade longo", {"tipo": "fader", "alvo": "ch/17", "db": -5, "fade_s": 60}, "fade"),
        ("transmissão +10", {"tipo": "transmissao", "delta_db": 10}, "-6 a +6"),
        ("tipo inventado", {"tipo": "explodir"}, "tipo desconhecido")]:
    ok, msg = recusa({"id": "x", "nome": "X", "passos": [passo]}, trecho)
    conferir("recusa " + nome, ok, msg)
conferir("recusa id com hífen", recusa(dict(BOA, id="mic-pastor"), "identificador")[0])
conferir("recusa nome vazio", recusa(dict(BOA, nome="  "), "nome")[0])
conferir("recusa ícone estranho", recusa(dict(BOA, icone="<script>"), "ícone")[0])
conferir("recusa sem passos", recusa(dict(BOA, passos=[]), "passo")[0])
conferir("recusa passos demais", recusa(dict(BOA, passos=[{"tipo": "ligar", "alvo": "ch/17"}] * 13), "máximo")[0])

print("persistência e versões")
pasta = tempfile.mkdtemp(prefix="som-acoes-")
arq = os.path.join(pasta, "acoes.json")
rep = acoes.Acoes(arq)
ids = [x["id"] for x in rep.listar()]
conferir("sugestões iniciais", "micpastor" in ids and "sompc" in ids and "transmais" in ids, ids)
doc = json.load(open(arq, encoding="utf-8"))
conferir("arquivo versionado (schema 1)", doc["schema"] == 1 and "micpastor" in doc["acoes"])
v1 = rep.obter("micpastor")["versao"]
s = rep.salvar(dict(BOA, nome="Pastor"), "Ana", expected_versao=v1)
conferir("edição sobe a versão", s["versao"] == v1 + 1 and s["autor"] == "Ana")
conferir("versão anterior guardada", rep.versoes("micpastor")[-1]["versao"] == v1)
try:
    rep.salvar(dict(BOA, nome="Outro"), "Bia", expected_versao=v1)
    conferir("conflito de versão recusado", False)
except acoes.ErroVersao as erro:
    conferir("conflito de versão recusado", rep.obter("micpastor")["nome"] == "Pastor", erro)
nova = rep.salvar({"nome": "Vozes do coral", "passos": [{"tipo": "ligar", "alvo": "ch/20"}]}, "Ana")
conferir("id gerado do nome", nova["id"] == "vozesdocoral" and nova["versao"] == 1, nova["id"])
dup = rep.duplicar("vozesdocoral", "Ana")
conferir("duplicar cria outra", dup["id"] != "vozesdocoral" and "(cópia)" in dup["nome"])
rep.apagar(dup["id"])
conferir("apagar", rep.obter(dup["id"]) is None)
rep2 = acoes.Acoes(arq)
conferir("relê do disco igual", rep2.obter("micpastor")["nome"] == "Pastor" and rep2.obter("vozesdocoral") is not None)
apagadas = acoes.Acoes(arq)
for x in apagadas.listar():
    apagadas.apagar(x["id"])
conferir("sem ações não volta às sugestões", acoes.Acoes(arq).listar() == [])
open(arq, "w").write("{estragado")
conferir("arquivo estragado não derruba", acoes.Acoes(arq).listar() == []
         and any(n.startswith("acoes.json.estragado") for n in os.listdir(pasta)))

print("\nFALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
