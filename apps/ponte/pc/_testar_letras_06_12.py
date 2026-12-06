"""Letra colada/arquivo (06/12/2026): python _testar_letras_06_12.py"""
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import midia, musicas  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


A = "Eu não tenho para onde ir\nTeu perfume está marcado em mim"
B = "Na sombra\nde Tuas asas eu estou"
R = "Não existe vida além de Ti\nÚnico, Tu És o único"

print("\n1. Sem rotulos: divide pelas linhas em branco, o que mais repete e Refrao")
for nome, sep in (("normal", "\n\n"), ("espaco de largura zero", "\n​\n"), ("nbsp", "\n \n"), ("crlf", "\r\n\r\n")):
    mp = musicas.ler_mapa("ÚNICO\nFERNANDINHO\n\n" + sep.join([A, B, R, A, B, R, R]))
    conferir(nome + ": 3 partes", [p["id"] for p in mp["partes"]] == ["v1", "v2", "r"], [p["id"] for p in mp["partes"]])
    conferir(nome + ": ordem", mp["ordem"] == ["v1", "v2", "r", "v1", "v2", "r", "r"], mp["ordem"])
conferir("titulo e artista em duas linhas", (mp["titulo"], mp["artista"]) == ("ÚNICO", "FERNANDINHO"), (mp["titulo"], mp["artista"]))
mp = musicas.ler_mapa("Bondade de Deus\n\n" + "\n\n".join([A, B]))
conferir("sem repeticao: so versos", [p["tipo"] for p in mp["partes"]] == ["verso", "verso"], mp["partes"])
mp = musicas.ler_mapa("Titulo\n\nVerso 1\n" + A + "\n\nRefrão\n" + R + "\n\nRefrão")
conferir("com rotulos: nada muda", mp["ordem"] == ["v1", "r", "r"], mp["ordem"])

print("\n2. Comentario // fica e abre o proximo slide")
mp = musicas.ler_mapa("T\n\n//Todos vozes\nÚnico, Tu És o único\nIncomparável És na minha vida\nOh, meu coração\n//Solo masculino\nTudo que tenho e sou")
slides = [s["linhas"] for s in musicas.montar_slides(mp)]
conferir("o primeiro comeca pelo comentario", slides[0][0] == "//Todos vozes", slides)
conferir("comentario no meio abre slide novo", ["//Solo masculino", "Tudo que tenho e sou"] in slides, slides)
conferir("nenhum slide termina em comentario", all(not s[-1].startswith("//") for s in slides), slides)

print("\n3. Arquivos")
corpo = ('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
         '<w:p><w:r><w:t>ÚNICO</w:t></w:r></w:p><w:p><w:r><w:t>FERNANDINHO</w:t></w:r></w:p><w:p/>'
         '<w:p><w:r><w:t>Linha um</w:t></w:r></w:p><w:p/><w:p><w:r><w:t>Linha dois</w:t></w:r></w:p></w:body></w:document>')
buf = io.BytesIO()
with zipfile.ZipFile(buf, "w") as z:
    z.writestr("word/document.xml", corpo)
texto, _ = midia.texto_de_arquivo("unico.docx", buf.getvalue())
conferir("docx: paragrafo vazio vira linha em branco", texto.split("\n") == ["ÚNICO", "FERNANDINHO", "", "Linha um", "", "Linha dois"], texto)
texto, _ = midia.texto_de_arquivo("x.txt", "Olá\n\nMundo".encode("cp1252"))
conferir("txt em cp1252", texto == "Olá\n\nMundo", texto)
try:
    midia.texto_de_arquivo("x.doc", b"\xd0\xcf\x11\xe0")
    conferir(".doc antigo e recusado com explicacao", False)
except midia.ErroMidia as erro:
    conferir(".doc antigo e recusado com explicacao", ".docx" in str(erro), erro)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
