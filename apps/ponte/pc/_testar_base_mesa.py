"""Cenas e patch da mesa pela porta da Base (Alicerce, passo B). Sem
equipamento e sem o app:

    python _testar_base_mesa.py
"""

import os
import sys
import tempfile

import yaml

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import mesa                                           # noqa: E402
from ponte.base import Base, ErroDaBase                          # noqa: E402
from ponte.base.porta import Porta                               # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def _texto(pasta, nome):
    try:
        with open(os.path.join(pasta, nome), encoding="utf-8") as arq:
            return arq.read()
    except OSError:
        return ""


def _usar_pasta(pasta):
    mesa.CAMINHO_LOOKS = os.path.join(pasta, "looks_salvas.yaml")
    mesa.CAMINHO_PATCH = os.path.join(pasta, "patch.yaml")


t = tempfile.mkdtemp()
_usar_pasta(t)
base = Base(os.path.join(t, "base"))
porta = Porta(t)
porta.escritor("looks_salvas", mesa.escrever_looks)
porta.escritor("patch", mesa.escrever_patch)

print("sem Base, como hoje")
mesa.usar_documentos(porta.documento("looks_salvas"), porta.documento("patch"))   # porta ainda sem Base
mesa.salvar_look("Antes", {1: 10})
conferir("modo arquivo grava o arquivo com o cabeçalho",
         _texto(t, "looks_salvas.yaml").startswith(mesa.CABECALHO_LOOKS) and "Antes" in mesa.carregar_looks())
conferir("modo arquivo não toca a Base", base.rev() == 0 and base.ler("looks_salvas") is None)

print("modo base")
porta.ligar(base, principal=True, valendo=("todos",))
conferir("looks e patch valem pela Base", porta.modo("looks_salvas") == "base" and porta.modo("patch") == "base")
conferir("Base vazia: o arquivo de hoje vale", "Antes" in mesa.carregar_looks())
rev = base.rev()
mesa.salvar_look("Teste", {1: 255})
conferir("cena salva vira revisão", base.rev() == rev + 1 and "Teste" in mesa.carregar_looks(), (rev, base.rev()))
conferir("a cena de antes fica junto", "Antes" in (base.ler("looks_salvas") or {}).get("looks", {}))
conferir("espelho mantém o cabeçalho", _texto(t, "looks_salvas.yaml").startswith(mesa.CABECALHO_LOOKS.splitlines()[0]))
conferir("espelho tem a cena", "Teste" in (yaml.safe_load(_texto(t, "looks_salvas.yaml")) or {}).get("looks", {}))
base.gravar("looks_salvas", {"looks": {"De fora": {2: 128}}}, {"aparelho": "x"})
conferir("cena vinda da cópia aparece sem reiniciar", "De fora" in mesa.carregar_looks(), mesa.carregar_looks())
conferir("canais voltam como números", mesa.carregar_looks().get("De fora") == {2: 128}, mesa.carregar_looks())
mesa.remover_look("De fora")
conferir("remover vira revisão", "De fora" not in (base.ler("looks_salvas") or {}).get("looks", {}))
rev = base.rev()
mesa.salvar_rotulo(1, "Frente")
conferir("rótulo do patch vira revisão", base.ler("patch") is not None and base.rev() == rev + 1)
conferir("rótulo lido pela Base", mesa.carregar_patch(so_salvos=True).get(1) == "Frente")
conferir("espelho do patch com o cabeçalho", _texto(t, "patch.yaml").startswith(mesa.CABECALHO_PATCH.splitlines()[0]))
rev = base.rev()
mesa.salvar_rotulo(1, "Frente")
conferir("mesmo rótulo de novo não vira revisão", base.rev() == rev)

print("sem porta")
base.gravar("looks_salvas", {"looks": {"De fora": {2: 128}}}, {"aparelho": "x"})
mesa.usar_documentos(None, None)
conferir("sem porta lê o arquivo como hoje", "De fora" in mesa.carregar_looks())
rev = base.rev()
mesa.salvar_look("Só no arquivo", {4: 40})
conferir("sem porta grava só o arquivo", base.rev() == rev and "Só no arquivo" in mesa.carregar_looks())

print("gravação recusada (PC secundário sem o principal)")
t2 = tempfile.mkdtemp()
_usar_pasta(t2)
base2 = Base(os.path.join(t2, "base"))
sec = Porta(t2)
sec.escritor("looks_salvas", mesa.escrever_looks)


def _sem_principal(nome, mudancas, rev, quem):
    raise ErroDaBase("sem contato com o PC principal; nada foi gravado")


sec.ligar(base2, principal=False, valendo=("todos",), encaminhar=_sem_principal)
base2.gravar("looks_salvas", {"looks": {"Ficou": {1: 1}}}, {"aparelho": "principal"})
mesa.usar_documentos(sec.documento("looks_salvas"), sec.documento("patch"))
conferir("secundário lê a cópia", "Ficou" in mesa.carregar_looks())
rev = base2.rev()
try:
    mesa.salvar_look("Nova", {3: 3})
    erro = None
except mesa.ErroMesa as e:
    erro = str(e)
conferir("gravação recusada vira ErroMesa com o motivo", erro is not None and "sem contato" in erro, erro)
conferir("nada foi gravado na cópia", base2.rev() == rev and "Nova" not in mesa.carregar_looks())
conferir("nada foi gravado no espelho", "Nova" not in _texto(t2, "looks_salvas.yaml"))
mesa.usar_documentos(None, None)

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
