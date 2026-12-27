"""Testes das formas da Base: JSON fiel, diferencas e segredos. Sem equipamento:

    python _testar_base_formas.py
"""

import datetime
import json
import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte.base import formas as f   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def ida_e_volta(valor):
    return f.de_json(json.loads(json.dumps(f.para_json(valor))))


print("JSON fiel")
torto = {"canais": {1: "vermelho", 2: "verde"}, "desde": datetime.date(2026, 12, 20), "lista": [1, {"a": 2}]}
conferir("ida e volta fiel", ida_e_volta(torto) == torto)
try:
    f.para_json({"x": b"bytes"})
    conferir("tipo sem suporte e recusado", False)
except TypeError:
    conferir("tipo sem suporte e recusado", True)
mais = {True: "sim", None: "nada", 1.5: "meio", datetime.date(2026, 1, 1): "ano novo",
        "hora": datetime.datetime(2026, 12, 27, 18, 42, 10)}
conferir("chave booleana, nula, decimal e data", ida_e_volta(mais) == mais)
falso = {"__data__": "2026-12-20"}
conferir("dicionario que parece marca continua dicionario", ida_e_volta(falso) == falso)
conferir("texto, numero e lista passam como estao", f.para_json({"a": [1, 2.5, "x", None, False]}) == {"a": [1, 2.5, "x", None, False]})

print("diferencas")
a = {"luz": {"frente": {"endereco": 97}, "teto": 1}, "obs": {"porta": 4455}}
b = {"luz": {"frente": {"endereco": 113}}, "obs": {"porta": 4455}, "novo": [1]}
d = f.diferencas(a, b)
conferir("tres mudancas", sorted(m["caminho"] for m in d) == [["luz", "frente", "endereco"], ["luz", "teto"], ["novo"]], d)
conferir("chave que some nao tem depois", [m for m in d if m["caminho"] == ["luz", "teto"]] == [{"caminho": ["luz", "teto"], "antes": 1}])
conferir("chave nova nao tem antes", [m for m in d if m["caminho"] == ["novo"]] == [{"caminho": ["novo"], "depois": [1]}])
conferir("aplicar leva de a para b", f.aplicar(a, d) == b)
conferir("inverter volta", f.aplicar(b, f.inverter(d)) == a)
conferir("aplicar nao mexe no original", a["luz"]["frente"]["endereco"] == 97)
conferir("sem mudanca, lista vazia", f.diferencas(a, a) == [])
conferir("lista e folha", f.diferencas({"l": [1, 2]}, {"l": [1, 3]}) == [{"caminho": ["l"], "antes": [1, 2], "depois": [1, 3]}])
conferir("raiz trocada de tipo e um item so", f.diferencas({"a": 1}, [1]) == [{"caminho": [], "antes": {"a": 1}, "depois": [1]}])
conferir("1 e True sao diferentes", f.diferencas({"a": 1}, {"a": True}) != [])
conferir("4455 e 4455.0 sao diferentes", f.diferencas({"a": 4455}, {"a": 4455.0}) != [])
conferir("chave numerica no caminho", f.diferencas({"canais": {1: "a"}}, {"canais": {1: "b"}}) == [{"caminho": ["canais", 1], "antes": "a", "depois": "b"}])

print("segredos")
conferir("senha e segredo", f.e_segredo(["obs", "senha"]) and f.e_segredo(["web", "Chave"]))
conferir("porta nao e segredo", not f.e_segredo(["obs", "porta"]))
conferir("chave dos ajustes com ponto", f.e_segredo(["web.chave"]) and f.e_segredo(["obs.senha"]) and not f.e_segredo(["obs.porta"]))
conferir("chave de transmissao (id) nao e segredo", not f.e_segredo(["operador.chave_youtube"]))
conferir("refresh_token e client_secret", f.e_segredo(["refresh_token"]) and f.e_segredo(["client_secret"]) and f.e_segredo(["api_key"]))
conferir("caminho vazio nao e segredo", not f.e_segredo([]))
oc = f.ocultar([{"caminho": ["obs", "senha"], "antes": "a", "depois": "b"}, {"caminho": ["obs", "porta"], "antes": 1, "depois": 2}])
conferir("ocultar tira so o valor do segredo", oc == [{"caminho": ["obs", "senha"]}, {"caminho": ["obs", "porta"], "antes": 1, "depois": 2}], oc)
oc = f.ocultar([{"caminho": ["token", "a"], "depois": "x"}, {"caminho": ["obs"], "depois": {"senha": "S3", "porta": 1}}])
conferir("abaixo de segredo e valor com segredo dentro tambem saem", oc == [{"caminho": ["token", "a"]}, {"caminho": ["obs"]}], oc)

cfg = {"obs": {"senha": "S3", "porta": 4455}, "youtube": {"canais": [{"id": "x", "token": "_t.json"}]}, "holyrics": {"token": ""}}
limpo, seg = f.separar_segredos(cfg)
conferir("limpo nao tem o segredo", "S3" not in json.dumps(limpo) and limpo["obs"]["porta"] == 4455)
conferir("segredo dentro de lista sai", "_t.json" not in json.dumps(limpo) and limpo["youtube"]["canais"][0] == {"id": "x"}, limpo)
conferir("vazio nao e segredo", limpo["holyrics"] == {"token": ""})
limpo_plano, seg_plano = f.separar_segredos({"obs.senha": "S3", "obs.porta": 4455})
conferir("ajuste plano sem o segredo", limpo_plano == {"obs.porta": 4455}
         and f.juntar_segredos(limpo_plano, seg_plano) == {"obs.senha": "S3", "obs.porta": 4455}, limpo_plano)
conferir("juntar devolve o original", f.juntar_segredos(limpo, seg) == cfg)
conferir("separar nao mexe no original", cfg["obs"]["senha"] == "S3")
lista = {"chave": ["a", "b"], "outra": 1}
limpo, seg = f.separar_segredos(lista)
conferir("lista de segredos guarda o lugar", limpo == {"chave": [None, None], "outra": 1} and f.juntar_segredos(limpo, seg) == lista, limpo)
conferir("sem segredo, lista vazia", f.separar_segredos({"a": 1})[1] == [])
numeros = {"obs": {"senha": 123456, "porta": 4455, "usar_senha": True}}
limpo, seg = f.separar_segredos(numeros)
conferir("senha só de dígitos também é segredo", limpo == {"obs": {"porta": 4455, "usar_senha": True}}
         and f.juntar_segredos(limpo, seg) == numeros, limpo)
conferir("texto do caminho", f.texto_do_caminho(["luz", "frente", "endereco"]) == "luz.frente.endereco")

print()
if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
