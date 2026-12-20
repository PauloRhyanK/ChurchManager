"""A porta da Base (Alicerce, passo B): modo por documento, espelho, aviso de
mudanca e volta ao arquivo sem perder nada. Sem equipamento e sem o app:

    python _testar_base_porta.py
"""

import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte.base import Base, ErroDaBase, catalogo                # noqa: E402
from ponte.base.importar import Importador                       # noqa: E402
from ponte.base.porta import Porta                               # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def _json(pasta, nome):
    try:
        with open(os.path.join(pasta, nome), encoding="utf-8") as arq:
            return json.load(arq)
    except (OSError, ValueError):
        return None


t = tempfile.mkdtemp()
base = Base(os.path.join(t, "base"))
porta = Porta(t)
porta.ligar(base, principal=True, valendo=("cores_salvas", "looks_salvas", "luz_nomes"))

print("modo")
conferir("marca padrão é arquivo", porta.modo("luz_ocultas") == "arquivo")
conferir("valendo liga", porta.modo("cores_salvas") == "base")
todos = Porta(t)
todos.ligar(base, True, valendo=("todos",), arquivo=("cores_salvas",))
conferir("config nunca vale pela Base", todos.modo("config") == "arquivo" and todos.modo("chegada") == "arquivo")
conferir("arquivo vence valendo", todos.modo("cores_salvas") == "arquivo")
conferir("segredos ficam no arquivo", todos.modo("luzes_templo") == "arquivo")
sec = Porta(t)
sec.ligar(base, False, valendo=("todos",))
conferir("secundário não usa os ajustes da cópia", sec.modo("ajustes") == "arquivo" and sec.modo("luz_nomes") == "base")
conferir("sem Base tudo é arquivo", Porta(t).modo("cores_salvas") == "arquivo")
conferir("modos lista os documentos da base", set(porta.modos()) == {d.nome for d in catalogo.do_destino("base")})
conferir("catálogo com marcas válidas", all(d.vale in catalogo.VALES and d.onde in catalogo.ONDES for d in catalogo.CATALOGO))

print("gravar e ler")
VERMELHO = [{"hex": "#ff0000", "nome": "Vermelho"}]
rev = porta.gravar("cores_salvas", VERMELHO, {"aparelho": "teste"})
conferir("gravar soma revisão", rev == base.rev() and base.ler("cores_salvas") == VERMELHO, rev)
conferir("diário com o autor", base.revisoes()[-1]["quem"] == {"aparelho": "teste"}, base.revisoes()[-1].get("quem"))
conferir("espelho no arquivo", _json(t, "_cores_salvas.json") == VERMELHO)
conferir("gravar sem mudança não soma revisão", porta.gravar("cores_salvas", VERMELHO, {"aparelho": "teste"}) == rev)
porta.gravar("luz_nomes", {"1": "Frente"})
conferir("sem autor é a própria Ponte", base.revisoes()[-1]["quem"]["aparelho"] == "a própria Ponte")

LOOKS = {"looks": {"Culto": {1: 255, 2: 0}}}
porta.gravar("looks_salvas", LOOKS)
conferir("YAML com chave número vai e volta igual", porta.ler("looks_salvas") == LOOKS, porta.ler("looks_salvas"))

print("mudança de fora")
avisos = []
porta.ao_mudar("cores_salvas", lambda: avisos.append(1))
base.gravar("cores_salvas", [], {"aparelho": "de fora"})
conferir("mudança de fora avisa o módulo", avisos == [1], avisos)
conferir("mudança de fora apaga a memória", porta.ler("cores_salvas") == [])
conferir("mudança de fora vai ao espelho", _json(t, "_cores_salvas.json") == [])
copia = porta.ler("cores_salvas")
copia.append("lixo")
conferir("ler devolve cópia", porta.ler("cores_salvas") == [])

print("voltar ao arquivo (Review Focus 3)")
imp = Importador(base, t)
imp.importar_tudo()
volta = Porta(t)
volta.ligar(base, True)      # cores_salvas volta a arquivo
imp.acompanhar()
conferir("voltar ao arquivo não traz valor velho", volta.ler("cores_salvas") == [] and base.ler("cores_salvas") == [],
         (volta.ler("cores_salvas"), base.ler("cores_salvas")))

print("falha")
antes = (base.rev(), _json(t, "_luz_nomes.json"))
gravar_de_verdade = base.gravar
base.gravar = lambda *a, **k: (_ for _ in ()).throw(ErroDaBase("disco cheio"))
try:
    porta.gravar("luz_nomes", {"1": "Altar"})
    falhou = False
except ErroDaBase:
    falhou = True
base.gravar = gravar_de_verdade
conferir("falha na gravação não muda nada", falhou and (base.rev(), _json(t, "_luz_nomes.json")) == antes)
conferir("ler sem arquivo nem Base devolve o padrão", porta.ler("luz_suave", {"x": 1}) == {"x": 1})
with open(os.path.join(t, "_marcas_palco.json"), "w", encoding="utf-8") as arq:
    arq.write('{"a": 1}')
fora = Porta(t)
fora.ligar(base, True, valendo=("marcas_palco",))
conferir("documento ainda fora da Base lê o arquivo", fora.ler("marcas_palco") == {"a": 1})

print("secundário sem encaminhar")
try:
    sec.gravar("luz_nomes", {"1": "Outro"})
    recusou = False
except ErroDaBase as erro:
    recusou = "ainda não grava" in str(erro)
conferir("secundário sem encaminhar recusa", recusou)

print("materializar")
nova = tempfile.mkdtemp()
pm = Porta(nova)
pm.ligar(base, True)
feitos = pm.materializar()
conferir("materializar grava os que faltam", "cores_salvas" in feitos and _json(nova, "_cores_salvas.json") == [])
conferir("materializar não regrava", pm.materializar() == [])
ps = Porta(tempfile.mkdtemp())
ps.ligar(base, False)
conferir("secundário não materializa config", "config" not in ps.materializar())

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
