"""Biblia da Ponte: python _testar_biblia.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import biblia, operador  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


b = biblia.Biblia()
nomes = lambda n: (operador.LIVROS[n - 1][1], operador.LIVROS[n - 1][2])  # noqa: E731
t = lambda ref: b.trecho(operador.ler_referencia(ref), nomes)  # noqa: E731
conferir("arquivo existe", b.existe())
conferir("credito com autores e licenca", "Diego Santos" in b.credito() and "CC BY 3.0 BR" in b.credito())
x = t("Jo 3:16")
conferir("Jo 3:16", x["atual"]["texto"].startswith("Porque Deus amou o mundo"), x["atual"])
conferir("anterior e proximo", x["anterior"]["referencia"] == "Jo 3:15" and x["proximo"]["referencia"] == "Jo 3:17")
x = t("Mc 1.31")
conferir("nome do Holyrics 'Mc 1.31'", x["atual"]["referencia"] == "Mc 1:31")
x = t("Ml 4:6")
conferir("vira de livro: Ml 4:6 -> Mt 1:1", x["proximo"]["referencia"] == "Mt 1:1", x["proximo"])
x = t("Sl 23")
conferir("capitulo inteiro comeca no 1, anterior e o fim do 22", x["atual"]["referencia"] == "Sl 23:1" and x["anterior"]["referencia"] == "Sl 22:31")
conferir("Gn 1:1 sem anterior", t("Gn 1:1")["anterior"] is None)
conferir("Ap 22:21 sem proximo", t("Ap 22:21")["proximo"] is None)
x = t("Jo 3:16-18")
conferir("intervalo junta os versiculos e o proximo e o 19", x["atual"]["texto"].startswith("16 ") and x["proximo"]["referencia"] == "Jo 3:19")
conferir("versiculo que nao existe", t("Jo 3:99") is None)
x = t("Jo 3:16")
conferir("grade: livro, capitulo e versiculo", x["livro"]["abrev"] == "Jo" and x["capitulo"] == 3 and x["versiculo"] == 16, x["livro"]["abrev"])
conferir("grade: Joao tem 21 capitulos e o 3 tem 36 versiculos", len(x["livro"]["capitulos"]) == 21 and x["livro"]["capitulos"][2] == 36)
conferir("grade: Salmos tem 150 capitulos", len(b.capitulos(19)) == 150)
conferir("grade: livro que nao existe", b.capitulos(99) == [])
conferir("sem marcas do USFM no texto", "\\" not in t("Mc 1:2")["atual"]["texto"])

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
