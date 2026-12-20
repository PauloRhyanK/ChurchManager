"""Testes do catalogo dos dados (Alicerce, passo A). Sem equipamento:

    python _testar_base_catalogo.py
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte.base import catalogo as cat   # noqa: E402
from ponte import versao                  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("catalogo")
conferir("todo arquivo de dados citado no codigo tem destino", cat.sem_destino(AQUI) == [], cat.sem_destino(AQUI))
conferir("nomes unicos", len({d.nome for d in cat.CATALOGO}) == len(cat.CATALOGO))
conferir("destinos validos", all(d.destino in cat.DESTINOS for d in cat.CATALOGO))
conferir("formatos validos", all(d.formato in ("json", "yaml") for d in cat.CATALOGO))
conferir("config e da base", cat.por_origem("config.yaml").destino == "base")
conferir("token de outro canal e segredo", cat.por_origem("_youtube_token_sexta.json").destino == "segredos")
conferir("arquivo inventado nao tem destino", cat.por_origem("_inventado.json") is None)
conferir("o * nao atravessa pasta", cat.por_origem("_youtube_token/x.json") is None)
conferir("barra do Windows vale", cat.por_origem("aparelhos\\atual.json").nome == "aparelhos")
conferir("do_destino na ordem do catalogo",
         [d.nome for d in cat.do_destino("segredos")] == ["google_oauth", "youtube_token*", "luzes_templo"])
try:
    cat.do_destino("basee")
    conferir("destino errado e recusado", False)
except ValueError:
    conferir("destino errado e recusado", True)

print("pastas de dados")
conferir("pastas de dados fora da atualizacao", set(cat.PASTAS_DE_DADOS) <= set(versao.PASTAS_FORA))
conferir("as duas listas de pastas batem", tuple(cat.PASTAS_DE_DADOS) == tuple(versao.PASTAS_DE_DADOS))
conferir("arquivo da Base nao e do projeto", not versao.e_do_projeto("base/config.json"))
conferir("registro nao e do projeto", not versao.e_do_projeto("registro/2026-12-27.log"))
conferir("originais guardados nao sao do projeto", not versao.e_do_projeto("antes-da-base/2026-12-20/config.yaml"))
conferir("o pacote ponte/base continua no projeto", versao.e_do_projeto("ponte/base/loja.py"))
conferir("e a web entrega o pacote", "ponte/base/catalogo.py" in versao.listar(AQUI))

print("arquivos de cada documento")
raiz = tempfile.mkdtemp()
fora = tempfile.mkdtemp()
for nome in ("_youtube_token_sexta.json", "_youtube_token.json", "_YouTube_token_x.json", "_ajustes.json"):
    with open(os.path.join(raiz, nome), "w", encoding="utf-8") as arq:
        arq.write("{}")
os.makedirs(os.path.join(raiz, "aparelhos"))
with open(os.path.join(raiz, "aparelhos", "atual.json"), "w", encoding="utf-8") as arq:
    arq.write("{}")
with open(os.path.join(fora, "config.yaml"), "w", encoding="utf-8") as arq:
    arq.write("a: 1\n")
tokens = cat.arquivos(cat.por_origem("_youtube_token_sexta.json"), raiz)
conferir("com *, um documento por arquivo, sem _ e sem extensao",
         [n for n, _ in tokens] == ["youtube_token", "youtube_token_sexta"], tokens)
conferir("caminho de cada um", all(os.path.isfile(c) for _, c in tokens))
conferir("documento sem *", cat.arquivos(cat.por_origem("_ajustes.json"), raiz) == [("ajustes", os.path.join(raiz, "_ajustes.json"))])
conferir("em subpasta", cat.arquivos(cat.por_origem("aparelhos/atual.json"), raiz)[0][0] == "aparelhos")
conferir("o que nao existe nao vem", cat.arquivos(cat.por_origem("config.yaml"), raiz) == [])
conferir("caminhos troca a origem", cat.arquivos(cat.por_origem("config.yaml"), raiz, {"config.yaml": os.path.join(fora, "config.yaml")})
         == [("config", os.path.join(fora, "config.yaml"))])
conferir("nome de arquivo fora do padrao vira nome valido", cat.nome_do_arquivo("_youtube_token_Canal-2.json") == "youtube_token_canal_2")

print()
if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
