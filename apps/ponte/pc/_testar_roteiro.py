"""O roteiro no formato que o ChurchManager manda DE VERDADE: o item da fila
tem um id, a musica dele tem OUTRO, e `momento` e um objeto
(docs/api/ponte-roteiro.md, na raiz do repositorio). Roda sem Holyrics, sem OBS
e sem internet:

    python _testar_roteiro.py

O roteiro.exemplo.json usa o mesmo id no item e na musica, e por isso nao
pegava este defeito.
"""

import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import repertorio, roteiro as mod_roteiro
from ponte.condutor import Condutor
from ponte.painel_ao_vivo import PainelAoVivo
from ponte.relogio import Relogio

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def momento(ordem, item_id, nome, kind):
    return {"ordem": ordem, "tipo": "momento", "id": item_id, "nome": nome, "momento": {"kind": kind}}


def musica(ordem, item_id, musica_id, titulo):
    return {"ordem": ordem, "tipo": "musica", "id": item_id, "nome": titulo,
            "musica": {"id": musica_id, "titulo": titulo, "partes": []}}


def cancao(musica_id, titulo):
    return {"id": musica_id, "title": titulo, "status": "NEEDS_TIMING", "holyricsId": "9",
            "parts": [{"index": 0, "kind": "VERSE", "name": "Verso 1", "firstSlide": 0, "slideCount": 1}],
            "slides": [{"index": 0, "part": 0, "lines": ["linha"]}]}


RESPOSTA = {
    "version": "abc", "service": None, "sermon": None,
    "songs": [cancao("musica-a", "Aleluia"), cancao("musica-b", "Quebranta")],
    "roteiro": [
        momento(1, "item-1", "Abertura", "GENERIC"),
        musica(2, "item-2", "musica-a", "Aleluia"),
        momento(3, "item-3", "Oração", "GENERIC"),
        musica(4, "item-4", "musica-b", "Quebranta"),
        momento(5, "item-5", "Ministração", "SERMON"),
    ],
}


class Transporte:
    def __init__(self):
        self.tocados = []

    def tocar(self, musica_id, segundo, nome):
        self.tocados.append(musica_id)

    def parar(self):
        pass


def mundo():
    """O painel ao vivo ligado ao repertorio do ChurchManager, como no app.py."""
    tabela = repertorio.tabela_de_climas({}, ["louvor"], ["respiro", "lento", "onda", "animado", "batida"])
    fonte = repertorio.FonteCultos("arquivo", "local", None, os.path.join(tempfile.mkdtemp(), "culto.json"),
                                   lambda: tabela, buscar=lambda: RESPOSTA)
    fonte.atualizar()
    condutor = Condutor(Relogio(), fonte.musicas, lambda m: None, lambda *a: None, lambda *a: None,
                        lambda *a: None)
    transporte, entradas = Transporte(), []
    ordem = {"id": "culto", "atual_id": "abertura", "momentos": []}

    def ir_para_cue(cue_id):
        entradas.append(cue_id)
        ordem["atual_id"] = cue_id
        return {"ok": True}

    painel = PainelAoVivo({
        "roteiro": mod_roteiro.Roteiro(), "repertorio": fonte, "condutor": condutor, "transporte": transporte,
        "ordem_agora": lambda: dict(ordem), "ir_para_cue": ir_para_cue, "config": {},
        "cues": {"abertura": {"nome": "Abertura"}, "louvor": {"nome": "Louvor"}, "pregacao": {"nome": "Pregação"}},
    })
    return painel, condutor, transporte, entradas


def tocando(condutor):
    return (condutor.retrato().get("musica") or {}).get("id")


print("\n1. Entrar numa musica pelo roteiro")
painel, condutor, transporte, entradas = mundo()
corpo, codigo = painel.entrar_no_item(1, "PC", soltar_vs=True)
conferir("a musica entra", codigo == 200 and corpo["ok"] is True, corpo)
conferir("e a que esta no condutor e a do item", tocando(condutor) == "musica-a", tocando(condutor))
conferir("o VS recebe o id da MUSICA, nao o do item", transporte.tocados == ["musica-a"], transporte.tocados)
conferir("o culto passa para o momento do louvor", entradas == ["louvor"], entradas)

print("\n2. O ponteiro acompanha quando a musica troca por fora do roteiro")
painel, condutor, transporte, entradas = mundo()
painel.entrar_no_item(1, "PC")
condutor.ir_musica("musica-b")
fila = painel._roteiro_em_dia()
conferir("o roteiro vai para o item da segunda musica", fila.atual() == 3, fila.atual())

print("\n3. O tipo do momento (objeto `momento.kind`)")
itens = mod_roteiro.normalizar(RESPOSTA["roteiro"])
ministracao = itens[4]
cues = {"abertura": {"nome": "Abertura"}, "louvor": {"nome": "Louvor"}, "pregacao": {"nome": "Pregação"}}
conferir("SERMON e reconhecido como a palavra mesmo com outro nome", mod_roteiro.e_da_palavra(ministracao),
         ministracao["momento"])
achada = mod_roteiro.achar_cue(ministracao, cues, da_palavra=["pregacao"])
conferir("e aciona o momento da pregacao", achada == "pregacao", achada)
bloco = mod_roteiro.normalizar([momento(1, "item-9", "Adoração", "WORSHIP")])[0]
achada = mod_roteiro.achar_cue(bloco, cues, do_louvor=["louvor"])
conferir("WORSHIP aciona o louvor mesmo com outro nome", achada == "louvor", achada)
achada = mod_roteiro.achar_cue(ministracao, cues, mapa={"SERMON": "abertura"})
conferir("o par do config (roteiro.momentos) vale pelo tipo", achada == "abertura", achada)
antigo = mod_roteiro.normalizar([{"ordem": 1, "tipo": "momento", "id": "x", "nome": "Fala", "momento": "SERMON"}])[0]
conferir("o formato antigo (`momento` em texto) continua valendo", mod_roteiro.e_da_palavra(antigo))

print()
if FALHAS:
    print("FALHARAM {}: {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("Tudo certo.")
